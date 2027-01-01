import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectCallRouter} from '../src/server/directCallRouter';
import {callDiscoveryServers,directRemoteDescription,isRelayCandidate,directCallCandidates,waitForMappedRoute} from '../src/services/signalingRecovery';
import {directRoomSession} from '../src/services/directRoomSession';

test('one-to-one calls keep direct discovery on different UDP ports without adding providers or relays',()=>{
  const servers=['stun:stun.l.google.com:19302','stun:stun1.l.google.com:19302','stun:stun2.l.google.com:19302','stun:stun.cloudflare.com:3478','turn:relay.invalid'].map(urls=>({urls}));
  const filtered=callDiscoveryServers(servers,[]);
  const urls=filtered.flatMap(s=>s.urls);
  assert.equal(urls.length,4);
  for(const url of ['stun:stun.l.google.com:19302','stun:stun.cloudflare.com:3478','stun:stun.cloudflare.com:443'])assert.ok(urls.includes(url));
  assert.ok(urls.every(url=>url.startsWith('stun:')));
  assert.equal(servers[2].urls,'stun:stun2.l.google.com:19302');
  assert.deepEqual(callDiscoveryServers(filtered,[]),filtered);
  assert.deepEqual(callDiscoveryServers([{urls:'turn:relay.invalid'}],[{urls:'stun:[2001:db8::1]:3478'}]),[{urls:['stun:[2001:db8::1]:3478']}]);
});

const ipv6='candidate:1 1 udp 500 2001:db8::1 4567 typ host';
const srflx='candidate:2 1 udp 400 192.0.2.2 5678 typ srflx raddr 100.64.0.1 rport 1234';
const relay='candidate:3 1 udp 100 192.0.2.3 9876 typ relay raddr 0.0.0.0 rport 0';
test('an older peer cannot introduce relay addresses through SDP or trickled candidates',()=>{
  for(const separator of ['\n','\r\n']){
    const direct=['v=0','a='+ipv6,'a='+srflx,'a=end-of-candidates',''];
    const sdp=[...direct.slice(0,2),'a='+relay,...direct.slice(2)].join(separator);
    for(const type of ['offer','answer'] as const)assert.equal(directRemoteDescription({type,sdp}).sdp,direct.join(separator));
  }
  assert.equal(isRelayCandidate(relay),true);
  assert.equal(isRelayCandidate(ipv6),false);
  assert.equal(isRelayCandidate(srflx),false);
});

test('only the answering socket can retry a lost answer after caller reconnects, with bounded repeats and a private key',()=>{
  const events:{socket:string;signal:Record<string,unknown>}[]=[];
  const router=new DirectCallRouter<string>((socket,signal)=>events.push({socket,signal}),()=>true);
  const callId='answer_loss',callerKey='a'.repeat(32),calleeKey='b'.repeat(32);
  assert.ok(router.offer('caller','alice','bob',['phone','laptop'],{type:'call:incoming',callId,sdp:{type:'offer',sdp:'offer'}},false,callerKey));
  const answer={type:'call:answer',callId,resumeKey:calleeKey,sdp:{type:'answer',sdp:'one'},signature:'signed'};
  router.route('phone','bob','alice',answer);
  router.disconnect('caller');
  const replay={...answer,retry:true};
  router.route('phone','bob','alice',replay);
  router.route('caller2','alice','bob',{type:'call:resume',callId,resumeKey:callerKey});
  const before=events.length;
  router.route('laptop','bob','alice',replay);
  router.route('phone','bob','alice',answer);
  router.route('phone','bob','alice',{...replay,resumeKey:'c'.repeat(32)});
  router.route('phone','bob','alice',{...replay,sdp:{type:'answer',sdp:'x'.repeat(60001)}});
  assert.equal(events.length,before);
  for(let i=0;i<10;i++)router.route('phone','bob','alice',replay);
  assert.equal(events.length,before+3);
  for(const {socket,signal} of events.slice(before)){
    assert.equal(socket,'caller2');
    assert.equal(signal.signature,'signed');
    assert.equal(signal.fromUid,'bob');
    assert.ok(!('resumeKey' in signal));
  }
});

test('the first restart closes the initial answer retry window',()=>{
  const events:string[]=[];
  const r=new DirectCallRouter<string>((_,s)=>events.push(String(s.type)),()=>true);
  const callId='setup',resumeKey='d'.repeat(32);
  assert.ok(r.offer('a','alice','bob',['b'],{type:'call:incoming',callId,sdp:{type:'offer',sdp:'first'}}));
  const answer={type:'call:answer',callId,resumeKey,sdp:{type:'answer',sdp:'first'}};
  r.route('b','bob','alice',answer);
  r.route('a','alice','bob',{type:'call:restart_offer',callId,sdp:{type:'offer',sdp:'next'}});
  r.route('b','bob','alice',{...answer,retry:true});
  assert.deepEqual(events,['call:incoming','call:answer','call:restart_offer']);
});

function fixture(offerer:boolean){
  const messages:{kind:string;round?:number}[]=[],added:string[]=[];
  let current=true;
  const state={
    localDescription:null as RTCSessionDescriptionInit|null,
    remoteDescription:null as RTCSessionDescriptionInit|null,
    onicecandidate:(_e:unknown)=>{},
    signalingState:'stable',connectionState:'connecting',iceConnectionState:'checking',
    createOffer:async({iceRestart}:{iceRestart:boolean})=>({type:'offer',sdp:iceRestart?'again':'initial'}),
    createAnswer:async()=>({type:'answer',sdp:'response'}),
    async setLocalDescription(s:RTCSessionDescriptionInit){
      this.localDescription=s.type==='rollback'?null:{...s,sdp:s.sdp+'\r\na='+srflx+'\r\n'};
      this.signalingState=s.type==='offer'?'have-local-offer':'stable';
      if(s.type!=='rollback')this.onicecandidate({candidate:{type:'srflx',toJSON:()=>({candidate:srflx})}});
    },
    async setRemoteDescription(s:RTCSessionDescriptionInit){this.remoteDescription=s;this.signalingState=s.type==='answer'?'stable':'have-remote-offer';},
    async addIceCandidate(c:RTCIceCandidateInit){added.push(c.candidate!);}
  };
  const pc=state as unknown as RTCPeerConnection;
  const link=directRoomSession(pc,offerer,()=>current,m=>messages.push(m));
  return {pc,link,messages,added,stop:()=>{current=false;}};
}
test('guest ICE waits for the matching SDP, replays once and skips relay candidates',async()=>{
  const {link,messages,added}=fixture(false);
  await link.start();
  for(const candidate of [ipv6,relay])await link.receive({kind:'ice',candidate:{candidate}});
  assert.deepEqual(added,[]);
  await link.receive({kind:'offer',sdp:{type:'offer',sdp:'one'}});
  assert.deepEqual(added,[ipv6]);
  assert.deepEqual(messages.map(m=>m.kind),['answer','ice']);
  link.batch.replay();link.batch.replay();
  assert.deepEqual(messages.map(m=>m.kind),['answer','ice','ice']);
  await link.recover();await link.recover();
  assert.equal(messages.at(-1)?.kind,'restart_request');
  assert.equal(messages.length,4);
});

test('guest recovery replaces a lost offer safely and ignores a late answer or replaced session',async()=>{
  const {pc,link,messages,stop,added}=fixture(true);
  await link.start();
  assert.equal(link.repeatSetup(),true);
  await link.receive({kind:'answer',round:1,sdp:{type:'answer',sdp:'original'}});
  assert.equal(link.repeatSetup(),false);
  await link.recover();
  assert.deepEqual(messages.map(m=>[m.kind,m.round]),[['offer',1],['ice',1],['offer',1],['offer',2],['ice',2]]);
  await link.receive({kind:'answer',round:1,sdp:{type:'answer',sdp:'stale'}});
  assert.equal(pc.signalingState,'have-local-offer');
  await link.receive({kind:'ice',round:1,candidate:{candidate:ipv6}});
  await link.receive({kind:'ice',round:2,candidate:{candidate:srflx}});
  await link.receive({kind:'answer',round:2,sdp:{type:'answer',sdp:'current'}});
  assert.equal(pc.remoteDescription?.sdp,'current');
  assert.deepEqual(added,[srflx]);
  stop();
  await link.receive({kind:'ice',candidate:{candidate:ipv6}});
  await link.recover();
  assert.deepEqual(added,[srflx]);
  assert.equal(messages.length,5);
});

test('room recovery does not renegotiate a working path',async()=>{
  const {pc,link,messages}=fixture(true);
  Object.assign(pc,{connectionState:'connected',iceConnectionState:'completed'});
  await link.recover();
  await link.receive({kind:'restart_request'});
  assert.deepEqual(messages,[]);
});

test('guest answer retry keeps the same negotiation when the first reply is lost',async()=>{
  const {link,messages,stop}=fixture(false);
  const offer={kind:'offer',round:1,sdp:{type:'offer' as const,sdp:'first'}};
  await link.receive(offer);
  assert.equal(link.repeatSetup(),true);
  await link.receive(offer);
  assert.deepEqual(messages.map(m=>[m.kind,m.round]),[['answer',1],['ice',1],['answer',1],['answer',1]]);
  stop();
  assert.equal(link.repeatSetup(),false);
  await link.receive(offer);
  assert.equal(messages.length,4);
});

function networkPeer(){
  const state=Object.assign(new EventTarget(),{
    signalingState:'stable',iceGatheringState:'complete',connectionState:'connecting',
    iceConnectionState:'checking',remoteDescription:{type:'offer',sdp:'peer'},
    localDescription:null as RTCSessionDescriptionInit|null,
    async setLocalDescription(sdp:RTCSessionDescriptionInit){this.localDescription=sdp;}
  });
  const pc=state as unknown as RTCPeerConnection;
  const emit=(candidate:string)=>{
    pc.onicecandidate?.({candidate:{toJSON:()=>({candidate})}} as RTCPeerConnectionIceEvent);
    state.dispatchEvent(new Event('icecandidate'));
  };
  return {pc,state,emit};
}
test('both restart descriptions carry a late Wi-Fi mapping before trickled addresses, even after a stale complete state',async()=>{
  for(const type of ['offer','answer'] as const){
    const {pc,state,emit}=networkPeer(),events:string[]=[];
    const batch=directCallCandidates(pc,c=>events.push(c.candidate!));
    batch.announce();
    const base='v=0\r\na=ice-ufrag:new\r\n';
    const started=batch.restart({type,sdp:base},()=>true,d=>events.push(d.sdp!));
    await Promise.resolve();
    state.iceGatheringState='gathering';
    state.dispatchEvent(new Event('icegatheringstatechange'));
    emit(ipv6);emit(relay);
    await Promise.resolve();
    assert.deepEqual(events,[]);
    const mapped=base+'a='+srflx+'\r\n';
    state.localDescription={type,sdp:mapped};
    emit(srflx);
    await started;
    assert.deepEqual(events,[mapped,ipv6,srflx]);
  }
});
test('slow external addresses are retried once each, with no relay or repeats after connection',()=>{
  const {pc,state,emit}=networkPeer(),sent:string[]=[];
  const batch=directCallCandidates(pc,c=>sent.push(c.candidate!));
  batch.announce();
  emit(ipv6);batch.replay();emit(srflx);emit(relay);
  batch.replay();batch.replay();
  assert.deepEqual(sent,[ipv6,ipv6,srflx,srflx]);
  state.connectionState='connected';state.iceConnectionState='connected';
  emit(ipv6);batch.replay();
  assert.equal(sent.length,5);
});
test('no STUN response has a deadline and a closed or replaced call cannot publish a queued restart',async()=>{
  const {pc,state,emit}=networkPeer();
  await waitForMappedRoute(pc,5);
  let active=true;
  const sent:string[]=[];
  const batch=directCallCandidates(pc,()=>sent.push('ice'));
  const started=batch.restart({type:'offer',sdp:'v=0'},()=>active,()=>sent.push('sdp'));
  await Promise.resolve();
  emit(ipv6);
  active=false;state.signalingState='closed';
  state.dispatchEvent(new Event('signalingstatechange'));
  await started;
  assert.deepEqual(sent,[]);
});
