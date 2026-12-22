import type {EncryptedMessageEnvelope} from '../types/paksap';

// The worker and Android receiver stage only opaque, end-to-end encrypted
// envelopes. Only the unlocked conversation engine may import and acknowledge.
type Row={key:string;expiresAt:number;envelope:EncryptedMessageEnvelope};
type NativeInbox={
  inbox:(owner:string)=>string;
  forget:(owner:string,key:string)=>void;
  stopReceiver:()=>void;
};
function receiver(){return (window as Window & {PaksapAlerts?:NativeInbox}).PaksapAlerts;}

function openInbox():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('paksap-push-v1',1);
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('settings');
      req.result.createObjectStore('texts',{keyPath:'key'});
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function withStore(action:(texts:IDBObjectStore,settings:IDBObjectStore)=>void){
  const db=await openInbox();
  try{
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(['texts','settings'],'readwrite');
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error);
      action(tx.objectStore('texts'),tx.objectStore('settings'));
    });
  }finally{db.close();}
}
export async function setInboxOwner(owner:string|null){
  await withStore((texts,settings)=>{
    const old=settings.get('owner');
    old.onsuccess=()=>{
      if(!owner||old.result!==owner)texts.clear();
      if(owner)settings.put(owner,'owner');else settings.delete('owner');
    };
  });
}
export async function drainBackgroundInbox(owner:string,accept:(e:EncryptedMessageEnvelope)=>Promise<boolean>){
  const native=receiver();
  let rows:Row[]=[];
  if(native?.inbox)rows=JSON.parse(native.inbox(owner));
  else await withStore((texts,settings)=>{
    const id=settings.get('owner');
    id.onsuccess=()=>{
      if(id.result!==owner)return;
      const result=texts.getAll(undefined,256);
      result.onsuccess=()=>{rows=result.result;};
    };
  });
  // Never remove an item just because it was read from the staging area.
  // A full disk or a failed decrypt must not result in a delivery receipt.
  for(const {key,expiresAt,envelope} of rows.sort((a,b)=>a.envelope.createdAtMs-b.envelope.createdAtMs)){
    if(envelope.recipientUid!==owner)continue;
    if(expiresAt>Date.now()&&(!envelope.expiresAtMs||envelope.expiresAtMs>Date.now())&&!await accept(envelope))continue;
    if(native?.forget)native.forget(owner,key);
    else await withStore(texts=>{texts.delete(key);});
  }
}
