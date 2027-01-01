// Run locally with npm run test:scale. Never accepts a remote address or database.
// The first phase runs real application code on loopback. The second phase
// simulates weighted device cohorts, not physical clients or server capacity.
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import WebSocket from 'ws';
import {DeviceOnlyAccountStore,numberUid} from '../src/server/deviceOnlyAccountStore.ts';
import {directoryProof,ownedSocketProof} from '../src/server/ownedProfileStore.ts';
import {SIGNAL_PING_INTERVAL_MS} from '../src/services/signalingRecovery.ts';

const count=Number(process.argv[2]??4096);
assert(Number.isInteger(count)&&count>=2&&count<=6000&&count%2===0,'Use an even device count from 2 to 6000.');
const start=2_000_000_000_000n-BigInt(count/2);
const dir=mkdtempSync(join(tmpdir(),'paksap-scale-')),file=join(dir,'counter.db');
const secret=randomBytes(32).toString('hex');
Object.assign(process.env,{NODE_ENV:'test',PAKSAP_OWNED_ONLY:'1',PAKSAP_PAIRING_DB:join(dir,'pair.db'),
  PAKSAP_COUNTER_DB:file,PAKSAP_ID_ISSUER_SECRET:secret,PAKSAP_LEGACY_MIGRATION:'0'});
const clients=[];
let store,app;
function provision(expected){
  const key=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const signing=key();
  const encode=k=>k.publicKey.export({type:'spki',format:'der'}).toString('base64url');
  const pub=encode(signing),exchange=encode(key());
  const proof=v=>sign('sha256',Buffer.from(typeof v==='string'?v:JSON.stringify(v)),
    {key:signing.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
  const {nonce}=store.challenge();
  const {number,uid,certificate}=store.allocate({nonce,sign:pub,exchange,proof:proof(['paksap-id-allocate-v1',nonce,pub,exchange])});
  assert.equal(number,String(expected));
  assert.equal(uid,numberUid(number));
  const challenge=store.challenge().nonce;
  const {token,profile}=store.connect({nonce:challenge,certificate,proof:proof(['paksap-id-connect-v1',challenge,certificate]),
    directoryProof:proof(directoryProof(uid,pub,exchange)),profile:{displayName:'Synthetic device'}});
  return {uid,register:n=>{
    const deviceId='fixture'+uid;
    return {type:'auth:register',uid,deviceId,idToken:token,deviceProof:proof(ownedSocketProof(uid,deviceId,n)),
      identityKeyPub:pub,ecdhKeyPub:exchange,keyFingerprint:profile.keyFingerprint,paksapCode:profile.paksapCode,
      displayName:profile.displayName,contacts:[],blocked:[]};
  }};
}
function measure(label,fn){
  const t=performance.now();
  fn();
  console.log(label,Math.round(performance.now()-t),'ms');
}
function expectMessage(ws,type){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(Error('Timeout waiting for '+type)),15000);
    const finish=(error,msg)=>{
      clearTimeout(timer);
      ws.off('message',receive);ws.off('error',finish);ws.off('close',closed);
      if(error) reject(error); else resolve(msg);
    };
    const closed=()=>finish(Error('Closed waiting for '+type));
    const receive=raw=>{
      const m=JSON.parse(raw.toString());
      if(m.type===type)finish(null,m);
      else if(m.type.endsWith(':error')||m.type==='rtc:unavailable')finish(Error(m.type));
    };
    ws.on('message',receive);ws.on('error',finish);ws.on('close',closed);
  });
}
async function open(device){
  const ws=new WebSocket('ws://127.0.0.1:'+app.server.address().port+'/ws');
  clients.push(ws);
  const {nonce}=await expectMessage(ws,'auth:challenge');
  const ready=expectMessage(ws,'auth:ready');
  ws.send(JSON.stringify(device.register(nonce)));
  assert.equal((await ready).uid,device.uid);
}
async function traffic(devices){
  const rounds=10;
  const begin=performance.now();
  for(let r=0;r<rounds;r++){
    await Promise.all(clients.map(ws=>{
      const reply=expectMessage(ws,'presence:pong');
      ws.send('{"type":"presence:ping"}');
      return reply;
    }));
  }
  const rate=Math.floor(count*rounds*1000/(performance.now()-begin));
  console.log({loopbackPingRoundTrips:rounds*count,roundTripsPerSecond:rate});
  for(const type of ['rtc:offer','rtc:answer']){
    const received=clients.map(ws=>expectMessage(ws,type));
    clients.forEach((ws,i)=>ws.send(JSON.stringify({type,targetUid:devices[i^1].uid,
      sessionId:'peer_session_'+(i>>1),sdp:'test '+i})));
    (await Promise.all(received)).forEach((msg,i)=>{
      assert.equal(msg.fromUid,devices[i^1].uid);
      assert.equal(msg.sessionId,'peer_session_'+(i>>1));
      assert.equal(msg.sdp,'test '+(i^1));
    });
  }
  console.log({signalingFrames:2*count,authenticatedSockets:app.wss.clients.size});
  assert.equal(app.wss.clients.size,count);
  const response=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/health');
  assert.equal(response.status,200);
  assert.equal((await response.json()).capabilities.counterOnly,true);
  return rate;
}
// One-second ticks, evenly staggered phases or a synchronized burst. Assume
// one 1 KiB payload stored per active device per minute. Queue budget is the
// measured local ping rate. Excludes TLS, server pings, churn, calls and media.
function simulate(total,onlinePercent,burst,rate){
  const active=total*BigInt(onlinePercent)/100n;
  const interval=SIGNAL_PING_INTERVAL_MS/1000;
  const phases=Array.from({length:interval},(_,i)=>burst?(i===0?active:0n):
    active/BigInt(interval)+(BigInt(i)<active%BigInt(interval)?1n:0n));
  let backlog=0n,arrivals=0n,peak=0n,bytes=0n;
  for(let second=0;second<300;second++){
    const incoming=phases[second%interval];
    arrivals+=incoming;
    if(incoming>peak)peak=incoming;
    backlog+=incoming;
    backlog=backlog>BigInt(rate)?backlog-BigInt(rate):0n;
    if(second%60===59)bytes+=active*1024n;
  }
  assert.equal(arrivals,active*BigInt(300/interval));
  console.log({simulatedDevices:total,onlinePercent,burst,peakPingsPerSecond:peak,
    fiveMinutePingDemand:arrivals,modeledUnservedPings:backlog,aggregateDevicePayloadBytes:bytes});
}
try{
  const {createPaksapApp}=await import('../server.ts');
  // Set only this disposable high-water mark. No historical accounts are fabricated in memory.
  new DeviceOnlyAccountStore(file,secret).close();
  const db=new DatabaseSync(file);
  db.prepare("UPDATE id_counter SET first='1',last=?").run(String(start));db.close();
  store=new DeviceOnlyAccountStore(file,secret);
  const devices=[];
  measure('Provision devices via account store',()=>{
    for(let i=1;i<=count;i++)devices.push(provision(start+BigInt(i)));
  });
  const sender=devices[0].uid;
  measure('1000 missing numeric lookups',()=>{
    for(let i=0;i<1000;i++)assert.equal(store.profiles.byCode('PK-'+(100000+i),sender),null);
  });
  measure('10000 contact requests',()=>{
    for(let i=1;i<=10000;i++)store.requestContact(sender,'PK-'+String(i).padStart(6,'0'));
  });
  assert.throws(()=>store.requestContact(sender,'PK-010001'),/retry/i);
  measure('10000 recipient inbox checks',()=>{
    for(let i=1;i<=10000;i++)assert.equal(store.contactRequests(numberUid(String(i)))[0]?.uid,sender);
  });
  measure('10000 outstanding challenges',()=>{
    for(let i=0;i<10000;i++)store.challenge();
  });
  assert.throws(()=>store.challenge(),/busy/i);
  app=await createPaksapApp({sessionSecret:secret},store);
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  for(let i=0;i<count;i+=64)await Promise.all(devices.slice(i,i+64).map(open));
  const rate=await traffic(devices);
  for(const total of [1_000_000_000_000n,2_000_000_000_000n,10_000_000_000_000n]){
    for(const percent of [1,100])for(const burst of [false,true])simulate(total,percent,burst,rate);
  }
  for(const ws of clients)ws.terminate();
  await new Promise(resolve=>app.wss.close(resolve));
  await new Promise(resolve=>app.server.close(resolve));
  app=undefined;
  store.close();store=undefined;
  const disk=new DatabaseSync(file,{readOnly:true});
  try{
    assert.deepEqual(disk.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name),['id_counter']);
    assert.equal(disk.prepare('SELECT last FROM id_counter').get().last,String(start+BigInt(count)));
  }finally{disk.close();}
  store=new DeviceOnlyAccountStore(file,secret);
  assert.equal(store.profiles.own(sender),null);
  assert.deepEqual(store.contactRequests(numberUid('1')),[]);
  provision(start+BigInt(count)+1n);
  console.log('Counter-only restart and next allocation verified.');
}finally{
  if(app){
    for(const ws of clients)ws.terminate();
    for(const ws of app.wss.clients)ws.terminate();
    app.wss.close();app.server.close();
  }
  store?.close();
  rmSync(dir,{recursive:true,force:true});
}
