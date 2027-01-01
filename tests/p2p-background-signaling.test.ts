import test from 'node:test';
import assert from 'node:assert/strict';
import {watchInitialCall,initialIceStalled,shouldPingSignaling,callIceNeedsRecovery,callCanRecover,callMediaConnected,directMediaIceServers,waitForCallIceGathering,SIGNAL_PING_INTERVAL_MS} from '../src/services/signalingRecovery.ts';

test('authenticated background-capable sockets retain an ordinary heartbeat',()=>{
  assert.equal(shouldPingSignaling(true,1,true,SIGNAL_PING_INTERVAL_MS,0),true);
  assert.equal(shouldPingSignaling(true,1,true,SIGNAL_PING_INTERVAL_MS-1,0),false);
  assert.equal(shouldPingSignaling(false,1,true,60000,0),false);
  assert.equal(shouldPingSignaling(true,0,true,60000,0),false);
  assert.equal(shouldPingSignaling(true,1,false,60000,0),false);
  assert.equal(shouldPingSignaling(true,3,true,60000,0),false);
});
test('ICE failures can trigger recovery even when overall connection state is stale',()=>{
  assert.equal(callIceNeedsRecovery('connected','disconnected'),true);
  assert.equal(callIceNeedsRecovery('connecting','failed'),true);
  assert.equal(callIceNeedsRecovery('disconnected','connected'),true);
  assert.equal(callIceNeedsRecovery('connected','completed'),false);
  assert.equal(callIceNeedsRecovery('new','new'),false);
});

test('initial direct calls may retry after acceptance, but never before',()=>{
  for(const status of ['connecting','connected'])assert.equal(callCanRecover(status),true);
  for(const status of ['idle','ringing','calling','ended',undefined])assert.equal(callCanRecover(status),false);
});

test('older WebViews can use ICE state, modern clients must finish the full connection',()=>{
  assert.equal(callMediaConnected(undefined,'connected'),true);
  assert.equal(callMediaConnected(undefined,'completed'),true);
  assert.equal(callMediaConnected(undefined,'checking'),false);
  assert.equal(callMediaConnected('connecting','completed'),false);
  assert.equal(callMediaConnected('connected','disconnected'),false);
  assert.equal(callMediaConnected('connected','completed'),true);
});
test('media ICE configuration excludes relay URLs and retains STUN fallback',()=>{
  assert.deepEqual(directMediaIceServers([{urls:['turn:relay.example:3478','stun:discovery.example:3478','turns:relay.example:5349'],username:'test',credential:'test'}]),[{urls:['stun:discovery.example:3478']}]);
  assert.deepEqual(directMediaIceServers([{urls:'turn:relay.example:3478'}],[{urls:'stun:fallback.example:3478'}]),[{urls:['stun:fallback.example:3478']}]);
  assert.deepEqual(directMediaIceServers([{urls:'turn:relay.example:3478'}]),[]);
});

class FakeGatherer extends EventTarget {
  iceGatheringState:RTCIceGatheringState='gathering';
  finish(){this.iceGatheringState='complete';this.dispatchEvent(new Event('icegatheringstatechange'));}
}
test('initial and restart SDP waits briefly for available direct ICE candidates',async()=>{
  const pc=new FakeGatherer();
  let ready=false;
  const gathering=waitForCallIceGathering(pc).then(()=>{ready=true;});
  await Promise.resolve();
  assert.equal(ready,false);
  pc.finish();
  await gathering;
  assert.equal(ready,true);
  await waitForCallIceGathering(pc);
});
test('unreachable STUN servers cannot block ringing indefinitely',async()=>{
  const pc=new FakeGatherer();
  await waitForCallIceGathering(pc,10);
  assert.equal(pc.iceGatheringState,'gathering');
});

test('restart signaling escapes a stalled data channel even before aggregate ICE failure',async()=>{
 const {preferCallSocket}=await import('../src/services/signalingRecovery.ts');
 const healthy={connectionState:'connected',iceConnectionState:'completed'} as const;
 const broken={connectionState:'disconnected',iceConnectionState:'disconnected'} as const;
 for(const type of ['call:restart_request','call:restart_offer','call:restart_answer']){
  assert.equal(preferCallSocket(type,broken),true);
  assert.equal(preferCallSocket(type,healthy),true);
 }
 assert.equal(preferCallSocket('call:ice',broken),true);
 assert.equal(preferCallSocket('call:ice',healthy),false);
 assert.equal(preferCallSocket('call:upgrade_video',healthy),false);
});

test('lost first restart can recover with no ICE failure event, within one deadline',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const pc={connectionState:'new',iceConnectionState:'new'} as const;
  const events:number[]=[];
  const stop=watchInitialCall(pc,()=>true,n=>events.push(n),()=>events.push(-1));
  t.after(stop);
  for(const [advance,expected] of [[5999,[]],[1,[1]],[9000,[1,2]],[14000,[1,2,3]],
    [15999,[1,2,3]],[1,[1,2,3,-1]],[45000,[1,2,3,-1]]] as const){
    t.mock.timers.tick(advance);
    assert.deepEqual(events,expected);
  }
});

test('stop initial retries after connection, replacement or cleanup',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const reason of ['connected','replaced','stopped']){
    const pc:Pick<RTCPeerConnection,'connectionState'|'iceConnectionState'>={
      connectionState:'connecting',iceConnectionState:'checking'
    };
    let current=true;
    const events:number[]=[];
    const stop=watchInitialCall(pc,()=>current,n=>events.push(n),()=>events.push(-1));
    t.mock.timers.tick(6000);
    if(reason==='stopped')stop();
    if(reason==='connected')Object.assign(pc,{connectionState:'connected',iceConnectionState:'completed'});
    if(reason==='replaced')current=false;
    t.mock.timers.tick(60000);
    assert.deepEqual(events,[1]);
    stop();
  }
});

test('do not restart healthy ICE while waiting for DTLS',()=>{
  assert.equal(initialIceStalled({connectionState:'connecting',iceConnectionState:'connected'}),false);
  assert.equal(initialIceStalled({connectionState:'connecting',iceConnectionState:'completed'}),false);
  assert.equal(initialIceStalled({connectionState:'closed',iceConnectionState:'closed'}),false);
  assert.equal(initialIceStalled({connectionState:'connecting',iceConnectionState:'checking'}),true);
  assert.equal(initialIceStalled({connectionState:'failed',iceConnectionState:'failed'}),true);
});

test('pooled calls bundle media and keep only STUN, even on a legacy fallback',async t=>{
  const {createDirectCallPeer}=await import('../src/services/signalingRecovery.ts');
  const configs:RTCConfiguration[]=[];
  const original=Object.getOwnPropertyDescriptor(globalThis,'RTCPeerConnection');
  t.after(()=>{
    if(original)Object.defineProperty(globalThis,'RTCPeerConnection',original);
    else Reflect.deleteProperty(globalThis,'RTCPeerConnection');
  });
  Object.defineProperty(globalThis,'RTCPeerConnection',{configurable:true,value:class {
    constructor(config:RTCConfiguration){
      configs.push(config);
      if(config.iceCandidatePoolSize)throw Error('Unsupported option');
    }
  }});
  createDirectCallPeer([{urls:['turn:relay.invalid','stun:direct.invalid']}],[]);
  const iceServers=[{urls:['stun:direct.invalid']}];
  assert.deepEqual(configs,[{iceServers,bundlePolicy:'max-bundle',iceCandidatePoolSize:1},{iceServers}]);
});

test('receive-first video reserves both senders and falls back for an incomplete offer',async()=>{
  const {reserveCallSenders}=await import('../src/services/signalingRecovery.ts');
  const make=(kind:string)=>({receiver:{track:{kind}},sender:{replaceTrack:async()=>{}},direction:'recvonly'} as unknown as RTCRtpTransceiver);
  const audio=make('audio'),video=make('video');
  assert.equal(reserveCallSenders({getTransceivers:()=>[audio]}),null);
  assert.equal(audio.direction,'recvonly');
  const senders=reserveCallSenders({getTransceivers:()=>[video,audio]});
  assert.equal(senders?.video,video.sender);
  assert.equal(senders?.audio,audio.sender);
  assert.deepEqual([audio.direction,video.direction],['sendrecv','sendrecv']);
});

test('direct candidates follow SDP and retry once only for a stalled initial generation',async()=>{
  const {directCallCandidates}=await import('../src/services/signalingRecovery.ts');
  for(const scenario of ['stalled','healthy','restarted','closed','replaced','ringing']){
    const pc={signalingState:'stable',connectionState:'connecting',iceConnectionState:'checking',remoteDescription:{}} as RTCPeerConnection;
    const sent:string[]=[];
    const batch=directCallCandidates(pc,c=>sent.push(c.candidate!));
    const emit=(type:string)=>pc.onicecandidate?.({candidate:{type,toJSON:()=>({candidate:type})}} as RTCPeerConnectionIceEvent);
    emit('host');emit('relay');
    assert.deepEqual(sent,[]);
    batch.announce();
    emit('srflx');
    assert.deepEqual(sent,['host','srflx']);
    if(scenario==='healthy')Object.assign(pc,{iceConnectionState:'completed'});
    if(scenario==='restarted')Object.assign(pc,{signalingState:'have-local-offer'});
    if(scenario==='closed')Object.assign(pc,{connectionState:'closed'});
    if(scenario==='replaced')batch.clear();
    if(scenario==='ringing')Object.assign(pc,{remoteDescription:null});
    batch.replay();batch.replay();
    assert.deepEqual(sent,scenario==='stalled'?['host','srflx','host','srflx']:['host','srflx']);
  }
});
