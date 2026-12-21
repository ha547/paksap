import {readLocalMessage,saveLocalMessage,mutateLocalMessage} from './localEncryptedHistory';

export type CallRejoin={owner:string;callId:string;peerUid:string;mediaType:'audio'|'video';expiresAt:number};
export const REJOIN_TTL_MS=20*60_000;
const id=(owner:string)=>'owned-vault:call-rejoin:'+owner;
export function validCallRejoin(value:unknown,owner:string,now=Date.now()):value is CallRejoin{
  if(!value||typeof value!=='object')return false;
  const r=value as CallRejoin;
  return r.owner===owner&&typeof r.callId==='string'&&/^call_[A-Za-z0-9_-]{1,100}$/.test(r.callId)&&
    typeof r.peerUid==='string'&&r.peerUid.length>0&&r.peerUid.length<=128&&r.peerUid!==owner&&r.peerUid!=='echo_vault_bot'&&
    (r.mediaType==='audio'||r.mediaType==='video')&&Number.isFinite(r.expiresAt)&&r.expiresAt>now&&r.expiresAt<=now+REJOIN_TTL_MS+60_000;
}
const queued=new Map<string,Promise<unknown>>();
async function serial<T>(owner:string,work:()=>Promise<T>):Promise<T>{
  const old=queued.get(owner)||Promise.resolve();
  const next=old.catch(()=>{}).then(()=>typeof navigator!=='undefined'&&navigator.locks?navigator.locks.request(id(owner),work):work());
  queued.set(owner,next);try{return await next;}finally{if(queued.get(owner)===next)queued.delete(owner);}
}
export async function loadCallRejoin(owner:string):Promise<CallRejoin|null>{
  return serial(owner,async()=>{const r=await readLocalMessage<CallRejoin>(id(owner),owner);return r&&validCallRejoin(r.payload,owner)?r.payload:null;});
}
export async function saveCallRejoin(r:CallRejoin):Promise<void>{
  if(!validCallRejoin(r,r.owner))return;
  await serial(r.owner,async()=>{await saveLocalMessage({id:id(r.owner),conversationId:id(r.owner),ownerId:r.owner,createdAt:0,payload:r});});
}
export async function clearCallRejoin(owner:string,callId:string):Promise<void>{
  await serial(owner,async()=>{await mutateLocalMessage<CallRejoin>(id(owner),owner,r=>r.callId===callId?null:undefined);});
}
/** A replacement is opt-in and only valid for the same interrupted peer and session. */
export function canReplaceInterruptedCall(current:{callId:string;peerUid:string;startedAtMs:number|null}|null,fromUid:string,rejoinOf:unknown,interrupted:boolean,verified:boolean){
  return Boolean(current?.startedAtMs&&interrupted&&verified&&current.peerUid===fromUid&&rejoinOf===current.callId);
}
