type OngoingBridge={start:(id:string,video:boolean,camera:boolean,mic:boolean)=>void;stop:(id:string)=>void;supported:()=>boolean;background:()=>void;pictureInPicture:()=>void};
const bridge=()=>typeof window==='undefined'?undefined:(window as Window&{PaksapOngoingCall?:OngoingBridge}).PaksapOngoingCall;
const desktop=()=>typeof window==='undefined'?undefined:(window as Window&{chrome?:{webview?:{postMessage:(data:unknown)=>void}}}).chrome?.webview;
export function startOngoingCall(id:string,video:boolean,camera:boolean,mic:boolean){try{bridge()?.start(id,video,camera,mic);desktop()?.postMessage({type:'paksap:ongoing-call',active:true,id,video});}catch{}}
export function stopOngoingCall(id:string){try{bridge()?.stop(id);desktop()?.postMessage({type:'paksap:ongoing-call',active:false,id});}catch{}}
export function backgroundNativeCall(){try{const native=bridge();if(native){native.background();return true;}const pc=desktop();if(pc){pc.postMessage({type:'paksap:background-call'});return true;}}catch{}return false;}
type WebkitVideo=HTMLVideoElement&{webkitSupportsPresentationMode?:(mode:string)=>boolean;webkitSetPresentationMode?:(mode:string)=>void;webkitPresentationMode?:string};
export async function toggleFloatingVideo(video:HTMLVideoElement|null):Promise<'native'|'browser'|'in-app'>{
  try{const native=bridge();if(native?.supported()){native.pictureInPicture();return 'native';}}catch{}
  if(video){
    try{if(document.pictureInPictureElement){await document.exitPictureInPicture();return 'browser';}
      if(typeof video.requestPictureInPicture==='function'&&document.pictureInPictureEnabled){await video.requestPictureInPicture();return 'browser';}}catch{}
    const legacy=video as WebkitVideo;
    try{if(legacy.webkitSupportsPresentationMode?.('picture-in-picture')&&legacy.webkitSetPresentationMode){legacy.webkitSetPresentationMode(legacy.webkitPresentationMode==='picture-in-picture'?'inline':'picture-in-picture');return 'browser';}}catch{}
  }
  try{const pc=desktop();if(pc){pc.postMessage({type:'paksap:float-call'});return 'native';}}catch{}
  return 'in-app';
}


/** Idempotent entry (not a toggle): repeated lifecycle events must never close
 * an already-floating video or interrupt its media stream. */
export async function requestAutomaticVideo(video:HTMLVideoElement|null):Promise<'browser'|'in-app'>{
  if(!video||typeof document==='undefined'||bridge()||desktop())return 'in-app';
  try {
    if(document.pictureInPictureElement===video)return 'browser';
    // Don't displace a different video's picture-in-picture session.
    if(!document.pictureInPictureElement&&document.pictureInPictureEnabled&&typeof video.requestPictureInPicture==='function'){
      await video.requestPictureInPicture();return 'browser';
    }
  }catch{/* Browser may require a user gesture or explicit permission. */}
  const legacy=video as WebkitVideo;
  try{
    if(legacy.webkitPresentationMode==='picture-in-picture')return 'browser';
    if(legacy.webkitSupportsPresentationMode?.('picture-in-picture')&&legacy.webkitSetPresentationMode){legacy.webkitSetPresentationMode('picture-in-picture');return 'browser';}
  }catch{}
  return 'in-app';
}

/** Register while a video call is live; browsers may deny automatic PiP.
 * Native Android and desktop use their own OS lifecycle instead. */
export function registerAutomaticVideo(getVideo:()=>HTMLVideoElement|null){
  if(bridge()||desktop()||typeof document==='undefined')return ()=>{};
  let pending=false,disposed=false;
  let activeVideo:HTMLVideoElement|null=null;
  const enter=()=>{
    if(pending||disposed)return;
    const video=getVideo();if(!video||video.readyState<2)return;
    pending=true;activeVideo=video;
    void requestAutomaticVideo(video).finally(()=>{
      pending=false;
      if(disposed&&document.pictureInPictureElement===video)void document.exitPictureInPicture().catch(()=>{});
    });
  };
  const visibility=()=>{if(document.visibilityState==='hidden')enter();};
  const session=typeof navigator!=='undefined'?navigator.mediaSession:undefined;
  let registered=false;
  try{if(session){session.setActionHandler('enterpictureinpicture' as MediaSessionAction,enter);registered=true;}}catch{}
  document.addEventListener('visibilitychange',visibility);
  return ()=>{
    disposed=true;document.removeEventListener('visibilitychange',visibility);
    if(registered)try{session?.setActionHandler('enterpictureinpicture' as MediaSessionAction,null);}catch{}
    if(activeVideo&&document.pictureInPictureElement===activeVideo)void document.exitPictureInPicture().catch(()=>{});
  };
}
/** Warn only while a web call is live. A browser may suppress the prompt. */
export function guardCallTab(){
  if(typeof window==='undefined'||bridge()||desktop())return ()=>{};
  const warn=(event:BeforeUnloadEvent)=>{
    event.preventDefault();
    event.returnValue='Call in progress';
  };
  window.addEventListener('beforeunload',warn);
  return ()=>window.removeEventListener('beforeunload',warn);
}

/** Resume existing media after suspension. Never request devices or change mute settings. */
export function watchCallPlayback(elements:()=>Array<HTMLMediaElement|null>){
  const pending=new WeakSet<HTMLMediaElement>();
  const resume=()=>{
    for(const el of elements()){
      if(!el?.srcObject||!el.paused||pending.has(el))continue;
      pending.add(el);
      try{void el.play().catch(()=>{}).finally(()=>pending.delete(el));}
      catch{pending.delete(el);}
    }
  };
  const visible=()=>{if(document.visibilityState==='visible')resume();};
  const controller=new AbortController();
  const options={signal:controller.signal};
  for(const event of ['pageshow','focus','online','pointerdown','keydown'])
    window.addEventListener(event,resume,options);
  document.addEventListener('resume',resume,options);
  document.addEventListener('visibilitychange',visible,options);
  return ()=>controller.abort();
}
