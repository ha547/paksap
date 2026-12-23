import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,copyFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildDeviceDiscovery} from '../scripts/build-device-discovery.mjs';
import {createDiscoveryNode,makeExchange,presence,verifyPresence,seal,openSignal,verifySignal,normalizeNodes,nodeOwners,signValue,challengeValue,digest,b64,makeSetupLink,readSetupLink,sameNodeList} from '../public/paksap-discovery-node.mjs';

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
 assert.ok('cipher' in packet && typeof packet.cipher==='string');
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

test('signed device setup links carry only public configuration and are independently authenticated',async()=>{
 const nodes=['https://peer-two.example','https://peer-one.example'];
 const now=Date.now(),hash=await makeSetupLink(A,nodes,now);
 const decoded=await readSetupLink(hash,now);
 assert.equal(decoded.id,A.address);assert.deepEqual(decoded.nodes,[...nodes].sort());
 const record=JSON.parse(Buffer.from(hash.slice(6),'base64url').toString());
 assert.deepEqual(Object.keys(record).sort(),['created','expires','id','nodes','pub','sig']);
 assert.equal(sameNodeList(decoded.nodes,[...nodes].sort()),true);assert.equal(sameNodeList(decoded.nodes,nodes),false);
 const forged='#join='+Buffer.from(JSON.stringify({...record,nodes:['https://untrusted.example']})).toString('base64url');
 await assert.rejects(readSetupLink(forged,now),/signature/);
 await assert.rejects(readSetupLink(hash,record.expires+1),/Expired/);
 await assert.rejects(makeSetupLink(A,['http://127.0.0.1:8787']),/HTTPS/);
});
test('automatic setup is locally stored and does not silently activate an unapproved network',()=>{
 const dir=mkdtempSync(join(tmpdir(),'paksap-auto-'));
 try{
  copyFileSync(new URL('../public/device-p2p.html',import.meta.url),join(dir,'device-p2p.html'));copyFileSync(new URL('../public/paksap-discovery-node.mjs',import.meta.url),join(dir,'paksap-discovery-node.mjs'));
  buildDeviceDiscovery(dir);const html=readFileSync(join(dir,'device-discovery.html'),'utf8');
  assert.match(html,/id="remember-discovery"/);assert.match(html,/id="share-setup"/);assert.match(html,/discovery-preference-v2/);
  assert.match(html,/if\(resumeApproved&&sameNodeList\(approved,incoming.nodes\)\)/);
  assert.match(html,/if\(resumeApproved&&hostAllowed\)void startDiscovery\(\)/);
  assert.match(html,/Signed setup link verified/);
  assert.match(html,/paksap-discovery-host/);assert.match(html,/navigator.locks.request/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('regular account and guest share a persistent same-origin discovery document and local auth gates',()=>{
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 const gate=readFileSync(new URL('../src/components/AuthGate.tsx',import.meta.url),'utf8');
 const bridge=readFileSync(new URL('../src/components/IntegratedDeviceDiscovery.tsx',import.meta.url),'utf8');
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const client=readFileSync(new URL('../scripts/device-discovery-client.js',import.meta.url),'utf8');
 assert.match(app,/<IntegratedDeviceDiscovery open=\{open\}/);
 assert.match(app,/onOpenIndependentP2P=\{openIndependentP2P\}/);assert.doesNotMatch(gate,/id="paksap-independent-mode"/);
 assert.match(bridge,/src="\/device-discovery.html\?embedded=1"/);
 assert.match(bridge,/event.origin!==window.location.origin\|\|event.source!==frame.current\?\.contentWindow/);
 assert.match(bridge,/state.active\|\|state.busy\|\|state.ringing/);
 assert.match(server,/deviceDiscovery=req.path==='\/device-discovery.html'/);
 assert.match(server,/frame-ancestors 'self'/);assert.match(server,/reelPlayer\|\|deviceDiscovery\?'SAMEORIGIN':'DENY'/);
 assert.match(client,/event.origin!==location.origin\|\|event.source!==window.parent/);
 assert.match(client,/if\(!hostAllowed\)\{if\(active\)stop/);
 assert.match(client,/if\(!newCallAllowed\(\)\|\|active\|\|busy\|\|pendingRing/);
});

test('bounded fallback replicas and authenticated long polling deliver without idle repeated requests',async()=>{
 const servers=Array.from({length:4},()=>createDiscoveryNode());
 try{
  const nodes=await Promise.all(servers.map(s=>new Promise<string>(resolve=>s.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+((s.address() as any).port))))));
  const post=async(url:string,route:string,body:any)=>{const r=await fetch(url+'/v1/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,...await r.json()}};
  const candidates=await nodeOwners(B.address,nodes,4),p=await presence(B,BX);
  const url=candidates[2]; // Assume both primary owners are unavailable.
  const {nonce}=await post(url,'challenge',{id:B.address});
  const {token}=await post(url,'register',{presence:p,nonce,proof:await signValue(B.privateKey,challengeValue(p,nonce))});
  const found=await Promise.all(candidates.map(n=>post(n,'lookup',{id:B.address})));
  assert.equal(found.filter(x=>x.status===200).length,1);assert.ok(await verifyPresence(found[2].presence,B.address));
  const manifest=await post(url,'network',{});assert.deepEqual(manifest.nodes,[url]);
  assert.equal((await post(url,'poll',{id:B.address,token:'wrong',waitMs:10000})).status,403);
  let resolved=false;const waiting=post(url,'poll',{id:B.address,token,ack:[],waitMs:5000}).then(r=>{resolved=true;return r;});
  await new Promise(resolve=>setTimeout(resolve,100));assert.equal(resolved,false);
  const packet=await seal(A,p,'fallback offer');
  assert.equal((await post(url,'signal',packet)).status,200);
  const received=await waiting;assert.equal(received.status,200);assert.equal(await openSignal(received.messages[0],B,BX),'fallback offer');
  const replay=await post(url,'poll',{id:B.address,token,ack:[]});assert.equal(replay.messages.length,1);
  const idle=await post(url,'poll',{id:B.address,token,ack:[packet.id],waitMs:30});assert.deepEqual(idle.messages,[]);
  const leaving=post(url,'poll',{id:B.address,token,waitMs:5000});await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal((await post(url,'leave',{id:B.address,token})).status,200);assert.equal((await leaving).status,403);
 }finally{await Promise.all(servers.map(s=>new Promise<void>(resolve=>{s.closeAllConnections();s.close(()=>resolve());})));}
});
