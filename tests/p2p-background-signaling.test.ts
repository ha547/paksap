import test from 'node:test';
import assert from 'node:assert/strict';
import {shouldPingSignaling,callIceNeedsRecovery,callCanRecover,callMediaConnected,directMediaIceServers,waitForCallIceGathering,SIGNAL_PING_INTERVAL_MS} from '../src/services/signalingRecovery.ts';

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
