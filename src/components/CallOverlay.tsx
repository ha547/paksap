import {VideoQualitySelect} from './VideoQualitySelect';
import {FlipHorizontal2} from 'lucide-react';
import {useCameraPreview} from '../hooks/useCameraPreview';
import {useCallWindow} from './CallWindow';
import {registerAutomaticVideo} from '../services/ongoingCall';
import {useFloatingPreview} from '../hooks/useFloatingPreview';
import {MonogramAvatar} from './MonogramAvatar';
import {useAppBackLayer} from '../hooks/useAppBackLayer';
import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  PhoneCall,
  MonitorUp,
  Volume2,
  VolumeX,
  Lock,
  ShieldCheck,
  Maximize2,
  Minimize2,
  LayoutGrid,
  Signal,
  MessageSquare, SwitchCamera, Plus,
} from './PaksapIcons';
import { ActiveCallSession } from '../types/paksap';
import { formatCallRate, deviceMediaPolicy, type CallStats } from '../services/callQuality';
import {cameraFacingOf,type CameraFacing} from '../services/cameraSwitch';
import {screenCaptureKind,screenCaptureHelp} from '../services/screenCapture';

interface CallOverlayProps {
  call: ActiveCallSession | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  callStats: CallStats;
  onAcceptCall: (asVideo: boolean) => void;
  onDeclineCall: () => void;
  onHangup: () => void;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onSwitchCamera?:()=>void;
  onToggleDualCamera?:()=>void;
  dualCamera?:boolean;
  cameraFacing?:CameraFacing;
  cameraSwitching?:boolean;
  cameraNotice?:string;
  onToggleSpeaker: () => void;
  onToggleScreenShare: () => void;
  screenSharePending?:boolean;
  screenShareFeedback?:string;
  onUpgradeToVideo: () => void;
  onOpenChat?: () => void;
  onAddParticipants?:()=>void;
  reconnectNotice?:string;
  onRejoin?:()=>void;

}

export const CallOverlay: React.FC<CallOverlayProps> = ({
  call,
  localStream,
  remoteStream,
  callStats,
  onAcceptCall,
  onDeclineCall,
  onHangup,
  onToggleMic,
  onToggleCamera,onSwitchCamera,onToggleDualCamera,dualCamera=false,cameraFacing='user',cameraSwitching=false,cameraNotice='',
  onToggleSpeaker,
  onToggleScreenShare,screenSharePending=false,screenShareFeedback='',
  onUpgradeToVideo,
  onOpenChat,onAddParticipants,reconnectNotice='',onRejoin,
}) => {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);


  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [minimized, setMinimized] = useState(false);
  const miniRef=useRef<HTMLDivElement>(null);
  const [miniPosition,setMiniPosition]=useState<{left:number;top:number}|null>(null);
  const dragRef=useRef<{pointer:number;x:number;y:number;left:number;top:number;dragged:boolean}|null>(null);
  const suppressPreviewTap=useRef(false);
  const clampMini=(left:number,top:number)=>{
    const viewport=window.visualViewport;
    const x=viewport?.offsetLeft||0,y=viewport?.offsetTop||0,w=viewport?.width||window.innerWidth,h=viewport?.height||window.innerHeight;
    return {left:Math.max(x+4,Math.min(x+w-(miniRef.current?.offsetWidth||144)-4,left)),top:Math.max(y+8,Math.min(y+h-(miniRef.current?.offsetHeight||160)-8,top))};
  };


  // The keyboard, remote orientation and transient notices all change the
  // preview's usable space, even if the user has never dragged it.
  useEffect(()=>{
    const node=miniRef.current;
    if(!minimized||!node)return;
    const fit=()=>{
      if(document.documentElement.dataset.paksapNativePip==='true')return;
      const rect=node.getBoundingClientRect();
      const next=clampMini(rect.left,rect.top);
      if(Math.abs(next.left-rect.left)>.5||Math.abs(next.top-rect.top)>.5)setMiniPosition(next);
    };
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(fit):null;
    observer?.observe(node); fit(); window.addEventListener('resize',fit);
    const viewport=window.visualViewport;
    viewport?.addEventListener('resize',fit);viewport?.addEventListener('scroll',fit);
    return()=>{observer?.disconnect();window.removeEventListener('resize',fit);viewport?.removeEventListener('resize',fit);viewport?.removeEventListener('scroll',fit);};
  },[minimized]);

  const [audioLevels, setAudioLevels] = useState<number[]>([12, 16, 22, 14, 24, 18, 12]);
  const [showSasInfo, setShowSasInfo] = useState(false);
  const [showSelf,setShowSelf]=useState(false);
  const [fitFrame,setFitFrame]=useState(false);
  const preview=useCameraPreview(localStream,cameraFacing,dualCamera||!!call?.isScreenSharing);
  // Echo returns our own camera. Real participants and presentations always
  // keep their transmitted orientation, including in the floating window.
  const echoPreview=call?.isLoopbackEcho?preview.className:'';
  const sharedContent=call?.isLoopbackEcho?call.isScreenSharing||dualCamera:!!call?.remoteFullFrame;
  useEffect(()=>{setFitFrame(false);},[call?.callId]);
  const selfPreview=useFloatingPreview(showSelf&&!minimized);
  const [showNetworkDetails, setShowNetworkDetails] = useState(false);
  const [screenShareNotice,setScreenShareNotice]=useState('');
  const videoStage=Boolean(call?.mediaType==='video'||call?.isScreenSharing||remoteStream?.getVideoTracks().some(t=>t.readyState==='live'&&!t.muted));
  const callWindow=useCallWindow({
    id:call&&call.status!=='idle'&&call.status!=='ringing'?call.callId:'',
    video:videoStage, getVideo:()=>remoteVideoRef.current,
    minimize:()=>{setShowSelf(false);setMinimized(true);},
    end:onHangup,
  });
  useAppBackLayer(Boolean(call&&!minimized),50,()=>{
    if(showSasInfo){setShowSasInfo(false);return true;}
    if(showNetworkDetails){setShowNetworkDetails(false);return true;}
    // Do not turn the system Back action into a decline/hangup.
    if(call?.status==='ringing'&&call.direction==='incoming')return true;
    void callWindow.background();return true;
  });
  useEffect(()=>{const onPip=()=>{if(document.documentElement.dataset.paksapNativePip==='true')setShowSelf(false);};window.addEventListener('paksap:pip-change',onPip);return()=>window.removeEventListener('paksap:pip-change',onPip);},[]);
  const screenCaptureAvailable=screenCaptureKind()!=='unavailable';
  const [trackState,setTrackState]=useState(0);
  useEffect(()=>{
    if(!remoteStream)return;
    const tracks=new Set<MediaStreamTrack>();
    const update=()=>setTrackState(n=>n+1);
    const sync=()=>{for(const track of remoteStream.getVideoTracks())if(!tracks.has(track)){tracks.add(track);track.addEventListener('mute',update);track.addEventListener('unmute',update);track.addEventListener('ended',update);}update();};
    sync();remoteStream.addEventListener('addtrack',sync);remoteStream.addEventListener('removetrack',sync);
    return()=>{remoteStream.removeEventListener('addtrack',sync);remoteStream.removeEventListener('removetrack',sync);for(const track of tracks){track.removeEventListener('mute',update);track.removeEventListener('unmute',update);track.removeEventListener('ended',update);}};
  },[remoteStream]);
  useEffect(()=>{
    setShowSelf(false);selfPreview.reset();setMinimized(false);setMiniPosition(null);
    setShowSasInfo(false);setShowNetworkDetails(false);setScreenShareNotice('');
  },[call?.callId]);
  const connectionQuality=callStats.quality;
  const networkLabel=callStats.prioritizingAudio?'Prioritizing audio':connectionQuality==='good'?'Good connection':connectionQuality==='weak'?'Weak connection':'Measuring connection';
  // Elapsed duration timer
  useEffect(() => {
    if (!call || call.status !== 'connected' || !call.startedAtMs) {
      setElapsedSeconds(0);
      return;
    }
    const update = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - call.startedAtMs!) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [call?.status, call?.startedAtMs]);

  const [needsPlayback,setNeedsPlayback]=useState(false);
  useEffect(()=>{
    const audio=remoteAudioRef.current, video=remoteVideoRef.current;
    setNeedsPlayback(false);
    if(!remoteStream||!audio)return;
    let active=true;
    const elements=[audio,video].filter((el):el is HTMLAudioElement|HTMLVideoElement=>!!el);
    const stalled=()=>elements.some(el=>el.srcObject===remoteStream&&el.paused&&
      (el===audio?!audio.muted&&remoteStream.getAudioTracks().some(t=>t.readyState==='live'):
        remoteStream.getVideoTracks().some(t=>t.readyState==='live')));
    const check=()=>{if(active)setNeedsPlayback(stalled());};
    const resume=()=>{
      if(document.visibilityState==='hidden')return;
      for(const el of elements)if(el.paused&&el.srcObject===remoteStream)void el.play().catch(check);
    };
    for(const el of elements){
      el.addEventListener('pause',check);
      el.addEventListener('playing',check);
    }
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('pageshow',resume);
    document.addEventListener('resume',resume);
    window.addEventListener('online',resume);
    const timer=window.setTimeout(check,800);
    return ()=>{
      active=false;window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',resume);
      window.removeEventListener('pageshow',resume);
      document.removeEventListener('resume',resume);
      window.removeEventListener('online',resume);
      for(const el of elements){
        el.removeEventListener('pause',check);
        el.removeEventListener('playing',check);
      }
    };
  },[remoteStream,minimized,trackState,call?.status,call?.isSpeakerMuted,call?.isLoopbackEcho,call?.mediaType]);
  const resumeButton=needsPlayback&&<button type="button" className="ps-resume-call" onClick={()=>{
    for(const el of [remoteAudioRef.current,remoteVideoRef.current]){
      if(el?.srcObject&&el.paused)void el.play().catch(()=>setNeedsPlayback(true));
    }
  }}>Tap to resume call playback</button>;

  // Video is always muted; the separate audio element owns speaker output.
  // Explicit play on mount / track arrival handles WebView autoplay policies.
  const attachMedia=(element:HTMLMediaElement|null,stream:MediaStream|null,muted:boolean)=>{
    if(!element)return;
    element.muted=muted;
    if(element.srcObject!==stream)element.srcObject=stream;
    if(stream&&element.paused)void element.play().catch(()=>{});
  };
  useEffect(()=>{
    attachMedia(localVideoRef.current,showSelf&&!minimized?localStream:null,true);
    remoteVideoRef.current?.setAttribute('autopictureinpicture','');
    attachMedia(remoteVideoRef.current,remoteStream,true);
    attachMedia(remoteAudioRef.current,remoteStream,Boolean(call?.isSpeakerMuted||call?.isLoopbackEcho));
  },[localStream,remoteStream,call?.mediaType,call?.isCameraOff,call?.isSpeakerMuted,call?.isLoopbackEcho,call?.status,minimized,trackState,showSelf]);

  // Real WebAudio AnalyserNode for live microphone waveform visualization
  useEffect(() => {
    if (deviceMediaPolicy().constrained || minimized || !localStream || call?.isMicMuted || call?.status !== 'connected' || call?.mediaType==='video' || call?.isScreenSharing) {
      setAudioLevels([8, 8, 8, 8, 8, 8, 8]);
      return;
    }
    const audioTracks = localStream.getAudioTracks();
    if (audioTracks.length === 0) return;

    let meterTimer: number | undefined;
    let ctx: AudioContext | null = null;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(localStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 32;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        if(document.visibilityState!=='visible')return;
        analyser.getByteFrequencyData(data);
        const bars: number[] = [];
        for (let i = 0; i < 7; i++) {
          const val = data[i + 1] ?? 0;
          bars.push(Math.max(8, Math.min(48, Math.round((val / 255) * 48))));
        }
        if(document.visibilityState==='visible')setAudioLevels(previous=>previous.every((v,i)=>v===bars[i])?previous:bars);
      };
      tick();
      meterTimer=window.setInterval(tick,250);
    } catch {
      // AudioContext unavailable
    }

    return () => {
      if (meterTimer!==undefined) window.clearInterval(meterTimer);
      if (ctx) {
        void ctx.close().catch(() => {});
      }
    };
  }, [localStream, call?.isMicMuted, call?.status, call?.mediaType, call?.isScreenSharing,minimized]);

  useEffect(()=>{
    if(!call)return;
    const end=()=>onHangup();
    const chat=()=>{setMinimized(true);setShowSelf(false);onOpenChat?.();};
    window.addEventListener('paksap:call-end',end);window.addEventListener('paksap:call-chat',chat);
    return()=>{window.removeEventListener('paksap:call-end',end);window.removeEventListener('paksap:call-chat',chat);};
  },[call?.callId,onHangup,onOpenChat]);
  // Browser/PWA hosts may offer automatic system PiP; native hosts handle
  // their own lifecycle. No visibility event ever ends the call.
  const autoVideo=Boolean(call?.status==='connected'&&(call.mediaType==='video'||remoteStream?.getVideoTracks().length));
  useEffect(()=>{
    if(!autoVideo)return;
    return registerAutomaticVideo(()=>remoteVideoRef.current);
  },[autoVideo,call?.callId]);
  if (!call || call.status === 'idle') return null;

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const isVideo = call.mediaType === 'video';
  const hasRemoteVideoTrack = Boolean(remoteStream?.getVideoTracks().some(t=>t.readyState==='live'&&!t.muted));


  // Minimized floating compact call bar
  if (minimized) {
    return (
      <><audio ref={remoteAudioRef} autoPlay playsInline className="hidden" /><div ref={miniRef} style={miniPosition?{left:miniPosition.left,top:miniPosition.top,right:'auto'}:undefined} className="paksap-call-mini fixed right-2 z-50" data-video-stage={videoStage} aria-label="Ongoing call preview">
        <button type="button" aria-label={videoStage?'Return to full video call':'Return to full voice call'} title="Tap to expand; drag to move" className={videoStage?'paksap-call-mini-video':'ps-mini-voice'}
          onPointerDown={e=>{if(!e.isPrimary||e.button!==0)return;const rect=miniRef.current?.getBoundingClientRect();if(!rect)return;e.currentTarget.setPointerCapture(e.pointerId);suppressPreviewTap.current=false;dragRef.current={pointer:e.pointerId,left:rect.left,top:rect.top,x:e.clientX,y:e.clientY,dragged:false};}}
          onPointerMove={e=>{const d=dragRef.current;if(d?.pointer!==e.pointerId)return;const dx=e.clientX-d.x,dy=e.clientY-d.y;if(!d.dragged&&Math.hypot(dx,dy)<8)return;d.dragged=true;setMiniPosition(clampMini(d.left+dx,d.top+dy));}}
          onPointerUp={e=>{const d=dragRef.current;if(d?.pointer===e.pointerId){suppressPreviewTap.current=d.dragged;dragRef.current=null;}}}
          onPointerCancel={()=>{dragRef.current=null;suppressPreviewTap.current=true;}}
          onLostPointerCapture={e=>{if(dragRef.current?.pointer===e.pointerId){dragRef.current=null;suppressPreviewTap.current=true;}}}
          onClick={e=>{if(e.detail!==0&&suppressPreviewTap.current){suppressPreviewTap.current=false;return;}setShowSelf(false);setMinimized(false);}}
          onKeyDown={e=>{const delta:Record<string,[number,number]>={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]};const v=delta[e.key];if(!v)return;e.preventDefault();const r=miniRef.current?.getBoundingClientRect();if(r)setMiniPosition(clampMini(r.left+v[0],r.top+v[1]));}}>
          {videoStage ? <>
            <video ref={remoteVideoRef} autoPlay muted playsInline className={echoPreview}/>
            {!hasRemoteVideoTrack&&<span className="ps-mini-wait">Waiting for video</span>}
          </> : <><PhoneCall size={17}/>Ongoing call</>}
        </button>
        <div className="ps-mini-info">{resumeButton}
          <div className="ps-mini-peer">
            <span className="ps-mini-avatar">{call.peerPhoto
              ? <img src={call.peerPhoto} alt="" referrerPolicy="no-referrer"/>
              : <MonogramAvatar name={call.peerName}/>}</span>
            <span className="truncate font-semibold">{call.peerName}</span>
            <span className="ps-mini-time">{reconnectNotice?'Reconnecting…':call.status==='connected'?formatTimer(elapsedSeconds):call.status}</span>
          </div>
          {callWindow.closeButton}
        </div>
        <div className="ps-mini-actions">
          {onOpenChat&&call.status==='connected'&&<button type="button" aria-label="Open chat from floating call" title="Open chat" onClick={onOpenChat}><MessageSquare size={18}/></button>}
          <button type="button" onClick={onToggleMic} disabled={!localStream} aria-label={call.isMicMuted?'Unmute microphone':'Mute microphone'}
            title={call.isMicMuted?'Unmute microphone':'Mute microphone'} aria-pressed={call.isMicMuted}>
            {call.isMicMuted?<MicOff size={18}/>:<Mic size={18}/>}
          </button>
          {callWindow.floatButton}
          <button type="button" onClick={()=>{setShowSelf(false);setMinimized(false);}} aria-label="Expand call" title="Expand call"><Maximize2 size={18}/></button>
          <button type="button" onClick={onHangup} data-paksap-action="end-call" aria-label="End call" title="End call"><PhoneOff size={19}/></button>
        </div>
        {reconnectNotice&&onRejoin&&<button type="button" onClick={onRejoin} className="ps-mini-status">Rejoin call</button>}
        {callWindow.notice&&<p role="status" className="ps-mini-status">{callWindow.notice}</p>}
      </div>{callWindow.dialog}</>
    );
  }

  // Incoming Ringing Modal
  if (call.status === 'ringing' && call.direction === 'incoming') {
    return (
      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 overflow-y-auto">
        <div className="w-full max-w-sm bg-[#111B21] border border-[#2A3942] rounded-2xl p-3 sm:p-6 text-center space-y-6 shadow-2xl">
          <div className="flex items-center justify-center gap-1.5 text-xs text-[#00A884] font-medium">
            <Lock className="w-3.5 h-3.5" />
            <span>End-to-end encrypted {call.mediaType} call</span>
          </div>

          <div className="flex flex-col items-center space-y-3">
            <div className="w-24 h-24 rounded-full bg-[#202C33] border border-[#2A3942] overflow-hidden flex items-center justify-center text-2xl font-semibold text-[#E9EDEF]">
              {call.peerPhoto ? (
                <img
                  src={call.peerPhoto}
                  alt={call.peerName}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <MonogramAvatar name={call.peerName}/>
              )}
            </div>
            <div>
              <h2 className="text-xl font-semibold text-[#E9EDEF]">{call.peerName}</h2>
              <p className="text-sm text-[#8696A0] mt-0.5">
                Incoming Paksap {call.mediaType === 'video' ? 'video' : 'voice'} call...
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 sm:gap-3 pt-2">
            <button
              data-paksap-action="end-call" onClick={onDeclineCall}
              className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl bg-[#EA4335] text-white hover:bg-red-600 transition-colors"
            >
              <PhoneOff className="w-5 h-5" />
              <span className="text-xs font-medium">Decline</span>
            </button>

            <button
              data-paksap-action="call" onClick={() => onAcceptCall(false)}
              className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl bg-[#202C33] border border-[#2A3942] text-[#E9EDEF] hover:bg-[#2A3942] transition-colors"
            >
              <PhoneCall className="w-5 h-5 text-[#00A884]" />
              <span className="text-xs font-medium">Audio</span>
            </button>

            <button
              onClick={() => onAcceptCall(true)}
              className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl bg-[#00A884] text-[#0B141A] hover:bg-[#06CF9C] transition-colors"
            >
              <Video className="w-5 h-5" />
              <span className="text-xs font-semibold">Video</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const hasLocalVideoTrack = Boolean(localStream?.getVideoTracks().length && (!call.isCameraOff || call.isScreenSharing));
  const currentFacing=cameraFacingOf(localStream?.getVideoTracks()[0])||cameraFacing;
  const cameraTarget=currentFacing==='user'?'back':'front';

  return (
    <><audio ref={remoteAudioRef} autoPlay playsInline className="hidden" /><div data-video-stage={videoStage} data-controls-visible={needsPlayback||!videoStage||!!callWindow.notice||showSelf||call.status!=='connected'||!!reconnectNotice||!!cameraNotice||!!screenShareFeedback||!!screenShareNotice||showSasInfo||showNetworkDetails} className="paksap-call-overlay fixed inset-0 z-50 bg-[#0B141A] flex flex-col min-w-0 overflow-hidden">

      {resumeButton}
      {/* Top Scrim Header */}
      <header className="relative z-20 flex items-center justify-between gap-2 px-2 sm:px-5 py-3 bg-gradient-to-b from-black/80 to-transparent">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-[#E9EDEF] truncate">{call.peerName}</h2>
              {call.isLoopbackEcho && (
                <span className="hidden sm:inline text-xs text-[#00A884] font-medium whitespace-nowrap">
                  · WebRTC Echo Test
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1 text-xs text-[#8696A0]">
              <Lock className="w-3 h-3 text-[#00A884] shrink-0" />
              <span>Encrypted</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-[#E9EDEF]">
                {call.status === 'connected' ? formatTimer(elapsedSeconds) : call.status}
              </span>

            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {callWindow.floatButton}
          {onAddParticipants&&call.status==='connected'&&<button type="button" aria-label="Add participants" title="Add participants" onClick={onAddParticipants} className="inline-flex items-center gap-1 min-h-9 px-2 rounded-lg bg-[#202C33]/90 border border-[#2A3942] text-[#E9EDEF]"><Plus size={18}/><span className="ps-call-header-label text-xs">Add</span></button>}
          {onOpenChat&&call.status==='connected'&&<button type="button" aria-label="Chat during call" title="Chat during call" onClick={()=>{setShowSelf(false);setMinimized(true);onOpenChat();}} className="inline-flex items-center justify-center gap-1 min-h-9 px-2 rounded-lg bg-[#202C33]/90 border border-[#2A3942] text-[#E9EDEF]"><MessageSquare size={17}/><span className="ps-call-header-label text-xs">Chat</span></button>}
          <button
            aria-label="Verify call security" aria-expanded={showSasInfo}
            onClick={() => setShowSasInfo((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#202C33]/90 border border-[#2A3942] text-xs font-mono text-[#E9EDEF] hover:bg-[#2A3942] transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#00A884]" />
            <span className="hidden sm:inline">SAS: {call.sasCode || 'DERIVING'}</span><span className="sm:hidden">Keys</span>
          </button>

          {callWindow.closeButton}
        </div>
      </header>

      {/* Optional SAS & Cipher Verification Popover */}
      {showSasInfo && (
        <div className="absolute top-16 right-2 sm:right-5 z-30 w-[min(20rem,calc(100%-1rem))] max-w-[calc(100%-1rem)] bg-[#111B21] border border-[#2A3942] rounded-xl p-4 shadow-2xl space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#E9EDEF]">Call Security Verification</span>
            <span className="text-xs font-mono text-[#00A884]">{call.sasCode}</span>
          </div>
          <p className="text-xs text-[#8696A0] leading-relaxed">
            Compare this 8-character Short Authentication String with {call.peerName} verbally to
            confirm there is no man-in-the-middle interception.
          </p>
          <div className="pt-2 border-t border-[#2A3942] text-xs space-y-1 text-[#8696A0]">
            <div className="flex flex-wrap justify-between gap-1">
              <span>Media Cipher</span>
              <span className="font-mono text-[#E9EDEF]">{call.frameCipherMode}</span>
            </div>
            {callStats.bitrateKbps !== null && (
              <div className="flex justify-between">
                <span>Stream Bitrate</span>
                <span className="font-mono tabular-nums text-[#E9EDEF]">
                  {callStats.bitrateKbps} kbps
                </span>
              </div>
            )}
            {callStats.resolution && (
              <div className="flex justify-between">
                <span>Video Resolution</span>
                <span className="font-mono tabular-nums text-[#E9EDEF]">{callStats.resolution}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {call.status==='connected' && (
        <div className="ps-call-quality relative z-10 px-2 sm:px-5 pb-2">
          <button type="button" className="paksap-call-network" data-quality={connectionQuality}
            onClick={()=>setShowNetworkDetails(v=>!v)} aria-expanded={showNetworkDetails} aria-label={networkLabel+'; show connection details'}>
            <span className="paksap-call-network-status"><Signal className="w-4 h-4 shrink-0" />{networkLabel}</span>
            <span className="paksap-call-network-rates"><span>↑ {formatCallRate(callStats.bitrateKbps)}</span><span>↓ {formatCallRate(callStats.receiveKbps)}</span></span>
          </button>
          {videoStage&&<div className="flex justify-center mt-1"><VideoQualitySelect disabled={call.isScreenSharing}/></div>}
          {showNetworkDetails&&(
            <div className="paksap-call-network-details">
              <span>Media route <b>{call.isLoopbackEcho?'Local test':callStats.mediaRoute==='relay'?'Relay':callStats.mediaRoute==='direct'&&!reconnectNotice?'Direct P2P':'Unverified'}</b></span>
              <span>Audio packets received <b>{callStats.audioPacketsReceived??'—'}</b></span>
              {videoStage&&<span>Video frames decoded <b>{callStats.videoFramesDecoded??'—'}</b></span>}
              <span>Estimated upload capacity <b>{formatCallRate(callStats.availableKbps)}</b></span>
              <span>Latency <b>{callStats.rttMs===null?'—':callStats.rttMs+' ms'}</b></span>
              <span>Packet loss <b>{callStats.lossPercent===null?'—':callStats.lossPercent+'%'}</b></span>
              {videoStage&&<><span>Your video <b>{callStats.resolution||'—'}</b></span><span>Incoming video <b>{callStats.remoteResolution||'—'}</b></span></>}
              <p>Live call traffic and estimated capacity, not a full internet speed test. Manual quality sets a maximum for your outgoing video; the camera, receiver and connection may deliver less.</p>
            </div>
          )}
        </div>
      )}

      {reconnectNotice&&<div className="paksap-reconnect-notice text-center text-xs py-2 px-3 bg-[var(--ps-control)] text-[var(--ps-warning)]"><p role="status">{reconnectNotice} Your call is still open.</p>{onRejoin&&<button type="button" onClick={onRejoin} className="min-h-10 mt-2 px-4 rounded-lg bg-[var(--ps-primary)] text-[var(--ps-on-primary)] font-semibold">Rejoin call</button>}</div>}
      {/* Main Stage: Video Stream or Acoustic Voice Stage */}
      <div className="paksap-call-main-stage relative flex-1 min-h-0 flex items-center justify-center overflow-hidden">
        {videoStage ? (
          <div className="paksap-video-stage" data-layout="remote-only" data-self-visible={showSelf}>
            <button type="button" className="paksap-video-tile" data-video-tile="remote" data-fit={fitFrame||sharedContent?'contain':'cover'}
              aria-label={showSelf?'Hide your camera preview and call controls':'Show your camera preview and call controls'} aria-pressed={showSelf} onClick={()=>setShowSelf(v=>!v)}>
              {/* Keep the decoder attached across transient RTP mute/unmute events. */}
              <video ref={remoteVideoRef} autoPlay playsInline muted className={`paksap-call-video ${echoPreview}`} />
              {!hasRemoteVideoTrack&&(
                <div className="paksap-video-placeholder">
                  <div className="paksap-video-avatar">{call.peerPhoto?<img src={call.peerPhoto} alt="" referrerPolicy="no-referrer"/>:<MonogramAvatar name={call.peerName}/>}</div>
                  <span>{call.status==='connected'?'Waiting for video':call.status==='calling'?'Ringing…':'Connecting…'}</span>
                </div>
              )}

            </button>
            <div ref={selfPreview.ref} data-video-tile="local" className="paksap-video-tile paksap-self-preview"
              data-fit="contain" hidden={!showSelf} tabIndex={showSelf?0:-1} role="group" aria-label="Your camera preview; drag or use arrow keys to move"
              style={selfPreview.position?{left:selfPreview.position.left,top:selfPreview.position.top,right:'auto',bottom:'auto'}:undefined}
              {...selfPreview.handlers}>
              {hasLocalVideoTrack?<video ref={localVideoRef} autoPlay playsInline muted
                className={`paksap-call-video ${preview.className}`} />:(
                <div className="paksap-video-placeholder"><VideoOff className="w-7 h-7"/><span>Camera off</span></div>
              )}
              <span className="paksap-video-label">{dualCamera?'You · both cameras':'You'}</span>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-center space-y-4 px-4 max-w-full min-w-0">
            <div className="relative">
              <div className="w-32 h-32 rounded-full bg-[#202C33] border border-[#2A3942] overflow-hidden flex items-center justify-center text-4xl font-semibold text-[#E9EDEF]">
                {call.peerPhoto ? (
                  <img
                    src={call.peerPhoto}
                    alt={call.peerName}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <MonogramAvatar name={call.peerName}/>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xl sm:text-2xl font-semibold text-[#E9EDEF] break-words [overflow-wrap:anywhere]">{call.peerName}</h3>
              <p className="text-sm text-[#8696A0]">
                {call.status === 'calling'
                  ? 'Ringing…'
                  : call.status === 'connecting'
                  ? 'Connecting…'
                  : isVideo
                  ? 'Waiting for video…'
                  : 'End-to-end encrypted voice channel'}
              </p>
            </div>

            {/* Real-time Audio Waveform Bars */}
            <div className="flex items-end justify-center gap-1.5 h-12" aria-label="Voice signal meter">
              {audioLevels.map((h, i) => (
                <div
                  key={i}
                  style={{ height: `${h}px` }}
                  className="w-1.5 rounded-full bg-[#00A884] transition-[height] duration-75"
                />
              ))}
            </div>

            <div className="text-xs text-[#8696A0] font-mono">
              {call.frameCipherMode}
            </div>
          </div>
        )}


      </div>

      {/* Bottom Call Controls Bar */}
      <footer className="relative z-20 px-2 sm:px-6 py-3 bg-gradient-to-t from-black/90 via-black/70 to-transparent flex flex-col items-center justify-center gap-2">
        {callWindow.notice&&<p role="status" className="ps-mini-status">{callWindow.notice}</p>}
        {cameraNotice&&<p role="status" className="max-w-sm text-center text-xs text-[#E9EDEF] rounded-xl bg-[#202C33] px-3 py-2">{cameraNotice}</p>}
        {(screenShareFeedback||screenShareNotice)&&<p role="status" className="max-w-sm text-center text-xs text-[#E9EDEF] rounded-xl bg-[#202C33] px-3 py-2">{screenShareFeedback||screenShareNotice} {!screenCaptureAvailable&&<a href="/downloads.html" className="underline text-[var(--ps-accent)]"> Installation options</a>}</p>}
        <div className="ps-call-dock flex flex-wrap justify-center max-w-full items-center gap-1 sm:gap-4 bg-[#111B21]/95 border border-[#2A3942] rounded-2xl px-2 sm:px-4 py-3">
          <div className="ps-call-extras">
            {videoStage&&!sharedContent&&<button type="button" onClick={()=>setFitFrame(v=>!v)}
              className="ps-video-fit rounded-xl" title={fitFrame?'Fill screen':'Show full frame'} aria-label={fitFrame?'Fill screen':'Show full frame'}>
              {fitFrame?<Maximize2 size={18}/>:<Minimize2 size={18}/>}
              <span>{fitFrame?'Fill screen':'Full frame'}</span>
            </button>}
            {isVideo&&preview.available&&!call.isCameraOff&&<button type="button" title="Mirror your preview only"
              aria-label="Mirror my preview" aria-pressed={preview.mirrored} onClick={preview.toggle}>
              <FlipHorizontal2 size={20}/><span>Mirror</span>
            </button>}
            {isVideo&&onToggleDualCamera&&<button type="button" onClick={onToggleDualCamera} aria-label={dualCamera?'Turn off both cameras':'Use both cameras'} aria-pressed={dualCamera}
              title={dualCamera?'Return to one camera':'Share front and rear cameras together'}
              disabled={cameraSwitching||screenSharePending||call.isScreenSharing||call.isCameraOff||!hasLocalVideoTrack||call.status!=='connected'}
              className="paksap-dual-camera min-h-[44px] px-2 flex items-center justify-center gap-1 rounded-xl bg-[var(--ps-control)] text-[var(--ps-accent)] disabled:opacity-40">
              <LayoutGrid size={20}/><span className="text-[11px] font-semibold">{dualCamera?'Both on':'Both'}</span>
            </button>}
            <button
              onClick={()=>{
                if(cameraSwitching||screenSharePending)return;
                if(dualCamera){setScreenShareNotice('Turn off Both cameras before sharing your screen.');return;}
                if(screenCaptureKind()==='unavailable'&&!call.isScreenSharing){setScreenShareNotice(screenCaptureHelp());return;}
                if(call.status!=='connected'){setScreenShareNotice('Wait for the call to connect first.');return;}
                setScreenShareNotice('');onToggleScreenShare();
              }}
              disabled={!localStream||screenSharePending||cameraSwitching}
              title={screenCaptureAvailable?'Share screen':'See screen-sharing options for this device'}
              aria-pressed={call.isScreenSharing}
              aria-label={call.isScreenSharing ? 'Stop screen sharing' : screenSharePending?'Requesting screen sharing':'Share screen'}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors ${
                call.isScreenSharing
                  ? 'bg-[#00A884] text-[#0B141A]'
                  : 'bg-[#202C33] text-[#E9EDEF] hover:bg-[#2A3942]'
              }`}
            >
              <MonitorUp className="w-5 h-5" />
              {videoStage&&<span>{call.isScreenSharing?'Stop share':screenSharePending?'Waiting…':'Share'}</span>}
            </button>
          </div>
          <div className="ps-call-primary">
            <button
              onClick={onToggleSpeaker}
              aria-pressed={call.isSpeakerMuted}
              aria-label={call.isSpeakerMuted ? 'Unmute speaker' : 'Mute speaker'}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors ${
                call.isSpeakerMuted
                  ? 'bg-[#2A3942] text-[#EA4335]'
                  : 'bg-[#202C33] text-[#E9EDEF] hover:bg-[#2A3942]'
              }`}
            >
              {call.isSpeakerMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}<span className="ps-dock-label">{call.isSpeakerMuted?"Sound off":"Speaker"}</span>
            </button>

            {isVideo ? (
              <button
                onClick={onToggleCamera}
                disabled={!localStream||call.isScreenSharing||screenSharePending||cameraSwitching}
                title={call.isScreenSharing?'Stop screen sharing to change camera':''}
                aria-pressed={call.isCameraOff}
                aria-label={call.isCameraOff ? 'Turn camera on' : 'Turn camera off'}
                className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors ${
                  call.isCameraOff
                    ? 'bg-[#2A3942] text-[#EA4335]'
                    : 'bg-[#202C33] text-[#E9EDEF] hover:bg-[#2A3942]'
                }`}
              >
                {call.isCameraOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}<span className="ps-dock-label">{call.isCameraOff?"Camera off":"Camera"}</span>
              </button>
            ) : (
              <button
                onClick={onUpgradeToVideo}
                aria-label="Switch to video call"
                className="min-w-[44px] min-h-[44px] px-3 flex items-center justify-center gap-1.5 rounded-xl bg-[#202C33] text-[#E9EDEF] hover:bg-[#2A3942] transition-colors text-xs font-medium whitespace-nowrap"
              >
                <Video className="w-4 h-4 text-[#00A884]" />
                <span className="ps-dock-label">Video</span>
              </button>
            )}

            {isVideo&&onSwitchCamera&&<button type="button" onClick={onSwitchCamera}
              aria-label={'Switch to '+cameraTarget+' camera'} title={call.isScreenSharing?'Stop screen sharing before switching camera':call.isCameraOff?'Turn the camera on first':'Switch to '+cameraTarget+' camera'}
              disabled={dualCamera||cameraSwitching||screenSharePending||call.isScreenSharing||call.isCameraOff||!hasLocalVideoTrack||call.status!=='connected'}
              className="min-w-[44px] min-h-[44px] px-2 flex items-center justify-center gap-1 rounded-xl bg-[var(--ps-control)] text-[var(--ps-accent)] hover:bg-[var(--ps-raised)] disabled:opacity-40">
              <SwitchCamera size={21}/><span className="ps-flip-label text-[11px] font-semibold">{cameraSwitching?'Switching…':cameraTarget==='back'?'Back':'Front'}</span>
            </button>}

            <button
              onClick={onToggleMic} disabled={!localStream}
              aria-pressed={call.isMicMuted}
              aria-label={call.isMicMuted ? 'Unmute microphone' : 'Mute microphone'}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors ${
                call.isMicMuted
                  ? 'bg-[#EA4335]/20 text-[#EA4335]'
                  : 'bg-[#202C33] text-[#E9EDEF] hover:bg-[#2A3942]'
              }`}
            >
              {call.isMicMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}<span className="ps-dock-label">{call.isMicMuted?"Unmute":"Mute"}</span>
            </button>

            <button
              onClick={onHangup}
              data-paksap-action="end-call" aria-label="End call"
              className="min-w-[56px] min-h-[44px] px-5 flex items-center justify-center rounded-xl bg-[#EA4335] text-white hover:bg-red-600 transition-colors"
            >
              <PhoneOff className="w-5 h-5" /><span className="ps-dock-label">End call</span>
            </button>
          </div>
        </div>
      </footer>
    </div>{callWindow.dialog}</>
  );
};
