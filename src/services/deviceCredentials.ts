/** Device-only account credential vault. The passphrase never leaves this module. */
import { listLocalRecordIds, readLocalMessage, saveLocalMessage } from './localEncryptedHistory';
import { bytesToBase64Url, base64UrlToBytes, sha256Hex } from '../crypto/cryptoPrimitives';
import type { UserPublicProfile } from '../types/paksap';
export interface DeviceAccount {uid:string; username:string; displayName:string; certificate:string}
export interface CredentialRecord {version:1; uid:string; username:string; salt:string; iv:string; cipher:string}
export const credentialsId=(uid:string)=>'owned-vault:credentials:'+uid;
export const profileId=(uid:string)=>'owned-vault:profile:'+uid;
const indexKey=async(username:string)=>'paksap-device-user:'+await sha256Hex(username.trim().toLowerCase());
const bytes=(a:Uint8Array)=>Uint8Array.from(a).buffer;
async function key(password:string,salt:Uint8Array){
  const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:bytes(salt),iterations:600000},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export function validCredentialRecord(value:unknown,uid:string):value is CredentialRecord {
  const r=value as CredentialRecord;
  return !!r&&r.version===1&&r.uid===uid&&/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(r.username)&&/^[A-Za-z0-9_-]{22}$/.test(r.salt)&&/^[A-Za-z0-9_-]{16}$/.test(r.iv)&&typeof r.cipher==='string'&&r.cipher.length<8192&&/^[A-Za-z0-9_-]+$/.test(r.cipher);
}
export async function indexCredentials(record:CredentialRecord){
  if(!validCredentialRecord(record,record.uid))throw Error('Invalid local account record.');
  const name=await indexKey(record.username),existing=await findLocalUid(record.username);
  if(existing&&existing!==record.uid)throw Error('This username is already used by another account on this device.');
  localStorage.setItem(name,record.uid);
}
export async function findLocalUid(username:string):Promise<string|null>{
  username=username.trim().toLowerCase();
  const prefix=credentialsId('');
  let found:string|null=null;
  for(const id of await listLocalRecordIds(prefix)){
    const uid=id.slice(prefix.length);
    const record=(await readLocalMessage<CredentialRecord>(id,uid))?.payload;
    if(!validCredentialRecord(record,uid))throw Error('A saved account is damaged. Restore its encrypted backup.');
    if(record.username!==username)continue;
    if(found&&found!==uid)throw Error('Multiple saved accounts use this username. Check the original encrypted backups.');
    found=uid;
  }
  // Preserve a reservation when the vault has no matching account.
  return found||localStorage.getItem(await indexKey(username))||null;
}
export async function sealDeviceCredentials(account:DeviceAccount,password:string):Promise<CredentialRecord>{
  if([...password].length<15||new TextEncoder().encode(password).length>256)throw Error('Use a passphrase of at least 15 characters.');
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const aad=new TextEncoder().encode('paksap-device-account-v1:'+account.uid+':'+account.username);
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},await key(password,salt),new TextEncoder().encode(JSON.stringify(account)));
  const record:CredentialRecord={version:1,uid:account.uid,username:account.username,salt:bytesToBase64Url(salt),iv:bytesToBase64Url(iv),cipher:bytesToBase64Url(new Uint8Array(cipher))};
  return record;
}
export async function saveDeviceCredentials(account:DeviceAccount,password:string){
  const existing=await findLocalUid(account.username);
  if(existing&&existing!==account.uid)throw Error('This username is already used on this device.');
  const record=await sealDeviceCredentials(account,password);
  const id=credentialsId(account.uid);
  await saveLocalMessage({id,conversationId:id,ownerId:account.uid,createdAt:0,payload:record});
  await indexCredentials(record);
}
export async function unlockDeviceCredentials(username:string,password:string):Promise<DeviceAccount>{
  username=username.trim().toLowerCase();
  const uid=await findLocalUid(username);
  if(!uid)throw Error('No matching account is saved here. Check your username. If this is a new device, make sure your other device is online and transfer the account, or restore your encrypted backup file.');
  const r=(await readLocalMessage<CredentialRecord>(credentialsId(uid),uid))?.payload;
  if(!validCredentialRecord(r,uid)||r.username!==username)throw Error('Local account record is missing. Restore your backup.');
  const account=await openDeviceCredentials(r,password);
  if(localStorage.getItem(await indexKey(username))!==uid)await indexCredentials(r);
  return account;
}
export async function openDeviceCredentials(r:CredentialRecord,password:string):Promise<DeviceAccount>{
  const {uid,username}=r;
  if(!validCredentialRecord(r,uid))throw Error('Invalid local account record.');
  try{
    const aad=new TextEncoder().encode('paksap-device-account-v1:'+uid+':'+username);
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(base64UrlToBytes(r.iv)),additionalData:aad},await key(password,base64UrlToBytes(r.salt)),bytes(base64UrlToBytes(r.cipher)));
    const a=JSON.parse(new TextDecoder().decode(plain)) as DeviceAccount;
    if(a.uid!==uid||a.username!==username||!a.certificate?.startsWith('paksap-id-v1.'))throw Error();
    return a;
  }catch{throw Error('Incorrect passphrase or damaged local account.');}
}
export async function saveDeviceProfile(profile:UserPublicProfile){
  const id=profileId(profile.uid);
  await saveLocalMessage({id,conversationId:id,ownerId:profile.uid,createdAt:0,payload:profile});
}
export async function loadDeviceProfile(uid:string){
  return (await readLocalMessage<UserPublicProfile>(profileId(uid),uid))?.payload||null;
}

/** Guest sign-in intentionally trusts this unlocked device, not a human-entered
 * passphrase. Store the generated secret only in the existing encrypted vault.
 * The localStorage index contains the public owner ID, never a secret. */
export interface GuestRecord {version:1;uid:string;username:string;password:string}
const GUEST_INDEX='paksap-device-guest-v1';
export const guestRecordId=(uid:string)=>'owned-vault:guest:'+uid;
export function validGuestRecord(value:unknown,uid:string):value is GuestRecord{
  const r=value as GuestRecord;
  return !!r&&r.version===1&&r.uid===uid&&/^pk_[a-f0-9]{32}$/.test(uid)&&/^guest\.[a-f0-9]{24}$/.test(r.username)&&typeof r.password==='string'&&/^[A-Za-z0-9!@#$%&*+_-]{24}$/.test(r.password);
}
export async function guestOwner():Promise<string|null>{
  const prefix=guestRecordId('');
  const ids=await listLocalRecordIds(prefix);
  if(ids.length>1)throw Error('Multiple guest accounts are saved on this device. Check the original backups.');
  const uid=ids.length?ids[0].slice(prefix.length):localStorage.getItem(GUEST_INDEX);
  if(uid!==null&&!/^pk_[a-f0-9]{32}$/.test(uid))throw Error('The saved guest index is invalid. Restore its encrypted backup.');
  return uid;
}
export async function assertGuestIndexAvailable(uid:string){
  const existing=await guestOwner();
  if(existing&&existing!==uid)throw Error('A different guest account is already saved on this device. Keep its backup and use a separate browser profile for this guest.');
}
export async function indexGuestRecord(record:GuestRecord){
  if(!validGuestRecord(record,record.uid))throw Error('Invalid guest credential record.');
  await assertGuestIndexAvailable(record.uid);
  localStorage.setItem(GUEST_INDEX,record.uid);
}
export async function saveGuestRecord(account:DeviceAccount,password:string){
  const record:GuestRecord={version:1,uid:account.uid,username:account.username,password};
  if(!validGuestRecord(record,account.uid))throw Error('Invalid guest credentials.');
  await assertGuestIndexAvailable(account.uid);
  const id=guestRecordId(account.uid);
  await saveLocalMessage({id,conversationId:id,ownerId:account.uid,createdAt:0,payload:record});
  await indexGuestRecord(record);
}
export async function loadGuestRecord():Promise<GuestRecord|null>{
  const uid=await guestOwner();if(!uid)return null;
  const record=(await readLocalMessage<GuestRecord>(guestRecordId(uid),uid))?.payload;
  if(!validGuestRecord(record,uid))throw Error('The saved guest account could not be opened. Restore its encrypted backup instead of creating another account.');
  if(localStorage.getItem(GUEST_INDEX)!==uid){
    if(await findLocalUid(record.username)!==uid)throw Error('Guest account does not match the saved credentials.');
    const credentials=(await readLocalMessage<CredentialRecord>(credentialsId(uid),uid))?.payload;
    if(!validCredentialRecord(credentials,uid)||credentials.username!==record.username)throw Error('Missing guest credentials.');
    await openDeviceCredentials(credentials,record.password);
    await indexGuestRecord(record);
  }
  return record;
}
