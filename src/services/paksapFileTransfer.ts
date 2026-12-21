/**
 * Direct, end-to-end encrypted P2P file transfer.
 * File bytes are encrypted on the sender, sent only over the authenticated
 * WebRTC DataChannel, and retained as ciphertext in local IndexedDB on both
 * devices. This module has no Firebase, Firestore, Storage, or server access.
 */
export const FILE_CHUNK_BYTES = 128 * 1024;
// Preserve the old format for smaller attachments. Larger files use 512 KiB
// chunks so even a signed 5 GiB manifest fits within the 1 MiB P2P envelope.
export const LEGACY_MAX_FILE_BYTES = 6000 * FILE_CHUNK_BYTES;
export const HASHED_MANIFEST_MAX_BYTES = 5 * 1024 ** 3;
// V2 uses AEAD-authenticated chunks without a per-chunk hash array, keeping
// the signed descriptor small regardless of size. Device quota is the usual
// limiting factor. The only numeric ceiling is the 32-bit AES-GCM chunk
// nonce counter (2 PiB with 512 KiB chunks), not an upload policy.
export const LARGE_FILE_CHUNK_BYTES = 512 * 1024;
export const MAX_FILE_BYTES = 2 ** 32 * LARGE_FILE_CHUNK_BYTES;
export const MAX_FILE_CHUNKS = Math.ceil(MAX_FILE_BYTES / LARGE_FILE_CHUNK_BYTES);
export const MAX_ENCRYPTED_CHUNK_BYTES = LARGE_FILE_CHUNK_BYTES + 16;
const MAX_ENCODED_CHUNK_CHARS = Math.ceil(MAX_ENCRYPTED_CHUNK_BYTES * 4 / 3);
// Bound recovery work per transaction if a large out-of-order range exists.
const MAX_PREFIX_CATCHUP_CHUNKS = 64;

export function fileChunkSize(size: number): number {
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('The selected file is empty or invalid.');
  if (size > MAX_FILE_BYTES) throw new Error('The file exceeds the encrypted chunk counter address space.');
  return size > LEGACY_MAX_FILE_BYTES ? LARGE_FILE_CHUNK_BYTES : FILE_CHUNK_BYTES;
}
const FILE_DB_NAME = 'paksap-p2p-files-v1';
const FILE_DB_VERSION = 1;
const FILE_STORE = 'chunks';

export interface PaksapFileManifest {
  version: 1 | 2;
  fileId: string;
  name: string;
  mimeType: string;
  size: number;
  chunkSize: number;
  chunkCount: number;
  chunkHashes: string[];
  key: string;
  storagePath: string;
}

export interface EncryptedFileChunk {
  fileId: string;
  index: number;
  chunkCount: number;
  data: string;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i+=16384) binary += String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function chunkIv(fileId: string, index: number): Uint8Array<ArrayBuffer> {
  const prefix = fromBase64Url(fileId).slice(0, 8);
  const iv = new Uint8Array(new ArrayBuffer(12));
  iv.set(prefix, 0);
  new DataView(iv.buffer).setUint32(8, index, false);
  return iv;
}

async function importFileKey(encoded: string, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', fromBase64Url(encoded), 'AES-GCM', false, usages);
}

function openFileDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Local file storage is unavailable on this device.'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(FILE_DB_NAME, FILE_DB_VERSION);
    let rejected=false;
    request.onupgradeneeded = () => {
      // IndexedDB cannot cancel a blocked open request. If it wakes after
      // the caller already received an error, abort the abandoned upgrade.
      if(rejected){try{request.transaction?.abort();}catch{/* already closed */}return;}
      const db = request.result;
      if (!db.objectStoreNames.contains(FILE_STORE)) db.createObjectStore(FILE_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const db=request.result;
      // Never hold an abandoned connection or prevent another tab's upgrade.
      db.onversionchange=()=>db.close();
      if(rejected){db.close();return;}
      resolve(db);
    };
    request.onerror = () => {rejected=true;reject(request.error ?? new Error('Could not open local P2P file storage.'));};
    request.onblocked = () => {rejected=true;reject(new Error('Local attachment storage upgrade is blocked by another tab. Close other PAKSAP tabs and try again.'));};
  });
}

function fileChunkKey(conversationId: string, fileId: string, index: number): string {
  return `${conversationId}:${fileId}:${index}`;
}

function requestDone<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Local file storage operation failed.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Local file storage transaction was aborted.'));
    tx.onerror = () => reject(tx.error ?? new Error('Local file storage transaction failed.'));
  });
  // Both an individual request and the transaction may fail (for example,
  // when device storage fills). Do not emit a second unhandled rejection.
  void done.catch(()=>{});
  return done;
}

export async function createEncryptedFileManifest(args: {
  file: File; conversationId: string; senderUid: string; recipientUid: string; onProgress?: (percent: number) => void; compact?: boolean;
}): Promise<PaksapFileManifest> {
  const { file, conversationId, senderUid, recipientUid, onProgress } = args;
  const chunkSize = fileChunkSize(file?.size);
  if (![conversationId, senderUid, recipientUid].every(value => /^[A-Za-z0-9_-]{1,128}$/.test(value)) || senderUid === recipientUid) {
    throw new Error('The conversation or account identifier is invalid.');
  }
  const fileId = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  const key = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const chunkCount = Math.ceil(file.size / chunkSize);
  const chunkHashes: string[] = [];
  const version = !args.compact && file.size <= HASHED_MANIFEST_MAX_BYTES ? 1 : 2;
  for (let index = 0; version === 1 && index < chunkCount; index++) {
    const start = index * chunkSize;
    const bytes = await file.slice(start, Math.min(file.size, start + chunkSize)).arrayBuffer();
    if (bytes.byteLength !== Math.min(chunkSize, file.size-start)) throw new Error('The source file changed while it was being prepared.');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    chunkHashes.push(Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''));
    onProgress?.(Math.floor((index+1)*100/chunkCount));
  }
  return freezeFileManifest({
    version, fileId,
    name: (file.name || 'attachment').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 255) || 'attachment',
    mimeType: (file.type || 'application/octet-stream').slice(0, 127),
    size: file.size, chunkSize, chunkCount, chunkHashes, key,
    // Kept as a deterministic local namespace for backwards-compatible manifests;
    // this is not a remote storage path.
    storagePath: `conversations/${conversationId}/files/${senderUid}/${recipientUid}/${fileId}`,
  });
}

export async function encryptFileChunk(file: File, manifest: PaksapFileManifest, index: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!isValidFileManifest(manifest) || index < 0 || index >= manifest.chunkCount || !Number.isInteger(index)) {
    throw new Error('The file chunk address is invalid.');
  }
  const start = index * manifest.chunkSize;
  const plain = await file.slice(start, Math.min(file.size, start + manifest.chunkSize)).arrayBuffer();
  if (plain.byteLength !== Math.min(manifest.chunkSize, manifest.size-start)) throw new Error('The source file changed while it was being transferred.');
  if (manifest.chunkHashes[index]) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', plain));
    const actual = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    if (actual !== manifest.chunkHashes[index]) throw new Error('The source file changed while it was being transferred.');
  }
  const key = await importFileKey(manifest.key, ['encrypt']);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: chunkIv(manifest.fileId, index), additionalData: new TextEncoder().encode(`${manifest.fileId}:${index}:${manifest.size}`) },
    key, plain,
  );
  return new Uint8Array(encrypted);
}

export function encodeEncryptedChunk(bytes: Uint8Array): string { return toBase64Url(bytes); }

/** Authenticate an incoming encrypted chunk before it is persisted or acknowledged. */
export async function verifyEncryptedFileChunk(
  manifest: PaksapFileManifest, index: number, encoded: string,
): Promise<ArrayBuffer> {
  if (!isValidFileManifest(manifest) || !Number.isSafeInteger(index) || index < 0 || index >= manifest.chunkCount ||
      typeof encoded !== 'string' || encoded.length > MAX_ENCODED_CHUNK_CHARS) {
    throw new Error('The incoming file chunk does not match its authenticated manifest.');
  }
  const encrypted = fromBase64Url(encoded);
  const expectedPlainSize = Math.min(manifest.chunkSize, manifest.size - index * manifest.chunkSize);
  if (encrypted.byteLength !== expectedPlainSize + 16 || encrypted.byteLength > MAX_ENCRYPTED_CHUNK_BYTES) {
    throw new Error('The incoming encrypted file chunk has an invalid size.');
  }
  const key = await importFileKey(manifest.key, ['decrypt']);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: chunkIv(manifest.fileId, index), additionalData: new TextEncoder().encode(`${manifest.fileId}:${index}:${manifest.size}`) },
    key, encrypted,
  );
  if (plain.byteLength !== expectedPlainSize) throw new Error('The incoming file chunk failed its authenticated length check.');
  if(manifest.version===1){
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', plain));
    const actual = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    if (actual !== manifest.chunkHashes[index]) throw new Error(`SHA-256 verification failed for incoming file chunk ${index + 1}.`);
  }
  return plain;
}

export async function storeEncryptedFileChunk(args: {
  conversationId: string; fileId: string; index: number; chunkCount: number; data: string;
}): Promise<void> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(args.conversationId) || !/^[A-Za-z0-9_-]{20,32}$/.test(args.fileId) ||
      !Number.isSafeInteger(args.index) || args.index < 0 || !Number.isSafeInteger(args.chunkCount) ||
      args.chunkCount < 1 || args.chunkCount > MAX_FILE_CHUNKS || args.index >= args.chunkCount || typeof args.data !== 'string' || args.data.length > MAX_ENCODED_CHUNK_CHARS) {
    throw new Error('The incoming file chunk is invalid.');
  }
  const bytes = fromBase64Url(args.data);
  if (bytes.byteLength < 17 || bytes.byteLength > MAX_ENCRYPTED_CHUNK_BYTES) throw new Error('The incoming encrypted file chunk has an invalid size.');
  const db = await openFileDb();
  try {
    const tx = db.transaction(FILE_STORE, 'readwrite');
    const done = txDone(tx);
    const store=tx.objectStore(FILE_STORE);
    const id=fileChunkKey(args.conversationId,args.fileId,args.index);
    const progressId=fileChunkKey(args.conversationId,args.fileId,-1);
    try{
      const progress=await requestDone(store.get(progressId)) as {next?:number;chunkCount?:number}|undefined;
      const existing=await requestDone(store.get(id)) as {chunkCount?:number;ciphertext?:ArrayBuffer}|undefined;
      // The same authenticated file ID/index always has the same encrypted
      // bytes and chunk count. Check and write in the same transaction, so
      // even concurrent retries or backup restores cannot replace prior data.
      if(progress&&progress.chunkCount!==args.chunkCount)
        throw new Error('Conflicting attachment chunk count. Existing encrypted data was not changed.');
      if(existing){
        const previous=existing.ciphertext instanceof ArrayBuffer?new Uint8Array(existing.ciphertext):null;
        if(existing.chunkCount!==args.chunkCount||!previous||previous.length!==bytes.length||previous.some((value,index)=>value!==bytes[index]))
          throw new Error('Conflicting encrypted attachment chunk. Existing encrypted data was not changed.');
      }else{
        await requestDone(store.put({
          id,conversationId:args.conversationId,fileId:args.fileId,index:args.index,
          chunkCount:args.chunkCount,ciphertext:bytes.buffer,
        }));
      }
      // Only record contiguous verified chunks, atomically with ciphertext.
      // Record the expected count even for out-of-order first chunks.
      // Older files without a checkpoint safely restart at zero.
      let next=progress&&Number.isSafeInteger(progress.next)&&progress.next!>=0&&progress.next!<=args.chunkCount?progress.next!:0;
      if(args.index===next){
        next++;
        // Filling a gap may expose many chunks already persisted by an
        // interrupted transfer or a backup. Advance only across a contiguous
        // run with the expected file identity and count. Bound the scan so a
        // very large cache cannot monopolize the device's write transaction.
        for(let scanned=0;scanned<MAX_PREFIX_CATCHUP_CHUNKS&&next<args.chunkCount;scanned++){
          const saved=await requestDone(store.get(fileChunkKey(args.conversationId,args.fileId,next))) as {
            conversationId?:string;fileId?:string;index?:number;chunkCount?:number;ciphertext?:ArrayBuffer;
          }|undefined;
          if(!saved||saved.conversationId!==args.conversationId||saved.fileId!==args.fileId||
            saved.index!==next||saved.chunkCount!==args.chunkCount||!(saved.ciphertext instanceof ArrayBuffer)||
            saved.ciphertext.byteLength<17||saved.ciphertext.byteLength>MAX_ENCRYPTED_CHUNK_BYTES)break;
          next++;
        }
      }
      if(!progress||progress.next!==next)await requestDone(store.put({id:progressId,chunkCount:args.chunkCount,next}));
      await done;
    }catch(error){
      try{tx.abort();}catch{/* already closed */}
      await done.catch(()=>{});
      throw error;
    }
  } finally { db.close(); }
}

export async function receivedFilePrefix(conversationId:string,fileId:string,chunkCount:number):Promise<number>{
  const db=await openFileDb();
  try{
    const tx=db.transaction(FILE_STORE,'readonly'),done=txDone(tx);
    const row=await requestDone(tx.objectStore(FILE_STORE).get(fileChunkKey(conversationId,fileId,-1))) as {next?:number;chunkCount?:number}|undefined;
    await done;
    return row?.chunkCount===chunkCount&&Number.isSafeInteger(row.next)&&row.next!>=0&&row.next!<=chunkCount?row.next!:0;
  }finally{db.close();}
}

export class MissingEncryptedFileChunkError extends Error {
  constructor(index:number) {
    super(`File transfer is incomplete. Encrypted chunk ${index + 1} has not arrived yet.`);
    this.name='MissingEncryptedFileChunkError';
  }
}

/** Inventory actual stored chunk keys instead of scanning the declared size.
 * The caller supplies a bound on the number of chunks it can process. */
export async function listEncryptedFileChunkIndices(conversationId:string,fileId:string,chunkCount:number,maxChunks:number):Promise<number[]> {
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(conversationId)||!/^[A-Za-z0-9_-]{20,32}$/.test(fileId)||
    !Number.isSafeInteger(chunkCount)||chunkCount<1||chunkCount>MAX_FILE_CHUNKS||
    !Number.isSafeInteger(maxChunks)||maxChunks<1||maxChunks>0xfffffffd)throw new Error('Invalid attachment inventory request.');
  const prefix=conversationId+':'+fileId+':';
  const db=await openFileDb();
  try{
    const tx=db.transaction(FILE_STORE,'readonly'),done=txDone(tx);
    // Add one for the progress row and one to detect a truncated result.
    const keys=await requestDone(tx.objectStore(FILE_STORE).getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff'),maxChunks+2));
    await done;
    const indices:number[]=[];
    for(const key of keys){
      if(typeof key!=='string'||!key.startsWith(prefix))throw new Error('Invalid attachment storage key.');
      const suffix=key.slice(prefix.length);
      if(suffix==='-1')continue;
      if(!/^(0|[1-9][0-9]*)$/.test(suffix))throw new Error('Invalid attachment storage key.');
      const index=Number(suffix);
      if(!Number.isSafeInteger(index)||index>=chunkCount)throw new Error('Stored attachment chunk is outside its manifest.');
      indices.push(index);
    }
    if(indices.length>maxChunks)throw new Error('Attachment inventory exceeds the backup size limit. No data was skipped.');
    return indices.sort((a,b)=>a-b);
  }finally{db.close();}
}

export async function readEncryptedFileChunk(conversationId: string, fileId: string, index: number, expectedChunkCount?:number): Promise<Uint8Array<ArrayBuffer>> {
  const db = await openFileDb();
  try {
    const tx = db.transaction(FILE_STORE, 'readonly');
    const done = txDone(tx);
    const row = await requestDone(tx.objectStore(FILE_STORE).get(fileChunkKey(conversationId, fileId, index))) as {
      conversationId?:string;fileId?:string;index?:number;chunkCount?:number;ciphertext?:ArrayBuffer;
    } | undefined;
    await done;
    if(row===undefined)throw new MissingEncryptedFileChunkError(index);
    if(!row||row.conversationId!==conversationId||row.fileId!==fileId||row.index!==index||
      !Number.isSafeInteger(row.chunkCount)||row.chunkCount!<1||row.chunkCount!>MAX_FILE_CHUNKS||index>=row.chunkCount!||
      (expectedChunkCount!==undefined&&row.chunkCount!==expectedChunkCount)||
      !(row.ciphertext instanceof ArrayBuffer)||row.ciphertext.byteLength<17||row.ciphertext.byteLength>MAX_ENCRYPTED_CHUNK_BYTES)
      throw new Error('Local encrypted attachment chunk is damaged or does not match its manifest. Existing data was not changed.');
    return new Uint8Array(row.ciphertext);
  } finally { db.close(); }
}

export async function clearLocalFiles(conversationId: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(conversationId)) return;
  const db = await openFileDb();
  try {
    const tx = db.transaction(FILE_STORE, 'readwrite');
    const done = txDone(tx);
    const prefix = conversationId + ':';
    await requestDone(tx.objectStore(FILE_STORE).delete(IDBKeyRange.bound(prefix, prefix+'\uffff')));
    await done;
  } finally { db.close(); }
}

export async function deleteEncryptedFile(manifest: PaksapFileManifest): Promise<void> {
  if (!isValidFileManifest(manifest)) return;
  const match = /^conversations\/([^/]+)\/files\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(manifest.storagePath);
  if (!match) return;
  const conversationId = match[1];
  const db = await openFileDb();
  try {
    const tx = db.transaction(FILE_STORE, 'readwrite');
    const done = txDone(tx);
    const prefix = conversationId + ':' + manifest.fileId + ':';
    await requestDone(tx.objectStore(FILE_STORE).delete(IDBKeyRange.bound(prefix, prefix+'\uffff')));
    await done;
  } finally { db.close(); }
}

// Only validated, deeply frozen descriptors may skip the full hash-list scan.
const validatedManifests = new WeakSet<PaksapFileManifest>();
export function freezeFileManifest(manifest:PaksapFileManifest):PaksapFileManifest {
  if(!isValidFileManifest(manifest))throw new Error('Invalid attachment manifest.');
  Object.freeze(manifest.chunkHashes);Object.freeze(manifest);validatedManifests.add(manifest);
  return manifest;
}
export function isValidFileManifest(manifest: PaksapFileManifest): boolean {
  if(manifest && validatedManifests.has(manifest))return true;
  if (!manifest || (manifest.version !== 1 && manifest.version !== 2) || typeof manifest.fileId !== 'string' ||
      !/^[A-Za-z0-9_-]{20,32}$/.test(manifest.fileId) || typeof manifest.name !== 'string' ||
      !manifest.name.length || manifest.name.length > 255 || /[\\/\u0000-\u001f]/.test(manifest.name) ||
      typeof manifest.mimeType !== 'string' || manifest.mimeType.length > 127 ||
      !Number.isSafeInteger(manifest.size) || manifest.size <= 0 || manifest.size > MAX_FILE_BYTES ||
      manifest.chunkSize !== (manifest.size > LEGACY_MAX_FILE_BYTES ? LARGE_FILE_CHUNK_BYTES : FILE_CHUNK_BYTES) ||
      !Number.isSafeInteger(manifest.chunkCount) || manifest.chunkCount < 1 || manifest.chunkCount > MAX_FILE_CHUNKS ||
      manifest.chunkCount !== Math.ceil(manifest.size / manifest.chunkSize) ||
      (!Array.isArray(manifest.chunkHashes) || (manifest.version===1 ? (manifest.size>HASHED_MANIFEST_MAX_BYTES || manifest.chunkHashes.length !== manifest.chunkCount || manifest.chunkHashes.some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) : (manifest.chunkHashes.length!==0))) ||
      typeof manifest.storagePath !== 'string' ||
      manifest.storagePath.length > 512 ||
      !/^conversations\/[A-Za-z0-9_-]{1,128}\/files\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{20,32}$/.test(manifest.storagePath) ||
      !manifest.storagePath.endsWith(`/${manifest.fileId}`) || typeof manifest.key !== 'string') return false;
  try { return fromBase64Url(manifest.key).byteLength === 32; } catch { return false; }
}

export interface PaksapFileWriter { write(data: Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void>; abort?(): Promise<void>; }

/** Decrypt and authenticate one chunk at a time. Never buffer the entire file. */
export async function* decryptedFileChunks(manifest:PaksapFileManifest,onProgress?:(percent:number)=>void):AsyncGenerator<Uint8Array<ArrayBuffer>> {
  manifest=freezeFileManifest(manifest);
  const match = /^conversations\/([^/]+)\/files\//.exec(manifest.storagePath);
  if (!match) throw new Error('This attachment has an invalid local address.');
  const conversationId = match[1];
  const key = await importFileKey(manifest.key, ['decrypt']);
  let completed = 0;
  for (let index = 0; index < manifest.chunkCount; index++) {
    const expectedPlainSize = Math.min(manifest.chunkSize, manifest.size - index * manifest.chunkSize);
    const encrypted = await readEncryptedFileChunk(conversationId, manifest.fileId, index, manifest.chunkCount);
    if (encrypted.byteLength !== expectedPlainSize+16 || encrypted.byteLength > MAX_ENCRYPTED_CHUNK_BYTES) throw new Error('An attachment chunk has an invalid size.');
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: chunkIv(manifest.fileId, index), additionalData: new TextEncoder().encode(`${manifest.fileId}:${index}:${manifest.size}`) },
      key, encrypted,
    );
    if (decrypted.byteLength !== expectedPlainSize) throw new Error('An attachment chunk failed its integrity check.');
    if(manifest.version===1){
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', decrypted));
      const actual = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
      if (actual !== manifest.chunkHashes[index]) throw new Error(`SHA-256 verification failed for file chunk ${index + 1}.`);
    }
    yield new Uint8Array(decrypted);
    completed += decrypted.byteLength;
    onProgress?.(completed===manifest.size?100:Math.min(99,Math.floor((completed / manifest.size) * 100)));
  }
}

export function fileDownloadStream(
  manifest:PaksapFileManifest,onProgress?:(percent:number)=>void,
  lifecycle?:{signal?:AbortSignal;onSettled?:()=>void},
):ReadableStream<Uint8Array<ArrayBuffer>> {
  const iterator=decryptedFileChunks(manifest,onProgress),signal=lifecycle?.signal;
  let settled=false,abort:()=>void=()=>{};
  const finish=()=>{
    if(settled)return false;
    settled=true;signal?.removeEventListener('abort',abort);
    lifecycle?.onSettled?.();
    return true;
  };
  return new ReadableStream({
    start(controller){
      abort=()=>{
        if(!finish())return;
        controller.error(signal?.reason??new DOMException('Download stopped','AbortError'));
        // A pull may still be decrypting a chunk. Queue cleanup, and never
        // enqueue that chunk after the stream has been cancelled.
        void iterator.return(undefined).catch(()=>{});
      };
      if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
    },
    async pull(controller){
      try{
        const result=await iterator.next();
        if(settled)return;
        if(result.done){controller.close();finish();}
        else controller.enqueue(result.value);
      }catch(error){if(finish())controller.error(error);}
    },
    async cancel(){if(finish())await iterator.return(undefined);}
  });
}

export async function downloadEncryptedFile(
  manifest: PaksapFileManifest,
  onProgress?: (percent: number) => void,
  writer?: PaksapFileWriter,
): Promise<Blob | null> {
  if(!isValidFileManifest(manifest))throw new Error('This attachment has an invalid or unsupported manifest.');
  if (!writer && manifest.size > LEGACY_MAX_FILE_BYTES) throw new Error('Large attachments require a streaming download. Open PAKSAP in a supported browser and save the file there.');
  const parts: BlobPart[] = [];
  try{
    for await(const chunk of decryptedFileChunks(manifest,onProgress)){
      if(writer)await writer.write(chunk);else parts.push(chunk);
    }
    if(writer){await writer.close();return null;}
    return new Blob(parts,{type:manifest.mimeType||'application/octet-stream'});
  }catch(error){if(writer?.abort)await writer.abort().catch(()=>{});throw error;}
}
