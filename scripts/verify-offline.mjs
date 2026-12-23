// Production-bundle offline browser regression, with synthetic accounts.
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {createServer as createViteServer} from 'vite';
import WebSocket from 'ws';
import express from 'express';
import {resolve} from 'node:path';
const chrome=(process.env.CHROME_BIN?[process.env.CHROME_BIN]:['google-chrome','chromium','chromium-browser']).find(c=>spawnSync(c,['--version'],{stdio:'ignore',timeout:20000}).status===0);
if(!chrome)throw Error('Chromium is required for social UI verification.');
const tmp=mkdtempSync(join(tmpdir(),'paksap-social-'));let server,wss,store,vite;
const browsers=[];const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=30000){const end=Date.now()+timeout;while(Date.now()<end){try{const v=await fn();if(v)return v}catch{}await sleep(200);}throw Error('Timed out: '+label);}
function check(ok,label){if(!ok)throw Error(label);console.log(label+': PASS');}
async function launch(name,lat,lon){
 const profile=join(tmp,name),proc=spawn(chrome,['--headless=new','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--disable-dev-shm-usage','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,...(process.env.PAKSAP_TEST_MAP_PROXY?['--proxy-server='+process.env.PAKSAP_TEST_MAP_PROXY,'--proxy-bypass-list=localhost;127.0.0.1']:[]),...(process.getuid?.()===0?['--no-sandbox']:[]),'about:blank'],{stdio:'ignore'});
 const entry={proc};browsers.push(entry);
 const port=await until(()=>readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0],name+' browser ready');
 const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();const socket=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);entry.socket=socket;await once(socket,'open');
 let id=0;const pending=new Map();socket.on('message',raw=>{const m=JSON.parse(raw.toString()),fn=pending.get(m.id);if(fn){pending.delete(m.id);fn(m)}});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id,timer=setTimeout(()=>{pending.delete(key);reject(Error(method+' timed out'))},30000);pending.set(key,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result)});socket.send(JSON.stringify({id:key,method,params}));});
 const evalIn=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 await send('Page.enable');
 // Keep real WebRTC enabled: counter-only accounts never relay file chunks through the service.
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
 await send('Emulation.setGeolocationOverride',{latitude:lat,longitude:lon,accuracy:12});
 return {send,eval:evalIn};
}
const click=(b,selector)=>b.eval(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length);if(!e)throw Error('missing '+${JSON.stringify(selector)});e.click();return true})()`);
const textClick=(b,text,within='document')=>b.eval(`(()=>{const e=[...${within}.querySelectorAll('button')].find(e=>!e.disabled&&e.getClientRects().length&&e.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing button '+${JSON.stringify(text)});e.click();return true})()`);
async function reload(b,ignoreCache=false){const before=await b.eval('performance.timeOrigin');await b.send('Page.reload',{ignoreCache});await until(()=>b.eval(`performance.timeOrigin!==${before}&&document.readyState!=="loading"`),'new document');}
const has=(b,text)=>b.eval(`document.body.textContent.includes(${JSON.stringify(text)})`);
try {
 process.env.NODE_ENV='test';process.env.PAKSAP_OWNED_ONLY='1';process.env.PAKSAP_COUNTER_DB=join(tmp,'counter.sqlite');process.env.PAKSAP_ID_ISSUER_SECRET='browser-test-fixture-only-issuer-secret-1234';process.env.PAKSAP_PAIRING_DB=join(tmp,'pairing.sqlite');
 const {createPaksapApp}=await import('../server.ts');const app=await createPaksapApp();({server,wss,accountStore:store}=app);
 // Simulate a later verified shell release without mutating the build on disk.
 const originalWorker=readFileSync(resolve('dist/sw.js'),'utf8');
 const versionMatch=originalWorker.match(/"version":"([a-f0-9]{24})"/);
 if(!versionMatch)throw Error('Missing generated shell version');
 let changedRelease=false;
 const nextVersion=versionMatch[1][0]==='0'?'1'+versionMatch[1].slice(1):'0'+versionMatch[1].slice(1);
 const firstHtml=readFileSync(resolve('dist/index.html'),'utf8');
 const nextHtml=firstHtml.replace(versionMatch[1],nextVersion);
 const nextHash=createHash('sha256').update(nextHtml).digest('hex');
 const nextWorker=originalWorker.replace(versionMatch[0],'"version":"'+nextVersion+'"')
   .replace(/\["\/index\.html","[a-f0-9]{64}"\]/,'["/index.html","'+nextHash+'"]');
 let refetched=0;
 app.app.get('/shell-version.txt',(_req,res)=>res.type('text/plain').send(changedRelease?nextVersion:versionMatch[1]));
 app.app.use('/assets',(_req,_res,next)=>{if(changedRelease)refetched++;next();});
 app.app.get('/sw.js',(_req,res)=>res.set('Cache-Control','no-store').type('application/javascript').send(changedRelease?nextWorker:originalWorker));
 app.app.get(['/','/index.html'],(_req,res)=>res.set('Cache-Control','no-store').type('html').send(changedRelease?nextHtml:firstHtml));
 app.app.use(express.static(resolve('dist'),{index:false}));
 vite=await createViteServer({server:{middlewareMode:true,hmr:false,watch:null},appType:'spa'});app.app.use(vite.middlewares);server.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;
 const [a,b]=await Promise.all([launch('alpha',33.565,73.01),launch('beta',33.577,73.025)]);
 for(const browser of [a,b]){
   await browser.send('Browser.grantPermissions',{origin,permissions:['geolocation']});
   await browser.send('Page.navigate',{url:origin+'/tests/browser-device-outbox.html'});await until(()=>browser.eval('typeof window.queueTest==="function"'),'fixture');
 }
 async function register(browser,username,displayName){
   return browser.eval(`(async()=>{const a=await import('/src/services/ownedAccountClient.ts'),k=await import('/src/crypto/paksapCrypto.ts');const user=await a.authenticateOwned({username:${JSON.stringify(username)},displayName:${JSON.stringify(displayName)},password:'Social test fixture passphrase 2026'},true);const keys=await a.loadOwnedIdentity(user.uid);const profile=await a.publishOwnedProfile(user,keys);return profile;})()`);
 }
 const [ap,bp]=await Promise.all([register(a,'social_alpha','Alpha Fixture'),register(b,'social_beta','Beta Fixture')]);
 check(BigInt(ap.accountNumber)!==BigInt(bp.accountNumber),'Unique sequential allocation for two accounts');
 async function seed(browser,peer){
   await browser.eval(`(async()=>{const a=await import('/src/services/ownedAccountClient.ts'),u=await a.restoreOwnedUser(),p= ${JSON.stringify(peer)};await a.mutateOwnedWorkspace(u,w=>({...w,contacts:[{id:p.uid,ownerId:u.uid,contactUid:p.uid,alias:p.displayName,paksapCode:p.paksapCode,verifiedFingerprint:p.keyFingerprint,isVerified:true,isMuted:false,identityKeyPub:p.identityKeyPub,ecdhKeyPub:p.ecdhKeyPub,privacyLastSeen:'contacts'}]}));})()`);
 }
 await Promise.all([seed(a,bp),seed(b,ap)]);
 for(const browser of [a,b]){
   await browser.send('Network.enable');
   await browser.send('Page.navigate',{url:origin+'/'});
   await until(()=>browser.eval('!!document.querySelector(".paksap-workspace-header")'),'production workspace');
   if(await browser.eval('!!document.querySelector(".paksap-startup-permissions[open]")'))await click(browser,'.paksap-permission-continue');
   await until(()=>browser.eval('!!navigator.serviceWorker.controller'),'complete production offline shell');
   await until(()=>browser.eval('!document.querySelector(".paksap-startup-permissions")'),'permissions dismissed');
 }
 check(await a.eval(`(async()=>{const names=await caches.keys();const keys=await Promise.all(names.filter(n=>n.startsWith('paksap-shell-')).map(async n=>(await (await caches.open(n)).keys()).map(r=>new URL(r.url).pathname)));const paths=keys.flat();return paths.includes('/index.html')&&paths.includes('/manifest.webmanifest')&&paths.some(p=>p.includes('SettingsView'))&&paths.some(p=>p.includes('AuthGate'))&&paths.every(p=>!p.startsWith('/api/')&&!p.includes('__paksap_download'));})()`),'Entire shell and lazy screens cached; no private API entries');
 async function verifyLocalRelease(){
 // The fully verified release waits while Settings is open, without a pop-up.
 // A stale flag left by the old updater must not affect the new document.
 await until(async()=>{
   try {return await click(b,'[data-nav=settings]');}
   catch {await click(b,'[aria-label="Back to chats"]');return false;}
 },'open update settings from mobile or desktop navigation');
 await until(()=>has(b,'Settings'),'open website settings');
 check(!await has(b,'Check for updates on this device'),'No update control on the website');
 await b.eval('localStorage.setItem("paksap-pending-web-update-v1","1")');
 const beforeUpdate=await b.eval('performance.timeOrigin');
 changedRelease=true;
 await b.eval("window.dispatchEvent(new Event('online'))");
 await until(()=>b.eval(`(async()=>{const message=new MessageChannel();const version=await new Promise(r=>{message.port1.onmessage=e=>r(e.data);navigator.serviceWorker.controller.postMessage({type:'paksap:shell-release'},[message.port2]);});return version===${JSON.stringify(nextVersion)};})()`),'verified update staged on device',90000);
 check(refetched===0,'Unchanged assets reused on reconnect');
 check(await b.eval('!document.querySelector("[data-paksap-required-update]")'),'No update pop-up');
 check(await b.eval(`performance.timeOrigin===${beforeUpdate}`),'Settings not interrupted');
 await click(b,'[data-nav=chats]');
 await until(()=>b.eval(`performance.timeOrigin!==${beforeUpdate}&&!!document.querySelector(".paksap-workspace-header")&&document.querySelector('meta[name="paksap-shell-release"]').content===${JSON.stringify(nextVersion)}`),'quiet automatic release reload',90000);
 await click(b,'[data-nav=settings]');
 await until(()=>has(b,'Settings'),'updated website settings');
 check(!await has(b,'Update verified.'),'Current release is not offered again');
 }
 if(process.argv.includes('--updater-only')){
   const peer=()=>b.eval(`(()=>{const contact=[...document.querySelectorAll('button')].find(e=>e.getClientRects().length&&e.textContent.includes('Alpha Fixture'));if(!contact)return false;contact.click();return true;})()`);
   await click(b,'[data-nav=chats]');
   await until(peer,'open device-local contact before release');
   await until(()=>b.eval('!!document.querySelector(\'[aria-label="Type a message"]\')'),'device-local chat composer');
   await b.eval(`(()=>{const input=document.querySelector('[aria-label="Type a message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Keep this message across the update');input.dispatchEvent(new Event('input',{bubbles:true}));input.form.requestSubmit();})()`);
   await until(()=>has(b,'Keep this message across the update'),'message saved before release');
   await verifyLocalRelease();
   await click(b,'[data-nav=chats]');
   await until(peer,'same device-local contact after release');
   await until(()=>has(b,'Keep this message across the update'),'same encrypted history after release');
   check(true,'Quiet update preserves local account, contacts and chat history');
 }else{
 await click(a,'[data-nav=updates]');await click(b,'[data-nav=updates]');
 await a.eval(`(()=>{let el=document.querySelector('[aria-label="Write your update"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'Offline saved update fixture');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await a.eval(`(()=>{const input=document.querySelector('.ps-updates-page input[type=file]'),transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array([1,3,5,7,9])],'offline-sample.bin',{type:'application/octet-stream'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
 await textClick(a,'Publish update');await until(()=>has(b,'Offline saved update fixture'),'remote cached update',45000);
 await until(()=>has(b,'Original file saved privately in Paksap'),'fully cached original file',45000);
 check(true,'Online contact update delivered and stored');
 await click(b,'[data-nav=chats]');
 const peerClick=browser=>browser.eval(`(()=>{const e=[...document.querySelectorAll('button')].find(e=>e.getClientRects().length&&e.textContent.includes('Alpha Fixture')&&!e.textContent.includes('Beta Fixture'));if(!e)throw Error('no contact');e.click();return true})()`);
 await until(()=>peerClick(b),'open cached contact');
 await until(()=>b.eval('!!document.querySelector(\'[aria-label="Type a message"]\')'),'composer');
 const typeMessage=(browser,text)=>browser.eval(`(()=>{const input=document.querySelector('[aria-label="Type a message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(text)});input.dispatchEvent(new Event('input',{bubbles:true}));input.form.requestSubmit();})()`);
 await typeMessage(b,'Saved before offline fixture');await until(()=>has(b,'Saved before offline fixture'),'saved online chat');
 // Voice notes require a real contact; Echo Vault intentionally rejects them.
 await click(b,'[aria-label="Record voice note"]');
 await until(()=>b.eval('!!document.querySelector(\'[aria-label="Stop and review voice note"]\')'),'recording active');
 await sleep(1200);await click(b,'[aria-label="Pause recording"]');
 await until(()=>click(b,'[aria-label="Resume recording"]'),'paused recorder resumes');
 await sleep(3500);await click(b,'[aria-label="Stop and review voice note"]');
 await until(()=>b.eval('document.querySelectorAll(".vn-review .vn-bars i").length===44'),'waveform preview');
 await until(()=>textClick(b,'Send voice'),'send real-contact voice note');
 await until(()=>b.eval('!!document.querySelector(\'[aria-label="Play voice note"]\')'),'ordinary voice note saved');
 const playPosition=await b.eval(`(()=>{const el=document.querySelector('[aria-label="Play voice note"]');el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
 await b.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...playPosition});await b.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...playPosition});
 await until(()=>b.eval('!!document.querySelector(\'[aria-label="Pause voice playback"]\')'),'voice starts');
 await click(b,'[aria-label="Playback speed 1x; change speed"]');
 await until(()=>b.eval('!!document.querySelector(\'[aria-label="Playback speed 1.5x; change speed"]\')'),'voice playback speed changes');
 await click(b,'[aria-label="Pause voice playback"]');await until(()=>b.eval('!!document.querySelector(\'[aria-label="Resume voice playback"]\')'),'voice pauses');
 for(const width of [280,390,1280]){
   await b.send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false});
   await until(()=>b.eval(`(()=>{const d=document.querySelector('.paksap-voice-dock'),p=document.querySelector('.paksap-composer');const r=d.getBoundingClientRect(),c=p.getBoundingClientRect();return innerWidth===${width}&&r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&c.bottom<=r.top+1&&[...d.querySelectorAll('button')].every(b=>{const q=b.getBoundingClientRect();return q.width>=44&&q.height>=44;});})()`),'Voice playback dock does not cover composer at '+width+'px');
 }
 await b.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
 await click(b,'[aria-label="Playback speed 1.5x; change speed"]');await click(b,'[aria-label="Playback speed 2x; change speed"]');
 await click(b,'[aria-label="Resume voice playback"]');await until(()=>b.eval('!!document.querySelector(\'[aria-label="Pause voice playback"]\')'),'voice resumes');
 await click(b,'[aria-label="Back to chats"]');
 await until(()=>b.eval('!!document.querySelector(\'[aria-label="Pause voice playback"]\')&&!!document.querySelector(".paksap-mobile-nav")'),'voice continues on home screen');
 await until(()=>b.eval(`(()=>{const d=document.querySelector('.paksap-voice-dock').getBoundingClientRect(),n=document.querySelector('.paksap-mobile-nav').getBoundingClientRect();return d.bottom<=n.top+1&&d.top>=0})()`),'Voice playback dock does not cover navigation');
 check(true,'Playback speed, pause/resume, and non-overlapping dock at 280, 390 and 1280px');
 await click(b,'[aria-label="Stop voice playback"]');await until(()=>b.eval('!document.querySelector(\'[aria-label="Ongoing voice playback"]\')'),'explicit stop clears player');
 check(true,'Voice playback continues after Back and stops via X');
 await until(()=>peerClick(b),'reopen peer after voice playback');
 await until(()=>click(b,'.vn-delete'),'open voice note deletion');
 await until(()=>textClick(b,'Delete for me'),'confirm local deletion');
 await until(()=>b.eval('!document.querySelector(".vn-player")&&!document.querySelector(".vn-dialog[open]")'),'local recording removed');
 await click(b,'.vn-mic');
 await until(()=>b.eval('!!document.querySelector(".vn-dot[data-active=true]")'),'new recording active');
 await sleep(900);await click(b,'[aria-label="Stop and review voice note"]');
 await until(()=>click(b,'[aria-label="Delete recording"]'),'discard unsent recording');
 await until(()=>b.eval('!document.querySelector(".vn-panel,.vn-player")'),'no audio sent after discard');
 check(true,'Pause and resume recording, waveform preview, local deletion and draft discard');
 await b.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 await until(()=>b.eval('navigator.onLine===false'),'browser offline');
 await reload(b);
 await until(()=>b.eval('navigator.onLine===false&&!!document.querySelector(".paksap-workspace-header")'),'signed-in full workspace reload with no internet');
 await until(()=>has(b,'Offline · saved data'),'offline notice');
 check(true,'Reopened full authenticated workspace completely offline');
 await click(b,'[data-nav=updates]');await until(()=>has(b,'Offline saved update fixture'),'cached update after offline reload');check(true,'Previously received update available offline');
 await b.eval(`(()=>{window.paksapExport={bytes:[],name:'',closed:false};window.showSaveFilePicker=async opts=>{window.paksapExport.name=opts.suggestedName;return{createWritable:async()=>({write:async bytes=>{window.paksapExport.bytes.push(...new Uint8Array(bytes));},close:async()=>{window.paksapExport.closed=true;}})}};return true;})()`);
 await textClick(b,'Save to device');await until(()=>b.eval('window.paksapExport.closed'),'offline file export');
 check(await b.eval('window.paksapExport.name==="offline-sample.bin"&&window.paksapExport.bytes.join(",")==="1,3,5,7,9"'),'Previously received file decrypted and exported offline exactly');

 await click(b,'[data-nav=settings]');await until(()=>has(b,'Settings'),'open unvisited lazy settings screen');check(true,'Previously unvisited lazy settings screen loads offline');
 await click(b,'[data-nav=chats]');await until(()=>peerClick(b),'cached contact after reload');
 await until(()=>has(b,'Saved before offline fixture'),'saved chat history offline');check(true,'Encrypted saved conversation available offline');
 check(await b.eval('!document.querySelector(".vn-player")'),'Deleted voice stays deleted across reload');
 await typeMessage(b,'Queued without internet fixture');await until(()=>has(b,'Queued without internet fixture'),'offline queued message');check(true,'Composed and queued message offline');
 await reload(b);await until(()=>b.eval('!!document.querySelector(".paksap-workspace-header")'),'second offline reopen');
 await until(()=>peerClick(b),'open contact after second offline reload');await until(()=>has(b,'Queued without internet fixture'),'durable offline queue');check(true,'Outbox persisted across offline reload');
 await b.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
 await until(()=>b.eval('navigator.onLine===true'),'browser online');
 await click(a,'[data-nav=chats]');
 await until(()=>a.eval(`(()=>{const e=[...document.querySelectorAll('button')].find(e=>e.getClientRects().length&&e.textContent.includes('Beta Fixture')&&!e.textContent.includes('Alpha Fixture'));if(!e)return false;e.click();return true})()`),'open recipient');
 await until(()=>has(a,'Queued without internet fixture'),'queued delivery after reconnect',60000);check(true,'Queued message delivered after reconnection');
 await verifyLocalRelease();
 await click(b,'[data-nav=chats]');await until(()=>peerClick(b),'contact after automatic release');
 await until(()=>has(b,'Saved before offline fixture'),'history preserved after automatic release');
 await until(()=>has(b,'Queued without internet fixture'),'queued history preserved after automatic release');
 // On a narrow screen the chat hides bottom navigation until Back.
 await until(()=>click(b,'[aria-label="Back to chats"]'),'visible Back to chats control');
 await until(()=>click(b,'[data-nav=updates]'),'open Updates after returning from chat');
 await until(()=>has(b,'Offline saved update fixture'),'received data preserved after automatic release');
 check(true,'Automatic update preserves signed-in account, contact, chat history, and saved update');
 // Two real registered browsers: closing one document is not a red hang-up.
 await click(b,'[data-nav=chats]');await until(()=>peerClick(b),'open peer for recovery fixture');
 await click(b,'[aria-label="Start encrypted video call"]');
 await until(()=>has(a,'Incoming Paksap video call'),'real incoming video call',45000);
 await textClick(a,'Video');
 const connected=browser=>browser.eval(`!!document.querySelector('[data-video-tile=remote] .paksap-call-video')?.videoWidth&&!!document.querySelector('[aria-label="Chat during call"]')`);
 await until(()=>connected(a),'caller real video connected',45000);await until(()=>connected(b),'callee real video connected',45000);
 const savedId=await until(()=>b.eval(`(async()=>{const {loadCallRejoin}=await import('/src/services/callRejoin.ts');return (await loadCallRejoin(${JSON.stringify(bp.uid)}))?.callId||null})()`),'encrypted local rejoin reference');
 await reload(b);
 // Check both reconnect states in the same render. A Promise on the left of ||
 // always wins, even when it eventually resolves to false.
 await until(()=>a.eval(`(()=>{const notice=document.querySelector('.paksap-reconnect-notice');return !!notice?.getClientRects().length&&/lost connection|Connection interrupted/.test(notice.textContent)})()`),'remaining participant sees interrupted connection',45000);
 await until(()=>b.eval('!!document.querySelector(\'[aria-label="Interrupted call"]\')'),'returning browser offers rejoin',45000);
 await until(()=>textClick(b,'Rejoin call','document.querySelector(\'[aria-label="Interrupted call"]\')'),'user explicitly rejoins');
 await until(()=>has(a,'Incoming Paksap video call'),'interrupted peer accepts a fresh incoming offer',45000);
 await textClick(a,'Video');
 await until(()=>connected(a),'remaining peer rejoined video',45000);await until(()=>connected(b),'returning peer rejoined video',45000);
 await until(()=>b.eval(`(async()=>{const {loadCallRejoin}=await import('/src/services/callRejoin.ts');const id=(await loadCallRejoin(${JSON.stringify(bp.uid)}))?.callId;return !!id&&id!==${JSON.stringify(savedId)}})()`),'rejoin uses a fresh signed call ID');
 await click(b,'[aria-label="End call"]');
 await until(()=>a.eval('!document.querySelector(".paksap-call-overlay")&&!document.querySelector(\'[aria-label="Interrupted call"]\')'),'red hangup ends other call with no rejoin card');
 await until(()=>b.eval('!document.querySelector(".paksap-call-overlay")&&!document.querySelector(\'[aria-label="Interrupted call"]\')'),'red hangup removes local rejoin prompt');
 check(true,'Real video reload, visible interruption, explicit rejoin, fresh negotiation, intentional hangup');
 const token=await b.eval(`(async()=>{const a=await import('/src/services/ownedAccountClient.ts');return (await a.restoreOwnedUser()).getIdToken();})()`);
 await b.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 store.revoke(token);
 await b.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
 await until(()=>b.eval('!document.querySelector(".paksap-workspace-header")&&localStorage.getItem("paksap-offline-owner-v2")===null'),'revoked server session cleared upon reconnection');
 await b.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 await reload(b);
 await until(()=>b.eval('!document.querySelector(".paksap-workspace-header")&&!!document.getElementById("paksap-account-form")'),'revoked automatic session stays signed out offline');
 check(true,'Revoked automatic session stays signed out; local manual login remains available');
 console.log('Production offline regression: PASS');
 }
}finally{
 for(const entry of browsers){entry.socket?.close();entry.proc.kill('SIGTERM');}
 if(wss){for(const c of wss.clients)c.terminate();await new Promise(r=>wss.close(r));}
 if(vite)await vite.close();if(server?.listening){server.closeAllConnections();await new Promise(r=>server.close(r));}store?.close();rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
