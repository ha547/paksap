import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createECDH,randomBytes} from 'node:crypto';
import {BackgroundCallPush,validPushSubscription} from '../src/server/backgroundCallPush';
test('background push permits only opted-in, valid sessions and known non-blocked contacts, without file or sender metadata',async()=>{
  const db=new DatabaseSync(':memory:');let now=1000000;
  db.exec('CREATE TABLE account_sessions(owner TEXT,session_id TEXT,expires_at INTEGER)');
  db.prepare('INSERT INTO account_sessions VALUES(?,?,?)').run('bob','session1',now+60000);
  const pair=createECDH('prime256v1');pair.generateKeys();
  const sub={endpoint:'https://fcm.googleapis.com/fcm/send/mock-subscription',keys:{p256dh:pair.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}};
  const calls:any[]=[];
  const store=new BackgroundCallPush(db,()=>now,(async (...args:unknown[])=>{calls.push(args);return {statusCode:201,body:'',headers:{}};}) as any);
  assert.equal(store.publicKey.length,87);
  assert.ok(validPushSubscription(sub));
  for(const endpoint of ['https://localhost/internal','http://fcm.googleapis.com/token','https://fcm.googleapis.com.evil.test/token','https://u@fcm.googleapis.com/token','https://fcm.googleapis.com:8443/token'])assert.equal(validPushSubscription({...sub,endpoint}),false);
  assert.equal(store.subscribe('bob','bad-session',sub,['alice'],[]),false);
  assert.equal(store.subscribe('bob','session1',sub,['alice','carol'],['carol']),true);
  assert.equal(store.wake('carol','bob','call_unknown'),false);
  assert.equal(store.wake('eve','bob','call_unknown'),false);
  assert.equal(store.wake('alice','bob','call_test'),true);
  assert.equal(store.wake('alice','bob','call_repeat'),false);
  await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,1);assert.deepEqual(JSON.parse(calls[0][1]),{kind:'paksap-call',callId:'call_test',expiresAt:now+30000});
  assert.equal(calls[0][2].TTL,30);
  assert.ok(store.wake('alice','bob','','file'));assert.equal(store.wake('alice','bob','','file'),false);
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(JSON.parse(calls[1][1]),{kind:'paksap-file',expiresAt:now+120000});
  // A restart preserves the server key and subscription, but a revoked login cannot ring.
  const restarted=new BackgroundCallPush(db,()=>now,((...args:unknown[])=>{calls.push(args);return Promise.resolve({statusCode:201,body:'',headers:{}});}) as any);
  assert.equal(restarted.publicKey,store.publicKey);
  restarted.sync('bob',['alice'],['alice']);now+=21000;
  assert.equal(restarted.wake('alice','bob','call_blocked'),false);
  restarted.sync('bob',['alice'],[]);
  db.exec('DELETE FROM account_sessions');
  assert.equal(restarted.wake('alice','bob','call_revoked'),false);
  assert.equal(calls.length,2);await new Promise(r=>setImmediate(r));db.close();
});

test('queued ordinary messages wake permitted contacts without exposing message text and honor per-device mutes',async()=>{
 const db=new DatabaseSync(':memory:');let now=123456;
 db.exec('CREATE TABLE account_sessions(owner TEXT,session_id TEXT,expires_at INTEGER)');
 db.prepare('INSERT INTO account_sessions VALUES(?,?,?)').run('bob','phone',now+600000);
 const key=createECDH('prime256v1');key.generateKeys();
 const sub={endpoint:'https://fcm.googleapis.com/fcm/send/mock-message',keys:{p256dh:key.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}};
 const payloads:unknown[]=[];const push=new BackgroundCallPush(db,()=>now,((_:unknown,payload:string)=>{payloads.push(JSON.parse(payload));return Promise.resolve({statusCode:201});}) as any);
 assert(push.subscribe('bob','phone',sub,['alice'],[],['alice']));
 assert.equal(push.wake('alice','bob','','message'),false);
 push.preferences('bob','phone',[]);
 assert.equal(push.wake('stranger','bob','','message'),false);
 assert(push.wake('alice','bob','','message'));
 assert.equal(push.wake('alice','bob','','message'),false);
 await new Promise(r=>setImmediate(r));assert.deepEqual(payloads,[{kind:'paksap-message',expiresAt:now+120000}]);
 push.unregister('bob','phone');now+=31000;assert.equal(push.wake('alice','bob','','message'),false);db.close();
});

test('short text fanout selects sleeping devices, respects per-device mutes and never collapses separate texts',async()=>{
  const db=new DatabaseSync(':memory:'),now=120000;
  db.exec('CREATE TABLE account_sessions(owner TEXT,session_id TEXT,expires_at INTEGER)');
  const key=createECDH('prime256v1');key.generateKeys();
  const output:{id:string;payload:string;options:any}[]=[];
  const push=new BackgroundCallPush(db,()=>now,async(sub,payload,options)=>{
    output.push({id:sub.endpoint.split('/').at(-1)!,payload:String(payload),options});
    return {statusCode:201,body:'',headers:{}};
  });
  for(const id of ['browser','tablet','muted','expired']){
    db.prepare('INSERT INTO account_sessions VALUES(?,?,?)').run('bob',id,now+60000);
    const sub={endpoint:'https://fcm.googleapis.com/fcm/send/'+id,keys:{p256dh:key.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}};
    assert(push.subscribe('bob',id,sub,['alice','blocked'],['blocked'],id==='muted'?['alice']:[]));
  }
  db.exec("DELETE FROM account_sessions WHERE session_id='expired'");
  const event={senderUid:'alice',recipientUid:'bob',id:'first',msgType:'text',status:'sent',ciphertext:'ct',iv:'iv',ephemeralPub:'pub',signature:'sig',ratchetCounter:1,createdAtMs:now,expiresAtMs:now+25000};
  const deliver=(extra:Partial<typeof event>&{preview?:string})=>{
    const e={...event,...extra};
    push.deliverText(e.senderUid,'bob',e,new Set(['browser']));
  };
  deliver({senderUid:'blocked'});deliver({senderUid:'unknown'});deliver({recipientUid:'other'});
  deliver({expiresAtMs:now-1});deliver({msgType:'file'});
  deliver({preview:'sensitive'});deliver({});deliver({id:'second'});
  deliver({id:'large',ciphertext:'A'.repeat(5000)});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(output.map(x=>x.id),['tablet','tablet','tablet']);
  assert.deepEqual(JSON.parse(output[0].payload),{kind:'paksap-text',expiresAt:now+25000,envelope:event});
  assert.equal(JSON.parse(output[1].payload).envelope.id,'second');
  assert.equal(output[0].options.TTL,25);assert.equal(output[0].options.topic,undefined);
  assert.deepEqual(JSON.parse(output[2].payload),{kind:'paksap-message',expiresAt:now+25000});
  db.close();
});

test('revoking a linked device invalidates the receiver and disconnects it',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE account_sessions(owner TEXT,session_id TEXT,expires_at INTEGER)');
  const push=new BackgroundCallPush(db);
  const id=push.linked({uid:'bob',sessionId:'linked01',deviceId:'phone',expiresAt:Date.now()+360000});
  const ticket=push.registerAndroid('bob',id,['alice'],[],[]);
  let closed=false;
  const listener={send:()=>true,close:()=>{closed=true;}};
  assert.equal(push.listen('wrong',listener),undefined);
  assert(push.listen(ticket,listener));
  push.revokeLinked('bob','other');assert.equal(closed,false);
  push.revokeLinked('bob','phone');assert.equal(closed,true);
  assert.equal(push.listen(ticket,listener),undefined);
  db.close();
});
