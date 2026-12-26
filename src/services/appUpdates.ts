import {apiFetch} from './mobileTransport';
/** Only public application assets are updated. Device records are not part of this flow. */
let guard:(manualDomainSwitch?:boolean)=>boolean=()=>false;
let holds=0,lastTransferActivity=0;
export const OFFICIAL_ORIGIN='https://paksap.com';
const AUTO_KEY='paksap-auto-web-updates-v1';
export function isInstalledApp():boolean {
  return /PAKSAP(Android|Desktop|iOS|Mac)\//.test(navigator.userAgent)||
    window.matchMedia('(display-mode: standalone)').matches||
    (navigator as Navigator&{standalone?:boolean}).standalone===true;
}
const releaseId=/^[a-f0-9]{24}$/;
const CONTROLLER_RETRY_MS=5000;
const CHECK_INTERVAL=15*60_000;
const RETRY_INTERVAL=60_000;
// Only the public 24-byte release ID is polled. The browser can still discover
// a replacement worker independently during a normal navigation.
async function siteRelease():Promise<string|null>{
  try{
    const response=await fetch('/shell-version.txt',{cache:'no-cache',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!response.ok)return null;
    const id=(await response.text()).trim();
    return releaseId.test(id)?id:null;
  }catch{return null;}
}
let stagedRelease:string|null=null;
let requestCheck:(()=>Promise<boolean>)|undefined;
const listeners=new Set<()=>void>();
export function subscribeWebUpdate(listener:()=>void):()=>void {
  listeners.add(listener);return ()=>{listeners.delete(listener);};
}
const notify=()=>{for(const listener of listeners)listener();};
export function hasPendingWebUpdate():boolean{return stagedRelease!==null;}
export function webUpdatesEnabled():boolean {
  try{return !isInstalledApp()||localStorage.getItem(AUTO_KEY)!=='off';}catch{return true;}
}
export function setWebUpdatesEnabled(enabled:boolean):boolean {
  if(!isInstalledApp())return false;
  try{localStorage.setItem(AUTO_KEY,enabled?'on':'off');notify();return true;}catch{return false;}
}
export function checkForWebUpdate():Promise<boolean>{return requestCheck?.()??Promise.resolve(false);}
function setStaged(release:string|null){
  if(stagedRelease!==release){stagedRelease=release;notify();}
}
export function differentShell(loaded:string,active:unknown):string|null {
  return releaseId.test(loaded)&&typeof active==='string'&&releaseId.test(active)&&active!==loaded?active:null;
}
function controllerRelease(worker:ServiceWorker):Promise<unknown>{
  return new Promise(resolve=>{
    const channel=new MessageChannel();
    const settle=(value:unknown)=>{clearTimeout(timeout);channel.port1.close();channel.port2.close();resolve(value);};
    const timeout=setTimeout(()=>settle(null),1500);
    channel.port1.onmessage=event=>settle(event.data);
    try{worker.postMessage({type:'paksap:shell-release'},[channel.port2]);}catch{settle(null);}
  });
}

export function noteIncomingTransfer():void {lastTransferActivity=Date.now();}

export function setAppUpdateGuard(next:(manualDomainSwitch?:boolean)=>boolean):()=>void {
  guard=next;
  return ()=>{if(guard===next)guard=()=>false;};
}
export function holdAppUpdate():()=>void {
  holds++;
  let done=false;
  return ()=>{if(!done){done=true;holds--;}};
}
export function updateSafe(manualDomainSwitch=false):boolean {
  if(holds||Date.now()-lastTransferActivity<15000||!guard(manualDomainSwitch))return false;
  if(document.querySelector('.paksap-call-overlay,.paksap-call-mini,[data-group-call-active="true"],[aria-modal="true"]'))return false;
  const field=document.activeElement;
  if(field instanceof HTMLTextAreaElement||field instanceof HTMLInputElement||field instanceof HTMLElement&&field.isContentEditable)return false;
  // Login forms may contain an unsaved credential even when no field is focused.
  return !Array.from(document.querySelectorAll<HTMLInputElement>('input[type="password"]')).some(input=>!!input.value);
}
export function releaseReloadReady(online:boolean,visible:boolean,idleFor:number,safe:boolean):boolean {
  return online&&visible&&safe&&idleFor>=5000;
}

export function installAutomaticWebUpdates(
  registration:ServiceWorkerRegistration,
  loaded=document.querySelector<HTMLMetaElement>('meta[name="paksap-shell-release"]')?.content??'',
):()=>void {
  const workers=navigator.serviceWorker;
  let stopped=false,reloading=false,nextCheck=0,idleSince=Date.now();
  let checking:Promise<boolean>|undefined, revision=0;
  let observed:ServiceWorker|null=null, verified:ServiceWorker|null=null, probing:ServiceWorker|null=null;
  let lastProbe=-Infinity;
  const changed=async()=>{
    if(stopped||!releaseId.test(loaded))return;
    const controller=workers.controller;
    if(controller!==observed){
      ++revision;observed=controller;verified=null;probing=null;lastProbe=-Infinity;
      setStaged(null);
    }
    if(!controller||verified===controller||probing===controller||Date.now()-lastProbe<CONTROLLER_RETRY_MS)return;
    const serial=++revision;
    probing=controller;lastProbe=Date.now();
    const version=await controllerRelease(controller);
    if(!stopped&&serial===revision&&workers.controller===controller){
      probing=null;
      // A worker may be starting up or temporarily suspended. An unanswered
      // probe is not evidence that the loaded document is up to date.
      if(typeof version!=='string'||!releaseId.test(version))return;
      verified=controller;
      setStaged(differentShell(loaded,version));
      idleSince=Date.now();
    }
  };
  const check=(manual=false):Promise<boolean>=>{
    if(stopped||!navigator.onLine||(!manual&&(!webUpdatesEnabled()||document.visibilityState!=='visible')))return Promise.resolve(false);
    if(checking)return checking;
    if(!manual&&Date.now()<nextCheck)return Promise.resolve(false);
    nextCheck=Date.now()+RETRY_INTERVAL;
    checking=(async()=>{
      if(!manual){
        const id=await siteRelease();
        if(!id||stopped||!webUpdatesEnabled()||!navigator.onLine)return false;
        if(id===loaded||id===stagedRelease){
          nextCheck=Date.now()+CHECK_INTERVAL;
          return true;
        }
      }
      try{
        await registration.update();
        // Installation may still be downloading. If it fails, retry instead
        // of recording the advertised version as already installed.
        return true;
      }catch{return false;}
    })().finally(()=>{checking=undefined;});
    return checking;
  };
  const manual=()=>check(true);
  const wake=(event:Event)=>{
    if(event.type==='online')nextCheck=0;
    idleSince=Date.now();void changed();void check();
  };
  const activity=()=>{idleSince=Date.now();};
  const tick=()=>{
    void changed();
    void check();
    const safe=webUpdatesEnabled()&&!!stagedRelease&&!reloading&&updateSafe();
    if(!safe||!navigator.onLine||document.visibilityState!=='visible'){activity();return;}
    if(!releaseReloadReady(true,true,Date.now()-idleSince,safe))return;
    reloading=true;
    try{location.reload();}catch{reloading=false;activity();}
  };
  requestCheck=manual;
  const match=()=>void changed();
  workers.addEventListener('controllerchange',match);
  const wakeEvents=['online','pageshow','focus','storage'] as const;
  for(const name of wakeEvents)window.addEventListener(name,wake);
  const activityEvents=['pointerdown','keydown','input'] as const;
  for(const name of activityEvents)document.addEventListener(name,activity,true);
  document.addEventListener('visibilitychange',wake);
  const timer=window.setInterval(tick,1000);
  match();void check();
  return ()=>{
    stopped=true;clearInterval(timer);workers.removeEventListener('controllerchange',match);
    for(const name of wakeEvents)window.removeEventListener(name,wake);
    for(const name of activityEvents)document.removeEventListener(name,activity,true);
    document.removeEventListener('visibilitychange',wake);
    if(requestCheck===manual){requestCheck=undefined;setStaged(null);}
  };
}

export function nativeReleaseCode(userAgent:string):number|null {
  const value=userAgent.match(/\bPAKSAPNative\/(\d+)\b/)?.[1];
  const code=Number(value);
  return Number.isSafeInteger(code)&&code>0?code:null;
}
export function usesBundledShellOnly(userAgent:string,origin:string):boolean {
  return /PAKSAPiOS\//.test(userAgent)||(/PAKSAPAndroid\//.test(userAgent)&&(origin!==OFFICIAL_ORIGIN||nativePackageName(userAgent)!=='com.paksap.mobile'));
}
type AndroidPackage='com.paksap.app'|'com.paksap.messenger'|'com.paksap.mobile';
export function nativePackageName(userAgent:string):AndroidPackage {
  if(/\bPAKSAPNativePackage\/com\.paksap\.mobile(?:\s|$)/.test(userAgent))return 'com.paksap.mobile';
  return /\bPAKSAPNativePackage\/com\.paksap\.app(?:\s|$)/.test(userAgent)?'com.paksap.app':'com.paksap.messenger';
}
export function availableNativeUpdate(installed:number|null,release:unknown,packageName:AndroidPackage='com.paksap.messenger'):number|null {
  if(installed===null||!release||typeof release!=='object')return null;
  const r=release as Record<string,unknown>;
  return r.packageName===packageName&&Number.isSafeInteger(r.versionCode)&&Number(r.versionCode)>installed&&Number(r.versionCode)<=2100000000&&typeof r.sha256==='string'&&/^[a-f0-9]{64}$/.test(r.sha256)?Number(r.versionCode):null;
}

export function iosReleaseCode(userAgent:string):number|null {
  const code=Number(userAgent.match(/\bPAKSAPiOSBuild\/(\d+)\b/)?.[1]);
  return Number.isSafeInteger(code)&&code>0?code:null;
}
export function availableIosUpdate(installed:number|null,release:unknown):number|null {
  if(installed===null||!release||typeof release!=='object')return null;
  const r=release as Record<string,unknown>;
  if(r.packageName!=='com.paksap.app'||!Number.isSafeInteger(r.versionCode)||Number(r.versionCode)<=installed||Number(r.versionCode)>2100000000||typeof r.storeUrl!=='string')return null;
  try{const u=new URL(r.storeUrl);return u.origin==='https://apps.apple.com'&&!u.username&&!u.password&&!u.hash&&!u.search&&/^\/(?:[a-z]{2}\/)?app\/(?:[a-zA-Z0-9-]+\/)?id[0-9]+$/.test(u.pathname)?Number(r.versionCode):null;}catch{return null;}
}
export function desktopReleaseCode(userAgent:string):number|null {
  const code=Number(userAgent.match(/\bPAKSAPDesktop\/(\d+)\b/)?.[1]);
  return Number.isSafeInteger(code)&&code>0?code:null;
}
export function availableDesktopUpdate(installed:number|null,release:unknown):number|null {
  if(installed===null||!release||typeof release!=='object')return null;
  const r=release as Record<string,unknown>;
  return r.packageName==='com.paksap.desktop'&&Number.isSafeInteger(r.versionCode)&&Number(r.versionCode)>installed&&Number(r.versionCode)<=2100000000&&typeof r.sha256==='string'&&/^[a-f0-9]{64}$/.test(r.sha256)?Number(r.versionCode):null;
}
// Transient failures, stale responses, and rolling deploys cannot retract an
// already validated offer. Only the installed version can satisfy it.
export function retainAvailableUpdate(previous:number|null,next:number|null,installed:number):number|null {
  return Math.max(previous??0,next??0)>installed?Math.max(previous??0,next??0):null;
}

// A native package check is informational unless the user starts the
// platform's installation flow. Never ask an existing app to uninstall.
let nativeOffer:number|null=null;
let requestNativeCheck:(()=>Promise<boolean>)|undefined;
export const nativeUpdateOffer=()=>nativeOffer;
export function checkForNativeUpdate():Promise<boolean>{return requestNativeCheck?.()??Promise.resolve(false);}
export function installNativeReleaseChecks():void {
  const userAgent=navigator.userAgent;
  const android=/PAKSAPAndroid\//.test(userAgent),desktop=/PAKSAPDesktop\//.test(userAgent),ios=/PAKSAPiOS\//.test(userAgent);
  if(!android&&!desktop&&!ios)return;
  const installed=android?nativeReleaseCode(userAgent):ios?iosReleaseCode(userAgent):desktopReleaseCode(userAgent);
  if(installed===null)return;
  let last=-Infinity, inflight:Promise<boolean>|undefined;
  const check=(manual=false)=>{
    if(!navigator.onLine||(!manual&&document.visibilityState!=='visible'))return Promise.resolve(false);
    if(inflight)return inflight;
    if(!manual&&Date.now()-last<CHECK_INTERVAL)return Promise.resolve(false);
    last=Date.now();
    inflight=(async()=>{
      let offer:number|null=null, ok=false;
      try{
        const platform=android?(nativePackageName(userAgent)==='com.paksap.mobile'?'mobile':'android'):ios?'ios':'windows';
        const response=await apiFetch('/api/downloads/'+platform+'-release',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(10000)});
        if(response.ok){
          const release=await response.json();
          offer=android?availableNativeUpdate(installed,release,nativePackageName(userAgent)):ios?availableIosUpdate(installed,release):availableDesktopUpdate(installed,release);
          ok=true;
        }
      }catch{/* The installed application and its data remain in place. */}
      const retained=retainAvailableUpdate(nativeOffer,offer,installed);
      if(nativeOffer!==retained){nativeOffer=retained;notify();}
      return ok;
    })().finally(()=>{inflight=undefined;});
    return inflight;
  };
  requestNativeCheck=()=>check(true);
  const wake=()=>void check();
  window.addEventListener('online',()=>{last=-Infinity;wake();});
  window.addEventListener('focus',wake);
  document.addEventListener('visibilitychange',wake);
  window.setInterval(wake,60000);
  wake();
}

