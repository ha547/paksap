import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectCallRouter} from '../src/server/directCallRouter';
import {validCallRejoin,canReplaceInterruptedCall,REJOIN_TTL_MS} from '../src/services/callRejoin';

test('disconnected peer is notified without red hangup and valid capability can resume',()=>{
 let time=100;const sent:{socket:string;signal:Record<string,unknown>}[]=[];
 const router=new DirectCallRouter<string>((socket,signal)=>sent.push({socket,signal}),()=>true,()=>time);
 const keyA='a'.repeat(32),keyB='b'.repeat(32),callId='call_example';
 assert.equal(router.offer('a','alice','bob',['b'],{callId,sdp:{type:'offer',sdp:'x'}},false,keyA),true);
 router.route('b','bob','alice',{type:'call:answer',callId,resumeKey:keyB,sdp:{type:'answer',sdp:'y'}});
 router.disconnect('b');assert.deepEqual(sent.at(-1),{socket:'a',signal:{type:'call:peer_disconnected',fromUid:'bob',callId}});
 const before=sent.length;router.route('b2','bob','alice',{type:'call:resume',callId,resumeKey:keyA});assert.equal(sent.length,before);
 router.route('b2','bob','alice',{type:'call:resume',callId,resumeKey:keyB});assert.equal(sent.at(-1)?.signal.type,'call:resumed');
 router.route('b2','bob','alice',{type:'call:hangup',callId,interrupted:true});assert.equal(sent.at(-1)?.signal.type,'call:hangup');assert.equal(sent.at(-1)?.signal.interrupted,undefined);
});
test('unexpected expiry is distinct from deliberate hangup',()=>{
 let time=100;const sent:Record<string,unknown>[]=[];const router=new DirectCallRouter<string>((_,signal)=>sent.push(signal),()=>true,()=>time);
 const callId='call_test';router.offer('a','alice','bob',['b'],{callId,sdp:{type:'offer',sdp:'x'}},false,'a'.repeat(32));
 router.route('b','bob','alice',{type:'call:answer',callId,resumeKey:'b'.repeat(32),sdp:{type:'answer',sdp:'y'}});
 router.disconnect('a');time+=10*60_000;router.expire();assert.equal(sent.at(-1)?.type,'call:hangup');assert.equal(sent.at(-1)?.interrupted,true);
});
test('rejoin references are owner-bound, expiring, and replacement requires the same verified interrupted call',()=>{
 const now=1000,record={owner:'alice',callId:'call_abc',peerUid:'bob',mediaType:'video',expiresAt:now+REJOIN_TTL_MS};
 assert.equal(validCallRejoin(record,'alice',now),true);assert.equal(validCallRejoin(record,'other',now),false);assert.equal(validCallRejoin(record,'alice',record.expiresAt),false);
 const current={callId:'call_abc',peerUid:'bob',startedAtMs:10};
 assert.equal(canReplaceInterruptedCall(current,'bob','call_abc',true,true),true);
 for(const args of [['bob','call_abc',false,true],['bob','call_abc',true,false],['evil','call_abc',true,true],['bob','call_wrong',true,true]] as const)assert.equal(canReplaceInterruptedCall(current,args[0],args[1],args[2],args[3]),false);
});
