import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RandomReportStore } from '../src/server/randomReports.ts';
import { matchRank, createRandomChatRouter } from '../src/server/randomChat.ts';

test('mutual preferences prioritize compatible opposite-gender adults and delay fallback',()=>{
 const m={gender:'man',preference:'priority'} as const,w={gender:'woman',preference:'priority'} as const;
 assert.equal(matchRank(m,w,0,0),2);assert.equal(matchRank(m,m,0,10001),-1);assert.equal(matchRank(m,m,10001,10001),1);
 assert.equal(matchRank(m,{gender:'woman',preference:'woman'},20000,20000),-1);
 assert.equal(matchRank({gender:'other',preference:'any'},{gender:'undisclosed',preference:'any'},0,0),1);
});
test('random service remains closed in production; no media relay',async()=>{
 const app=express();app.use(express.json());app.use('/api/random',createRandomChatRouter());const server=app.listen(0);await once(server,'listening');
 try{const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/random';
 const status=await (await fetch(base+'/status')).json();assert.equal(status.enabled,false);assert.equal(status.mediaRelay,false);
 assert.equal((await fetch(base+'/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({adult:true,consent:true})})).status,503);
 }finally{server.close();}
});
test('matching prioritizes compatible preferences; signals only, no video or audio relay',async()=>{
 let time=10000;const app=express();app.set('trust proxy',1);app.use(express.json());app.use('/api/random',createRandomChatRouter(true,()=>time));const server=app.listen(0);await once(server,'listening');
 try{const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/random/';
 const post=(path:string,ip:string,token='',body:unknown={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':ip,...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
 const c={adult:true,consent:true,preference:'priority'},ip1='192.0.2.1',ip2='192.0.2.2',ip3='192.0.2.3';
 assert.equal((await post('start',ip1,'',{...c,adult:false})).status,400);assert.equal((await post('start',ip1,'',{...c,gender:'bad'})).status,400);
 const a=(await(await post('start',ip1,'',{...c,gender:'man'})).json()).token;
 const b=(await(await post('start',ip2,'',{...c,gender:'man'})).json()).token;
 assert.equal((await(await post('poll',ip1,a)).json()).matched,false);
 const d=(await(await post('start',ip3,'',{...c,gender:'woman'})).json()).token;
 const p=await(await post('poll',ip3,d)).json();assert.equal(p.matched,true);assert.equal(p.initiator,true);
 const pa=await(await post('poll',ip1,a)).json(),pb=await(await post('poll',ip2,b)).json();assert.notEqual(pa.matched,pb.matched);
 const [peerIp,peerToken]=pa.matched?[ip1,a]:[ip2,b];
 assert.equal((await post('signal',ip3,d,{room:p.room,signal:{type:'offer',sdp:'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96'}})).status,400);
 assert.equal((await post('frame',ip3,d,{image:'anything'})).status,410);
 assert.equal((await post('signal',ip3,d,{room:p.room,signal:{type:'offer',sdp:'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel'}})).status,204);
 assert.equal((await(await post('poll',peerIp,peerToken)).json()).signals.length,1);
 assert.equal((await post('poll',ip1,d)).status,401);
 assert.equal((await post('report',ip3,d)).status,204);assert.equal((await post('start',peerIp,'',c)).status,403);
 time+=16000;assert.equal((await post('poll',ip1,a)).status,401);
 }finally{server.close();}
});

test('device moderation gate fails closed, pauses on bad speech and recovers only after clean checks', async()=>{
 const {createMediaGate}=await import('../public/random-safety.js');
 const unavailable=createMediaGate();assert.equal(unavailable.available,false);assert.equal(await unavailable.approve({visual:'frame',audio:'sample'}),false);
 let allowImage=true,allowSpeech=true,blocks=0;
 const g=createMediaGate({image:async()=>allowImage,speech:async()=>allowSpeech,onBlock:()=>blocks++});
 const media={visual:'frame',audio:'sample'};
 assert.equal(await g.approve(media),false);assert.equal(await g.approve(media),true);assert.equal(g.ready,true);
 allowSpeech=false;assert.equal(await g.approve(media),false);assert.equal(g.ready,false);
 allowSpeech=true;assert.equal(await g.approve(media),false);assert.equal(await g.approve(media),true);
 allowImage=false;assert.equal(await g.approve(media),false);assert.equal(g.ready,false);assert.ok(blocks>=4);
 const timeout=createMediaGate({image:()=>new Promise(()=>{}),speech:async()=>true,timeoutMs:10});
 assert.equal(await timeout.approve(media),false);
 const pending=createMediaGate({image:()=>new Promise(resolve=>setTimeout(()=>resolve(true),20)),speech:async()=>true});
 const checked=pending.approve(media);pending.reset();assert.equal(await checked,false);
});

test('direct peer queues candidates until SDP, rejects raw media and closes resources',async()=>{
 const {createDirectPeer}=await import('../public/random-peer.js');
 class Peer {
   remoteDescription:any;localDescription:any;connectionState='new';closed=false;candidates:any[]=[]; static instance:Peer;
   constructor(){Peer.instance=this;}
   async setRemoteDescription(s:any){this.remoteDescription=s;}
   async setLocalDescription(s:any){this.localDescription=s;}
   async createAnswer(){return {type:'answer',sdp:'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel'};}
   async addIceCandidate(c:any){this.candidates.push(c);}
   close(){this.closed=true;}
 }
 const signals:any[]=[];
 const peer=createDirectPeer({initiator:false,Peer:Peer as any,sendSignal:async(s:any)=>{signals.push(s);}});
 await peer.acceptSignal({type:'ice',candidate:'candidate:123',sdpMid:'0',sdpMLineIndex:0});
 assert.equal(Peer.instance.candidates.length,0);
 await peer.acceptSignal({type:'offer',sdp:'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel'});
 assert.equal(Peer.instance.candidates.length,1);assert.equal(signals[0].type,'answer');
 await assert.rejects(peer.acceptSignal({type:'offer',sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111'}));
 peer.close();assert.equal(Peer.instance.closed,true);
});

test('private beta needs invitation and explicit unmoderated consent, permits same-network direct calls only',async()=>{
 const code='diagnostic-fixture-only-123456';const app=express();app.set('trust proxy',1);app.use(express.json());app.use('/api/random',createRandomChatRouter(false,Date.now,code));const server=app.listen(0);await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/random/';
  const post=(path:string,ip:string,token='',body:unknown={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':ip,...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
  const ip='192.0.2.20',c={beta:true,betaCode:code,adult:true,consent:true,unmoderatedConsent:true,preference:'any'};
  const status=await(await fetch(base+'status')).json();assert.equal(status.betaEnabled,true);assert.equal(status.enabled,false);assert.equal(status.mediaRelay,false);assert.ok(!JSON.stringify(status).includes(code));
  assert.equal((await post('start',ip,'',{...c,beta:false})).status,503);
  assert.equal((await post('start',ip,'',{...c,unmoderatedConsent:false})).status,400);
  assert.equal((await post('start',ip,'',{...c,betaCode:'wrong'})).status,403);
  const a=(await(await post('start',ip,'',{...c,gender:'man'})).json()).token,b=(await(await post('start',ip,'',{...c,gender:'woman'})).json()).token;
  const match=await(await post('poll',ip,b)).json();assert.equal(match.matched,true);assert.equal(match.initiator,true);
  const offer={room:match.room,signal:{type:'offer',sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96'}};
  assert.equal((await post('signal',ip,b,offer)).status,204);assert.equal((await post('signal',ip,b,offer)).status,409);
  assert.equal((await(await post('poll',ip,a)).json()).signals[0].type,'offer');
  assert.equal((await post('frame',ip,b,{image:'anything'})).status,410);
  assert.equal((await post('leave',ip,b)).status,204);assert.equal((await(await post('poll',ip,a)).json()).matched,false);
 }finally{server.close();}
});
test('beta peer uses direct tracks, queues ICE before SDP and releases connection',async()=>{
 const {createBetaCall}=await import('../public/random-beta.js');
 class Peer {
  static instance:Peer; tracks:any[]=[]; candidates:any[]=[]; remoteDescription:any;localDescription:any;closed=false;
  constructor(readonly config:any){Peer.instance=this;}
  addTrack(t:any,s:any){this.tracks.push([t,s]);}
  async setRemoteDescription(s:any){this.remoteDescription=s;}
  async setLocalDescription(s:any){this.localDescription=s;}
  async createAnswer(){return {type:'answer',sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111'};}
  async addIceCandidate(c:any){this.candidates.push(c);}
  close(){this.closed=true;}
 }
 const signals:any[]=[];const stream={getTracks:()=>['audio','video']};
 const call=createBetaCall({stream,room:'room',initiator:false,signal:async(_room:any,s:any)=>{signals.push(s);},onRemote:()=>{},onState:()=>{},Peer:Peer as any});
 assert.equal(Peer.instance.tracks.length,2);
 assert.ok(Peer.instance.config.iceServers.every((s:any)=>s.urls.startsWith('stun:')));
 await call.receive({type:'ice',candidate:'candidate:test',sdpMid:'0',sdpMLineIndex:0});
 assert.equal(Peer.instance.candidates.length,0);
 await call.receive({type:'offer',sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111'});
 assert.equal(Peer.instance.candidates.length,1);assert.equal(signals[0].type,'answer');
 call.close();assert.equal(Peer.instance.closed,true);
});

test('public adult beta accepts code-free calls only with explicit consent; five unique matched reports block an ID',async()=>{
 let time=10000;const store=new RandomReportStore();const app=express();app.set('trust proxy',1);app.use(express.json());app.use('/api/random',createRandomChatRouter(false,()=>time,'',true,store));const server=app.listen(0);await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/random/';
  const post=(path:string,token='',body:unknown={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':'192.0.2.42',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
  const c={beta:true,adult:true,consent:true,unmoderatedConsent:true,preference:'priority',browserId:'f'.repeat(32),gender:'man'};
  const status=await(await fetch(base+'status')).json();assert.equal(status.betaEnabled,true);assert.equal(status.invitationRequired,false);assert.equal(status.publicBetaEnabled,true);assert.equal(status.enabled,false);assert.equal(status.mediaRelay,false);
  for(const key of ['adult','consent','unmoderatedConsent'])assert.equal((await post('start','',{...c,[key]:false})).status,400);
  assert.equal((await post('start','',{...c,beta:false})).status,503);
  const a=await(await post('start','',c)).json();assert.ok(a.token);
  for(let i=0;i<5;i++){
   // Renew the rate limit window while keeping the target session alive between reports.
   if(i===4){for(let j=0;j<7;j++){time+=10000;assert.equal((await post('poll',a.token)).status,200);}}
   const d={...c,browserId:String(i+1).repeat(32),gender:'woman'};
   const b=await(await post('start','',d)).json();assert.ok(b.token);
   const match=await(await post('poll',b.token)).json();assert.equal(match.matched,true);
   if(i===0)assert.equal((await post('signal',b.token,{room:match.room,signal:{type:'offer',sdp:'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96'}})).status,204);
   assert.equal((await post('report',b.token,{room:match.room})).status,204);
   assert.equal(store.count(c.browserId),i+1);
   assert.equal(store.avoid(c.browserId,d.browserId),true);
   if(i<4)assert.equal((await(await post('poll',a.token)).json()).matched,false);
  }
  const blocked=await post('poll',a.token);assert.equal(blocked.status,403);assert.equal((await blocked.json()).blocked,true);
  assert.equal((await post('start','',c)).status,403);
  assert.equal((await post('start','',{...c,browserId:'e'.repeat(32)})).status,200);
 }finally{server.close();store.close();}
});
test('report records are deduplicated and blocked old IDs survive database reopening',()=>{
 const dir=mkdtempSync(join(tmpdir(),'paksap-reports-'));const file=join(dir,'safety.sqlite');const target='a'.repeat(32);
 try{
  let store=new RandomReportStore(file);
  assert.equal(store.report('1'.repeat(32),target),1);
  assert.equal(store.report('1'.repeat(32),target),1);
  assert.equal(store.report(target,target),1);
  for(let i=2;i<=5;i++)assert.equal(store.report(String(i).repeat(32),target),i);
  assert.equal(store.blocked(target),true);
  store.close();store=new RandomReportStore(file);
  assert.equal(store.blocked(target),true);assert.equal(store.blocked('b'.repeat(32)),false);
  assert.equal(store.report('6'.repeat(32),target),5);store.close();
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('random quality drops immediately on a collapsed link and recovers after short stable evidence',async()=>{
 const adaptive=await import('../src/services/adaptiveMedia.js');
 const {RANDOM_QUALITY_TIMING}=await import('../public/random-quality.js');
 const policy=adaptive.deviceMediaPolicy({deviceMemory:8,hardwareConcurrency:8});
 let state=adaptive.newMediaAdaptation(policy);
 state=adaptive.advanceMediaAdaptation(state,{availableKbps:140,measured:true},policy,null,1000,RANDOM_QUALITY_TIMING);
 assert.equal(state.tier,0);assert.equal(state.mode,'narrow');
 for(let i=1;i<=7;i++)state=adaptive.advanceMediaAdaptation(state,{availableKbps:12000,measured:true},policy,null,1000+i*1000,RANDOM_QUALITY_TIMING);
 assert.ok(state.tier>0);assert.equal(state.mode,'normal');
 const restricted=adaptive.advanceMediaAdaptation(state,{availableKbps:12000,measured:true},policy,0,11000,RANDOM_QUALITY_TIMING);
 assert.equal(restricted.tier,0);
});
test('random quality uses local WebRTC stats and only bounded peer-to-peer media budget messages',async()=>{
 const adaptive=await import('../src/services/adaptiveMedia.js');
 const {createRandomQuality}=await import('../public/random-quality.js');
 const sent:string[]=[];let current=1000;const tiers:any[]=[];
 const ch={label:'paksap-random-media-v1',readyState:'open',bufferedAmount:0,onmessage:null as any,onopen:null as any,send:(v:string)=>sent.push(v),close(){}};
 const pc={connectionState:'connected',createDataChannel:()=>ch,ondatachannel:null,getSenders:()=>[],getStats:async()=>new Map([['pair',{id:'pair',type:'candidate-pair',nominated:true,state:'succeeded',availableOutgoingBitrate:10_000_000}]] )};
 const quality=createRandomQuality(pc as any,adaptive,q=>tiers.push(q),()=>current);
 quality.open(true);
 await quality.sample();assert.ok(sent.every(s=>JSON.parse(s).kind==='media-budget'));assert.ok(tiers.length);
 ch.onmessage({data:'{"kind":"media-budget","tier":0}'});current+=1000;await quality.sample();assert.equal(tiers.at(-1).target,180);
 ch.onmessage({data:'{"kind":"media-budget","tier":100}'});current+=1000;await quality.sample();assert.equal(tiers.at(-1).target,180);
 quality.close();
});
