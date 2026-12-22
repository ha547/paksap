// Test the production service worker and the real outbox, server and inbox.
// Simulate consent and the browser push provider. No live endpoint is used.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createECDH,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import express from 'express';
import {createServer} from 'vite';

const tmp=mkdtempSync(join(tmpdir(),'paksap-background-'));
let browser,server,store,wss,vite;
async function until(check,label){
  for(let i=0;i<150;i++){if(await check())return;await sleep(100);}
  throw Error('Timed out waiting for '+label);
}
try{
  Object.assign(process.env,{NODE_ENV:'test',PAKSAP_OWNED_ONLY:'1',PAKSAP_COUNTER_DB:join(tmp,'counter.sqlite'),
    PAKSAP_ID_ISSUER_SECRET:randomBytes(32).toString('hex'),PAKSAP_PAIRING_DB:join(tmp,'pairing.sqlite')});
  const {createPaksapApp}=await import('../server.ts');
  const app=await createPaksapApp();
  ({server,wss,accountStore:store}=app);
  const router=store.backgroundCallPush(),sent=[];
  router.send=async(sub,body,options)=>{sent.push({body,options});return {statusCode:201,headers:{},body:''};};
  app.app.use(express.static(resolve('dist')));
  vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null},appType:'spa'});
  app.app.use(vite.middlewares);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',headless:true});
  const key=createECDH('prime256v1');key.generateKeys();
  const fixture={endpoint:'https://fcm.googleapis.com/fcm/send/test-only',keys:{
    p256dh:key.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}};
  async function setup(guest){
    const ctx=await browser.newContext({viewport:{width:390,height:844}});
    const page=await ctx.newPage();
    await page.goto(origin+'/tests/browser-device-outbox.html');
    const profile=await page.evaluate(async guest=>{
      const a=await import('/src/services/ownedAccountClient.ts');
      const user=await a.authenticateOwned({username:'fixture_alpha',displayName:'Alpha Fixture',
        password:'Background fixture passphrase 2026',guest},true);
      return a.publishOwnedProfile(user,await a.loadOwnedIdentity(user.uid));
    },guest);
    return {ctx,page,profile};
  }
  async function seed({page},p){
    await page.evaluate(async p=>{
      const a=await import('/src/services/ownedAccountClient.ts'),u=await a.restoreOwnedUser();
      await a.mutateOwnedWorkspace(u,w=>({...w,contacts:[{id:p.uid,ownerId:u.uid,contactUid:p.uid,
        alias:p.displayName,paksapCode:p.paksapCode,verifiedFingerprint:p.keyFingerprint,isVerified:true,
        isMuted:false,identityKeyPub:p.identityKeyPub,ecdhKeyPub:p.ecdhKeyPub,privacyLastSeen:'contacts'}]}));
    },p);
  }
  async function open(page){
    page.on('pageerror',e=>console.warn(e.message));
    await page.goto(origin+'/');
    await page.locator('.paksap-workspace-header').waitFor();
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await page.evaluate(()=>document.querySelector('.paksap-startup-permissions[open] .paksap-permission-continue')?.click());
  }
  for(const guest of [true,false]){
    const role=guest?'Guest':'Registered user';
    sent.length=0;
    const a=await setup(!guest),b=await setup(guest);
    await Promise.all([seed(a,b.profile),seed(b,a.profile)]);
    await b.ctx.grantPermissions(['notifications'],{origin});
    await b.ctx.addInitScript(sub=>{
      // Headless Chromium can report denied for all incognito contexts.
      Object.defineProperty(Notification,'permission',{get:()=> 'granted'});
      PushManager.prototype.getSubscription=async()=>({toJSON:()=>sub});
    },fixture);
    await Promise.all([open(a.page),open(b.page)]);
    await until(()=>router.db.prepare("SELECT 1 FROM call_push WHERE uid=? AND allowed<>'[]'").get(b.profile.uid),'opted-in subscription');
    const probe=await b.ctx.newPage();
    await probe.goto(origin+'/offline.html');
    const cdp=await b.ctx.newCDPSession(probe);
    let registrationId;
    cdp.on('ServiceWorker.workerRegistrationUpdated',({registrations})=>{
      const entry=registrations.find(v=>v.scopeURL===origin+'/'&&!v.isDeleted);
      if(entry)registrationId=entry.registrationId;
    });
    await cdp.send('ServiceWorker.enable');
    await until(()=>!!registrationId,'worker registration');
    await probe.goto('about:blank');await b.page.close();
    assert(b.ctx.pages().every(tab=>tab.url()==='about:blank'));
    const message='See you at the park this evening';
    await a.page.locator('button').filter({hasText:b.profile.displayName}).first().click();
    await a.page.getByLabel('Type a message').fill(message);
    await a.page.getByLabel('Send encrypted message').click();
    await until(()=>sent.length>0,'encrypted Web Push request');
    await a.page.close();
    const {body,options}=sent[0],packet=JSON.parse(body);
    assert.equal(packet.kind,'paksap-text');
    assert(!body.includes(message));assert(!body.includes(a.profile.displayName));
    assert.equal(options.topic,undefined);
    const push=data=>cdp.send('ServiceWorker.deliverPushMessage',{origin,registrationId,data:JSON.stringify(data)});
    await push(packet);await push(packet);
    await push({...packet,envelope:{...packet.envelope,recipientUid:a.profile.uid}});
    await push({...packet,expiresAt:Date.now()-1,envelope:{...packet.envelope,id:'expired'}});
    const worker=b.ctx.serviceWorkers()[0];
    const rows=()=>worker.evaluate(()=>new Promise((resolve,reject)=>{
      const r=indexedDB.open('paksap-push-v1');
      r.onsuccess=()=>{const db=r.result;const req=db.transaction('texts').objectStore('texts').getAll();
        req.onsuccess=()=>{resolve(req.result);db.close();};req.onerror=()=>reject(req.error);};
    }));
    await until(async()=>(await rows()).length===1,'ciphertext in device inbox');
    const staged=await rows();
    assert.deepEqual(staged.map(r=>r.envelope),[packet.envelope]);
    assert(!JSON.stringify(staged).includes(message));
    console.log(role,'received one encrypted text with the app closed despite duplicate, expired and mismatched pushes');
    await b.ctx.setOffline(true);
    const reopened=await b.ctx.newPage();
    await open(reopened);
    await reopened.locator('button').filter({hasText:a.profile.displayName}).first().click();
    await reopened.getByText(message,{exact:true}).first().waitFor({timeout:10000});
    await until(async()=>(await rows()).length===0,'verified import');
    console.log(role,'reopened offline with the sender gone and read the original signed text');
    await a.ctx.close();await b.ctx.close();
  }
}finally{
  await browser?.close();
  if(wss){for(const c of wss.clients)c.terminate();await new Promise(r=>wss.close(r));}
  await vite?.close();
  if(server?.listening){server.closeAllConnections();await new Promise(r=>server.close(r));}
  store?.close();rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
