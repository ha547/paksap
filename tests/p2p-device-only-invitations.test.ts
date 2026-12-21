import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/device-p2p.html',import.meta.url),'utf8');
const raw=html.split('// PROTOCOL_START')[1].split('// PROTOCOL_END')[0];
const mod=await import('data:text/javascript;base64,'+Buffer.from(raw+'\nexport {makeIdentity,signInvite,verifyInvite,iceConfig,directSdp};').toString('base64'));
const A=await mod.makeIdentity(),B=await mod.makeIdentity(),C=await mod.makeIdentity();
const now=Date.now();
const callId=crypto.randomUUID();
const sdp='v=0\r\na=fingerprint:sha-256 01:02\r\na=candidate:1 1 udp 2122260223 192.0.2.1 5000 typ host\r\n';
const offer=()=>mod.signInvite(A,{kind:'offer',mode:'video',callId,to:B.address,sdp,created:now});
test('local device identities use distinct addresses and nonextractable private keys',async()=>{
  assert.notEqual(A.address,B.address);assert.match(A.address,/^[a-f0-9]{64}$/);
  assert.equal(A.privateKey.extractable,false);
  await assert.rejects(()=>crypto.subtle.exportKey('pkcs8',A.privateKey));
});
test('signed offer and answer authenticate both devices without a server',async()=>{
  const raw=await offer();
  const verified=await mod.verifyInvite(raw,B.address,A.address,now);
  assert.equal(verified.sdp,sdp);assert.equal(verified.callId,callId);
  const answer=await mod.signInvite(B,{kind:'answer',mode:'video',callId,to:A.address,sdp,created:now});
  assert.equal((await mod.verifyInvite(answer,A.address,B.address,now)).kind,'answer');
});
test('offer cannot authenticate a different contact or device',async()=>{
  const raw=await offer();
  await assert.rejects(()=>mod.verifyInvite(raw,C.address,A.address,now));
  await assert.rejects(()=>mod.verifyInvite(raw,B.address,C.address,now));
});
test('tampering with SDP or switching signed offer type is rejected',async()=>{
  const p=JSON.parse(await offer());p.sdp=sdp.replace('5000','5001');
  await assert.rejects(()=>mod.verifyInvite(JSON.stringify(p),B.address,A.address,now),/signature/);
  const q=JSON.parse(await offer());q.kind='answer';
  await assert.rejects(()=>mod.verifyInvite(JSON.stringify(q),B.address,A.address,now),/signature/);
});
test('expiry, malformed data and unexpected relay candidates are rejected',async()=>{
  const raw=await offer();await assert.rejects(()=>mod.verifyInvite(raw,B.address,A.address,now+16*60000));
  await assert.rejects(()=>mod.verifyInvite('x',B.address,A.address,now));
  await assert.rejects(()=>mod.signInvite(A,{kind:'offer',mode:'audio',callId,to:B.address,sdp:sdp.replace('typ host','typ relay'),created:now}));
  assert.deepEqual(mod.iceConfig(true).iceServers,[]);
  assert.ok(mod.iceConfig(false).iceServers.every((s:{urls:string})=>s.urls.startsWith('stun:')));
});
test('standalone mode has no remote scripts, HTTP fetch, websocket or server API client',()=>{
  assert.doesNotMatch(html,/<script[^>]+src=/i);
  assert.doesNotMatch(html,/\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(/);
  assert.match(html,/connect-src 'none'/);
  assert.match(html,/indexedDB\.open/);
  assert.match(html,/RTCPeerConnection/);
});
