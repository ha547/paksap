import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupIceRecovery} from '../src/services/groupIceRecovery';
import type {GroupSignal} from '../src/services/groupCallProtocol';

function fixture(){
  const sent:GroupSignal[]=[];
  const f={
    live:true, time:0, throwOnSend:false, created:0, rollback:0,
    pc:{
      connectionState:'failed',iceConnectionState:'disconnected',signalingState:'stable',
      remoteDescription:{type:'answer'},localDescription:null as RTCSessionDescriptionInit|null,
      async createOffer(options:RTCOfferOptions){
        assert.equal(options.iceRestart,true);
        f.created++;
        return {type:'offer',sdp:'restart'} as RTCSessionDescriptionInit;
      },
      async setLocalDescription(value:RTCSessionDescriptionInit){
        if(value.type==='rollback'){f.rollback++;this.signalingState='stable';this.localDescription=null;}
        else{this.signalingState='have-local-offer';this.localDescription=value;}
      },
    }
  };
  const retry=groupIceRecovery(f.pc as unknown as RTCPeerConnection,()=>f.live,packet=>{
    if(f.throwOnSend)throw Error('Socket lost');
    sent.push(packet);
  },()=>f.time);
  return {f,retry,sent};
}

test('group recovery coalesces wake events and only restarts an interrupted, negotiated peer',async()=>{
  const {f,retry,sent}=fixture();
  f.pc.connectionState='connected';f.pc.iceConnectionState='completed';
  assert.equal(await retry(),false);
  f.pc.iceConnectionState='disconnected';
  assert.deepEqual(await Promise.all([retry(),retry(),retry()]),[true,false,false]);
  assert.deepEqual(sent,[{kind:'offer',sdp:{type:'offer',sdp:'restart'}}]);
  f.time=1000;f.pc.signalingState='stable';assert.equal(await retry(),false);
  f.time=13000;f.pc.signalingState='have-remote-offer';assert.equal(await retry(),false);
  assert.equal(f.created,1);
});
test('a late group restart cannot signal after hangup or replacement',async()=>{
  const {f,retry,sent}=fixture();
  const promise=retry();f.live=false;
  assert.equal(await promise,false);
  assert.equal(f.pc.localDescription,null);
  assert.deepEqual(sent,[]);
});
test('group offer send failure rolls back and retries after cooldown',async()=>{
  const {f,retry,sent}=fixture();
  f.throwOnSend=true;
  assert.equal(await retry(),false);assert.equal(f.rollback,1);
  f.throwOnSend=false;
  assert.equal(await retry(),false);
  f.time=12000;assert.equal(await retry(),true);assert.equal(sent.length,1);
});
test('a peer that recovered during offer creation stays connected without renegotiation',async()=>{
  const {f,retry,sent}=fixture();
  const promise=retry();f.pc.iceConnectionState=f.pc.connectionState='connected';
  assert.equal(await promise,false);
  assert.equal(f.pc.localDescription,null);assert.deepEqual(sent,[]);
});
