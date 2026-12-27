import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { configuredRandomScreen, createRandomChatRouter } from '../src/server/randomChat.ts';

test('random chat stays closed without explicit HTTPS screening configuration', async () => {
  assert.equal(configuredRandomScreen({}), undefined);
  assert.equal(configuredRandomScreen({PAKSAP_RANDOM_ENABLED:'1',PAKSAP_RANDOM_MODERATION_URL:'http://example.com',PAKSAP_RANDOM_MODERATION_TOKEN:'x'}), undefined);
  const app = express(); app.use(express.json()); app.use('/api/random', createRandomChatRouter(undefined));
  const server = app.listen(0); await once(server,'listening');
  try {
    const base = 'http://127.0.0.1:'+ (server.address() as {port:number}).port+'/api/random';
    assert.equal((await (await fetch(base+'/status')).json()).enabled, false);
    assert.equal((await fetch(base+'/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({adult:true,consent:true})})).status,503);
  } finally {server.close();}
});

test('matching relays only individually screened frames; unsafe frames clear display, reporting ends session', async () => {
  let time=10000, allow=true, fail=false;
  const app=express(); app.set('trust proxy',1); app.use(express.json()); app.use('/api/random',createRandomChatRouter(async()=>{if(fail)throw Error('offline');return allow;},()=>time));
  const server=app.listen(0); await once(server,'listening');
  try {
    const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/random/';
    const post=async(path:string,ip:string,token='',body:unknown={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':ip,...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
    const consent={adult:true,consent:true}; const image='data:image/jpeg;base64,/9j/2Q=='; const ip1='192.0.2.1',ip2='192.0.2.2';
    assert.equal((await post('start',ip1,'',{adult:false,consent:true})).status,400);
    const a=(await (await post('start',ip1,'',consent)).json()).token;
    const b=(await (await post('start',ip2,'',consent)).json()).token;
    assert.equal((await (await post('poll',ip2,b)).json()).matched,true);
    assert.equal((await post('poll',ip2,a)).status,401);
    const frame=async()=>{time+=1000;return (await post('frame',ip1,a,{image})).json();};
    assert.equal((await frame()).paused,true);
    assert.equal((await frame()).paused,false);
    assert.equal((await (await post('poll',ip2,b)).json()).frame,image);
    allow=false; assert.equal((await frame()).paused,true);
    assert.equal((await (await post('poll',ip2,b)).json()).frame,undefined);
    allow=true; assert.equal((await frame()).paused,true); assert.equal((await frame()).paused,false);
    fail=true; assert.equal((await frame()).paused,true); assert.equal((await (await post('poll',ip2,b)).json()).frame,undefined);
    assert.equal((await post('report',ip2,b)).status,204);
    assert.equal((await post('poll',ip1,a)).status,401);
    assert.equal((await post('start',ip1,'',consent)).status,403);
  } finally {server.close();}
});
