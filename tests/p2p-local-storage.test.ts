import {test} from 'node:test';
import assert from 'node:assert/strict';
import {saveLocalMessage,readLocalMessage,readLocalMessages} from '../src/services/localEncryptedHistory';
import {credentialsId,guestRecordId,findLocalUid,loadGuestRecord,saveGuestRecord,saveDeviceCredentials,sealDeviceCredentials,unlockDeviceCredentials} from '../src/services/deviceCredentials';
import {sha256Hex} from '../src/crypto/cryptoPrimitives';
import {generateIdentityBundle} from '../src/crypto/paksapCrypto';
import {createDeviceBackup,openBackup,restoreDeviceBackup,sealBackup} from '../src/services/deviceBackup';
import {getDeterministicConvId} from '../src/services/paksapPrivacy';
import {prepareLocalFileDownload} from '../src/services/localFileDownload';
import {setAppUpdateGuard,updateSafe} from '../src/services/appUpdates';
import {encodeEncryptedChunk,storeEncryptedFileChunk,readEncryptedFileChunk,receivedFilePrefix,createEncryptedFileManifest,encryptFileChunk,listEncryptedFileChunkIndices,MissingEncryptedFileChunkError,MAX_FILE_BYTES,LARGE_FILE_CHUNK_BYTES,FILE_CHUNK_BYTES,fileDownloadStream} from '../src/services/paksapFileTransfer';

/** Small deterministic double for the IndexedDB operations used below.
 * Real cryptography is used. Browser CI separately tests actual IndexedDB
 * transactions and the same failure cases, rather than relying on this model. */
class StorageFixture {
  stores=new Map<string,Map<string,any>>();
  tail=Promise.resolve();
  failPut:string|undefined;
  failGet:string|undefined;
  reads=0;

  store(name:string){
    if(!this.stores.has(name))this.stores.set(name,new Map());
    return this.stores.get(name)!;
  }
  close(){}
  transaction(names:string|string[],_mode:string){
    const allowed=typeof names==='string'?[names]:names;
    const start=this.tail;
    let release!:()=>void;
    this.tail=new Promise<void>(resolve=>{release=resolve;});
    let ended=false,pending=0;
    const complete=()=>{if(ended||pending)return;ended=true;tx.oncomplete?.();release();};
    const fail=(error:Error)=>{
      if(ended)return;
      ended=true;tx.error=error;tx.onerror?.();tx.onabort?.();release();
    };
    const deliver=(request:any,operation:()=>any)=>{
      pending++;
      void start.then(()=>setImmediate(()=>{
        if(ended){pending--;return;}
        try{request.result=operation();request.onsuccess?.();}
        catch(error){request.error=error;request.onerror?.();fail(error as Error);}
        finally{pending--;setImmediate(complete);}
      }));
      return request;
    };
    const request=(operation:()=>any)=>deliver({},operation);
    const tx:any={
      error:null,
      abort:()=>fail(new DOMException('Fixture aborted','AbortError')),
      objectStore:(name:string)=>{
        assert.ok(allowed.includes(name));
        const store=this.store(name);
        return {
          get:(id:string)=>request(()=>{this.reads++;if(this.failGet===id){this.failGet=undefined;throw new DOMException("Storage unavailable","UnknownError");}return store.get(id);}),
          getAll:()=>request(()=>[...store.values()]),
          index:(name:string)=>({getAll:(range:{only:string})=>request(()=>[...store.values()].filter(row=>row[name]===range.only))}),
          getAllKeys:(range:{lower:string;upper:string},count?:number)=>request(()=>[...store.keys()].filter(key=>key>=range.lower&&key<=range.upper).sort().slice(0,count)),
          add:(value:any,id:string)=>request(()=>{
            if(store.has(id))throw new DOMException('Duplicate key','ConstraintError');
            store.set(id,value);return id;
          }),
          put:(value:any,id:string=value.id)=>request(()=>{
            if(this.failPut===name){this.failPut=undefined;throw new DOMException('Storage full','QuotaExceededError');}
            store.set(id,value);return id;
          }),
          openCursor:()=>{
            // Snapshot values when the serialized transaction begins.
            let values:any[]|undefined,index=0;
            const cursorRequest={};
            const next=()=>deliver(cursorRequest,()=>{
              values??=[...store.values()];
              if(index>=values.length)return null;
              const value=values[index++];
              return {value,continue:next};
            });
            return next();
          }
        };
      }
    };
    return tx;
  }
}
test('local encrypted storage survives concurrent creation, collisions and failed writes',async t=>{
  const history=new StorageFixture(),files=new StorageFixture();
  const original=new Map(['indexedDB','IDBKeyRange','localStorage'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  const cache=new Map<string,string>();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:(key:string)=>cache.get(key)??null,
    setItem:(key:string,value:string)=>cache.set(key,String(value)),
    removeItem:(key:string)=>cache.delete(key)
  }});
  Object.defineProperty(globalThis,'IDBKeyRange',{configurable:true,value:{bound:(lower:string,upper:string)=>({lower,upper}),only:(value:string)=>({only:value})}});
  Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:{
    open(name:string){
      const request:any={result:name==='paksap-local-history-v1'?history:files};
      setImmediate(()=>request.onsuccess?.());return request;
    }
  }});
  const owner='fixture-owner',peer='fixture-peer',conversationId='fixture-conversation';
  const record=(id:string,ownerId=owner,text=id)=>({id,ownerId,conversationId,createdAt:1,payload:{text}});
  try{
    await t.test('blocked history and attachment opens reject promptly, abort abandoned upgrades, and close late connections',{timeout:3000},async()=>{
      const working=globalThis.indexedDB;
      for(const [name,operation,message] of [
        ['paksap-local-history-v1',()=>readLocalMessage('blocked',owner),/history database upgrade is blocked/],
        ['paksap-p2p-files-v1',()=>readEncryptedFileChunk(conversationId,'blockedfixturefileid01',0),/attachment storage upgrade is blocked/]
      ] as const){
        let abandonedAborts=0,closed=0;
        const db={close(){closed++;},onversionchange:undefined as (()=>void)|undefined};
        const request:any={result:db,transaction:{abort(){abandonedAborts++;}}};
        try{
          Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:{open(actual:string){
            assert.equal(actual,name);setImmediate(()=>request.onblocked?.());return request;
          }}});
          await assert.rejects(operation(),message);
          request.onupgradeneeded();
          assert.equal(abandonedAborts,1,'blocked request must not execute abandoned schema changes');
          request.onsuccess(); // model the alternate late-success path
          assert.equal(closed,1,'late connection was not closed');
        }finally{Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:working});}
      }
    });
    await t.test('normal database opens release their connection on version change',async()=>{
      await readLocalMessage('none',owner);
      await assert.rejects(readEncryptedFileChunk(conversationId,'no-file-fixture-123456',0),/incomplete/);
      for(const db of [history,files]){
        const handler=(db as any).onversionchange;
        assert.equal(typeof handler,'function');
        const originalClose=db.close;
        let closed=false;
        db.close=()=>{closed=true;};
        try{handler();assert.equal(closed,true);}finally{db.close=originalClose;}
      }
    });
    await t.test('simultaneous initial messages use the same non-extractable encryption key',async()=>{
      await Promise.all(Array.from({length:12},(_,i)=>saveLocalMessage(record('msg-'+i))));
      assert.equal(history.store('keys').size,1);
      assert.equal(history.store('keys').get('device-history-key:'+owner).extractable,false);
      for(let i=0;i<12;i++)assert.deepEqual((await readLocalMessage('msg-'+i,owner))?.payload,{text:'msg-'+i});
    });
    await t.test('long history reads bound concurrent decryptions, preserve order and skip other owners',async t=>{
      const chat='large-history';
      const input=Array.from({length:101},(_,i)=>({
        ...record('long-'+i,i===51?peer:owner),conversationId:chat,createdAt:101-i
      }));
      await Promise.all(input.map(row=>saveLocalMessage(row)));
      let active=0,peak=0,calls=0;
      const decrypt=crypto.subtle.decrypt.bind(crypto.subtle);
      t.mock.method(crypto.subtle,'decrypt',async(...args:Parameters<SubtleCrypto['decrypt']>)=>{
        peak=Math.max(peak,++active);
        calls++;
        try{return await decrypt(...args);}finally{active--;}
      });
      const rows=await readLocalMessages(chat,owner);
      assert.deepEqual(rows,input.filter(r=>r.ownerId===owner).reverse());
      assert.equal(calls,100);
      assert.ok(peak<=32,'Too many simultaneous decryptions: '+peak);
      assert.equal(await readLocalMessage('long-51',owner),undefined);
      assert.deepEqual(await readLocalMessage('long-50',owner),input[50]);
      assert.equal(calls,101);
      const damaged=history.store('messages').get('long-0');
      const ciphertext=damaged.ciphertext;
      damaged.ciphertext=new ArrayBuffer(0);
      await assert.rejects(readLocalMessages(chat,owner));
      damaged.ciphertext=ciphertext;
      assert.deepEqual(await readLocalMessage('long-0',owner),input[0]);
      for(const row of input)history.store('messages').delete(row.id);
    });
    await t.test('missing key refuses to create a replacement over existing ciphertext',async()=>{
      const keyId='device-history-key:'+owner,key=history.store('keys').get(keyId);
      const existing=history.store('messages').get('msg-0');
      history.store('keys').delete(keyId); // fixture-only simulated damage
      try{
        await assert.rejects(saveLocalMessage(record('msg-0',owner,'replacement')),/Existing encrypted data was not changed/);
        await assert.rejects(saveLocalMessage(record('new-message')),/Existing encrypted data was not changed/);
        assert.equal(history.store('keys').has(keyId),false);
        assert.equal(history.store('messages').get('msg-0'),existing);
        assert.equal(history.store('messages').has('new-message'),false);
      }finally{history.store('keys').set(keyId,key);}
      assert.deepEqual((await readLocalMessage('msg-0',owner))?.payload,{text:'msg-0'});
    });
    await t.test('a global record ID collision cannot replace another account',async()=>{
      for(const onlyIfAbsent of [false,true])await assert.rejects(saveLocalMessage(record('msg-0',peer,'other account'),onlyIfAbsent),/different account/);
      assert.deepEqual((await readLocalMessage('msg-0',owner))?.payload,{text:'msg-0'});
      assert.equal(await readLocalMessage('msg-0',peer),undefined);
      assert.equal(await saveLocalMessage(record('msg-0',owner,'duplicate'),true),false);
      assert.deepEqual((await readLocalMessage('msg-0',owner))?.payload,{text:'msg-0'});
    });
    await t.test('quota errors reject once and later history writes can recover',async()=>{
      history.failPut='messages';
      await assert.rejects(saveLocalMessage(record('msg-0',owner,'quota failure')),/Storage full/);
      assert.deepEqual((await readLocalMessage('msg-0',owner))?.payload,{text:'msg-0'});
      await saveLocalMessage(record('after-quota'));
      assert.deepEqual((await readLocalMessage('after-quota',owner))?.payload,{text:'after-quota'});
      // Allow the event loop to report any detached transaction rejection.
      await new Promise(resolve=>setImmediate(resolve));
    });
    await t.test('attachment storage failure is handled and permits retry',async()=>{
      const fileId='abcdefghijklmnopqrstuv',data=new Uint8Array(32).fill(42);
      const args={conversationId,fileId,index:0,chunkCount:1,data:encodeEncryptedChunk(data)};
      files.failPut='chunks';
      await assert.rejects(storeEncryptedFileChunk(args),/Storage full/);
      await assert.rejects(readEncryptedFileChunk(conversationId,fileId,0),/incomplete/);
      await storeEncryptedFileChunk(args);
      assert.deepEqual(await readEncryptedFileChunk(conversationId,fileId,0),data);
      await new Promise(resolve=>setImmediate(resolve));
    });
    await t.test('conflicting attachment retries preserve the original ciphertext and progress',async()=>{
      const fileId='conflictattachmenttest1',original=new Uint8Array(32).fill(12),foreign=new Uint8Array(32).fill(99);
      const args={conversationId,fileId,index:0,chunkCount:2,data:encodeEncryptedChunk(original)};
      await storeEncryptedFileChunk(args);
      await storeEncryptedFileChunk(args); // identical retry is idempotent
      assert.equal(await receivedFilePrefix(conversationId,fileId,2),1);
      await assert.rejects(storeEncryptedFileChunk({...args,data:encodeEncryptedChunk(foreign)}),/Conflicting encrypted attachment chunk/);
      await assert.rejects(storeEncryptedFileChunk({...args,index:1,chunkCount:3}),/Conflicting attachment chunk count/);
      assert.deepEqual(await readEncryptedFileChunk(conversationId,fileId,0),original);
      assert.equal(await receivedFilePrefix(conversationId,fileId,2),1);
      await assert.rejects(readEncryptedFileChunk(conversationId,fileId,1),/incomplete/);
      await storeEncryptedFileChunk({...args,index:1});
      assert.equal(await receivedFilePrefix(conversationId,fileId,2),2);
    });
    await t.test('a concurrent conflict and an out-of-order first chunk cannot replace or redirect data',async()=>{
      const fileId='interruptedattachment1',one=new Uint8Array(32).fill(31),two=new Uint8Array(32).fill(56);
      const args={conversationId,fileId,index:1,chunkCount:3,data:encodeEncryptedChunk(one)};
      const results=await Promise.allSettled([storeEncryptedFileChunk(args),storeEncryptedFileChunk({...args,data:encodeEncryptedChunk(two)})]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      assert.equal(results.filter(r=>r.status==='rejected').length,1);
      const winner=results[0].status==='fulfilled'?one:two;
      assert.deepEqual(await readEncryptedFileChunk(conversationId,fileId,1),winner);
      assert.equal(await receivedFilePrefix(conversationId,fileId,3),0);
      await assert.rejects(storeEncryptedFileChunk({...args,index:0,chunkCount:4}),/Conflicting attachment chunk count/);
      await storeEncryptedFileChunk({...args,index:0});
      assert.equal(await receivedFilePrefix(conversationId,fileId,3),2);
      await storeEncryptedFileChunk({...args,data:encodeEncryptedChunk(winner)});
      await storeEncryptedFileChunk({...args,index:2});
      assert.equal(await receivedFilePrefix(conversationId,fileId,3),3);
    });
    await t.test('resume checkpoint catches up over stored chunks without crossing gaps or malformed rows',async()=>{
      const fileId='resume-cache-fixture-01',data=encodeEncryptedChunk(new Uint8Array(32).fill(17));
      const args={conversationId,fileId,index:0,chunkCount:82,data};
      // Save a run beyond a gap, including a larger run than the bounded scan.
      for(let index=1;index<81;index++)await storeEncryptedFileChunk({...args,index});
      assert.equal(await receivedFilePrefix(conversationId,fileId,args.chunkCount),0);
      await storeEncryptedFileChunk(args);
      assert.equal(await receivedFilePrefix(conversationId,fileId,args.chunkCount),65);
      // A previously committed chunk is deliberately made inconsistent in the
      // test double. Catch-up must stop at it, not claim a completed file.
      const id=conversationId+':'+fileId+':70',stored=files.store('chunks').get(id);
      files.store('chunks').set(id,{...stored,chunkCount:83});
      await storeEncryptedFileChunk({...args,index:65});
      assert.equal(await receivedFilePrefix(conversationId,fileId,args.chunkCount),70);
      files.store('chunks').set(id,stored);
      await storeEncryptedFileChunk({...args,index:70});
      assert.equal(await receivedFilePrefix(conversationId,fileId,args.chunkCount),81);
      await storeEncryptedFileChunk({...args,index:81});
      assert.equal(await receivedFilePrefix(conversationId,fileId,args.chunkCount),82);
    });
    await t.test('streamed downloads settle on completion, cancellation, storage failure and timeout',{timeout:5000},async()=>{
      const file=new File([new Uint8Array(FILE_CHUNK_BYTES*2+1).fill(51)],'stream-lifecycle.bin');
      const manifest=await createEncryptedFileManifest({file,conversationId,senderUid:owner,recipientUid:peer});
      for(let index=0;index<manifest.chunkCount;index++)await storeEncryptedFileChunk({conversationId,fileId:manifest.fileId,index,chunkCount:manifest.chunkCount,data:encodeEncryptedChunk(await encryptFileChunk(file,manifest,index))});
      let finished=0;
      const progress:number[]=[];
      const reader=fileDownloadStream(manifest,p=>progress.push(p),{onSettled:()=>finished++}).getReader();
      for(let i=0;i<3;i++){
        const chunk=await reader.read();assert.equal(chunk.done,false);
        if(i<2){assert.equal(finished,0);assert.ok(!progress.includes(100));}
      }
      assert.equal((await reader.read()).done,true);
      assert.deepEqual(progress,[49,99,100]);
      assert.equal(finished,1);

      // A real transferable stream crosses the simulated service worker
      // boundary; run the page-side update guard against that lifecycle.
      let stream:ReadableStream<Uint8Array<ArrayBuffer>>|undefined,sequence=0,refuse=false;
      const timers=new Map<number,{callback:()=>void;ms:number}>();
      const globals:Record<string,unknown>={
        window:{setTimeout:(callback:()=>void,ms:number)=>{timers.set(++sequence,{callback,ms});return sequence;},clearTimeout:(id:number)=>timers.delete(id)},
        navigator:{serviceWorker:{controller:{postMessage:(m:{stream:ReadableStream},transfer:Transferable[])=>{
          stream=structuredClone(m.stream,{transfer:[m.stream]});
          const port=transfer[1] as MessagePort;port.postMessage({ok:!refuse});port.close();
        }}}},
        document:{activeElement:null,querySelector:()=>null,querySelectorAll:()=>[]},
        HTMLElement:class{},HTMLInputElement:class{},HTMLTextAreaElement:class{},
      };
      const originals=Object.fromEntries(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
      for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{configurable:true,value});
      const stop=setAppUpdateGuard(()=>true);
      const waitSafe=async()=>{for(let i=0;i<50;i++){if(updateSafe())return;await new Promise(r=>setTimeout(r,5));}assert.fail('update hold was not released');};
      const savedKey=conversationId+':'+manifest.fileId+':0',saved=files.store('chunks').get(savedKey);
      try{
        assert.equal(updateSafe(),true);
        await prepareLocalFileDownload(manifest);
        assert.equal(updateSafe(),false);
        await stream!.cancel();await waitSafe();
        assert.equal(timers.size,0);
        await prepareLocalFileDownload(manifest);
        assert.equal(updateSafe(),false);
        const active=[...timers.values()].find(timer=>timer.ms===120000);
        assert.ok(active);active.callback();
        await waitSafe();
        await assert.rejects(async()=>{const r=stream!.getReader();while(!(await r.read()).done){}},/download stopped responding/);
        assert.equal(timers.size,0);
        files.store('chunks').delete(savedKey);
        await prepareLocalFileDownload(manifest);
        await assert.rejects(stream!.getReader().read(),/incomplete/);
        await waitSafe();
        assert.equal(timers.size,0);
        files.store('chunks').set(savedKey,saved);
        refuse=true;
        await assert.rejects(prepareLocalFileDownload(manifest),/could not start/);
        await waitSafe();
        await stream!.cancel().catch(()=>{});
        assert.equal(timers.size,0);
      }finally{
        files.store('chunks').set(savedKey,saved);
        stop();
        for(const [key,descriptor] of Object.entries(originals)){
          if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);
        }
      }
    });
    await t.test('sparse huge attachment backup reads only stored chunks and refuses damaged or unavailable storage',{timeout:5000},async()=>{
      const receiver='backup-sparse-owner',sender='backup-sparse-peer',conversationId=getDeterministicConvId(receiver,sender);
      const identity=await generateIdentityBundle(),identityId='owned-vault:identity:'+receiver;
      await saveLocalMessage({id:identityId,conversationId:identityId,createdAt:0,ownerId:receiver,payload:identity});
      const bytes=new Uint8Array(LARGE_FILE_CHUNK_BYTES).fill(19);
      const file={name:'huge-partial.bin',type:'application/octet-stream',size:MAX_FILE_BYTES,slice:()=>new Blob([bytes])} as unknown as File;
      const manifest=await createEncryptedFileManifest({file,conversationId,senderUid:sender,recipientUid:receiver});
      const indices=[10,manifest.chunkCount-1];
      for(const index of indices)await storeEncryptedFileChunk({conversationId,fileId:manifest.fileId,index,chunkCount:manifest.chunkCount,data:encodeEncryptedChunk(await encryptFileChunk(file,manifest,index))});
      const key=conversationId+':'+manifest.fileId+':'+indices[0],saved=files.store('chunks').get(key);
      const envelope={id:'partial-huge',msgType:'file',senderUid:sender,recipientUid:receiver,expiresAtMs:0};
      const message={id:receiver+':'+envelope.id,conversationId,createdAt:1,ownerId:receiver,payload:{envelope,plaintext:'PAKSAP_FILE_V1:'+JSON.stringify(manifest),fileTransferComplete:false}};
      await saveLocalMessage(message);
      assert.deepEqual(await listEncryptedFileChunkIndices(conversationId,manifest.fileId,manifest.chunkCount,2),indices);
      await assert.rejects(listEncryptedFileChunkIndices(conversationId,manifest.fileId,manifest.chunkCount,1),/inventory exceeds/);
      await assert.rejects(readEncryptedFileChunk(conversationId,manifest.fileId,0),MissingEncryptedFileChunkError);
      const before=files.reads;
      const passphrase='Synthetic sparse backup passphrase';
      const blob=await createDeviceBackup(receiver,passphrase);
      assert.equal(files.reads-before,2,'backup must not walk declared but absent chunks');
      const archive=await openBackup(blob,passphrase);
      assert.deepEqual(archive.attachments[0].chunks.map(c=>c.index),indices);
      files.failGet=key;
      await assert.rejects(createDeviceBackup(receiver,passphrase),/Storage unavailable/);
      files.failGet=key;
      await assert.rejects(restoreDeviceBackup(blob,passphrase,receiver),/Storage unavailable/);
      files.store('chunks').set(key,{...saved,index:11});
      try{
        await assert.rejects(createDeviceBackup(receiver,passphrase),/chunk is damaged/);
        await assert.rejects(restoreDeviceBackup(blob,passphrase,receiver),/chunk is damaged/);
      }finally{files.store('chunks').set(key,saved);}
      await saveLocalMessage({...message,payload:{...message.payload,fileTransferComplete:true}});
      await assert.rejects(createDeviceBackup(receiver,passphrase),/Complete attachment is missing/);
      assert.ok(await readLocalMessage(identityId,receiver));
      assert.equal(files.store('chunks').get(key),saved);
    });
    await t.test('backup rejects conflicting attachment references and enforces completeness in either record order',{timeout:5000},async()=>{
      const receiver='backup-reference-owner',sender='backup-reference-peer',conversationId=getDeterministicConvId(receiver,sender);
      const identityId='owned-vault:identity:'+receiver;
      await saveLocalMessage({id:identityId,conversationId:identityId,createdAt:0,ownerId:receiver,payload:await generateIdentityBundle()});
      const file=Object.assign(new Blob(['one encrypted attachment']),{name:'reference.txt'}) as File;
      const manifest=await createEncryptedFileManifest({file,conversationId,senderUid:sender,recipientUid:receiver});
      const row=(id:string,complete:boolean,descriptor=manifest)=>({id:receiver+':'+id,conversationId,createdAt:1,ownerId:receiver,payload:{envelope:{id,msgType:'file',senderUid:sender,recipientUid:receiver,expiresAtMs:0},plaintext:'PAKSAP_FILE_V1:'+JSON.stringify(descriptor),fileTransferComplete:complete}});
      const partial=row('partial',false),complete=row('complete',true);
      await saveLocalMessage(partial);
      const passphrase='Synthetic reference backup passphrase';
      const archive=await openBackup(await createDeviceBackup(receiver,passphrase),passphrase);
      assert.equal(archive.attachments.length,1);
      assert.equal(archive.attachments[0].chunks.length,0);
      await saveLocalMessage(complete);
      await assert.rejects(createDeviceBackup(receiver,passphrase),/Complete attachment is missing/);
      const identity=archive.records.find(r=>r.id===identityId)!;
      for(const refs of [[partial,complete],[complete,partial]]){
        const backup=await sealBackup({...archive,records:[identity,...refs]},passphrase);
        await assert.rejects(restoreDeviceBackup(backup,passphrase,receiver),/Complete attachment is missing chunks in backup/);
      }
      const chunk=encodeEncryptedChunk(await encryptFileChunk(file,manifest,0));
      await storeEncryptedFileChunk({conversationId,fileId:manifest.fileId,index:0,chunkCount:manifest.chunkCount,data:chunk});
      const ok=await openBackup(await createDeviceBackup(receiver,passphrase),passphrase);
      assert.equal(ok.attachments.length,1);
      assert.equal(ok.attachments[0].chunks.length,1);
      const conflict=row('conflict',false,{...manifest,name:'different.txt'});
      await saveLocalMessage(conflict);
      const before=files.reads;
      await assert.rejects(createDeviceBackup(receiver,passphrase),/Conflicting attachment descriptors/);
      assert.equal(files.reads,before,'conflict must fail before reading attachment bytes');
      for(const refs of [[partial,conflict],[conflict,partial]]){
        const backup=await sealBackup({...ok,records:[identity,...refs]},passphrase);
        await assert.rejects(restoreDeviceBackup(backup,passphrase,receiver,undefined,true),/Conflicting attachment descriptors/);
      }
      assert.equal(files.reads,before,'conflict must fail before comparing or storing attachment bytes');
      assert.deepEqual((await readLocalMessage(conflict.id,receiver))?.payload,conflict.payload);
      assert.equal(encodeEncryptedChunk(await readEncryptedFileChunk(conversationId,manifest.fileId,0)),chunk);
    });
    await t.test('lost credential lookup is repaired only after verifying the original passphrase',async()=>{
      const account={uid:'pk_'+'1'.repeat(32),username:'recovery_fixture',displayName:'Fixture',certificate:'paksap-id-v1.fixture'};
      const password='Original synthetic passphrase 2026',lookup='paksap-device-user:'+await sha256Hex(account.username);
      await saveDeviceCredentials(account,password);
      const originalRow=history.store('messages').get(credentialsId(account.uid));
      cache.delete(lookup);
      assert.equal(await findLocalUid(' RECOVERY_FIXTURE '),account.uid);
      assert.equal(cache.has(lookup),false);
      await assert.rejects(unlockDeviceCredentials(account.username,'wrong passphrase fixture'),/Incorrect passphrase/);
      assert.equal(cache.has(lookup),false);
      await assert.rejects(saveDeviceCredentials({...account,uid:'pk_'+'2'.repeat(32)},password),/already used/);
      assert.deepEqual(await unlockDeviceCredentials(account.username,password),account);
      assert.equal(cache.get(lookup),account.uid);
      assert.equal(history.store('messages').get(credentialsId(account.uid)),originalRow);
    });
    await t.test('a stale username index can be repaired without changing another account',async()=>{
      const account={uid:'pk_'+'7'.repeat(32),username:'stale_fixture',displayName:'Fixture',certificate:'paksap-id-v1.fixture'};
      const other={uid:'pk_'+'8'.repeat(32),username:'other_fixture',displayName:'Other fixture',certificate:'paksap-id-v1.fixture'};
      const password='Synthetic stale lookup passphrase',lookup='paksap-device-user:'+await sha256Hex(account.username);
      await saveDeviceCredentials(account,password);await saveDeviceCredentials(other,password);
      const before=history.store('messages').get(credentialsId(other.uid));
      cache.set(lookup,other.uid);
      assert.equal(await findLocalUid(account.username),account.uid);
      await assert.rejects(unlockDeviceCredentials(account.username,'wrong passphrase fixture'),/Incorrect passphrase/);
      assert.equal(cache.get(lookup),other.uid);
      assert.deepEqual(await unlockDeviceCredentials(account.username,password),account);
      assert.equal(cache.get(lookup),account.uid);
      assert.equal(history.store('messages').get(credentialsId(other.uid)),before);
      const reserved='pk_'+'9'.repeat(32),lost='missing_fixture',lostLookup='paksap-device-user:'+await sha256Hex(lost);
      cache.set(lostLookup,reserved);
      assert.equal(await findLocalUid(lost),reserved);
      await assert.rejects(saveDeviceCredentials({...account,uid:'pk_'+'a'.repeat(32),username:lost},password),/already used/);
    });
    await t.test('lost guest lookup recovers the original account and ambiguous guests fail safely',async()=>{
      const guest={uid:'pk_'+'3'.repeat(32),username:'guest.'+'a'.repeat(24),displayName:'Fixture Guest',certificate:'paksap-id-v1.fixture'};
      const password='A'.repeat(24),lookup='paksap-device-user:'+await sha256Hex(guest.username),guestIndex='paksap-device-guest-v1';
      await saveDeviceCredentials(guest,password);await saveGuestRecord(guest,password);
      cache.delete(lookup);cache.delete(guestIndex);
      const recovered=await loadGuestRecord();
      assert.equal(recovered?.uid,guest.uid);
      assert.equal(cache.get(guestIndex),guest.uid);
      assert.deepEqual(await unlockDeviceCredentials(guest.username,password),guest);
      assert.equal(cache.get(lookup),guest.uid);
      const stale='pk_'+'0'.repeat(32);
      cache.set(guestIndex,stale);cache.set(lookup,stale);
      assert.equal((await loadGuestRecord())?.uid,guest.uid);
      assert.equal(cache.get(guestIndex),guest.uid);
      assert.deepEqual(await unlockDeviceCredentials(guest.username,password),guest);
      assert.equal(cache.get(lookup),guest.uid);
      cache.set(guestIndex,'invalid-index');
      assert.equal((await loadGuestRecord())?.uid,guest.uid);
      assert.equal(cache.get(guestIndex),guest.uid);
      const other='pk_'+'4'.repeat(32),id=guestRecordId(other);
      await saveLocalMessage({id,ownerId:other,conversationId:id,createdAt:0,payload:{...recovered,uid:other}});
      cache.delete(guestIndex);
      await assert.rejects(loadGuestRecord(),/Multiple guest accounts/);
      assert.equal(cache.has(guestIndex),false);
      assert.ok(await readLocalMessage(guestRecordId(guest.uid),guest.uid));
      assert.ok(await readLocalMessage(id,other));
      cache.set(guestIndex,guest.uid);
      await assert.rejects(loadGuestRecord(),/Multiple guest accounts/);
      assert.equal(cache.get(guestIndex),guest.uid,'ambiguous recovery must not rewrite the existing selector');
      await assert.rejects(saveGuestRecord(guest,password),/Multiple guest accounts/);
      assert.ok(await readLocalMessage(guestRecordId(guest.uid),guest.uid));
      assert.ok(await readLocalMessage(id,other));
    });
    await t.test('two intact credentials with the same username are never resolved arbitrarily',async()=>{
      const username='conflicting_fixture',password='Synthetic duplicate passphrase',lookup='paksap-device-user:'+await sha256Hex(username);
      const owners=['pk_'+'5'.repeat(32),'pk_'+'6'.repeat(32)];
      for(const uid of owners){
        const id=credentialsId(uid),payload=await sealDeviceCredentials({uid,username,displayName:'Synthetic fixture',certificate:'paksap-id-v1.fixture'},password);
        await saveLocalMessage({id,ownerId:uid,conversationId:id,createdAt:0,payload});
      }
      await assert.rejects(unlockDeviceCredentials(username,password),/Multiple saved accounts/);
      assert.equal(cache.has(lookup),false);
      // A valid cached selector must not hide an ambiguous encrypted vault.
      for(const uid of owners){
        cache.set(lookup,uid);
        await assert.rejects(findLocalUid(username),/Multiple saved accounts/);
        await assert.rejects(unlockDeviceCredentials(username,password),/Multiple saved accounts/);
        assert.equal(cache.get(lookup),uid);
      }
      for(const uid of owners)assert.ok(await readLocalMessage(credentialsId(uid),uid));
    });
  }finally{
    for(const [key,descriptor] of original){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor);
      else delete (globalThis as any)[key];
    }
  }
});
