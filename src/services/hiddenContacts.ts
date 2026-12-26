/** Private-contact UI lock metadata is stored only in the encrypted owner workspace.
 * Four digits are a convenience screen lock, not an independent encryption key. */
export type HiddenContactsLock = {
  salt:string; digest:string; revision:string; hiddenUids:string[];
  profileShortcut:boolean; failures:number; retryAt:number;
};
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const unhex=(value:string)=>Uint8Array.from(value.match(/../g)||[],pair=>parseInt(pair,16));
export const validHiddenPin=(pin:string)=>/^[0-9]{4}$/.test(pin);
export const hiddenContactIds=(lock?:HiddenContactsLock|null)=>new Set<string>(Array.isArray(lock?.hiddenUids)?lock.hiddenUids.filter(uid=>typeof uid==='string'):[]);
export const hasHiddenContact=(lock:HiddenContactsLock|undefined,uid:string)=>Array.isArray(lock?.hiddenUids)&&lock.hiddenUids.includes(uid);
export const advanceHiddenLock=(lock:HiddenContactsLock,updates:Partial<Pick<HiddenContactsLock,'hiddenUids'|'profileShortcut'|'failures'|'retryAt'>>):HiddenContactsLock=>({...lock,...updates,revision:crypto.randomUUID()});
async function hash(pin:string,salt:string){
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unhex(salt),iterations:600000},key,256)));
}
export async function createHiddenLock(pin:string):Promise<HiddenContactsLock>{
  if(!validHiddenPin(pin))throw Error('Choose a four-digit PIN.');
  const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
  return {salt,digest:await hash(pin,salt),revision:crypto.randomUUID(),hiddenUids:[],profileShortcut:true,failures:0,retryAt:0};
}
export async function verifyHiddenPin(lock:HiddenContactsLock,pin:string):Promise<boolean>{
  if(!validHiddenPin(pin)||!(/^[a-f0-9]{32}$/.test(lock.salt))||!(/^[a-f0-9]{64}$/.test(lock.digest)))return false;
  const actual=await hash(pin,lock.salt);
  let diff=0;for(let i=0;i<64;i++)diff|=actual.charCodeAt(i)^lock.digest.charCodeAt(i);
  return diff===0;
}
export function failHiddenPin(lock:HiddenContactsLock,now=Date.now()):HiddenContactsLock{
  const failures=Math.min(32,Math.max(0,lock.failures||0)+1);
  return advanceHiddenLock(lock,{failures,retryAt:now+(failures<3?0:Math.min(300000,1000*2**(failures-3)))});
}
