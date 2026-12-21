import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectCallRouter} from '../src/server/directCallRouter';
test('direct call belongs to first answering device; sibling responses and unrelated sessions cannot interrupt it',()=>{
  const events:Array<{socket:string;signal:Record<string,unknown>}>=[];
  const r=new DirectCallRouter<string>((socket,signal)=>events.push({socket,signal}),()=>true);
  const callId='call_fixture';
  const offer={type:'call:incoming',callId,sdp:{type:'offer',sdp:'offer'}};
  assert.ok(r.offer('caller1','a','b',['callee1','callee2','callee3'],offer));
  assert.equal(events.length,3);
  r.route('callee3','b','a',{type:'call:busy',callId});assert.equal(events.length,3);
  r.route('caller2','a','b',{type:'call:hangup',callId});assert.equal(events.length,3);
  r.route('callee1','b','a',{type:'call:answer',callId,sdp:{type:'answer',sdp:'one'}});
  assert.deepEqual(events.slice(3).map(x=>[x.socket,x.signal.type]),[['callee2','call:hangup'],['caller1','call:answer']]);
  r.route('callee2','b','a',{type:'call:answer',callId,sdp:{type:'answer',sdp:'two'}});
  r.route('callee1','b','a',{type:'call:answer',callId,sdp:{type:'answer',sdp:'one'}});
  r.route('callee2','b','a',{type:'call:hangup',callId});assert.equal(events.length,5);
  r.route('caller1','a','b',{type:'call:ice',callId,candidate:{candidate:'ice'}});
  assert.equal(events.at(-1)?.socket,'callee1');
  r.route('callee1','b','a',{type:'call:ice',callId,candidate:{candidate:'answer-ice'}});
  assert.equal(events.at(-1)?.socket,'caller1');
  r.disconnect('callee1');assert.equal(events.at(-1)?.signal.type,'call:hangup');
});

test('offline wake-up retains a live offer and existing ICE for the newly authenticated recipient only',()=>{
  const sent:Array<{socket:string;signal:Record<string,unknown>}>=[];let time=1000;
  const r=new DirectCallRouter<string>((socket,signal)=>sent.push({socket,signal}),()=>true,()=>time);
  const offer={type:'call:incoming',callId:'call_wake',sdp:{type:'offer',sdp:'offer'}};
  assert.equal(r.offer('caller','alice','bob',[],offer),false);
  assert.ok(r.offer('caller','alice','bob',[],offer,true));
  r.route('caller','alice','bob',{type:'call:ice',callId:'call_wake',candidate:{candidate:'first'}});
  r.attach('stranger','eve',()=>true);r.attach('blocked','bob',()=>false);
  assert.equal(sent.length,0);
  r.attach('recipient','bob',()=>true);
  assert.deepEqual(sent.map(x=>[x.socket,x.signal.type]),[['recipient','call:incoming'],['recipient','call:ice']]);
  r.attach('recipient','bob',()=>true);assert.equal(sent.length,2);
  r.route('recipient','bob','alice',{type:'call:answer',callId:'call_wake',sdp:{type:'answer',sdp:'answer'}});
  assert.equal(sent.at(-1)?.socket,'caller');
  r.attach('other','bob',()=>true);assert.equal(sent.length,3);
  assert.ok(r.offer('caller','alice','bob',[],{...offer,callId:'call_expire'},true));
  time+=31_000;r.expire();r.attach('late','bob',()=>true);
  assert.equal(sent.at(-1)?.signal.type,'call:unavailable');
});

test('an established call survives a signaling disconnect and only its original holder can resume it',()=>{
  let time=1000;
  const sent:Array<{socket:string;signal:Record<string,unknown>}>=[];const r=new DirectCallRouter<string>((socket,signal)=>sent.push({socket,signal}),()=>true,()=>time);
  const callId='call_resume',callerKey='a'.repeat(32),calleeKey='b'.repeat(32),offer={type:'call:incoming',callId,sdp:{type:'offer',sdp:'original'}};
  assert(r.offer('c1','alice','bob',['r1'],offer,false,callerKey));
  r.route('r1','bob','alice',{type:'call:answer',callId,sdp:{type:'answer',sdp:'original'},resumeKey:calleeKey});
  assert(!('resumeKey' in sent.at(-1)!.signal));
  const before=sent.length;r.disconnect('c1');assert.equal(sent.length,before+1);
  assert.equal(sent.at(-1)?.socket,'r1');assert.equal(sent.at(-1)?.signal.type,'call:peer_disconnected');assert.equal(sent.at(-1)?.signal.callId,callId);
  r.route('other','alice','bob',{type:'call:resume',callId,resumeKey:'c'.repeat(32)});
  r.route('other','eve','bob',{type:'call:resume',callId,resumeKey:callerKey});
  assert.equal(sent.length,before+1);
  time+=60_000;r.route('c2','alice','bob',{type:'call:resume',callId,resumeKey:callerKey});
  assert.equal(sent.at(-1)?.signal.type,'call:resumed');
  r.route('c1','alice','bob',{type:'call:hangup',callId});assert.equal(sent.at(-1)?.signal.type,'call:resumed');
  r.route('c2','alice','bob',{type:'call:restart_offer',callId,sdp:{type:'offer',sdp:'new'}});
  assert.equal(sent.at(-1)?.socket,'r1');assert.equal(sent.at(-1)?.signal.type,'call:restart_offer');
  r.route('r1','bob','alice',{type:'call:restart_answer',callId,sdp:{type:'answer',sdp:'new'}});
  assert.equal(sent.at(-1)?.socket,'c2');
  r.disconnect('r1');r.route('r2','bob','alice',{type:'call:resume',callId,resumeKey:calleeKey,end:true});
  assert.equal(sent.at(-1)?.signal.type,'call:hangup');assert.equal(sent.at(-1)?.socket,'c2');
});
test('expired resume grace and explicit account revocation release calls',()=>{
 let time=0;const events:Record<string,unknown>[]=[];const r=new DirectCallRouter<string>((_,message)=>events.push(message),()=>true,()=>time);
 for(const callId of ['call_expiry','call_revoked']){
   assert(r.offer('alice1','alice','bob',['bob1'],{type:'call:incoming',callId,sdp:{type:'offer',sdp:'offer'}},false,'a'.repeat(32)));
   r.route('bob1','bob','alice',{type:'call:answer',callId,sdp:{type:'answer',sdp:'answer'},resumeKey:'b'.repeat(32)});
   r.disconnect('bob1',callId==='call_revoked');
   if(callId==='call_expiry'){time+=10*60_000+1;r.expire();}
   assert.equal(events.at(-1)?.type,'call:hangup');
 }
});

test('independent devices can maintain more than 5,000 simultaneous sessions without scanning all calls',()=>{
  let time=1000,sent=0;const r=new DirectCallRouter<string>(()=>{sent++},()=>true,()=>time);
  const count=100_000;
  for(let i=0;i<count;i++){
    const callId='call_'+i;
    assert(r.offer('a'+i,'alice'+i,'bob'+i,['b'+i],{type:'call:incoming',callId,sdp:{type:'offer',sdp:'offer'}}));
    r.route('b'+i,'bob'+i,'alice'+i,{type:'call:answer',callId,sdp:{type:'answer',sdp:'answer'}});
  }
  assert.equal(sent,count*2);
  const before=sent;r.disconnect('b99999');assert.equal(sent,before+1);
  const next=sent;r.route('a50001','alice50001','bob50001',{type:'call:ice',callId:'call_50001',candidate:{candidate:'ice'}});assert.equal(sent,next+1);
  time+=24*60*60_000+1;r.expire();
  const expired=sent;r.route('a50001','alice50001','bob50001',{type:'call:ice',callId:'call_50001',candidate:{candidate:'ice'}});assert.equal(sent,expired);
  assert(r.offer('a50001','alice50001','bob50001',['b50001'],{type:'call:incoming',callId:'new',sdp:{type:'offer',sdp:'offer'}}));
});
test('memory pressure rejects only new sessions and existing calls can finish',()=>{
  let canAdmit=true,events:Record<string,unknown>[]=[];
  const r=new DirectCallRouter<string>((_,sig)=>events.push(sig),()=>true,()=>1000,()=>canAdmit);
  const offer={type:'call:incoming',callId:'first',sdp:{type:'offer',sdp:'offer'}};
  assert(r.offer('a','alice','bob',['b'],offer));
  canAdmit=false;assert.equal(r.offer('c','charlie','dave',['d'],{...offer,callId:'other'}),false);
  r.route('b','bob','alice',{type:'call:answer',callId:'first',sdp:{type:'answer',sdp:'answer'}});
  r.route('a','alice','bob',{type:'call:hangup',callId:'first'});
  assert.equal(events.at(-1)?.type,'call:hangup');
  canAdmit=true;assert(r.offer('c','charlie','dave',['d'],{...offer,callId:'other'}));
});
test('a compromised device cannot flood call metadata or oversized ICE buffers',()=>{
  const events:Record<string,unknown>[]=[];let time=0;const r=new DirectCallRouter<string>((_,sig)=>events.push(sig),()=>true,()=>time);
  for(let i=0;i<32;i++)assert(r.offer('a','alice','bob',[],{type:'call:incoming',callId:'q'+i,sdp:{type:'offer',sdp:'offer'}},true));
  assert.equal(r.offer('a','alice','bob',[],{type:'call:incoming',callId:'extra',sdp:{type:'offer',sdp:'offer'}},true),false);
  r.route('a','alice','bob',{type:'call:ice',callId:'q0',candidate:{candidate:'x'.repeat(4001)}});
  r.attach('b','bob',()=>true);assert.equal(events.filter(e=>e.type==='call:ice').length,0);
  time+=31_000;r.expire();
  assert(r.offer('a','alice','bob',['b'],{type:'call:incoming',callId:'extra',sdp:{type:'offer',sdp:'offer'}}));
});
