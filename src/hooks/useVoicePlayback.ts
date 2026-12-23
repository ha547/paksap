import {voiceFile} from '../services/voiceNote';
import {useCallback,useLayoutEffect,useRef,useState} from 'react';
import {holdAppUpdate} from '../services/appUpdates';
import type {DecryptedMessage} from '../types/paksap';

type Playback={id:string;playing:boolean;elapsed:number;duration:number;speed:number};
type Session={id:string;owner:string;peer:string;audio:HTMLAudioElement;duration:number;url?:string;release?:()=>void};
const eligible=(m:DecryptedMessage)=>(m.msgType==='voice_note'||(m.msgType==='file'&&m.verifiedSignature&&!!voiceFile(m.plaintext,m.senderUid,m.recipientUid)))&&!!m.plaintext&&m.voiceRecallState!=='withdrawn'&&!m.expiresAtMs&&!m.retention;

// Owned by the workspace, not the chat bubble, so navigation cannot unmount audio.
export function useVoicePlayback(owner:string,peer:string,locked:boolean,messages:DecryptedMessage[]){
  const current=useRef<Session|null>(null);
  const [state,setState]=useState<Playback|null>(null);
  const [error,setError]=useState('');
  const stop=useCallback(()=>{
    const s=current.current;current.current=null;
    if(s){const a=s.audio;a.onplay=a.onpause=a.onended=a.onerror=a.ontimeupdate=a.onloadedmetadata=a.ondurationchange=a.onratechange=a.onseeked=null;
      a.pause();a.removeAttribute('src');a.load();if(s.url)URL.revokeObjectURL(s.url);s.release?.();}
    setState(null);
  },[]);
  useLayoutEffect(()=>{
    const s=current.current;
    if(s&&(locked||s.owner!==owner||s.peer!==peer||!messages.some(m=>m.id===s.id&&eligible(m))))stop();
  },[owner,peer,locked,messages,stop]);
  useLayoutEffect(()=>()=>{stop();},[stop]);
  const fail=(s:Session)=>{if(current.current===s){stop();setError('Could not play this voice note. Tap it to try again.');}};
  const resume=(s:Session)=>{
    s.release ||= holdAppUpdate();
    void s.audio.play().catch((cause:unknown)=>{if(current.current!==s)return;if(cause instanceof DOMException&&cause.name==='AbortError'&&s.audio.paused){s.release?.();s.release=undefined;return;}fail(s);});
  };
  const toggle=()=>{
    const s=current.current;if(!s)return;
    if(s.audio.paused)resume(s);else s.audio.pause();
  };
  const play=(m:DecryptedMessage,src:string,duration=0,seekTo?:number)=>{
    const url=src.startsWith('blob:')?src:undefined;
    if(locked||!owner||!peer||!eligible(m)){if(url)URL.revokeObjectURL(url);return;}
    if(current.current?.id===m.id){if(url)URL.revokeObjectURL(url);toggle();return;}
    stop();setError('');
    const audio=new Audio();audio.preload='metadata';audio.src=src;
    if(seekTo!==undefined)audio.currentTime=seekTo;
    const s:Session={id:m.id,owner,peer,audio,duration,url};current.current=s;
    const publish=()=>{if(current.current===s)setState({id:s.id,playing:!audio.paused,elapsed:audio.currentTime||0,duration:Number.isFinite(audio.duration)&&audio.duration>0?audio.duration:s.duration,speed:audio.playbackRate});};
    audio.onplay=()=>{if(current.current===s){s.release ||= holdAppUpdate();publish();}};
    audio.onpause=()=>{if(current.current===s){s.release?.();s.release=undefined;publish();}};
    audio.onended=()=>{if(current.current===s)stop();};
    audio.onerror=()=>fail(s);
    audio.ontimeupdate=audio.onloadedmetadata=audio.ondurationchange=audio.onratechange=audio.onseeked=publish;
    publish();resume(s);
  };
  const seek=(seconds:number)=>{const s=current.current;if(!s||!Number.isFinite(seconds))return;const duration=Number.isFinite(s.audio.duration)?s.audio.duration:s.duration;if(duration<=0)return;const time=Math.max(0,Math.min(duration,seconds));try{s.audio.currentTime=time;setState(v=>v?.id===s.id?{...v,elapsed:time}:v);}catch{/* Unseekable media retains its current position. */}};
  const changeSpeed=()=>{const s=current.current;if(!s)return;const rate=s.audio.playbackRate===1?1.5:s.audio.playbackRate===1.5?2:1;s.audio.playbackRate=rate;setState(v=>v?.id===s.id?{...v,speed:rate}:v);};
  const clearError=useCallback(()=>setError(''),[]);
  return {state,play,toggle,stop,seek,changeSpeed,error,clearError};
}
