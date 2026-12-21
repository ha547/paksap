// The composer has no character limit. A complete signed text envelope still
// needs memory on both devices (WebCrypto, JSON, IndexedDB and rendering).
// Limit in-flight packets to a small fraction of the reported device RAM; the
// conservative fallback covers browsers that hide their memory (including iOS).
export const STANDARD_PACKET_BYTES=1024*1024;
export const LONG_MESSAGE_HELLO='__paksap_long_text:v1';
export function longTextPacketBudget(memoryGiB?:number):number{
  if(!Number.isFinite(memoryGiB)||!memoryGiB||memoryGiB<=0)return 8*1024*1024;
  return Math.max(STANDARD_PACKET_BYTES,Math.floor(memoryGiB*1024**3/64));
}
export function deviceTextPacketBudget():number{
  return longTextPacketBudget(typeof navigator==='undefined'?undefined:(navigator as Navigator&{deviceMemory?:number}).deviceMemory);
}
export function isLongTextPacket(payload:unknown):boolean{
  if(!payload||typeof payload!=='object')return false;
  const p=payload as {kind?:unknown;envelope?:{msgType?:unknown}};
  return p.kind==='paksap:message:v1'&&(p.envelope?.msgType==='text'||p.envelope?.msgType==='message_control');
}
// AES-GCM adds 16 bytes; base64url expands by 4/3. Reserve room for the
// signed envelope, IDs, keys, retention metadata and packet wrapper.
export function estimatedTextPacketBytes(plaintext:string):number{
  return Math.ceil((new TextEncoder().encode(plaintext).byteLength+16)*4/3)+4096;
}
export function textFitsDevice(plaintext:string,budget=deviceTextPacketBudget()):boolean{
  return estimatedTextPacketBytes(plaintext)<=budget;
}
export function textCapacityError():string{
  return 'This message exceeds the safe memory capacity of this device or the recipient. Send a smaller message or attach the full text as a document.';
}
