import {useState,useSyncExternalStore} from 'react';
import {usesBundledShellOnly,checkForNativeUpdate,checkForWebUpdate,hasPendingWebUpdate,isInstalledApp,nativeUpdateOffer,setWebUpdatesEnabled,subscribeWebUpdate,webUpdatesEnabled} from '../services/appUpdates';

export function DeviceUpdates(){
  const automatic=useSyncExternalStore(subscribeWebUpdate,webUpdatesEnabled);
  const staged=useSyncExternalStore(subscribeWebUpdate,hasPendingWebUpdate);
  const [checking,setChecking]=useState(false);
  const [status,setStatus]=useState('');
  const nativeOffer=useSyncExternalStore(subscribeWebUpdate,nativeUpdateOffer);
  if(!isInstalledApp())return null;
  const nativeAndroid=/PAKSAPAndroid\//.test(navigator.userAgent);
  const nativeIos=/PAKSAPiOS\//.test(navigator.userAgent);
  const nativeDesktop=/PAKSAPDesktop\//.test(navigator.userAgent);
  const supported=!usesBundledShellOnly(navigator.userAgent,location.origin)&&window.isSecureContext&&'serviceWorker' in navigator;
  const native=nativeAndroid||nativeDesktop||nativeIos;
  const nativeControl=native&&<div className="space-y-2">
    <p className="text-sm text-[var(--ps-muted)]">
      {nativeAndroid?'Android package updates require Android’s installer. Update the same signed package without uninstalling.':nativeIos?'iPhone and iPad updates use the App Store for signed builds.':'Windows package updates are separate from the app content. Keep your existing app profile.'} Keep a verified encrypted backup.
    </p>
    <button type="button" className="rounded-lg border border-[var(--ps-line)] px-3 py-2 text-sm" disabled={checking} onClick={async()=>{
      setChecking(true);
      try{setStatus(await checkForNativeUpdate()?'Package check complete.':'A package update could not be confirmed.');}
      finally{setChecking(false);}
    }}>{checking?'Checking…':'Check for an app package update'}</button>
    {nativeOffer!==null&&<p role="status" className="text-sm">New package build {nativeOffer}. <a className="underline" href={(nativeIos?'https://paksap.com':'')+'/downloads.html#'+(nativeAndroid?'android':nativeIos?'ios':'windows')} target={nativeIos?'_blank':undefined} rel={nativeIos?'noopener':undefined}>Open in-place update instructions</a></p>}
  </div>;
  if(native&&!supported)return <div aria-label="Updates on this device" className="space-y-2 border-t border-[var(--ps-line)] pt-3">
    {nativeControl}<p role="status" className="text-xs text-[var(--ps-muted)]">{status}</p>
  </div>;
  if(!supported)return null;
  return <div className="space-y-2 border-t border-[var(--ps-line)] pt-3" aria-label="Updates on this device">
    {nativeControl}
    <label className="flex items-center gap-2 text-sm font-semibold">
      <input type="checkbox" checked={automatic} onChange={event=>{
        if(!setWebUpdatesEnabled(event.target.checked))setStatus('This browser could not save your update preference.');
        else setStatus('');
      }}/>
      Automatically apply web updates
    </label>
    <p className="text-xs text-[var(--ps-muted)]">This device downloads and verifies app files. Updates never clear local data. An open workspace refreshes only when it is safe; calls and unsaved work can finish first.</p>
    <button type="button" className="rounded-lg border border-[var(--ps-line)] px-3 py-2 text-sm" disabled={checking} onClick={async()=>{
      setChecking(true);
      try{
        const ok=await checkForWebUpdate();
        setStatus(ok?'Check requested. Any new release will be verified on this device.':navigator.onLine?'The update check could not run yet. Try again shortly.':'Connect to the internet to check for updates.');
      }finally{setChecking(false);}
    }}>{checking?'Checking…':'Check for updates on this device'}</button>
    <p role="status" className="text-xs text-[var(--ps-muted)]">
      {staged?(automatic?'Update verified. PAKSAP will apply it when it is safe after you leave Settings, or when you reopen the app.':'Update verified. Reopen PAKSAP when you are ready to use it.'):status}
    </p>
  </div>;
}
