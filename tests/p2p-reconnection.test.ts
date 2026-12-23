import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {P2PDataChannelTransport,type P2PSignal} from '../src/services/p2pDataChannel.ts';

class FakeChannel {
  label='paksap-chat-v1';ordered=true;readyState='connecting';bufferedAmount=0;bufferedAmountLowThreshold=0;
  onopen:(()=>void)|null=null;onclose:(()=>void)|null=null;onmessage:((event:any)=>void)|null=null;
  sent:unknown[]=[];
  open(){this.readyState='open';this.onopen?.();}
  close(){this.readyState='closed';this.onclose?.();}
  send(p:unknown){if(this.readyState!=='open')throw Error('closed');this.sent.push(p);}
  addEventListener(){}removeEventListener(){}
}
class FakePC {
  static instances:FakePC[]=[];
  static failOffer=false;
  static offerGate:Promise<void>|undefined;
  connectionState='new';signalingState='stable';channel?:FakeChannel;
  localDescription:any=null;remoteDescription:any=null;
  onconnectionstatechange:(()=>void)|null=null;onicecandidate:any=null;ondatachannel:any=null;
  candidates:any[]=[];
  constructor(){FakePC.instances.push(this);}
  createDataChannel(){this.channel=new FakeChannel();return this.channel;}
  async createOffer(){if(FakePC.failOffer)throw Error('offer failed');await FakePC.offerGate;return {type:'offer',sdp:'offer'};}
  async createAnswer(){return {type:'answer',sdp:'answer'};}
  async setLocalDescription(desc:any){this.localDescription=desc;this.signalingState=desc.type==='offer'?'have-local-offer':'stable';}
  async setRemoteDescription(desc:any){this.remoteDescription=desc;this.signalingState='stable';}
  async addIceCandidate(candidate:any){if(candidate.candidate==='bad')throw Error('bad candidate');this.candidates.push(candidate);}
  state(state:string){this.connectionState=state;this.onconnectionstatechange?.();}
  close(){this.connectionState='closed';}
}
function fixture(){
  Object.defineProperty(globalThis,'RTCPeerConnection',{value:FakePC,configurable:true});
  FakePC.instances=[];FakePC.failOffer=false;FakePC.offerGate=undefined;
  const signals:P2PSignal[]=[];
  const transport=new P2PDataChannelTransport({iceServers:[],enablePsp:false,sendSignal:signal=>signals.push(signal),onMessage:()=>{}});
  return {signals,transport};
}

test('temporary signaling loss preserves established peer channels, discards incomplete negotiations',async()=>{
  const {transport,signals}=fixture();
  await transport.connect('alice');const alice=FakePC.instances[0];alice.state('connected');alice.channel!.open();
  await transport.connect('bob');const bob=FakePC.instances[1];
  transport.retainEstablished();
  assert.equal(transport.isConnected('alice'),true);assert.equal(bob.connectionState,'closed');
  transport.send('alice',{kind:'receipt'});assert.equal(alice.channel!.sent.length,1);
  await transport.connect('alice');assert.equal(FakePC.instances.length,2,'do not renegotiate a healthy direct connection');
  await transport.connect('bob');assert.equal(FakePC.instances.length,3);assert.equal(signals.filter(s=>s.type==='rtc:offer').length,3);
  transport.closeAll();
});
test('disconnected channel does not accept sends; transient recovery reuses the channel and failure permits immediate reconnect',async()=>{
  const {transport}=fixture();await transport.connect('peer');const pc=FakePC.instances[0];
  pc.state('connected');pc.channel!.open();pc.state('disconnected');
  assert.equal(transport.isConnected('peer'),false);
  assert.throws(()=>transport.send('peer',{kind:'receipt'}),/not directly connected/);
  await assert.rejects(transport.sendWithBackpressure('peer',{kind:'file'}),/not directly connected/);
  await transport.connect('peer');assert.equal(FakePC.instances.length,1);
  pc.state('connected');assert.equal(transport.isConnected('peer'),true);
  await transport.sendWithBackpressure('peer',{kind:'file'});assert.equal(pc.channel!.sent.length,1);
  pc.state('failed');assert.equal(pc.connectionState,'closed');
  await transport.connect('peer');assert.equal(FakePC.instances.length,2);
  transport.closeAll();
});
test('a failed or retired asynchronous offer cannot leave a zombie or send stale signaling',async()=>{
  const {transport,signals}=fixture();
  FakePC.failOffer=true;await assert.rejects(transport.connect('peer'),/offer failed/);
  assert.equal(FakePC.instances[0].connectionState,'closed');
  FakePC.failOffer=false;let release!:()=>void;FakePC.offerGate=new Promise<void>(resolve=>{release=resolve;});
  const attempt=transport.connect('peer');transport.retainEstablished();release();await attempt;
  assert.equal(signals.length,0);
  FakePC.offerGate=undefined;await transport.connect('peer');assert.equal(signals[0].type,'rtc:offer');transport.closeAll();
});
test('bad ICE candidate is isolated and the queue is bounded',async()=>{
  const {transport,signals}=fixture();await transport.connect('peer');
  const sessionId=signals[0].sessionId;
  await transport.handleSignal({type:'rtc:ice',fromUid:'peer',sessionId,candidate:{candidate:'bad'}});
  for(let n=0;n<160;n++)await transport.handleSignal({type:'rtc:ice',fromUid:'peer',sessionId,candidate:{candidate:'candidate-'+n}});
  await transport.handleSignal({type:'rtc:answer',fromUid:'peer',sessionId,sdp:'answer'});
  assert.equal(FakePC.instances[0].candidates.length,127);
  assert.equal(FakePC.instances[0].candidates[0].candidate,'candidate-0');transport.closeAll();
});
test('application retains authenticated peer sessions only for bounded signaling grace and keeps bulk transfer direct-first',()=>{
  const hook=readFileSync(new URL('../src/hooks/usePaksapEngine.ts',import.meta.url),'utf8');
  assert.match(hook,/transport\.retainEstablished\(\)/);
  assert.match(hook,/peer=>transport\.isConnected\(peer\)/);
  assert.match(hook,/signalingGraceTimer=window\.setTimeout\([\s\S]*?},30000\)/);
  assert.match(hook,/if\(relay&&\(attempt>0\|\|!transport\.isConnected\(peerUid\)\)\)/);
  assert.match(hook,/registeredWsRef\.current===socket\)socket\.send\(JSON\.stringify\(signal\)\)/);
});

test('new peer negotiation waits for authenticated signaling; established direct data is not dependent on it',async()=>{
  fixture();let online=false;
  const transport=new P2PDataChannelTransport({iceServers:[],enablePsp:false,canSignal:()=>online,sendSignal:()=>{},onMessage:()=>{}});
  await assert.rejects(transport.connect('peer'),/signaling/);assert.equal(FakePC.instances.length,0);
  online=true;await transport.connect('peer');const pc=FakePC.instances[0];pc.state('connected');pc.channel!.open();online=false;
  await transport.connect('peer');transport.send('peer',{kind:'receipt'});assert.equal(pc.channel!.sent.length,1);transport.closeAll();
});

test('duplicate answers during or after WebRTC negotiation cannot retire the working channel',async()=>{
 const {transport,signals}=fixture();await transport.connect('peer');const pc=FakePC.instances[0];
 const answer={type:'rtc:answer' as const,fromUid:'peer',sessionId:signals[0].sessionId,sdp:'answer'};
 let writes=0;
 pc.setRemoteDescription=async desc=>{writes++;await Promise.resolve();pc.remoteDescription=desc;pc.signalingState='stable';};
 await Promise.all([transport.handleSignal(answer),transport.handleSignal(answer)]);
 pc.state('connected');pc.channel!.open();await transport.handleSignal(answer);
 assert.equal(writes,1);assert.equal(transport.isConnected('peer'),true);transport.closeAll();
});
