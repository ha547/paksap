import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,copyFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildDeviceDiscovery} from '../scripts/build-device-discovery.mjs';
import {createDiscoveryNode,makeExchange,presence,verifyPresence,seal,openSignal,verifySignal,normalizeNodes,nodeOwners,signValue,challengeValue,digest,b64} from '../public/paksap-discovery-node.mjs';

async function identity(){const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);const bytes=await crypto.subtle.exportKey('spki',pair.publicKey);return {address:await digest(bytes),publicKey:b64(bytes),privateKey:pair.privateKey};}
const A=await identity(),B=await identity(),C=await identity();
const BX=await makeExchange();
test('presence cannot be substituted for another device or encrypted key',async()=>{
 const p=await presence(B,BX);assert.ok(await verifyPresence(p,B.address));assert.equal(await verifyPresence(p,A.address),false);
 const c=await presence(C,await makeExchange());assert.equal(await verifyPresence({...p,key:c.key},B.address),false);
});
test('encrypted negotiation is readable only by intended device; modifications fail',async()=>{
 const p=await presence(B,BX),raw='signed SDP with private ICE candidates';
 const packet=await seal(A,p,raw);assert.ok(await verifySignal(packet));assert.doesNotMatch(JSON.stringify(packet),/private ICE/);
 assert.equal(await openSignal(packet,B,BX),raw);
 await assert.rejects(openSignal(packet,C,await makeExchange()));await assert.rejects(openSignal(packet,B,await makeExchange()));
 await assert.rejects(openSignal({...packet,cipher:packet.cipher.slice(0,-2)+'AA'},B,BX));
 assert.equal(await verifySignal(packet,packet.expires+1),false);
});
test('distributed rendezvous hashing is order invariant and spreads IDs across user nodes',async()=>{
 const nodes=normalizeNodes(['https://one.example','https://two.example','https://three.example','https://four.example']);
 assert.deepEqual(await nodeOwners(A.address,nodes),await nodeOwners(A.address,[...nodes].reverse()));
 const bins=new Set<string>();for(let i=0;i<128;i++){const id=await digest('device'+i);const owners=await nodeOwners(id,nodes);assert.equal(owners.length,2);bins.add(owners[0]);}assert.equal(bins.size,4);
 assert.throws(()=>normalizeNodes(['http://remote.example']));assert.throws(()=>normalizeNodes(['https://username@example.com']));
});
test('independent user nodes exchange authenticated encrypted signaling by device ID',async()=>{
 const servers=[createDiscoveryNode(),createDiscoveryNode(),createDiscoveryNode()];
 try{
  const nodes=await Promise.all(servers.map(s=>new Promise<string>(resolve=>s.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+((s.address() as any).port))))));
  const post=async(url:string,route:string,body:any)=>{const r=await fetch(url+'/v1/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,...await r.json()}};
  const bOwners=await nodeOwners(B.address,nodes),p=await presence(B,BX),sessions=new Map<string,string>();
  for(const url of bOwners){
   const {nonce}=await post(url,'challenge',{id:B.address});
   const proof=await signValue(B.privateKey,challengeValue(p,nonce));
   const r=await post(url,'register',{presence:p,nonce,proof});assert.equal(r.status,200);sessions.set(url,r.token);
   assert.equal((await post(url,'register',{presence:p,nonce,proof})).status,403,'registration challenge is single use');
  }
  const outsider=nodes.find(n=>!bOwners.includes(n))!;
  assert.equal((await post(outsider,'lookup',{id:B.address})).status,404);
  const signal=await seal(A,p,'authenticated offer');
  assert.equal((await post(bOwners[0],'signal',signal)).status,200);
  assert.equal((await post(bOwners[0],'signal',{...signal,to:C.address})).status,404);
  assert.equal((await post(bOwners[1],'signal',{...signal,cipher:'tampered'})).status,403);
  assert.equal((await post(bOwners[1],'signal',signal)).status,200);
  for(const url of bOwners){
   assert.equal((await post(url,'poll',{id:B.address,token:'stolen'})).status,403);
   const r=await post(url,'poll',{id:B.address,token:sessions.get(url),ack:[]});
   assert.equal(r.messages.length,1);assert.equal(await openSignal(r.messages[0],B,BX),'authenticated offer');
   assert.equal((await post(url,'poll',{id:B.address,token:sessions.get(url),ack:[]})).messages.length,1,'unacknowledged signal survives lost response');
   assert.equal((await post(url,'poll',{id:B.address,token:sessions.get(url),ack:[signal.id]})).messages.length,0);
   assert.equal((await post(url,'leave',{id:B.address,token:sessions.get(url)})).status,200);
   assert.equal((await post(url,'lookup',{id:B.address})).status,404);
  }
 }finally{await Promise.all(servers.map(s=>new Promise<void>(resolve=>{s.closeAllConnections();s.close(()=>resolve());})));}
});
test('build emits local manual mode with strict CSP and an opt-in automatic UI, without default discovery nodes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'paksap-discovery-'));
 try{
  copyFileSync(new URL('../public/device-p2p.html',import.meta.url),join(dir,'device-p2p.html'));copyFileSync(new URL('../public/paksap-discovery-node.mjs',import.meta.url),join(dir,'paksap-discovery-node.mjs'));
  buildDeviceDiscovery(dir);const html=readFileSync(join(dir,'device-discovery.html'),'utf8');
  assert.match(html,/id="auto-call"/);assert.match(html,/id="ring-accept"/);assert.match(html,/Discovery off/);assert.match(html,/id="discovery-enable"/);
  assert.doesNotMatch(html,/turns?:\/\//i);assert.match(html,/iceTransportPolicy:'all'/);
  const source=readFileSync(join(dir,'device-p2p.html'),'utf8');assert.match(source,/connect-src 'none'/);
  assert.doesNotMatch(source,/\bfetch\s*\(/);
  new Function(html.match(/<script[^>]*>([\s\S]*?)<\/script>/)![1]);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
