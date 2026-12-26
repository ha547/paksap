import {forwardRef,useEffect,useImperativeHandle,useLayoutEffect,useRef,useState,type PointerEvent} from 'react';
import {ArrowLeft,ArrowUp,LockKeyhole,Mic,Pause,Play,RotateCcw,Send,Square,Trash2} from 'lucide-react';
import {prepareVoice,voiceGesture,voiceTime,voicePeaks,type VoiceMeta,type Recording} from '../services/voiceNote';
import {VoicePlayer,VoiceWave} from './VoicePlayer';

export type VoiceHandle={start:()=>void;review:()=>void};
type Result=Promise<{ok:boolean;error?:string}>;
type Props={
  disabled:boolean;interrupted:boolean;beforeStart:()=>void;
  onBusy:(active:boolean)=>void;onError:(error:string)=>void;
  send:(payload:string)=>Result;
  sendFile:(file:File,progress:(n:number)=>void,meta:VoiceMeta)=>Result;
};
type Mode='idle'|'requesting'|'recording'|'paused'|'finishing'|'review'|'sending';
type Gesture={id:number;x:number;y:number;time:number};
type Capture={
  recorder?:MediaRecorder;stream?:MediaStream;context?:AudioContext;interval?:number;
  chunks:Blob[];started:number;elapsed:number;peaks:ReturnType<typeof voicePeaks>;
  send:boolean;finishing:boolean;gesture?:Gesture;
};

function release(s:Capture){
  clearInterval(s.interval);
  s.stream?.getTracks().forEach(track=>{track.onended=null;track.stop();});
  if(s.context&&s.context.state!=='closed')void s.context.close().catch(()=>{});
  s.context=undefined;
}
function abort(s:Capture){
  const r=s.recorder;
  if(r){
    r.onstop=r.ondataavailable=r.onerror=null;
    if(r.state!=='inactive')try{r.stop();}catch{/* Already stopped by the OS. */}
  }
  release(s);s.chunks=[];
}
function elapsed(s:Capture){
  return s.elapsed+(s.started?performance.now()-s.started:0);
}

export const VoiceComposer=forwardRef<VoiceHandle,Props>(function VoiceComposer(props,ref){
  const current=useRef<Capture|null>(null);
  const alive=useRef(true);
  const [mode,setMode]=useState<Mode>('idle');
  const [holding,setHolding]=useState(false);
  const [draft,setDraft]=useState<Recording|null>(null);
  const [progress,setProgress]=useState(0);
  const [meter,setMeter]=useState({time:0,bars:[] as number[]});
  const sending=useRef(false);
  const busy=mode!=='idle';
  const latest=useRef(props);
  useLayoutEffect(()=>{latest.current=props;});
  useLayoutEffect(()=>{
    alive.current=true;
    return ()=>{
      alive.current=false;
      if(current.current)abort(current.current);
      current.current=null;
      latest.current.onBusy(false);
    };
  },[]);
  useLayoutEffect(()=>{props.onBusy(busy);},[busy,props.onBusy]);
  const discard=()=>{
    if(sending.current)return;
    if(current.current)abort(current.current);
    current.current=null;setHolding(false);setDraft(null);setMode('idle');props.onError('');
  };
  const fail=(s:Capture,message:string)=>{
    if(current.current!==s)return;
    current.current=null;abort(s);setHolding(false);setMode(draft?'review':'idle');props.onError(message);
  };
  const deliver=async(note:Recording)=>{
    if(sending.current||!alive.current||latest.current.disabled||latest.current.interrupted)return;
    sending.current=true;setProgress(0);setMode('sending');props.onError('');
    try{
      const ready=await prepareVoice(note);
      if(!alive.current)return;
      if(latest.current.interrupted||latest.current.disabled){setMode('review');return;}
      const result=ready.file
        ?await props.sendFile(ready.file,n=>{if(alive.current)setProgress(n);},ready.voiceNote)
        :await props.send(ready.payload!);
      if(!alive.current)return;
      if(!result.ok)throw Error(result.error||'Could not send the recording.');
      setDraft(null);setMode('idle');
    }catch(error){
      if(alive.current){setMode('review');props.onError(error instanceof Error?error.message:'Could not send. Your recording is ready to retry.');}
    }finally{sending.current=false;}
  };
  const finish=(send=false)=>{
    const s=current.current;if(!s||s.finishing)return;
    const recorder=s.recorder;
    if(!recorder){discard();return;}
    s.gesture=undefined;s.finishing=true;s.send=send;
    s.elapsed=elapsed(s);s.started=0;setHolding(false);setMode('finishing');
    try{if(recorder.state!=='inactive')recorder.stop();release(s);}
    catch{fail(s,'Could not finish recording. Please try again.');}
  };
  const pause=()=>{
    const s=current.current,r=s?.recorder;
    if(!s||!r||s.finishing)return;
    try{
      if(r.state==='recording'){
        s.elapsed=elapsed(s);s.started=0;r.pause();
        s.stream?.getAudioTracks().forEach(t=>t.enabled=false);
        setMode('paused');
      }else if(r.state==='paused'){
        s.stream?.getAudioTracks().forEach(t=>t.enabled=true);
        r.resume();s.started=performance.now();setMode('recording');
      }
    }catch{finish();}
  };

  const start=async(gesture?:Gesture)=>{
    if(props.disabled||props.interrupted||sending.current||current.current)return;
    props.beforeStart();props.onError('');
    const s:Capture={chunks:[],elapsed:0,started:0,peaks:voicePeaks(),send:false,finishing:false,gesture};
    current.current=s;setHolding(!!gesture);setMode('requesting');setMeter({time:0,bars:[]});
    try{
      if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){
        fail(s,'This device does not support voice recording.');return;
      }
      // Create the meter in the user gesture so mobile audio policies allow it.
      try{
        s.context=new AudioContext();
        if(s.context.state==='suspended')void s.context.resume().catch(()=>{});
      }catch{/* MediaRecorder can still work without a level meter. */}
      const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
      if(current.current!==s){stream.getTracks().forEach(track=>track.stop());return;}
      s.stream=stream;
      if(latest.current.interrupted||document.hidden){discard();return;}
      const candidates=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus','audio/webm'];
      const mimeType=candidates.find(type=>MediaRecorder.isTypeSupported?.(type));
      const recorder=s.recorder=new MediaRecorder(stream,{...(mimeType?{mimeType}:{}),audioBitsPerSecond:32000});
      let analyser:AnalyserNode|undefined;
      try{
        if(s.context){
          analyser=s.context.createAnalyser();analyser.fftSize=1024;
          s.context.createMediaStreamSource(stream).connect(analyser);
        }
      }catch{analyser=undefined;}
      const samples=new Uint8Array(1024);
      recorder.ondataavailable=e=>{
        if(current.current!==s||!e.data.size)return;
        s.chunks.push(e.data);
        // Keep references bounded during long sessions without copying audio into JS.
        if(s.chunks.length>=512)s.chunks=[new Blob(s.chunks,{type:e.data.type})];
      };
      recorder.onerror=()=>fail(s,'Recording stopped unexpectedly. Check microphone access and available space.');
      stream.getAudioTracks().forEach(track=>track.onended=()=>{if(current.current===s)finish();});
      recorder.onstop=()=>{
        if(current.current!==s)return;
        const durationMs=Math.round(elapsed(s));
        release(s);current.current=null;setHolding(false);
        const blob=new Blob(s.chunks,{type:recorder.mimeType||s.chunks[0]?.type||mimeType||'audio/webm'});
        s.chunks=[];
        if(!blob.size||durationMs<300){
          setMode('idle');props.onError('Hold a little longer, or tap the mic for hands-free recording.');return;
        }
        const note={blob,durationMs,waveform:s.peaks.finish()};
        setDraft(note);setMode('review');
        if(s.send&&!document.hidden&&!latest.current.interrupted)void deliver(note);
      };
      recorder.start(500);s.started=performance.now();setDraft(null);setMode('recording');
      s.interval=window.setInterval(()=>{
        if(s.finishing||recorder.state!=='recording')return;
        if(analyser){
          analyser.getByteTimeDomainData(samples);
          let power=0;
          for(const v of samples)power+=((v-128)/128)**2;
          s.peaks.push(205*Math.pow(power/samples.length,0.25));
        }
        setMeter({time:elapsed(s)/1000,bars:s.peaks.live()});
      },80);
    }catch(e){
      fail(s,e instanceof DOMException&&e.name==='NotAllowedError'?'Allow microphone access to record a voice note.':'Could not open the microphone. Check that it is available and try again.');
    }
  };
  useImperativeHandle(ref,()=>({start:()=>void start(),review:()=>finish()}));
  useEffect(()=>{
    const interrupt=()=>{
      const s=current.current;
      if(!s)return;
      s.send=false;
      if(s.recorder)finish();else discard();
    };
    if(props.interrupted)interrupt();
    const hide=()=>{if(document.hidden)interrupt();};
    document.addEventListener('visibilitychange',hide);
    window.addEventListener('pagehide',interrupt);
    return ()=>{document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',interrupt);};
  },[props.interrupted]);
  const pointer=(e:PointerEvent<HTMLButtonElement>,up=false)=>{
    const s=current.current,g=s?.gesture;
    if(!s||!g||g.id!==e.pointerId)return;
    const move=voiceGesture(e.clientX-g.x,e.clientY-g.y);
    if(move==='cancel'){discard();return;}
    if(move==='lock'||(up&&performance.now()-g.time<320)){
      s.gesture=undefined;setHolding(false);return;
    }
    if(up)finish(true);
  };
  const lost=(e:PointerEvent<HTMLButtonElement>)=>{
    if(current.current?.gesture?.id===e.pointerId)discard();
  };
  return <>
    <button type="button" className="paksap-composer-tool vn-mic" aria-label="Record voice note"
      aria-hidden={busy||undefined} tabIndex={busy?-1:0} disabled={props.disabled||props.interrupted}
      title="Hold to record and release to send, or tap for hands-free recording"
      onContextMenu={e=>e.preventDefault()}
      onPointerDown={e=>{
        if(!e.isPrimary||e.button!==0||busy)return;
        e.preventDefault();
        try{e.currentTarget.setPointerCapture(e.pointerId);}catch{return;}
        void start({id:e.pointerId,x:e.clientX,y:e.clientY,time:performance.now()});
      }}
      onPointerMove={e=>pointer(e)} onPointerUp={e=>pointer(e,true)} onPointerCancel={lost} onLostPointerCapture={lost}
      onClick={e=>{if(!busy&&e.detail===0)void start();}}><Mic size={22}/><span className="ps-tool-label">Voice</span></button>
    {busy&&<div className="vn-panel" role="group" aria-label="Voice recorder">
      {mode==='review'&&draft?<div className="vn-review">
        <VoicePlayer draft={draft} clip={draft} disabled={props.interrupted}/>
        <div className="vn-actions">
          <button type="button" className="vn-trash" aria-label="Delete recording" onClick={discard}><Trash2/></button>
          <button type="button" disabled={props.interrupted} onClick={()=>void start()} aria-label="Re-record"><RotateCcw/> Re-record</button>
          <button type="button" className="vn-main" disabled={props.disabled||props.interrupted} onClick={()=>void deliver(draft)}><Send/> Send voice</button>
        </div>
      </div>:mode==='sending'||mode==='finishing'?<p className="vn-status" role="status">{mode==='finishing'?'Finishing recording…':progress?'Preparing voice note '+progress+'%':'Sending voice note…'}</p>:
      <>
        <div className="vn-meter">
          <span className="vn-dot" data-active={mode==='recording'}/>
          <span className="vn-time">{voiceTime(meter.time)}</span>
          {mode==='requesting'?<span role="status">Opening microphone…</span>:<VoiceWave levels={meter.bars}/>}
          {holding?<span className="vn-lock"><ArrowUp/><LockKeyhole/></span>:mode!=='requesting'&&<span>{mode==='paused'?'Paused':'Recording'}</span>}
        </div>
        {holding?<div className="vn-hold"><span><ArrowLeft/> Cancel</span><span>Release to send</span><span>Slide up to lock</span></div>:
          <div className="vn-actions">
            <button type="button" className="vn-trash" aria-label="Cancel recording" title="Delete recording" onClick={discard}><Trash2/></button>
            {mode!=='requesting'&&<>
              <button type="button" onClick={pause} aria-label={mode==='paused'?'Resume recording':'Pause recording'} title={mode==='paused'?'Resume':'Pause'}>{mode==='paused'?<Play/>:<Pause/>}</button>
              <button type="button" onClick={()=>finish()} aria-label="Stop and review voice note"><Square fill="currentColor"/> Review</button>
              <button type="button" className="vn-main" onClick={()=>finish(true)} aria-label="Send recording"><Send/></button>
            </>}
          </div>}
      </>}
    </div>}
  </>;
});
