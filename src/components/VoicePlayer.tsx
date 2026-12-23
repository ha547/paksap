import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {LoaderCircle,Pause,Play,Trash2} from 'lucide-react';
import type {DecryptedMessage} from '../types/paksap';
import type {useVoicePlayback} from '../hooks/useVoicePlayback';
import {useAppBackLayer} from '../hooks/useAppBackLayer';
import {openVoiceFile,readVoice,voiceTime,type VoiceClip,type Recording} from '../services/voiceNote';
import '../voice.css';

type Playback=ReturnType<typeof useVoicePlayback>;
type LiveNote={message:DecryptedMessage;player:Playback};

export function VoiceWave({levels,progress=1}:{levels:number[];progress?:number}){
  return <span aria-hidden className="vn-bars">
    {(levels.length?levels:Array<number>(44).fill(0)).map((n,i)=>(
      <i key={i} style={{height:Math.max(9,n)+'%'}} data-played={i/(levels.length||44)<progress}/>
    ))}
  </span>;
}

export function VoicePlayer({clip,draft,live,disabled=false}:{
  clip:VoiceClip;draft?:Recording;live?:LiveNote;disabled?:boolean;
}){
  const local=useRef<HTMLAudioElement>(null);
  const [time,setTime]=useState(0);
  const [duration,setDuration]=useState(clip.durationMs/1000);
  const [playing,setPlaying]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const active=live?.player.state?.id===live?.message.id?live?.player.state:null;
  const inline=!!draft||!!live?.message.retention||!!live?.message.expiresAtMs;
  const isPlaying=inline?playing:!!active?.playing;
  const total=active?.duration||duration;
  const position=inline?time:active?.elapsed||0;
  const request=useRef<AbortController|null>(null);
  const url=useRef('');
  const src=clip.src;
  const label=draft?'recording preview':'voice note';
  const playerId=live?.player.state?.id;
  useLayoutEffect(()=>{
    const audio=local.current;
    if(audio&&draft){url.current=URL.createObjectURL(draft.blob);audio.src=url.current;}
    else if(audio&&src&&!audio.getAttribute('src'))audio.src=src;
    return ()=>{
      request.current?.abort();request.current=null;
      if(audio){audio.pause();audio.removeAttribute('src');audio.load();}
      if(url.current)URL.revokeObjectURL(url.current);
      url.current='';
    };
  },[draft,src]);
  useEffect(()=>{
    if(disabled||playerId){
      local.current?.pause();request.current?.abort();request.current=null;setLoading(false);
    }
  },[disabled,playerId]);
  const toggle=async(seekTo?:number)=>{
    if(disabled||request.current)return;
    setError('');
    if(!inline&&live&&active){
      if(seekTo!==undefined)live.player.seek(seekTo);else live.player.toggle();
      return;
    }
    if(inline&&local.current&&!local.current.paused&&seekTo===undefined){local.current.pause();return;}
    live?.player.stop();
    const controller=new AbortController();
    request.current=controller;
    try{
      let source=src||url.current;
      if(!source&&clip.file){
        setLoading(true);
        const blob=await openVoiceFile(clip.file,controller.signal);
        if(controller.signal.aborted)return;
        source=URL.createObjectURL(blob);
        if(inline)url.current=source;
      }
      if(!source||controller.signal.aborted)return;
      if(inline&&local.current){
        const audio=local.current;
        if(!audio.getAttribute('src'))audio.src=source;
        if(seekTo!==undefined)audio.currentTime=seekTo;
        // Only one inline preview or disappearing voice note may play.
        document.querySelectorAll<HTMLAudioElement>('audio[data-voice-inline]').forEach(a=>{if(a!==audio)a.pause();});
        await audio.play();
      }else if(live){
        live.player.play(live.message,source,total,seekTo);
      }
    }catch{
      if(!controller.signal.aborted)setError(clip.file?'Audio is still arriving or unavailable. Try again when connected.':'This recording could not be played.');
    }finally{
      if(request.current===controller){request.current=null;setLoading(false);}
    }
  };
  const syncDuration=(el:HTMLAudioElement)=>{
    if(Number.isFinite(el.duration)&&el.duration>0)setDuration(el.duration);
  };
  return <div className="vn-player-wrap">
    <div className="vn-player">
      {inline&&<audio hidden data-voice-inline ref={local} src={src} preload="metadata"
        onLoadedMetadata={e=>syncDuration(e.currentTarget)} onDurationChange={e=>syncDuration(e.currentTarget)}
        onTimeUpdate={e=>setTime(e.currentTarget.currentTime)} onPlay={()=>setPlaying(true)}
        onPause={()=>setPlaying(false)} onEnded={()=>{setTime(0);setPlaying(false);}}
        onError={()=>setError('This recording could not be played.')}/>}
      <button className="vn-main" type="button" disabled={disabled||loading} aria-label={loading?'Preparing audio':(isPlaying?'Pause ':'Play ')+label} onClick={()=>void toggle()}>
        {loading?<LoaderCircle className="animate-spin"/>:isPlaying?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}
      </button>
      <div className="vn-seek">
        <VoiceWave levels={clip.waveform} progress={total?position/total:0}/>
        {total>0&&<input type="range" aria-label={'Seek '+label} disabled={disabled||loading}
          aria-valuetext={voiceTime(position)+' of '+voiceTime(total)} min={0} max={total} step="0.01"
          value={Math.min(position,total)} onChange={e=>void toggle(Number(e.currentTarget.value))}/>}
      </div>
      <span className="vn-time">{total||position?voiceTime(isPlaying||position?position:Math.max(1,Math.round(total))):'–:––'}</span>
    </div>
    {error&&<p className="vn-error" role="alert">{error}</p>}
  </div>;
}

export function VoiceMessage({message,player,disabled}:{message:DecryptedMessage;player:Playback;disabled:boolean}){
  const clip=useMemo(()=>readVoice(message.plaintext,message.senderUid,message.recipientUid),[message.plaintext,message.senderUid,message.recipientUid]);
  if(message.voiceRecallState&&!message.plaintext)return <p className="text-sm italic">Voice note deleted</p>;
  if(!clip)return <p className="text-sm">Voice message unavailable.</p>;
  return <VoicePlayer clip={clip} live={{message,player}} disabled={disabled}/>;
}

type DeleteAction=(id:string)=>Promise<{ok:boolean;error?:string}>;
export function DeleteVoice({message,mine,remove,withdraw,stop}:{
  message:DecryptedMessage;mine:boolean;remove:DeleteAction;withdraw:DeleteAction;stop:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const eligible=mine&&!message.retention&&!message.expiresAtMs&&message.status!=='read'&&!message.voiceRecallState;
  const close=()=>{if(!busy){dialog.current?.close();setOpen(false);}};
  useAppBackLayer(open,110,()=>{close();return true;});
  const run=async(action:DeleteAction)=>{
    if(busy)return;
    setBusy(true);setError('');
    try{
      const result=await action(message.id);
      if(result.ok){dialog.current?.close();setOpen(false);}
      else setError(result.error||'Could not delete the voice note.');
    }catch{setError('Could not delete the voice note. Try again.');}
    finally{setBusy(false);}
  };
  return <>
    <button className="vn-delete" type="button" title="Delete voice note" aria-label="Delete voice note" onClick={()=>{
      stop();setError('');setOpen(true);dialog.current?.showModal();
    }}><Trash2 size={17}/></button>
    <dialog ref={dialog} className="vn-dialog" aria-label="Delete voice note" onCancel={e=>{e.preventDefault();close();}}>
      <h3>Delete voice note?</h3>
      <p>Delete for me removes this recording from this device{message.status==='queued'?' and stops any pending delivery':''}.</p>
      {eligible&&<p>Delete for everyone asks the other device to remove an unread note. Copies may remain until it confirms.</p>}
      {message.voiceRecallState==='requested'&&<p>The other device has not confirmed deletion yet.</p>}
      {error&&<p className="vn-error" role="alert">{error}</p>}
      <div><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="button" disabled={busy} onClick={()=>void run(remove)}>Delete for me</button>
        {eligible&&<button type="button" disabled={busy} onClick={()=>void run(withdraw)}>Delete for everyone</button>}
      </div>
    </dialog>
  </>;
}
