import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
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
