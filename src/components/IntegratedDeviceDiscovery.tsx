import React,{useCallback,useEffect,useRef,useState} from 'react';
import {holdAppUpdate} from '../services/appUpdates';
import {useAppBackLayer} from '../hooks/useAppBackLayer';

export type DiscoveryContact={id:string;alias?:string};
export type DiscoveryAvailability={ready:boolean;locked:boolean;blocked:boolean};
export type DiscoveryState={ready:boolean;online:boolean;configured:boolean;ringing:boolean;active:boolean;busy:boolean};
export const EMPTY_DISCOVERY_STATE:DiscoveryState={ready:false,online:false,configured:false,ringing:false,active:false,busy:false};
const BRIDGE='paksap-device-ui-v1';
const validState=(value:unknown):value is DiscoveryState=>{
  if(!value||typeof value!=='object')return false;
  const v=value as Record<string,unknown>;
  return ['ready','online','configured','ringing','active','busy'].every(k=>typeof v[k]==='boolean');
};
export function discoveryLabel(state:DiscoveryState){
  if(state.active)return 'Direct call in progress';
  if(state.ringing)return 'Incoming device call';
  if(state.online)return 'Discovery online';
  if(!state.ready)return 'Starting on this device';
  return state.configured?'Discovery reconnecting or off':'Discovery setup available';
}

/** Same-origin, isolated standalone engine, kept mounted across account/guest
 * transitions. Only UI status and explicitly selected public device IDs cross this bridge,
 * never account credentials, private keys, SDP or session tokens. */
export function IntegratedDeviceDiscovery({open,setOpen,availability,state,setState,contact,onContactHandled}:{
 open:boolean;setOpen:(value:boolean)=>void;availability:DiscoveryAvailability;
 state:DiscoveryState;setState:(state:DiscoveryState)=>void;
 contact:DiscoveryContact|null;onContactHandled:()=>void;
}){
 const frame=useRef<HTMLIFrameElement|null>(null);
 const [loaded,setLoaded]=useState(false);
 const closeRef=useRef<HTMLButtonElement|null>(null);
 const allowed=!availability.locked&&(availability.ready||open);
 const sendAvailability=useCallback(()=>{
   frame.current?.contentWindow?.postMessage({protocol:BRIDGE,type:'availability',allowed,blocked:availability.blocked},window.location.origin);
 },[allowed,availability.blocked]);
 const close=useCallback(()=>{
   // Closing the view never ends an ongoing independent call or a media test.
   if(state.active||state.busy)return;
   setOpen(false);
 },[state.active,state.busy,setOpen]);
 useEffect(()=>{
  const listener=(event:MessageEvent)=>{
   if(event.origin!==window.location.origin||event.source!==frame.current?.contentWindow||!event.data||event.data.protocol!==BRIDGE)return;
   if(event.data.type==='state'&&validState(event.data.state)){
    setState({...event.data.state});setLoaded(true);
   }else if(event.data.type==='ready'){setLoaded(true);sendAvailability();}
   else if(event.data.type==='close')close();
   else if(event.data.type==='contact-selected')onContactHandled();
  };
  window.addEventListener('message',listener);return()=>window.removeEventListener('message',listener);
 },[sendAvailability,setState,close,onContactHandled]);
 useEffect(()=>{sendAvailability();},[sendAvailability,loaded]);
 useEffect(()=>{
   if(!open||!allowed||availability.blocked||!loaded||!state.ready||state.active||state.busy||state.ringing||!contact)return;
   frame.current?.contentWindow?.postMessage({protocol:BRIDGE,type:'select-contact',contact},window.location.origin);
 },[open,allowed,availability.blocked,loaded,state.ready,state.active,state.busy,state.ringing,contact]);
 useEffect(()=>{if(!open||availability.locked)onContactHandled();},[open,availability.locked,onContactHandled]);
 useEffect(()=>{if(open&&availability.locked)setOpen(false);},[open,availability.locked,setOpen]);
 useEffect(()=>{if(open)closeRef.current?.focus({preventScroll:true});},[open]);
 useEffect(()=>{if(state.active||state.busy||state.ringing)return holdAppUpdate();},[state.active,state.busy,state.ringing]);
 useAppBackLayer(open,180,()=>{close();return true;});
 const visible=open&&!availability.locked;
 return <>
   {!visible&&!availability.locked&&state.ringing&&!availability.blocked&&<aside id="paksap-device-incoming" role="status" className="fixed left-3 right-3 bottom-20 z-[150] max-w-sm mx-auto p-4 rounded-2xl border border-blue-400/50 bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-xl">
     <p className="font-semibold">Incoming direct device call</p><button type="button" onClick={()=>setOpen(true)} className="mt-2 min-h-11 w-full rounded-xl bg-[var(--ps-primary)] text-[var(--ps-on-primary)] font-semibold">Open device calls</button>
   </aside>}
   <section id="paksap-integrated-discovery" aria-label="Automatic device discovery" role={visible?'dialog':undefined} aria-modal={visible?true:undefined} aria-hidden={!visible} inert={!visible}
    data-discovery-state={state.online?'online':state.ready?'ready':'starting'} data-discovery-open={visible?'true':'false'}
    className={visible?'fixed inset-0 z-[180] flex flex-col bg-[var(--ps-canvas)] text-[var(--ps-text)]':'fixed left-0 top-0 w-px h-px opacity-0 pointer-events-none overflow-hidden'}
    style={!visible?{visibility:'hidden'}:undefined}>
     <header className="shrink-0 flex flex-wrap gap-2 items-center justify-between px-3 py-2 border-b border-[var(--ps-line)] bg-[var(--ps-surface)]">
       <div><h2 className="text-base font-semibold">Automatic device calling</h2><p id="paksap-device-discovery-status" className="text-xs text-[var(--ps-muted)]" role="status">{discoveryLabel(state)}</p></div>
       <button id="paksap-device-discovery-close" ref={closeRef} type="button" onClick={close} disabled={state.active||state.busy} className="min-h-11 px-3 rounded-xl border border-[var(--ps-line)] disabled:opacity-50">Back to Paksap</button>
     </header>
     {!loaded&&visible&&<p className="px-3 py-2 text-sm" role="status">Opening the local device calling engine… <a className="underline" href="/device-discovery.html" target="_blank" rel="noopener">Open standalone</a></p>}
     <iframe id="paksap-device-discovery-frame" ref={frame} title="Paksap automatic device-to-device calling" src="/device-discovery.html?embedded=1" allow="camera; microphone; clipboard-write" referrerPolicy="no-referrer" onLoad={()=>{sendAvailability();}} className="w-full flex-1 min-h-0 border-0" />
   </section>
 </>;
}
