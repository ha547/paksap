import test from 'node:test';
import assert from 'node:assert/strict';
import {PeerCallControl,hasPinnedCallIdentity} from '../src/services/peerCallControl.ts';

class FakeChannel extends EventTarget {
  readyState:RTCDataChannelState='connecting';
  bufferedAmount=0;
  peer?:FakeChannel;
  sent:string[]=[];
  send(data:string){if(this.readyState!=='open')throw Error('closed');this.sent.push(data);queueMicrotask(()=>this.peer?.dispatchEvent(new MessageEvent('message',{data})));}
  open(){this.readyState='open';this.dispatchEvent(new Event('open'));}
  close(){this.readyState='closed';this.dispatchEvent(new Event('close'));}
}
const eventually=async(predicate:()=>boolean)=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5));}assert.ok(predicate(),'condition never reached');};
const pair=(rightKey:Uint8Array,callB='call_123')=>{
  const a=new FakeChannel(),b=new FakeChannel();a.peer=b;b.peer=a;
  const left:Record<string,unknown>[]=[],right:Record<string,unknown>[]=[];
  let current=true;
  const key=new Uint8Array(32).fill(7);
  const A=new PeerCallControl(a,'call_123','outgoing',()=>key,()=>current,s=>left.push(s));
  const B=new PeerCallControl(b,callB,'incoming',()=>rightKey,()=>current,s=>right.push(s));
  a.open();b.open();
  return {a,b,A,B,left,right,retire:()=>{current=false;}};
};
test('two devices authenticate each other and exchange call control directly without a server',async()=>{
  const {a,b,A,B,right,left,retire}=pair(new Uint8Array(32).fill(7));
  await eventually(()=>A.ready&&B.ready);
  assert.equal(A.send({type:'call:upgrade_video',callId:'call_123',fromUid:'forged'}),true);
  await eventually(()=>right.length===1);
  assert.deepEqual(right[0],{type:'call:upgrade_video',callId:'call_123'});
  assert.equal(B.send({type:'call:restart_request',callId:'call_123'}),true);
  await eventually(()=>left.length===1);
  b.dispatchEvent(new MessageEvent('message',{data:a.sent.at(-1)}));
  await new Promise(r=>setTimeout(r,10));assert.equal(right.length,1,'replayed control ignored');
  assert.equal(A.send({type:'call:hangup',callId:'wrong_call'}),false);
  assert.equal(A.send({type:'call:offer',callId:'call_123'}),false);
  retire();assert.equal(A.send({type:'call:hangup',callId:'call_123'}),false);
  A.dispose();B.dispose();
});
test('mismatched session secrets never authorize the channel',async()=>{
  const {A,B,a,b}=pair(new Uint8Array(32).fill(9));
  await eventually(()=>a.sent.length===1&&b.sent.length===1);
  await new Promise(r=>setTimeout(r,20));
  assert.equal(A.ready,false);assert.equal(B.ready,false);
  assert.equal(A.send({type:'call:hangup',callId:'call_123'}),false);
  A.dispose();B.dispose();
});
test('old clients and closed or congested channels keep fallback available',async()=>{
  const {A,B,a,b}=pair(new Uint8Array(32).fill(7));
  assert.equal(A.send({type:'call:ice',callId:'call_123',candidate:{candidate:'x'}}),false);
  await eventually(()=>A.ready&&B.ready);
  a.bufferedAmount=200000;
  assert.equal(A.send({type:'call:hangup',callId:'call_123'}),false);
  b.close();
  assert.equal(B.send({type:'call:hangup',callId:'call_123'}),false);
  A.dispose();B.dispose();
});

test('local discovery is restricted to contacts with all pinned identity material',()=>{
  assert.equal(hasPinnedCallIdentity(undefined),false);
  assert.equal(hasPinnedCallIdentity({verifiedFingerprint:'fingerprint',identityKeyPub:'public'}),false);
  assert.equal(hasPinnedCallIdentity({verifiedFingerprint:'fingerprint',identityKeyPub:'public',ecdhKeyPub:'ecdh'}),true);
});

test('authenticated receiving-device media ceilings are validated and never forwarded centrally',async()=>{
  const {A,B,right}=pair(new Uint8Array(32).fill(7));
  await eventually(()=>A.ready&&B.ready);
  assert.equal(A.send({type:'call:media-budget',callId:'call_123',maxTier:1}),true);
  await eventually(()=>right.length===1);
  assert.deepEqual(right[0],{type:'call:media-budget',callId:'call_123',maxTier:1});
  for(const maxTier of [-1,6,0.5,'1',null])assert.equal(A.send({type:'call:media-budget',callId:'call_123',maxTier}),false);
  A.dispose();B.dispose();
});

test('authenticated media budgets can request an uncropped screen share without adding routing fields',async()=>{
  const {A,B,right}=pair(new Uint8Array(32).fill(7));
  await eventually(()=>A.ready&&B.ready);
  const budget={type:'call:media-budget',callId:'call_123',maxTier:2,fullFrame:true};
  assert.equal(A.send({...budget,fullFrame:'true'}),false);
  assert.equal(A.send({...budget,fromUid:'forged'}),true);
  await eventually(()=>right.length===1);assert.deepEqual(right[0],budget);
  A.dispose();B.dispose();
});
