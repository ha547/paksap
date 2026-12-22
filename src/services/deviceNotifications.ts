import {setInboxOwner} from './backgroundInbox';
// Device permission is requested only on a real user gesture. Generic alerts
// never contain private message text, sender names, file data or account keys.
type NativeAlerts={startReceiver?:(uid:string,ticket:string)=>boolean;stopReceiver?:()=>void;receiverStatus?:()=>string;requestPermission:()=>void;post:(kind:string)=>void;clearCall:()=>void;permission:()=>string};
function native():NativeAlerts|undefined{return typeof window==='undefined'?undefined:(window as unknown as {PaksapAlerts?:NativeAlerts}).PaksapAlerts;}
const PREF='paksap-device-notifications';
export function deviceNotificationsEnabled(){try{return localStorage.getItem(PREF)!=='0';}catch{return true;}}
function backgroundOptIn(){
  // Older Android devices grant notification permission at install time.
  // An ongoing receiver or tray process still requires an explicit choice.
  if(!native()&&!desktop())return deviceNotificationsEnabled();
  try{return localStorage.getItem(PREF)==='1';}catch{return false;}
}
export function notificationPermission():string{
  return native()?.permission()??(typeof Notification==='undefined'?'unavailable':Notification.permission);
}
export function notificationPermissionLabel():'Granted'|'Not granted'|'Ask when needed'|'Unavailable'|'Managed by device'{
  if(!deviceNotificationsEnabled())return 'Managed by device';
  const p=notificationPermission();
  if(p==='granted'&&!backgroundOptIn())return 'Ask when needed';
  return p==='granted'?'Granted':p==='unavailable'?'Unavailable':p==='denied'||p==='not granted'?'Not granted':'Ask when needed';
}
export async function requestDeviceNotifications():Promise<string>{
  try{localStorage.setItem(PREF,'1');}catch{}
  if(native()){
    if(notificationPermission()!=='granted'){
      native()!.requestPermission();
      return 'Allow notifications, then keep Paksap connected using the ongoing notification.';
    }
    return registerReceiver();
  }
  if(typeof Notification==='undefined')return 'Notifications are unavailable in this browser. In-app alerts still work.';
  try{
    const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();
    if(permission!=='granted')return 'Notifications were not allowed. You can change this in browser settings.';
    try{return await registerReceiver();}
    catch{return 'Local alerts enabled. Closed-app alerts require a supported browser or installed web app.';}
  }catch{return 'Unable to request notification permission.';}
}
export async function notifyDevice(kind:'message'|'call'):Promise<void>{
  if(!deviceNotificationsEnabled())return;
  try{
    const bridge=native();
    if(bridge){bridge.post(kind);return;}
    if(typeof Notification==='undefined'||Notification.permission!=='granted'||document.visibilityState==='visible')return;
    if(desktop()?.alert){desktop()?.alert(kind);return;}
    const options:NotificationOptions={body:kind==='call'?'Incoming encrypted call. Open PAKSAP to answer.':'You have a new encrypted message.',icon:'/paksap-icon-192.png',tag:kind==='call'?'paksap-incoming-call':'paksap-messages'};
    const registration=await navigator.serviceWorker?.getRegistration();
    if(registration?.active){await registration.showNotification('PAKSAP',options);}
    else {const notification=new Notification('PAKSAP',options);notification.onclick=()=>{window.focus();notification.close();};if(kind==='call')setTimeout(()=>notification.close(),30000);}
  }catch{/* In-app alerts are still available. */}
}
export async function clearCallNotification(){
  try{native()?.clearCall();const registration=await navigator.serviceWorker?.getRegistration();const alerts=await registration?.getNotifications({tag:'paksap-incoming-call'});alerts?.forEach(n=>n.close());}catch{}
}
type Route={uid:string;key:string;android:boolean;send:(message:unknown)=>void};
let background:Route|undefined;
let pending:{resolve:(value:boolean)=>void;timer:number}|undefined;
let muted:string[]=[];
let subscribing:{route:Route;action:Promise<string>}|undefined;
let status='';
function desktop(){
  if(typeof window==='undefined')return;
  return (window as Window & {PaksapTray?:{enable:(value:boolean)=>void;alert:(kind:string)=>void}}).PaksapTray;
}
function report(message:string){
  status=message;
  window.dispatchEvent(new Event('paksap:delivery-status'));
  return message;
}
export function deliveryStatus(){
  if(!deviceNotificationsEnabled())return 'Background delivery paused';
  const state=native()?.receiverStatus?.();
  if(state==='connected')return 'Receiving encrypted texts in the background';
  if(state==='reconnecting')return 'Reconnecting for background delivery…';
  if(state==='stopped'&&backgroundOptIn())return 'Receiver stopped. Select Enable to reconnect.';
  return status||'Enable notifications to receive messages while away.';
}
export function updateNotificationMutes(ids:string[]){
  muted=ids.slice(0,5000);
  if(background&&deviceNotificationsEnabled())background.send({type:'push:preferences',muted});
}
export function backgroundPushStatus(enabled:boolean,ticket?:unknown){
  if(!pending)return;
  if(native()){
    enabled=!!(enabled&&background&&deviceNotificationsEnabled()&&typeof ticket==='string'&&
      /^[\w-]{43}$/.test(ticket)&&native()?.startReceiver?.(background.uid,ticket));
  }
  clearTimeout(pending.timer);
  pending.resolve(enabled);
  pending=undefined;
}
export function configureBackgroundCalls(uid:string,key:unknown,send:Route['send'],android=false){
  backgroundPushStatus(false);
  background=typeof key==='string'&&key.length===87?{uid,key,send,android}:undefined;
  if(!background){report('Background delivery is unavailable on this connection.');return;}
  if(backgroundOptIn()&&notificationPermission()==='granted'){
    void registerReceiver().catch(()=>report('Local alerts only. Retry Enable to connect background delivery.'));
  }else{
    background.send({type:'push:unsubscribe'});
    native()?.stopReceiver?.();
    desktop()?.enable(false);
    report(typeof Notification==='undefined'&&!native()?'On iPhone or iPad, add Paksap to the Home Screen and allow notifications there.':'Allow notifications on this device to receive messages while away.');
  }
}
if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
  window.addEventListener('paksap:notification-permission',()=>{
    if(native()&&background&&backgroundOptIn()&&notificationPermission()==='granted')void registerReceiver().catch(()=>{});
  });
  window.addEventListener('focus',()=>{
    if(native()?.receiverStatus?.()==='stopped'&&background&&backgroundOptIn()&&notificationPermission()==='granted')void registerReceiver().catch(()=>{});
  });
}
async function registerReceiver():Promise<string>{
  const current=background;
  if(!current)return 'Alerts allowed. Finish signing in or continue as a guest to connect this device.';
  if(!deviceNotificationsEnabled())return 'Notifications are paused on this device.';
  if(desktop()){
    desktop()!.enable(true);
    return report('Close to the system tray to keep receiving messages. Choose Quit to stop.');
  }
  if(subscribing?.route===current)return subscribing.action;
  const action=(async()=>{
    let registration:unknown;
    if(native()){
      if(document.visibilityState==='hidden')return report('Open Paksap to reconnect background delivery.');
      if(!current.android||!native()?.startReceiver)return report('Update the Android app to enable background delivery.');
      registration={type:'push:android'};
    }else{
      if(!('serviceWorker' in navigator)||!('PushManager' in window))return report('Local alerts only. On iPhone or iPad, add Paksap to the Home Screen and open it there.');
      const reg=await navigator.serviceWorker.getRegistration()||await navigator.serviceWorker.register('/sw.js');
      const ready=await Promise.race([navigator.serviceWorker.ready,new Promise<null>(resolve=>setTimeout(()=>resolve(null),8000))]);
      if(!ready)return report('Local alerts only. Retry Enable after the app finishes installing.');
      const key=Uint8Array.from(atob(current.key.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));
      let sub=await reg.pushManager.getSubscription();
      if(background!==current||!deviceNotificationsEnabled())return 'Connection changed.';
      // A counter-only server may have restarted with a new signing key.
      const old=sub?.options?.applicationServerKey;
      if(sub&&old&&(old.byteLength!==key.length||new Uint8Array(old).some((b,i)=>b!==key[i]))){
        await sub.unsubscribe();sub=null;
      }
      sub??=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      if(background!==current||!deviceNotificationsEnabled())return 'Connection changed.';
      await setInboxOwner(current.uid);
      registration={type:'push:subscribe',subscription:sub.toJSON()};
    }
    if(background!==current||!deviceNotificationsEnabled())return 'Connection changed.';
    const enabled=await new Promise<boolean>(resolve=>{
      backgroundPushStatus(false);
      const timer=window.setTimeout(()=>{pending=undefined;resolve(false);},7000);
      pending={resolve,timer};
      current.send({...registration as object,muted});
    });
    if(background!==current||!deviceNotificationsEnabled())return 'Connection changed.';
    return report(enabled?(native()?'Starting background delivery. Check the ongoing notification.':'Connected for background texts and alerts from contacts.'):
      'Local alerts only. Retry Enable while connected.');
  })();
  subscribing={route:current,action};
  try{return await action;}finally{if(subscribing?.action===action)subscribing=undefined;}
}
async function disconnect(signOut:boolean){
  const current=background;
  if(signOut)background=undefined;
  backgroundPushStatus(false);
  try{current?.send({type:'push:unsubscribe'});}catch{}
  try{native()?.stopReceiver?.();desktop()?.enable(false);}catch{}
  await setInboxOwner(null).catch(()=>{});
  try{
    const reg=await navigator.serviceWorker?.getRegistration();
    await (await reg?.pushManager?.getSubscription())?.unsubscribe();
    (await reg?.getNotifications())?.forEach(n=>n.close());
  }catch{}
  await clearCallNotification();
  report('');
}
export async function disableBackgroundCalls(){await disconnect(true);}
export async function disableDeviceNotifications(){
  try{localStorage.setItem(PREF,'0');}catch{}
  await disconnect(false);
  return 'Notifications are paused on this device. You can enable them again at any time.';
}
