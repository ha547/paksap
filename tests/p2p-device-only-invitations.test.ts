import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/device-p2p.html',import.meta.url),'utf8');
const raw=html.split('// PROTOCOL_START')[1].split('// PROTOCOL_END')[0];
const mod=await import('data:text/javascript;base64,'+Buffer.from(raw+'\nexport {makeIdentity,signInvite,verifyInvite,iceConfig,directSdp,canAcceptRestart,summarizeMedia,mediaState,parseDeviceContactLink,deviceContactFragment};').toString('base64'));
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

test('signed recovery rounds prevent stale or cross-call restart replay',async()=>{
  const raw=await mod.signInvite(A,{kind:'restart-offer',round:2,mode:'video',callId,to:B.address,sdp,created:now});
  const restart=await mod.verifyInvite(raw,B.address,A.address,now);
  const recipient={answered:true,callId,mode:'video',role:'incoming',round:1};
  assert.equal(mod.canAcceptRestart(restart,recipient),true);
  assert.equal(mod.canAcceptRestart(restart,{...recipient,round:2}),false);
  assert.equal(mod.canAcceptRestart(restart,{...recipient,callId:crypto.randomUUID()}),false);
  const p=JSON.parse(raw);p.round=3;await assert.rejects(()=>mod.verifyInvite(JSON.stringify(p),B.address,A.address,now),/signature/);
  const answer=await mod.signInvite(B,{kind:'restart-answer',round:2,mode:'video',callId,to:A.address,sdp,created:now});
  const verified=await mod.verifyInvite(answer,A.address,B.address,now);
  assert.equal(mod.canAcceptRestart(verified,{...recipient,role:'outgoing',round:2,awaitingRestart:true}),true);
  assert.equal(mod.canAcceptRestart(verified,{...recipient,role:'outgoing',round:3,awaitingRestart:true}),false);
  assert.equal(mod.canAcceptRestart(verified,{...recipient,role:'outgoing',round:2,awaitingRestart:false}),false);
});
test('quality status reflects actual inbound media data and interval packet loss',()=>{
  const first=mod.summarizeMedia([{type:'inbound-rtp',kind:'audio',bytesReceived:100,packetsReceived:10},{type:'inbound-rtp',kind:'video',bytesReceived:1200,framesDecoded:2,packetsReceived:20}],null);
  assert.equal(first.audio,true);assert.equal(first.video,true);assert.equal(first.frames,true);
  const next=mod.summarizeMedia([{type:'inbound-rtp',kind:'audio',bytesReceived:200,packetsReceived:18,packetsLost:2},{type:'inbound-rtp',kind:'video',bytesReceived:1200,framesDecoded:2,packetsReceived:20}],first.sums);
  assert.equal(next.audio,true);assert.equal(next.video,false);assert.equal(next.frames,false);assert.equal(next.loss,20);
});
test('older browser ICE state is supported without claiming modern DTLS media prematurely',()=>{
  assert.equal(mod.mediaState({iceConnectionState:'completed'}),'connected');
  assert.equal(mod.mediaState({connectionState:'connecting',iceConnectionState:'completed'}),'connecting');
  assert.equal(mod.mediaState({connectionState:'connected',iceConnectionState:'failed'}),'failed');
});
test('concurrent independent invitations remain isolated across 128 device pairs',async()=>{
  await Promise.all(Array.from({length:128},async()=>{
    const [a,b]=await Promise.all([mod.makeIdentity(),mod.makeIdentity()]);
    const id=crypto.randomUUID();
    const raw=await mod.signInvite(a,{kind:'offer',mode:'audio',callId:id,to:b.address,sdp});
    const verified=await mod.verifyInvite(raw,b.address,a.address);
    assert.equal(verified.callId,id);assert.equal(verified.to,b.address);
    const answer=await mod.signInvite(b,{kind:'answer',mode:'audio',callId:id,to:a.address,sdp});
    assert.equal((await mod.verifyInvite(answer,a.address,b.address)).from,b.address);
  }));
});

 test('public contact links carry only exact device IDs and are not call credentials',()=>{
  const fragment=mod.deviceContactFragment(A.address);assert.equal(mod.parseDeviceContactLink(fragment),A.address);
  assert.equal(mod.parseDeviceContactLink(fragment+'&sdp=secret'),null);assert.equal(mod.parseDeviceContactLink('#contact=short'),null);
  assert.throws(()=>mod.deviceContactFragment('invalid'));
 });
 test('independent mode is reached from account, Calls and Contacts without a separate login',()=>{
  const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');const gate=readFileSync(new URL('../src/components/AuthGate.tsx',import.meta.url),'utf8');
  assert.match(app,/onOpenIndependent\(\)/);assert.match(app,/paksap-device-calls/);assert.match(app,/paksap-device-contacts/);assert.doesNotMatch(gate,/id="paksap-independent-mode"/);assert.match(gate,/id="paksap-downloads-link"/);
  assert.match(html,/contact-records-v1/);assert.match(html,/contact:\s*['"]/);assert.doesNotMatch(html,/contacts\.slice\(-1000\)/);
 });
