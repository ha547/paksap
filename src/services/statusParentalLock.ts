/** Device-local parental restriction for the Updates feed. */
import type {StatusViewPolicy} from './socialProtocol';

export type StatusParentalLock={policy:'contacts'|'nobody';allowedContacts:string[];salt:string;digest:string;failures:number;retryAt:number};
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const unhex=(value:string)=>Uint8Array.from(value.match(/../g)||[],pair=>parseInt(pair,16));
export const validParentalPin=(pin:string)=>/^[0-9]{6,12}$/.test(pin);
export function validStatusParentalLock(v:unknown):v is StatusParentalLock {
  if(!v||typeof v!=='object')return false;
  const p=v as StatusParentalLock;
  return (p.policy==='contacts'||p.policy==='nobody')&&Array.isArray(p.allowedContacts)&&p.allowedContacts.every(uid=>typeof uid==='string'&&/^pk_[a-f0-9]{32}$/.test(uid))&&/^[a-f0-9]{32}$/.test(p.salt)&&/^[a-f0-9]{64}$/.test(p.digest)&&Number.isSafeInteger(p.failures)&&p.failures>=0&&Number.isSafeInteger(p.retryAt)&&p.retryAt>=0;
}
async function digestPin(pin:string,salt:string){
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unhex(salt),iterations:600000},key,256)));
}
export async function createStatusParentalLock(pin:string,policy:StatusViewPolicy,contacts:string[]):Promise<StatusParentalLock>{
  if(!validParentalPin(pin))throw Error('Choose a PIN of 6–12 digits.');
  if(policy!=='contacts'&&policy!=='nobody')throw Error('Choose My contacts only or No one before locking.');
  const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
  return {policy,allowedContacts:policy==='contacts'?[...new Set(contacts)]:[],salt,digest:await digestPin(pin,salt),failures:0,retryAt:0};
}
export async function verifyStatusParentalPin(lock:StatusParentalLock,pin:string){
  if(!validParentalPin(pin))return false;
  const actual=await digestPin(pin,lock.salt);
  let diff=0;for(let i=0;i<lock.digest.length;i++)diff|=actual.charCodeAt(i)^lock.digest.charCodeAt(i);
  return diff===0;
}
export function recordFailedParentalPin(lock:StatusParentalLock,now=Date.now()):StatusParentalLock{
  const failures=lock.failures+1;
  return {...lock,failures,retryAt:now+Math.min(300000,1000*2**Math.min(failures,9))};
}
export function parentalStatusAllowed(lock:StatusParentalLock|undefined,peer:string,isContact:boolean){
  return !lock||(lock.policy==='contacts'&&isContact&&lock.allowedContacts.includes(peer));
}
