import {STATUS_CATEGORIES,type StatusCategory} from '../services/reels';
import React,{useState,useRef,useEffect} from 'react';
import {MapPin,Download,File,Paperclip,Trash2,Users,Link2,Check,Clock,Lock} from './PaksapIcons';
import {MonogramAvatar} from './MonogramAvatar';
import type {StatusAudience,StatusViewPolicy} from '../services/socialProtocol';
import type {SocialFeatures} from '../hooks/useSocialFeatures';
import type {ContactEntry} from '../types/paksap';
import {distanceMeters,getCurrentFix,enableDeviceLocation,currentLocationText,type GeoFix,type StatusUpdate} from '../services/socialProtocol';
import {downloadEncryptedFile} from '../services/paksapFileTransfer';
import {nativeLocationState} from '../services/devicePermissions';
import {GoogleLocationMap} from './GoogleLocationMap';
import {statusLocalManifest} from '../services/statusFiles';
const formatBytes=(size:number)=>{const units=['B','KB','MB','GB','TB','PB'];const n=Math.min(units.length-1,Math.max(0,Math.floor(Math.log(Math.max(1,size))/Math.log(1024))));return (size/1024**n).toLocaleString(undefined,{maximumFractionDigits:n?2:0})+' '+units[n];};

function useLocationEnableFeedback(setMessage:(message:string)=>void){
  const pending=useRef(false);
  useEffect(()=>{
    const resume=()=>{if(!pending.current)return;const state=nativeLocationState();
      if(state==='ready'){pending.current=false;setMessage('Device location is enabled. You can now share your location.');}
    };
    window.addEventListener('paksap:device-location-resumed',resume);window.addEventListener('focus',resume);
    return()=>{window.removeEventListener('paksap:device-location-resumed',resume);window.removeEventListener('focus',resume);};
  },[setMessage]);
  return async()=>{pending.current=true;const message=await enableDeviceLocation();if(nativeLocationState()==='ready'||nativeLocationState()==='unknown')pending.current=false;setMessage(message);};
}
const age=(at:number)=>Math.max(0,Math.floor((Date.now()-at)/1000));
export function LocationCard({fix,title='Shared location',live=false,comparison}:{fix:GeoFix;title?:string;live?:boolean;comparison?:{fix:GeoFix;title:string}}){
  const [open,setOpen]=useState(false);
  return <div className="ps-location-card">
    <div className="ps-location-marker"><MapPin size={23}/></div>
    <div className="min-w-0 flex-1"><strong>{title}</strong><p className="text-xs text-[var(--ps-muted)]">{live?'Updated '+age(fix.at)+'s ago':new Date(fix.at).toLocaleString()} · ±{Math.round(fix.accuracy)} m</p><p className="text-xs font-mono">{fix.latitude.toFixed(5)}, {fix.longitude.toFixed(5)}</p>
      <button type="button" className="ps-map-link" aria-label={'View '+title+' in Google Maps'} onClick={event=>{event.stopPropagation();setOpen(true);}}><MapPin size={15}/> View on Google Maps</button>
    </div>
    {open&&<GoogleLocationMap fix={fix} title={title} live={live} comparison={comparison} onClose={()=>setOpen(false)}/>}
  </div>;
}
function RelativeMap({own,peer,name}:{own:GeoFix;peer:GeoFix;name:string}){
  const distance=distanceMeters(own,peer);
  return <div className="ps-relative-map"><div className="flex gap-2 items-center"><MapPin size={18}/><div><p className="font-semibold text-sm">{distance<1000?Math.round(distance)+' m':(distance/1000).toFixed(2)+' km'} apart</p><p className="text-xs text-[var(--ps-muted)]">You and {name} · straight-line distance. View either live position in Google Maps.</p></div></div></div>;
}
export function ContactLocationPanel({social,contact,sendCurrent,compact=false}:{social:SocialFeatures;contact:ContactEntry;sendCurrent?:(text:string)=>Promise<{ok:boolean;error?:string}>;compact?:boolean}){
  const peer=contact.contactUid,profile=social.remoteLocation(peer,'profile'),chat=social.remoteLocation(peer,'chat'),request=social.requests[peer],share=social.shares[peer];
  const [busy,setBusy]=useState(false),[status,setStatus]=useState('');
  const enableLocation=useLocationEnableFeedback(setStatus);
  const action=async(fn:()=>Promise<unknown>|unknown)=>{if(busy)return;setBusy(true);setStatus('');try{await fn();}catch(e){setStatus(e instanceof Error?e.message:'Could not complete location action.');}finally{setBusy(false);}};
  const canShare=social.canShare(peer);
  const refresh=useRef(social.refreshProfileLocation);refresh.current=social.refreshProfileLocation;
  useEffect(()=>{
    if(!canShare)return;
    const query=()=>{if(document.visibilityState==='visible')refresh.current(peer);};
    query();const timer=window.setInterval(query,12000);
    document.addEventListener('visibilitychange',query);window.addEventListener('online',query);window.addEventListener('focus',query);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',query);window.removeEventListener('online',query);window.removeEventListener('focus',query);};
  },[peer,canShare]);
  if(!canShare)return null;
  return <section className={'ps-social-card '+(compact?'ps-social-compact':'')} aria-label="Location sharing">
    <div className="ps-social-heading"><MapPin size={21}/><div><h3>Location</h3><p>Private, encrypted &amp; permission-based</p></div></div>
    {profile?<LocationCard key={peer+':profile'} fix={profile} title={contact.alias+"'s live profile location"} live/>:!compact&&<p className="text-sm text-[var(--ps-muted)]">No fresh live profile location. They may be offline, not sharing, or have location turned off.</p>}
    {chat&&<LocationCard key={peer+':chat'} fix={chat} title={contact.alias+"'s live chat location"} live comparison={share&&social.fix?{fix:social.fix,title:"Your live location"}:undefined}/>}
    {chat&&social.fix&&share&&<RelativeMap own={social.fix} peer={chat} name={contact.alias}/>}
    {request?.direction==='incoming'&&<div className="ps-social-request"><p className="text-sm font-semibold">{contact.alias} wants to share live locations with you.</p><p className="text-xs">Accept to share your position with each other for one hour while the app is active.</p><div className="flex flex-wrap gap-2"><button disabled={busy} className="ps-social-primary" onClick={()=>void action(()=>social.replyMutual(peer,true))}>Accept &amp; share</button><button disabled={busy} className="ps-social-secondary" onClick={()=>void action(()=>social.replyMutual(peer,false))}>Decline</button></div></div>}
    {request?.direction==='outgoing'&&<div className="ps-social-request flex flex-wrap items-center gap-2"><span className="text-sm flex-1">Waiting for consent · no location sent yet</span><button className="ps-social-secondary" onClick={()=>social.cancelMutual(peer)}>Cancel</button></div>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="ps-social-secondary" disabled={busy} onClick={()=>void action(enableLocation)}><MapPin size={16}/> Enable device location</button>
      <button type="button" className="ps-social-secondary" onClick={()=>{social.refreshProfileLocation(peer);setStatus('Refreshing shared location…');}}>Refresh live location</button>
      {sendCurrent&&<button disabled={busy} className="ps-social-secondary" onClick={()=>void action(async()=>{const f=await getCurrentFix();const result=await sendCurrent(currentLocationText(f));if(!result.ok)throw Error(result.error||'Location could not be saved in chat.');setStatus('Current location sent to the encrypted chat.');})}><MapPin size={16}/> Current location</button>}
      {share?<button className="ps-social-secondary" onClick={()=>social.stopChatSharing(peer)}>Stop live sharing</button>:<button disabled={busy} className="ps-social-primary" onClick={()=>void action(()=>social.startChatSharing(peer))}><MapPin size={16}/> Share live</button>}
      {!request&&!share&&<button disabled={busy} className="ps-social-secondary" onClick={()=>void action(()=>social.requestMutual(peer))}><Link2 size={16}/> Request mutual location</button>}
    </div>
    {share&&<p className="text-xs text-[var(--ps-accent)] font-semibold">Sharing · {Math.max(1,Math.ceil((share.until-social.now)/60000))} min remaining</p>}
    {(status||busy||(share&&social.locationIssue))&&<p role="status" className="text-xs text-[var(--ps-accent)]">{busy?'Waiting for the device…':(share&&social.locationIssue)||status}</p>}
    <p className="text-[11px] text-[var(--ps-muted)]">Live locations expire after 90 seconds without a fresh fix. Opening a map sends the shared coordinates to Google Maps.</p>
  </section>;
}

/** Composer-only attachment chooser. Opening this menu never requests or shares
 * coordinates; each sharing action requires an explicit button press. */
export function ChatAttachmentMenu({social,contact,onFile,onClose,onViewPeer,sendCurrent,onShared,extraOptions}:{social:SocialFeatures;contact:ContactEntry;onFile:()=>void;onClose:()=>void;onViewPeer:()=>void;sendCurrent:(text:string)=>Promise<{ok:boolean;error?:string}>;onShared:()=>void;extraOptions?:React.ReactNode}){
  const peer=contact.contactUid,canShare=social.canShare(peer),share=social.shares[peer],request=social.requests[peer];
  const [busy,setBusy]=useState(false),[status,setStatus]=useState('');
  const enableLocation=useLocationEnableFeedback(setStatus);
  const action=async(fn:()=>Promise<unknown>|unknown,close=true)=>{if(busy)return;setBusy(true);setStatus('');try{await fn();if(close)onShared();}catch(e){setStatus(e instanceof Error?e.message:'Could not complete location action.');}finally{setBusy(false);}};
  return <section role="dialog" aria-label="Attachment options" className="ps-chat-attachment-menu">
    <header className="flex items-center justify-between gap-2"><strong>Attach</strong><button type="button" className="ps-social-secondary" aria-label="Close attachment options" onClick={onClose}>Close</button></header>
    {canShare&&<>
      <button type="button" className="ps-attachment-option" disabled={busy} aria-label="Send current location" onClick={()=>void action(async()=>{const f=await getCurrentFix();const result=await sendCurrent(currentLocationText(f));if(!result.ok)throw Error(result.error||'Location could not be sent.');})}><MapPin size={19}/><span>Current location<small>Send a single location to this chat</small></span></button>
      {share?<button type="button" className="ps-attachment-option" onClick={()=>void action(()=>social.stopChatSharing(peer))}><MapPin size={19}/><span>Stop live sharing</span></button>:<button type="button" disabled={busy} className="ps-attachment-option" onClick={()=>void action(()=>social.startChatSharing(peer))}><MapPin size={19}/><span>Share live<small>Share with this contact for 1 hour</small></span></button>}
      {!share&&!request&&<button type="button" className="ps-attachment-option" disabled={busy} aria-label="Request mutual location" onClick={()=>void action(()=>social.requestMutual(peer))}><Link2 size={19}/><span>Request mutual location<small>Only shares when they accept</small></span></button>}
      <button type="button" className="ps-attachment-option" disabled={busy} aria-label="View their live location" onClick={()=>{social.refreshProfileLocation(peer);onViewPeer();}}><MapPin size={19}/><span>View their live location<small>Only if they are sharing with you</small></span></button>
      <button type="button" className="ps-attachment-option" disabled={busy} onClick={()=>void action(enableLocation,false)}><MapPin size={19}/><span>Enable device location</span></button>
    </>}
    {(busy||status)&&<p role="status" className="text-xs text-[var(--ps-accent)]">{busy?'Waiting for the device…':status}</p>}
    {canShare?<p className="text-[11px] text-[var(--ps-muted)]">Live locations expire without a fresh fix. Maps open only on request and share coordinates with Google Maps.</p>:<div className="ps-attachment-option" aria-label="Location unavailable"><MapPin size={19}/><span>Location<small>{social.ready?'Location sharing requires a confirmed contact.':'Location is loading. Please try again shortly.'}</small></span></div>}
    <button type="button" className="ps-attachment-option" onClick={onFile} disabled={busy}><Paperclip size={19}/><span>Documents &amp; media<small>Choose one or more files</small></span></button>
    {!busy&&extraOptions}
  </section>;
}

/** Transient encrypted location events belong at the end of the conversation,
 * not above it. Live coordinates are deliberately never written to chat history. */
export function ChatLocationMessages({social,contact,viewPeer,onHidePeer}:{social:SocialFeatures;contact:ContactEntry;viewPeer:boolean;onHidePeer:()=>void}){
  const peer=contact.contactUid,share=social.shares[peer],request=social.requests[peer],chat=social.remoteLocation(peer,'chat'),profile=social.remoteLocation(peer,'profile');
  const [busy,setBusy]=useState(false),[status,setStatus]=useState('');
  const refresh=useRef(social.refreshProfileLocation);refresh.current=social.refreshProfileLocation;
  const canShare=social.canShare(peer);
  useEffect(()=>{if(!canShare)return;const query=()=>{if(document.visibilityState==='visible')refresh.current(peer);};query();const timer=window.setInterval(query,12000);document.addEventListener('visibilitychange',query);window.addEventListener('online',query);return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',query);window.removeEventListener('online',query);};},[peer,canShare]);
  const reply=async(accept:boolean)=>{if(busy)return;setBusy(true);setStatus('');try{await social.replyMutual(peer,accept);}catch(e){setStatus(e instanceof Error?e.message:'Unable to respond.');}finally{setBusy(false);}};
  if(!canShare)return null;
  const live=chat||(viewPeer?profile:undefined);
  return <>
    {request?.direction==='incoming'&&<div className="flex justify-start"><div className="ps-chat-location-bubble" data-direction="incoming" aria-label="Incoming location request"><strong>{contact.alias} wants to share live locations with you.</strong><p>Accept to share both positions for one hour while the app is active.</p><div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className="ps-social-primary" onClick={()=>void reply(true)}>Accept &amp; share</button><button type="button" disabled={busy} className="ps-social-secondary" onClick={()=>void reply(false)}>Decline</button></div>{status&&<p role="status">{status}</p>}</div></div>}
    {request?.direction==='outgoing'&&<div className="flex justify-end"><div className="ps-chat-location-bubble" data-direction="outgoing"><strong>Mutual location request</strong><p>Waiting for consent · no location sent yet</p><button type="button" className="ps-social-secondary" onClick={()=>social.cancelMutual(peer)}>Cancel</button></div></div>}
    {share&&<div className="flex justify-end"><div className="ps-chat-location-bubble" data-direction="outgoing"><strong>Sharing your live location</strong><p>{Math.max(1,Math.ceil((share.until-social.now)/60000))} min remaining</p>{social.fix?<LocationCard fix={social.fix} title="Your live chat location" live/>:<p>{social.locationIssue||'Waiting for a fresh location…'}</p>}<button type="button" className="ps-social-secondary" onClick={()=>social.stopChatSharing(peer)}>Stop live sharing</button></div></div>}
    {live&&<div className="flex justify-start"><div className="ps-chat-location-bubble" data-direction="incoming"><LocationCard key={peer+(chat?':chat':':profile')} fix={live} title={contact.alias+(chat?"'s live chat location":"'s live profile location")} live comparison={chat&&share&&social.fix?{fix:social.fix,title:"Your live location"}:undefined}/>{chat&&social.fix&&share&&<RelativeMap own={social.fix} peer={chat} name={contact.alias}/>} {viewPeer&&!chat&&<button type="button" className="ps-social-secondary" onClick={onHidePeer}>Hide location</button>}</div></div>}
    {viewPeer&&!live&&<div className="flex justify-start"><div className="ps-chat-location-bubble" data-direction="incoming"><strong>No fresh live location</strong><p>This contact may be offline or not sharing with you.</p><div className="flex flex-wrap gap-2"><button type="button" className="ps-social-secondary" onClick={()=>social.refreshProfileLocation(peer)}>Refresh live location</button><button type="button" className="ps-social-secondary" onClick={onHidePeer}>Close</button></div></div></div>}
  </>;
}

export function LocationSettings({social,contactCount}:{social:SocialFeatures;contactCount:number}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const enableLocation=useLocationEnableFeedback(setError);
  return <section className="ps-social-card" aria-label="Live location privacy">
    <div className="ps-social-heading"><MapPin size={23}/><div><h2>Live location</h2><p>Control who can find you</p></div></div>
    <label className="ps-switch-row"><span><strong>Show live location to confirmed contacts</strong><small>Off by default. Shares only while this device is active and location permission is allowed. Contacts may save what they see. Opening a shared location sends its coordinates to Google Maps.</small></span><input type="checkbox" role="switch" checked={social.enabled} disabled={busy||!social.ready} onChange={async e=>{const next=e.target.checked;setBusy(true);setError('');try{await social.setProfileSharing(next);}catch(err){setError(err instanceof Error?err.message:'Could not update sharing.');}finally{setBusy(false);}}}/></label>
    <button type="button" className="ps-social-secondary" disabled={busy} onClick={async()=>{setBusy(true);setError('');try{await enableLocation();}catch(err){setError(err instanceof Error?err.message:'Unable to enable location.');}finally{setBusy(false);}}}><MapPin size={16}/> Enable device location</button>
    {social.enabled&&<><p className="ps-social-request text-sm">{social.fix?'Live location available':'Waiting for a fresh location fix'} · {contactCount} confirmed contacts</p>{social.fix&&<LocationCard fix={social.fix} title="Your live profile location" live/>}</>}
    {Object.entries(social.shares).map(([peer])=><button key={peer} className="ps-social-secondary" onClick={()=>social.stopChatSharing(peer)}>Stop individual live share</button>)}
    {(error||social.locationIssue||social.notice)&&<p role="status" className="text-sm text-[var(--ps-accent)]">{error||social.locationIssue||social.notice}</p>}
  </section>;
}
function saveStatus(status:StatusUpdate){
  const link=document.createElement('a');
  if(status.photo){link.href=status.photo;link.download='paksap-update-'+status.createdAt+'.jpg';}
  else{link.href=URL.createObjectURL(new Blob([status.text],{type:'text/plain'}));link.download='paksap-update-'+status.createdAt+'.txt';}
  link.click();if(!status.photo)setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
function StatusAttachment({social,status,peer,own}:{social:SocialFeatures;status:StatusUpdate;peer:string;own?:boolean}){
  const manifest=status.attachment!;
  const key=peer+':'+manifest.fileId,next=own?manifest.chunkCount:(social.fileProgress[key]||0),complete=next===manifest.chunkCount;
  const loaded=Math.min(manifest.size,next*manifest.chunkSize),percent=Math.floor(loaded/manifest.size*100);
  const [preview,setPreview]=useState(''),[previewRequested,setPreviewRequested]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const image=/^image\/(jpeg|png|gif|webp|avif)$/i.test(manifest.mimeType),video=/^video\/(mp4|webm|ogg|quicktime)$/i.test(manifest.mimeType),audio=/^audio\/(mpeg|mp4|ogg|wav|webm|aac)$/i.test(manifest.mimeType);
  // Small, safe media types can be played/viewed locally. Huge media stays in
  // encrypted chunks and is exported through the streaming download flow.
  useEffect(()=>{
    setPreview('');setNotice('');let stopped=false,url='';
    if(previewRequested&&complete&&manifest.size<=32*1024*1024&&(image||video||audio)&&!status.photo){
      void downloadEncryptedFile(statusLocalManifest(manifest,social.owner,peer)).then(blob=>{if(!blob||stopped)return;url=URL.createObjectURL(blob);setPreview(url);}).catch(()=>{if(!stopped){setPreviewRequested(false);setNotice("Preview unavailable. Save the original file instead.");}});
    }
    return()=>{stopped=true;if(url)URL.revokeObjectURL(url);};
  },[complete,manifest.fileId,social.owner,peer,previewRequested]);
  const save=async()=>{setBusy(true);setNotice('');try{
    const result=await social.downloadStatusFile(peer,status,p=>setNotice('Saving · '+p+'%'));
    setNotice(result.ok?'Download started.':result.error||'Could not save file.');
  }finally{setBusy(false);}};
  return <div className="ps-status-attachment">
    {preview&&image&&<img className="ps-status-photo" src={preview} alt={manifest.name}/>}
    {preview&&video&&<video className="ps-status-video" src={preview} controls playsInline preload="metadata"/>}
    {preview&&audio&&<audio className="w-full" src={preview} controls preload="metadata"/>}
    <div className="flex items-center gap-3 min-w-0"><div className="ps-status-file-icon"><File size={22}/></div><div className="min-w-0 flex-1"><p className="font-semibold break-all text-sm">{manifest.name}</p><p className="text-xs text-[var(--ps-muted)]">{formatBytes(manifest.size)} · {manifest.mimeType||'File'}</p></div></div>
    {!complete&&<><progress className="ps-status-progress" value={loaded} max={manifest.size} aria-label="Status file download progress"/><p className="text-xs text-[var(--ps-muted)]">{formatBytes(loaded)} of {formatBytes(manifest.size)} · {percent}% · {social.fileErrors[key]||'Receiving when both devices are online'}</p></>}
    <div className="flex flex-wrap items-center justify-between gap-2">{complete&&!status.photo&&!previewRequested&&manifest.size<=32*1024*1024&&(image||video||audio)&&<button type="button" className="ps-social-secondary" onClick={()=>setPreviewRequested(true)}>Preview</button>}<span className="text-xs text-[var(--ps-muted)]">{complete?'Original file saved privately in Paksap':'Private transfer · resumes automatically'}</span>{complete?<button className="ps-social-secondary" disabled={busy} onClick={()=>void save()}><Download size={16}/> {busy?'Saving…':'Save to device'}</button>:<button className="ps-social-secondary" onClick={()=>social.retryStatusFile(peer)}>Retry transfer</button>}</div>
    {notice&&<p role="status" className="text-xs text-[var(--ps-accent)]">{notice}</p>}
  </div>;
}
function StatusCard({name,status,own,onClear,photo,social,peer}:{name:string;status:StatusUpdate;own?:boolean;onClear?:()=>void;photo?:string;social:SocialFeatures;peer:string}){
  return <article className="ps-status-card"><header className="flex gap-3 items-center"><div className="ps-status-avatar">{photo?<img src={photo} alt=""/>:<MonogramAvatar name={name}/>}</div><div className="flex-1 min-w-0"><h3 className="font-bold truncate">{name}</h3><p className="text-xs text-[var(--ps-muted)]">{new Date(status.createdAt).toLocaleString()}</p></div>{own&&onClear&&<button type="button" className="ps-social-secondary" onClick={onClear} aria-label="Remove my update"><Trash2 size={18}/></button>}</header>
    {status.photo&&<img src={status.photo} alt={name+"'s status photo"} className="ps-status-photo"/>}
    {status.category&&<p className="text-xs font-semibold text-[var(--ps-accent)]">{status.category}</p>}
    {status.text&&<p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{status.text}</p>}
    {status.attachment?<StatusAttachment key={status.attachment.fileId} social={social} status={status} peer={peer} own={own}/>:<footer className="flex justify-between gap-2 flex-wrap items-center"><span className="text-xs text-[var(--ps-muted)]">Saved privately in Paksap</span><button className="ps-social-secondary" onClick={()=>saveStatus(status)}><Download size={16}/> Save to device</button></footer>}
  </article>;
}
const audienceText:Record<StatusAudience,string>={everyone:'Everyone',contacts:'My contacts',selected:'One person',nobody:'Nobody'};
export function StatusPrivacySettings({social}:{social:SocialFeatures}){
  const [choice,setChoice]=useState<StatusAudience>(social.statusPolicy.audience);
  const [selected,setSelected]=useState(social.statusPolicy.selectedUid||'');
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  useEffect(()=>{setChoice(social.statusPolicy.audience);setSelected(social.statusPolicy.selectedUid||'');},[social.statusPolicy.audience,social.statusPolicy.selectedUid]);
  const [pin,setPin]=useState(''),[confirmPin,setConfirmPin]=useState(''),[showPin,setShowPin]=useState(false);
  useEffect(()=>{setPin('');setConfirmPin('');setShowPin(false);},[social.owner,social.statusParentalLocked]);
  const submitLock=async()=>{
    setBusy(true);setNotice('');
    try{
      if(social.statusParentalLocked){await social.disableStatusParentalLock(pin);setNotice('Parental lock removed.');}
      else{if(pin!==confirmPin)throw Error('The PINs do not match.');await social.enableStatusParentalLock(pin);setNotice('Parental lock enabled.');}
      setShowPin(false);
    }catch(err){setNotice(err instanceof Error?err.message:'Could not update parental lock.');}
    finally{setPin('');setConfirmPin('');setBusy(false);}
  };
  const save=async(audience:StatusAudience,uid?:string)=>{setBusy(true);setNotice('');try{await social.setStatusPolicy({audience,...(audience==='selected'?{selectedUid:uid}:{})});setNotice('Audience saved.');}catch(e){setNotice(e instanceof Error?e.message:'Could not save privacy.');}finally{setBusy(false);}};
  return <section className="ps-social-card" aria-label="Updates privacy">
    <div className="ps-social-heading"><Users size={21}/><div><h3>Updates privacy</h3><p>Choose who can see your status and whose updates you want to see.</p></div></div>
    <label className="grid gap-1 text-sm font-semibold">Who can see my updates?<select aria-label="Status privacy" value={choice} disabled={busy||!social.ready} className="ps-status-input min-h-11" onChange={e=>{const next=e.target.value as StatusAudience;setChoice(next);if(next!=='selected')void save(next);else if(selected)void save(next,selected);}}><option value="everyone">Everyone</option><option value="contacts">My contacts</option><option value="selected">One person</option><option value="nobody">Nobody</option></select></label>
    <label className="grid gap-1 text-sm font-semibold">Whose updates do I want to see?<select aria-label="Updates viewing privacy" value={social.viewPolicy} disabled={busy||!social.ready||social.statusParentalLocked||showPin} className="ps-status-input min-h-11" onChange={async e=>{setBusy(true);setNotice('');try{await social.setStatusViewPolicy(e.currentTarget.value as StatusViewPolicy);setNotice('Viewing preference saved.');}catch(err){setNotice(err instanceof Error?err.message:'Could not save viewing preference.');}finally{setBusy(false);}}}><option value="everyone">Everyone</option><option value="contacts">My contacts only</option><option value="nobody">No one</option></select></label>
    <div className="grid gap-2">
      <button type="button" className="ps-social-secondary" disabled={busy||!social.ready||!social.statusParentalLocked&&social.viewPolicy==='everyone'} onClick={()=>{setShowPin(!showPin);setPin('');setConfirmPin('');setNotice('');}}><Lock size={18}/> {social.statusParentalLocked?'Unlock parental settings':'Enable parental lock'}</button>
      <p className="text-xs text-[var(--ps-muted)]">{social.statusParentalLocked?'Viewing preference is locked. Newly added contacts cannot appear in Updates until a parent unlocks and sets a new lock.':'Choose My contacts only or No one, then lock it with a PIN. Set the lock separately on each device; clearing app data can reset it.'}</p>
      {showPin&&<form className="grid gap-2" onSubmit={e=>{e.preventDefault();void submitLock();}}>
        <label className="grid gap-1 text-sm font-semibold">Parental PIN<input aria-label="Parental PIN" className="ps-status-input min-h-11" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={e=>setPin(e.target.value.replace(/[^0-9]/g,'').slice(0,12))} minLength={6} maxLength={12} required disabled={busy}/></label>
        {!social.statusParentalLocked&&<label className="grid gap-1 text-sm font-semibold">Confirm PIN<input aria-label="Confirm parental PIN" className="ps-status-input min-h-11" type="password" inputMode="numeric" autoComplete="off" value={confirmPin} onChange={e=>setConfirmPin(e.target.value.replace(/[^0-9]/g,'').slice(0,12))} required minLength={6} maxLength={12} disabled={busy}/></label>}
        <button type="submit" className="ps-social-secondary" disabled={busy||pin.length<6||!social.statusParentalLocked&&confirmPin.length<6}>{busy?'Please wait…':social.statusParentalLocked?'Unlock':'Lock viewing preference'}</button>
      </form>}
    </div>
    <p className="text-xs text-[var(--ps-muted)]">Your viewing preference does not change who can see your own updates. Authors’ privacy choices still apply.</p>
    {choice==='selected'&&<label className="grid gap-1 text-sm font-semibold">Allowed person<select aria-label="Select status viewer" className="ps-status-input min-h-11" value={selected} disabled={busy||!social.ready} onChange={e=>{setSelected(e.target.value);if(e.target.value)void save('selected',e.target.value);}}><option value="">Choose a contact</option>{social.statusContacts.map(c=><option key={c.contactUid} value={c.contactUid}>{c.alias}</option>)}</select></label>}
    <p className="text-xs text-[var(--ps-muted)]">{choice==='everyone'?'Any signed-in Paksap user can discover your update while your device is online.':choice==='contacts'?'Only people in your saved contacts can receive your update.':choice==='selected'?'Only the selected contact can receive your update.':'Your update remains private on your own device.'} Changes also apply to your current status. Copies already saved outside Paksap cannot be recalled.</p>
    {choice==='selected'&&!selected&&<p className="text-xs text-[var(--ps-muted)]">Choose a person to apply this policy. Current visibility: {audienceText[social.statusPolicy.audience]}.</p>}
    {notice&&<p role="status" className="text-xs text-[var(--ps-accent)]">{notice}</p>}
  </section>;
}
export function UpdatesView({social,contacts,name,photo,offlineNotice,promotionSection}:{social:SocialFeatures;contacts:ContactEntry[];name:string;photo:string;offlineNotice?:import('react').ReactNode;promotionSection?:import('react').ReactNode}){
  const [text,setText]=useState(''),[file,setFile]=useState<File>(),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const input=useRef<HTMLInputElement>(null);
  const [category,setCategory]=useState<StatusCategory>('General');
  const syncRef=useRef(social.sync);syncRef.current=social.sync;
  useEffect(()=>{if(!social.ready)return;syncRef.current();const timer=window.setInterval(()=>syncRef.current(),12000);return()=>clearInterval(timer);},[social.ready]);
  const run=async(fn:()=>Promise<unknown>)=>{setBusy(true);setNotice('');try{await fn();}catch(e){setNotice(e instanceof Error?e.message:'Unable to save update.');}finally{setBusy(false);}};
  return <main className="paksap-settings-scroll ps-updates-page flex-1 min-w-0"><div className="ps-updates-content">{offlineNotice}
    <header className="ps-updates-header"><div><div className="ps-social-heading"><div className="ps-updates-brand"><img src="/paksap-icon-192.png?v=3" alt=""/></div><div><h1>Updates</h1><p>Share moments with the people you choose.</p></div></div></div><button className="ps-social-secondary" onClick={()=>{social.sync();setNotice('Checking online accounts for updates.');}}>Refresh</button></header>
    {promotionSection}
    <section className="ps-social-card"><h2 className="font-bold text-lg">My update</h2><p className="text-sm text-[var(--ps-muted)]">Share text, full-resolution photos, videos, movies or any file type. Originals remain encrypted on your device. Allowed viewers receive them when connected.</p>
      <p className="text-xs font-semibold text-[var(--ps-accent)]">Visibility: {audienceText[social.statusPolicy.audience]}{social.statusPolicy.audience==='selected'?' · '+(social.statusContacts.find(c=>c.contactUid===social.statusPolicy.selectedUid)?.alias||'Selected contact'):''}</p>
      <form className="grid gap-3" onSubmit={e=>{e.preventDefault();void run(async()=>{await social.publishStatus(text,file,category);setText('');setFile(undefined);if(input.current)input.current.value='';});}}>
        <label className="grid gap-1 text-sm font-semibold">Update category<select className="ps-status-input" value={category} onChange={e=>setCategory(e.target.value as StatusCategory)}>{STATUS_CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></label>
        <textarea aria-label="Write your update" value={text} maxLength={1000} onChange={e=>setText(e.target.value)} rows={3} className="ps-status-input" placeholder="What would you like to share?"/>
        <input type="file" ref={input} className="hidden" aria-label="Choose status attachment" disabled={busy} onChange={e=>setFile(e.target.files?.[0])}/>
        <div className="flex flex-wrap items-center gap-2"><button type="button" className="ps-social-secondary" disabled={busy} onClick={()=>input.current?.click()}><Paperclip size={18}/> {file?file.name.slice(0,28):'Add file or media'}</button>{file&&<button type="button" className="ps-social-secondary" disabled={busy} onClick={()=>{setFile(undefined);if(input.current)input.current.value='';}}>Remove file</button>}<button type="submit" className="ps-social-primary ml-auto" disabled={busy||social.prepareProgress!==undefined||!social.ready||(!text.trim()&&!file)}>{busy?'Preparing…':'Publish update'}</button></div>
        {file&&<p className="text-xs text-[var(--ps-muted)] break-all">{file.name} · {formatBytes(file.size)}</p>}
        {social.prepareProgress!==undefined&&<><progress aria-label="Preparing encrypted update" className="ps-status-progress" value={social.prepareProgress} max={100}/><p role="status" className="text-xs text-[var(--ps-muted)]">Encrypting locally · {social.prepareProgress}%</p></>}
      </form>
      {(notice||social.notice)&&<p role="status" className="text-xs text-[var(--ps-accent)]">{notice||social.notice}</p>}
    </section>
    {social.ownStatus&&(social.ownStatus.text||social.ownStatus.photo||social.ownStatus.attachment)&&<StatusCard social={social} peer={social.owner} name={name+' · You'} photo={photo} status={social.ownStatus} own onClear={()=>{if(confirm('Remove your update? Reachable viewers will receive the removal; downloaded copies cannot be recalled.'))void run(social.clearStatus);}}/>}
    <StatusPrivacySettings social={social}/>
    <h2 className="font-bold text-xl">Recent updates</h2>
    {social.statuses.length?social.statuses.sort((a,b)=>b[1].createdAt-a[1].createdAt).map(([peer,status])=>{const c=contacts.find(x=>x.contactUid===peer);return <StatusCard key={peer} social={social} peer={peer} name={c?.alias||social.statusNames[peer]||'Paksap user'} status={status}/>;}):<div className="ps-social-card ps-empty-updates"><Users size={32}/><h3 className="font-semibold">{social.viewPolicy==='nobody'?'Updates are hidden':'No updates yet'}</h3><p className="text-sm text-[var(--ps-muted)]">{social.viewPolicy==='nobody'?social.statusParentalLocked?'A parent must unlock the viewing preference to see updates from others.':'Change your viewing preference to see updates from others.':'Updates shared with you will appear here when connected and remain available offline.'}</p></div>}
    {social.hasMorePublic&&<button type="button" className="ps-social-secondary" onClick={social.loadMorePublic}>Load more public updates</button>}
  </div></main>;
}
