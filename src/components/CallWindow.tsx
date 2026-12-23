import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useAppBackLayer} from '../hooks/useAppBackLayer';
import {closeBrowserApp} from '../services/appNavigation';
import {canFloatVoice, voiceCallWindow, backgroundNativeCall, hasCallHost, prepareCallExit, requestAutomaticVideo, releaseCallVideo} from '../services/ongoingCall';
import {PhoneOff, PictureInPicture2, X} from './PaksapIcons';

type CloseTarget = 'view' | 'app';
type Options = {
  id: string;
  video: boolean;
  getVideo: () => HTMLVideoElement | null;
  minimize: () => void;
  end: () => void;
  group?: boolean;
};

function CallExitDialog({exitApp, group, background, end, cancel}: {
  exitApp: boolean; group: boolean; background: () => void; end: () => void; cancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const action = group ? 'Leave call' : 'End call';
  return createPortal(
    <dialog ref={ref} className="ps-call-exit" aria-labelledby="ps-call-exit-title"
      aria-describedby="ps-call-exit-info" onCancel={e => {e.preventDefault(); cancel();}}>
      <h2 id="ps-call-exit-title">{group ? 'Group call in progress' : 'Call in progress'}</h2>
      <p id="ps-call-exit-info">{hasCallHost()
        ? 'Keep the call running while you use other apps?'
        : 'Keep this tab open to continue the call. Closing it ends your connection.'}</p>
      <button type="button" className="ps-keep-call" onClick={background}><PictureInPicture2 size={19}/>Keep in background</button>
      <button type="button" className="ps-end-call" onClick={end}><PhoneOff size={19}/>{exitApp ? action+' and exit' : action}</button>
      <button type="button" onClick={cancel}>Cancel</button>
    </dialog>, document.body
  );
}

// Keep the same media element mounted when handing it off to system PiP.
// An app exit and a close of just the call view have different end actions.
export function useCallWindow({id, video, getVideo, minimize, end, group=false}: Options) {
  const [choice, setChoice] = useState<{id:string; target:CloseTarget} | null>(null);
  const [notice, setNotice] = useState('');
  const latest = useRef({id, end, minimize});
  latest.current = {id, end, minimize};
  const pending = useRef(false);
  const active = useRef(false);
  const floating = useRef<HTMLVideoElement | null>(null);
  const open = !!id && choice?.id === id;
  const cancel = () => setChoice(null);
  const ask = (target: CloseTarget = 'view') => {
    if (id) setChoice({id, target});
  };
  useAppBackLayer(open, 300, () => {cancel(); return true;});
  // When the workspace has no more pages to pop, Back is an exit attempt.
  useAppBackLayer(!!id, -1, () => {void background(); return true;});
  const backgroundAction=useRef<()=>void>(()=>{});

  useEffect(() => {
    setNotice(''); setChoice(null); pending.current = false;
    if (!id) return;
    active.current = true;
    const keep = () => backgroundAction.current();
    const askExit = (event: Event) => {
      const requested = (event as CustomEvent<string>).detail;
      if (requested && requested !== id) return;
      event.preventDefault();
      setChoice({id, target:'app'});
    };
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    // A document reload is an interruption for a one-to-one call. Let
    // the socket close naturally so the peer can wait for a signed rejoin.
    // Only the explicit end controls should erase the saved call reference.
    const leaveGroup = (event: PageTransitionEvent) => {
      if (!event.persisted && latest.current.id === id) latest.current.end();
    };
    const pipChange = () => {
      if (document.documentElement.dataset.paksapNativePip === 'true') setChoice(null);
    };
    window.addEventListener('paksap:request-call-exit', askExit);
    window.addEventListener('paksap:background-call', keep);
    window.addEventListener('paksap:pip-change', pipChange);
    // Browsers control the text and buttons of their own tab-close dialog.
    // Do not hang up on beforeunload: the user may cancel it.
    if (!hasCallHost()) {
      window.addEventListener('beforeunload', warn);
      if (group) window.addEventListener('pagehide', leaveGroup);
    }
    return () => {
      active.current = false;
      window.removeEventListener('paksap:request-call-exit', askExit);
      window.removeEventListener('paksap:background-call', keep);
      window.removeEventListener('paksap:pip-change', pipChange);
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('pagehide', leaveGroup);
      releaseCallVideo(floating.current);
      floating.current = null;
    };
  }, [id, group]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(()=>{
    if(!id||!navigator.mediaSession)return;
    const session=navigator.mediaSession;
    const endFromOS=()=>{if(latest.current.id===id)latest.current.end();};
    try{session.setActionHandler('hangup' as MediaSessionAction,endFromOS);}catch{return;}
    return ()=>{try{session.setActionHandler('hangup' as MediaSessionAction,null);}catch{}};
  },[id]);
  const voice=useRef<ReturnType<typeof voiceCallWindow>>(null);
  useEffect(()=>{
    if(!id||video)return;
    const panel=voiceCallWindow(group,()=>{if(latest.current.id===id)latest.current.end();});
    voice.current=panel;
    return ()=>{voice.current=null;panel?.dispose();};
  },[id,video,group]);
  const background = async () => {
    cancel();
    if (!id || pending.current) return;
    setNotice('');
    if (backgroundNativeCall()) return;
    if(!video&&voice.current){
      pending.current=true;
      const floatingVoice=await voice.current.enter();
      if(!active.current||latest.current.id!==id)return;
      pending.current=false;
      if(floatingVoice)return;
    }
    const element = video ? getVideo() : null;
    if (element && element.readyState >= 2) {
      pending.current = true;
      const mode = await requestAutomaticVideo(element);
      if (!active.current || latest.current.id !== id || !element.isConnected) {
        if (latest.current.id === id) pending.current = false;
        if (mode === 'browser') releaseCallVideo(element);
        return;
      }
      pending.current = false;
      if (mode === 'browser') {
        floating.current = element;
        setNotice('Keep this tab open while the video floats.');
        return;
      }
    }
    latest.current.minimize();
    setNotice(video ? 'Floating video is unavailable. Keep PAKSAP open.' : 'Keep this tab open to stay on the call.');
  };
  backgroundAction.current=()=>{void background();};
  const confirmEnd = () => {
    if (!open || latest.current.id !== id) return;
    const exit = choice.target === 'app';
    cancel();
    if (exit) prepareCallExit(id);
    latest.current.end();
    // Allow React to remove the call's unload guard and flush the hangup.
    if (exit && !hasCallHost()) window.setTimeout(() => {
      if (!active.current && !document.querySelector('[aria-label="Ongoing call preview"],.paksap-call-overlay,[data-group-call-active=true]')) closeBrowserApp();
    }, 250);
  };
  const floatButton = (video||canFloatVoice()) && <button type="button" className="ps-call-float"
    aria-label="Picture in picture" title="Float call over other apps" onClick={() => void background()}>
    <PictureInPicture2 size={19}/>
  </button>;
  const closeButton = <button type="button" className="ps-call-close" aria-label="Close call window"
    title="Close call window" onClick={() => ask()}><X size={18}/></button>;
  const dialog = <>
    {id&&!video&&createPortal(<div className="ps-native-voice">
      <span>PAKSAP</span><strong>{group?'Group voice call':'Voice call'}</strong>
      <button type="button" onClick={end}>{group?'Leave call':'End call'}</button>
    </div>,document.body)}
    {open && <CallExitDialog exitApp={choice.target === 'app'} group={group}
    background={() => void background()} end={confirmEnd} cancel={cancel}/>}</>;
  return {ask, background, dialog, floatButton, closeButton, notice};
}
