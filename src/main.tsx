import {lazy,Suspense} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {PermissionBoundary} from './components/StartupPermissions';
import './index.css';
import './theme.css';
import './comfort.css';
import {initReadingComfort} from './components/ComfortControls';
initReadingComfort();
import {installAutomaticWebUpdates,installNativeReleaseChecks,updateSafe,usesBundledShellOnly} from './services/appUpdates';

// Recover once when a deployment replaces a lazy-loaded versioned chunk.
// Do not clear caches containing local records or enter a reload loop.
window.addEventListener('vite:preloadError',event=>{
  if(!navigator.onLine||!updateSafe())return;
  try{const last=Number(sessionStorage.getItem('paksap-chunk-reload')||0);if(Date.now()-last>120000){sessionStorage.setItem('paksap-chunk-reload',String(Date.now()));event.preventDefault();location.reload();}}catch{/* ErrorBoundary retains its manual reload control. */}
});

const welcome=location.pathname==='/welcome'||location.pathname==='/welcome/';
const Welcome=lazy(()=>import('./components/PublicLanding').then(m=>({default:m.Welcome})));
createRoot(document.getElementById('root')!).render(welcome
  ? <Suspense fallback={<main className="min-h-dvh bg-white" aria-busy="true"/>}><Welcome/></Suspense>
  : <PermissionBoundary><App /></PermissionBoundary>
);

if(import.meta.env.PROD)installNativeReleaseChecks();

// The release worker saves only public build files, including all lazy chunks.
// The new Android client boots from signed assets, then uses the release
// worker on the official origin. Keep older packages and recovery origins isolated.
const bundledOnly=usesBundledShellOnly(navigator.userAgent,location.origin);
if (bundledOnly&&'serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then(registrations=>Promise.all(registrations.map(r=>r.unregister()))).catch(()=>{});
}
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext && !bundledOnly) {
  navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).then(registration=>installAutomaticWebUpdates(registration)).catch(()=>undefined);
  // Request durable browser storage where supported; users and browsers can
  // still explicitly remove local storage.
  if(!welcome)void navigator.storage?.persist?.().catch(()=>false);
}
