// Isolated two-account browser regression; test coordinates are synthetic.
import {randomBytes} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createServer as createViteServer} from 'vite';
import WebSocket from 'ws';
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
const textClick=(b,text,within='document')=>b.eval(`(()=>{const e=[...${within}.querySelectorAll('button')].find(e=>e.getClientRects().length&&e.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing button '+${JSON.stringify(text)});e.click();return true})()`);
async function dismissStartupPermissionSetup(browser){
 // The permission check runs asynchronously for every new signed-in document.
 const needed=await browser.eval(`(async()=>{const service=await import('/src/services/devicePermissions.ts');return service.needsStartupPermissions(await service.readStartupPermissions());})()`);
 if(!needed)return;
 await until(()=>browser.eval('!!document.querySelector(".paksap-startup-permissions[open]")'),'startup permissions ready');
 await click(browser,'.paksap-startup-permissions[open] .paksap-permission-continue');
 await until(()=>browser.eval('!document.querySelector(".paksap-startup-permissions")'),'permissions dismissed');
}
async function reload(b,ignoreCache=false){const before=await b.eval('performance.timeOrigin');await b.send('Page.reload',{ignoreCache});await until(()=>b.eval(`performance.timeOrigin!==${before}&&!!document.querySelector(".paksap-workspace-header")`),'new signed-in document');await dismissStartupPermissionSetup(b);}
const has=(b,text)=>b.eval(`document.body.textContent.includes(${JSON.stringify(text)})`);
try {
 process.env.NODE_ENV='test';process.env.PAKSAP_OWNED_ONLY='1';process.env.PAKSAP_COUNTER_DB=join(tmp,'counter.sqlite');process.env.PAKSAP_ID_ISSUER_SECRET=randomBytes(32).toString('hex');process.env.PAKSAP_PAIRING_DB=join(tmp,'pairing.sqlite');
 const {createPaksapApp}=await import('../server.ts');const app=await createPaksapApp();({server,wss,accountStore:store}=app);
 vite=await createViteServer({server:{middlewareMode:true,hmr:false,watch:null},appType:'spa'});app.app.use(vite.middlewares);server.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;
 const [a,b]=await Promise.all([launch('alpha',33.565,73.01),launch('beta',33.577,73.025)]);
 for(const browser of [a,b]){
   await browser.send('Browser.grantPermissions',{origin,permissions:['geolocation']});
   await browser.send('Page.navigate',{url:origin+'/tests/browser-device-outbox.html'});await until(()=>browser.eval('typeof window.queueTest==="function"'),'fixture');
 }
 async function register(browser,username,displayName){
   return browser.eval(`(async()=>{const a=await import('/src/services/ownedAccountClient.ts'),k=await import('/src/crypto/paksapCrypto.ts');const user=await a.authenticateOwned({username:${JSON.stringify(username)},displayName:${JSON.stringify(displayName)},password:${JSON.stringify(randomBytes(24).toString("hex"))}},true);const keys=await a.loadOwnedIdentity(user.uid);const profile=await a.publishOwnedProfile(user,keys);return profile;})()`);
 }
 const [ap,bp]=await Promise.all([register(a,'social_alpha','Alpha Fixture'),register(b,'social_beta','Beta Fixture')]);
 check(BigInt(ap.accountNumber)!==BigInt(bp.accountNumber),'Unique sequential allocation for two accounts');
 async function seed(browser,peer){
   await browser.eval(`(async()=>{const a=await import('/src/services/ownedAccountClient.ts'),u=await a.restoreOwnedUser(),p= ${JSON.stringify(peer)};await a.mutateOwnedWorkspace(u,w=>({...w,contacts:[{id:p.uid,ownerId:u.uid,contactUid:p.uid,alias:p.displayName,paksapCode:p.paksapCode,verifiedFingerprint:p.keyFingerprint,isVerified:true,isMuted:false,identityKeyPub:p.identityKeyPub,ecdhKeyPub:p.ecdhKeyPub,privacyLastSeen:'contacts'}]}));})()`);
 }
 await Promise.all([seed(a,bp),seed(b,ap)]);
 for(const browser of [a,b]){
   await browser.send('Page.navigate',{url:origin+'/'});await until(()=>browser.eval('!!document.querySelector(".paksap-workspace-header")'),'signed-in workspace');
   await dismissStartupPermissionSetup(browser);
   await until(()=>browser.eval(`!!document.querySelector('#paksap-device-discovery-frame')?.contentDocument?.querySelector('meta[name="paksap-discovery-host"][content="client"]')`),'standalone discovery frame loaded without a second account session');
   await until(()=>browser.eval(`(async()=>{let a=await import('/src/services/ownedAccountClient.ts'),u=await a.restoreOwnedUser();return await a.getOwnedDeviceAvailability(u)===true;})()`),'authenticated device online');
 }
 for(const width of [280,320,390,768,960,1440]){
   await a.send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false});
   await click(a,'[data-nav=updates]');await until(()=>has(a,'My update'),'updates page');
   const layout=await a.eval(`(()=>{const page=document.querySelector('.ps-updates-page'),nav=[...document.querySelectorAll('[data-nav]')].filter(n=>n.getClientRects().length);return {scroll:page.scrollWidth,client:page.clientWidth,nav:nav.map(n=>({id:n.dataset.nav,right:n.getBoundingClientRect().right})),width:innerWidth}})()`);
   check(layout.scroll<=layout.client+1&&layout.nav.length===6&&layout.nav.every(n=>n.right<=layout.width+1),'Updates layout at '+width+' px '+JSON.stringify(layout));
   await until(()=>a.eval(`Array.from(document.querySelectorAll('a[data-nav=public-reels]')).filter(a=>a.getClientRects().length&&a.textContent.trim()==='Reels'&&a.href==='https://www.youtube.com/shorts'&&a.target==='_blank'&&a.rel.includes('noopener')).length===1`),'single live Reels link');check(await a.eval(`!Array.from(document.querySelectorAll('button')).some(b=>['My Paksap reels','Discover reels','Watch Reels'].includes(b.textContent.trim()))`),'no separate Reel discovery or library entry');
   await click(a,'[data-nav=chats]');
 }
 await a.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
 if(process.env.PAKSAP_TEST_LOCATION_ONLY!=='1'){
 await click(a,'[data-nav=updates]');await click(b,'[data-nav=updates]');
 await a.eval(`(()=>{let el=document.querySelector('[aria-label="Write your update"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'Hello from Alpha!');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await textClick(a,'Publish update');await until(()=>has(a,'Hello from Alpha!'),'own saved update');await until(()=>has(b,'Hello from Alpha!'),'received update');
 check(await b.eval(`(async()=>{const api=await import('/src/services/ownedAccountClient.ts'),h=await import('/src/services/localEncryptedHistory.ts'),u=await api.restoreOwnedUser(),id='owned-vault:social:'+u.uid;const rows=await h.readLocalMessages(id,u.uid);return JSON.stringify(rows).includes('Hello from Alpha!')})()`),'Received update cached on recipient device');
 await reload(b,true);await until(()=>b.eval('!!document.querySelector(".paksap-workspace-header")'),'recipient reload');
 await click(b,'[data-nav=updates]');await until(()=>has(b,'Hello from Alpha!'),'cached update after reload');console.log('Status persisted across reload: PASS');
 // A real synthetic JPEG exercises preparation, encrypted photo sync, and explicit export.
 await a.eval(`(async()=>{const c=document.createElement('canvas');c.width=90;c.height=60;const ctx=c.getContext('2d');ctx.fillStyle='#0b68be';ctx.fillRect(0,0,90,60);const blob=await new Promise(r=>c.toBlob(r,'image/jpeg'));const input=document.querySelector('.ps-updates-page input[type=file]'),transfer=new DataTransfer();transfer.items.add(new File([blob],'fixture.jpg',{type:'image/jpeg'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
 await textClick(a,'Publish update');await until(()=>b.eval('!!document.querySelector(".ps-status-photo")'),'received JPEG status');
 check(await b.eval('document.querySelector(".ps-status-photo").src.startsWith("data:image/jpeg;base64,")'),'Encrypted photo update received');
 await until(()=>has(b,'Original file saved privately in Paksap'),'JPEG original transfer completed');
 // Intercept the streaming save API, not the compressed thumbnail. Verify the
 // export writes the original selected JPEG bytes through the real decryptor.
 await b.eval(`(()=>{window.paksapExport={size:0,name:'',closed:false};window.showSaveFilePicker=async opts=>{window.paksapExport.name=opts.suggestedName;return{createWritable:async()=>({write:async bytes=>{window.paksapExport.size+=bytes.byteLength;},close:async()=>{window.paksapExport.closed=true;}})}};return true;})()`);
 await textClick(b,'Save to device');await until(()=>b.eval('window.paksapExport.closed'),'JPEG export writer closed');
 check(await b.eval('window.paksapExport.name=== "fixture.jpg" && window.paksapExport.size>0'),'Original photo explicitly exported');
 // Synthetic binary file exceeds the old 20 MB limit. Both browser profiles
 // transfer and persist all bytes. No cloud/object-storage upload is used.
 await a.eval(`(()=>{const data=new Uint8Array(21*1024*1024);data.fill(47);data[0]=31;data[data.length-1]=99;const input=document.querySelector('.ps-updates-page input[type=file]'),transfer=new DataTransfer();transfer.items.add(new File([data],'test-movie.mp4',{type:'video/mp4'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
 await textClick(a,'Publish update');await until(()=>has(a,'test-movie.mp4'),'21 MiB status published',60000);
 await until(()=>has(b,'test-movie.mp4'),'21 MiB status metadata received',60000);
 await until(()=>b.eval(`(async()=>{const a=await import('/src/services/ownedAccountClient.ts'),h=await import('/src/services/localEncryptedHistory.ts'),s=await import('/src/services/statusFiles.ts'),u=await a.restoreOwnedUser();const rows=await h.readLocalMessages('owned-vault:social:'+u.uid,u.uid),entry=Object.entries(rows[0]?.payload.statuses||{}).find(([p,v])=>v.attachment?.name==='test-movie.mp4');if(!entry)return false;const [peer,status]=entry;const prefix=await s.statusFilePrefix(status.attachment,u.uid,peer);return prefix>0&&prefix<status.attachment.chunkCount;})()`),'partial durable status file received',60000);
 // Stop the recipient mid-transfer; the source must recover using the durable
 // prefix after the new browser session reconnects rather than losing bytes.
 await reload(b,true);await until(()=>b.eval('!!document.querySelector(".paksap-workspace-header")'),'recipient reloaded mid-transfer');await click(b,'[data-nav=updates]');
 await until(()=>has(b,'Original file saved privately in Paksap'),'21 MiB resumed encrypted transfer',150000);
 console.log('Interrupted status transfer resumed: PASS');
 check(await b.eval(`(async()=>{const a=await import('/src/services/ownedAccountClient.ts'),h=await import('/src/services/localEncryptedHistory.ts'),f=await import('/src/services/paksapFileTransfer.ts'),s=await import('/src/services/statusFiles.ts'),u=await a.restoreOwnedUser(),id='owned-vault:social:'+u.uid,rows=await h.readLocalMessages(id,u.uid),[peer,status]=Object.entries(rows[0].payload.statuses).find(([p,v])=>v.attachment?.name==='test-movie.mp4'),m=s.statusLocalManifest(status.attachment,u.uid,peer);let total=0,valid=true;for await(const bytes of f.decryptedFileChunks(m)){for(let i=0;i<bytes.length;i++){const absolute=total+i;if(bytes[i]!== (absolute===0?31:absolute===21*1024*1024-1?99:47))valid=false;}total+=bytes.length;}return total===21*1024*1024&&valid;})()`),'21 MiB recipient bytes match original');
 await reload(b,true);await until(()=>b.eval('!!document.querySelector(".paksap-workspace-header")'),'recipient reload after large file');await click(b,'[data-nav=updates]');await until(()=>has(b,'Original file saved privately in Paksap'),'Status attachment stays cached after reload');console.log('Large attachment persisted offline: PASS');
 }
 await click(a,'[data-nav=settings]');await until(()=>a.eval('!!document.querySelector("[aria-label=\\"Live location privacy\\"] [role=switch]")'),'location settings');
 // Chromium timestamps the emulated GPS reading when it is installed. The
 // preceding large transfer can outlast the app's 90-second freshness window.
 await a.send('Emulation.setGeolocationOverride',{latitude:33.565,longitude:73.01,accuracy:12});
 await textClick(a,'Enable device location');
 await until(()=>has(a,'Device location is ready'),'explicit device location check');
 check(await a.eval(`!document.querySelector('[aria-label="Live location privacy"] [role=switch]').checked`),'Location permission alone never enables profile sharing');
 await click(a,'[aria-label="Live location privacy"] [role=switch]');await until(()=>has(a,'Your live profile location'),'own location');
 await click(b,'[data-nav=chats]');await until(()=>b.eval(`[...document.querySelectorAll('button')].some(e=>e.textContent.includes('Alpha Fixture'))`),'contact list');
 await b.eval(`[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Alpha Fixture')).click()`);
 await click(b,'[aria-label="Open contact info"]');await until(()=>has(b,"Alpha Fixture's live profile location"),'peer profile fix');
 console.log('Opt-in live profile location received: PASS');
 await textClick(b,'Refresh live location');
 // Simulate a temporarily unavailable device fix, then returning to the app.
 await a.send('Emulation.setGeolocationOverride',{});
 await a.eval("window.dispatchEvent(new Event('paksap:device-location-resumed'))");
 await until(async()=>await has(a,'Location is unavailable')||await has(a,'Location timed out'),'location failure guidance',45000);
 await a.send('Emulation.setGeolocationOverride',{latitude:33.565,longitude:73.01,accuracy:12});
 await a.eval("window.dispatchEvent(new Event('paksap:device-location-resumed'))");
 await until(()=>has(a,'Your live profile location'),'authorized location resumed',30000);
 console.log('Device location recovery without changing sharing preference: PASS');
 check(await b.eval('!document.querySelector("iframe[src*=google]")'),'No map-provider request before opening location');
 await click(b,'.ps-location-card .ps-map-link');await until(()=>b.eval('!!document.querySelector(".ps-google-map-dialog[open] iframe")'),'in-app Google Maps opened');
 check(await b.eval(`(()=>{const frame=document.querySelector('.ps-google-map-dialog iframe'),url=new URL(frame.src);return url.hostname==='www.google.com'&&url.searchParams.get('q')==='33.565000,73.010000'&&url.searchParams.get('output')==='embed'&&!frame.sandbox.contains('allow-top-navigation')})()`),'Google Maps receives only the shared coordinates');
 for(const width of [280,320,390,768,960,1440]){
   await b.send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false});
   check(await b.eval(`(()=>{const dialog=document.querySelector('.ps-google-map-dialog'),frame=dialog.querySelector('iframe'),d=dialog.getBoundingClientRect(),f=frame.getBoundingClientRect();return d.left>=0&&d.right<=innerWidth+1&&d.top>=0&&d.bottom<=innerHeight+1&&dialog.scrollWidth<=dialog.clientWidth+1&&f.width>=200&&f.height>=200})()`),'Google Maps responsive dialog '+width+' px');
 }
 await b.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
 const tree=await b.send('Page.getFrameTree');console.log('Map frame navigation observed:',JSON.stringify(tree.frameTree.childFrames?.map(f=>({url:f.frame.url.startsWith('https://www.google.com/maps')?'Google Maps':f.frame.url.split(':')[0]}))||[]));
 await b.eval(`(function(){window.__mapFrame=document.querySelector('.ps-google-map-dialog iframe');return true})()`);await sleep(6000);
 check(await b.eval(`window.__mapFrame===document.querySelector('.ps-google-map-dialog iframe')`),'Stationary map stays mounted across live clock updates');
 await a.send('Emulation.setGeolocationOverride',{latitude:33.575,longitude:73.018,accuracy:12});
 await until(()=>b.eval(`new URL(document.querySelector('.ps-google-map-dialog iframe').src).searchParams.get('q')==='33.575000,73.018000'`),'moving live location refreshes map',40000);
 console.log('Live Google Maps position updates: PASS');
 await click(b,'[aria-label="Close Google Maps"]');await click(b,'[aria-label="Close contact info"]');
 await click(b,'button[aria-label="Attach file"]');await click(b,'[aria-label="View their live location"]');
 await until(()=>b.eval('!!document.querySelector(".paksap-message-canvas .ps-chat-location-bubble .ps-location-card")&&!document.querySelector(".ps-chat-location-panel")'),'shared profile location in chat');
 await click(b,'.paksap-message-canvas .ps-chat-location-bubble .ps-map-link');await until(()=>b.eval('!!document.querySelector(".ps-google-map-dialog[open]")'),'profile map from attachment menu');
 await click(a,'[aria-label="Live location privacy"] [role=switch]');await until(()=>b.eval(`!document.body.textContent.includes("Alpha Fixture's live profile location")`),'profile stop removes fix');
 check(await b.eval('!document.querySelector(".ps-google-map-dialog")'),'Revoking sharing closes the map and removes the frame');
 console.log('Profile sharing revocation: PASS');
 await click(a,'[data-nav=chats]');
 await a.eval(`[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Beta Fixture')).click()`);
 // Mobile layout regression: the location actions must be at the top of the
 // paperclip menu, not below the file/action grid in a clipped scroll area.
 for(const [width,height] of [[280,620],[320,380],[360,640],[390,844],[768,1024],[960,720],[1440,900]]){
   await a.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
   await a.eval(`document.querySelector('[aria-label="Type a message"]').focus();document.querySelector('button[aria-label="Attach file"]').click()`);
   await until(()=>a.eval(`!!document.querySelector('.ps-chat-attachment-menu [aria-label="Send current location"]')`),'location attachment controls ready');
   const layout=await a.eval(`(()=>{
     const menu=document.querySelector('.ps-chat-attachment-menu'),buttons=[...menu.querySelectorAll('.ps-attachment-option')],first=menu.querySelector('[aria-label="Send current location"]');
     const r=first.getBoundingClientRect(),p=menu.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
     const visible=buttons[0]===first&&!first.disabled&&first.contains(hit)&&r.top>=Math.max(0,p.top)&&r.bottom<=Math.min(innerHeight,p.bottom);
     const fits=p.left>=0&&p.right<=innerWidth+1&&menu.scrollWidth<=menu.clientWidth+1;
     const names=buttons.map(b=>b.querySelector('span')?.childNodes[0]?.textContent?.trim());
     const allOptions=['Current location','Share live','Request mutual location','View their live location','Enable device location','Documents & media','Document','Photos & videos','Camera','Audio','Voice note','Contact','Poll','Event'].every(n=>names.includes(n));
     const keyboardDismissed=document.activeElement!==document.querySelector('[aria-label="Type a message"]');
     const reachable=buttons.every(b=>{b.scrollIntoView({block:'nearest'});const br=b.getBoundingClientRect(),mr=menu.getBoundingClientRect();return br.top>=mr.top-1&&br.bottom<=mr.bottom+1&&br.left>=mr.left-1&&br.right<=mr.right+1;});
     menu.scrollTop=0;
     return {visible,fits,allOptions,keyboardDismissed,reachable};
   })()`);
   check(layout.visible&&layout.fits&&layout.allOptions&&layout.keyboardDismissed&&layout.reachable,'Location and all attachment options accessible at '+width+'x'+height+': '+JSON.stringify(layout));
   await click(a,'[aria-label="Close attachment options"]');
 }
 await a.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
 await click(a,'button[aria-label="Attach file"]');await until(()=>a.eval('!!document.querySelector("[aria-label=\\"Attachment options\\"]")'),'attachment menu');await click(a,'[aria-label="Send current location"]');
 await until(()=>b.eval('!!document.querySelector(".ps-location-card") && document.body.textContent.includes("Current location")'),'current location in chat');
 console.log('Current location encrypted chat delivery: PASS');
 await click(b,'.ps-location-card .ps-map-link');await until(()=>b.eval('!!document.querySelector(".ps-google-map-dialog[open]")'),'chat map displayed');
 await click(b,'[aria-label="Close Google Maps"]');check(await b.eval('!document.querySelector(".ps-google-map-dialog")'),'Close map returns to chat');
 await click(a,'button[aria-label="Attach file"]');await click(a,'[aria-label="Request mutual location"]');await until(()=>has(b,'Accept & share'),'mutual request');
 check(await b.eval('!!document.querySelector(".paksap-message-canvas [aria-label=\\"Incoming location request\\"]")&&!document.querySelector(".ps-chat-location-panel")'),'Mutual request is inside the chat canvas, not a separate panel');
 check(!(await has(b,"Alpha Fixture's live chat location")),'No live position before consent');
 // Provide a current fix on the accepting device without granting consent.
 await b.send('Emulation.setGeolocationOverride',{latitude:33.577,longitude:73.025,accuracy:12});
 await textClick(b,'Accept & share');await until(()=>has(a,"Beta Fixture's live chat location"),'requester receives peer fix');
 await until(()=>has(b,"Alpha Fixture's live chat location"),'recipient receives peer fix');
 check(await a.eval('!!document.querySelector(".ps-relative-map")'),'Mutual share retains relative distance');
 await click(a,'.paksap-message-canvas .ps-chat-location-bubble[data-direction=incoming] .ps-location-card .ps-map-link');await until(()=>a.eval('!!document.querySelector(".ps-google-map-tabs")'),'Mutual Google Maps location selector');await textClick(a,'You');
 await until(()=>a.eval(`new URL(document.querySelector('.ps-google-map-dialog iframe').src).searchParams.get('q')==='33.575000,73.018000'`),'Own position in same map dialog');await click(a,'[aria-label="Close Google Maps"]');console.log('Both participants viewable in Google Maps: PASS');
 await textClick(a,'Stop live sharing');await until(()=>b.eval(`!document.body.textContent.includes("Alpha Fixture's live chat location")`),'one-to-one location stopped');
 await textClick(b,'Stop live sharing');console.log('Mutual consent and independent revocation: PASS');
 // Restart with the same stationary synthetic fix immediately after revocation.
 await click(a,'button[aria-label="Attach file"]');await a.eval(`[...document.querySelectorAll('.ps-attachment-option')].find(e=>e.textContent.startsWith('Share live')).click()`);
 await until(()=>has(b,"Alpha Fixture's live chat location"),'one-way live share restarts with unchanged GPS timestamp',45000);
 await textClick(a,'Stop live sharing');await until(()=>b.eval(`!document.body.textContent.includes("Alpha Fixture's live chat location")`),'restarted share revoked');
 console.log('Immediate one-way restart and revocation: PASS');
 check(await a.eval(`(async()=>{const api=await import('/src/services/ownedAccountClient.ts'),h=await import('/src/services/localEncryptedHistory.ts'),u=await api.restoreOwnedUser(),rows=await h.readLocalOwnerRecords(u.uid);return !rows.some(r=>r.payload?.envelope?.msgType==='social_update')})()`),'No live coordinates stored in durable chat history');
 {
 await a.eval(`(()=>{const input=document.querySelector('[aria-label="Type a message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Quick reaction test');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await until(()=>a.eval(`!document.querySelector('[aria-label="Send encrypted message"]').disabled`),'send ready');
 await click(a,'[aria-label="Send encrypted message"]');
 // Location cards are also reactable messages. Wait for the new text itself
 // and hit-test it after layout, including after the reaction badge changes.
 const message=`[...document.querySelectorAll('.paksap-message-bubble[data-quick-react=true] p')].find(p=>p.textContent==='Quick reaction test')`;
 await until(()=>b.eval(`Boolean(${message})`),'reaction test message delivered',30000);
 const measure=()=>until(()=>b.eval(`(()=>{
   const p=${message};if(!p)return null;
   const r=p.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
   return p.contains(document.elementFromPoint(x,y))?{x,y}:null;
 })()`),'visible, touchable reaction test message',10000);
 await b.send('Emulation.setTouchEmulationEnabled',{enabled:true});
 let point=await measure();
 const touch=async(type,delta=0)=>b.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:point.x,y:point.y+delta}]});
 await touch('touchStart');await touch('touchMove',-38);await sleep(520);await touch('touchEnd');
 check(await b.eval('!document.querySelector(".ps-reaction-strip")'),'Scrolling cancels press');
 for(const [n,action] of [[1,'React 👍'],[2,'Remove reaction 👍'],[3,'More message actions']]){
   point=await measure();
   await touch('touchStart');
   try{await until(()=>b.eval(`!!document.querySelector('.ps-reaction-strip')`),'reaction strip on long press',2000);}
   finally{await touch('touchEnd');}
   check(await b.eval(`document.querySelectorAll('.ps-reaction-strip button').length===8`),'Six quick reactions and two action buttons');
   await click(b,'[aria-label="'+action+'"]');
   if(n<3){
     const applied=`(()=>{const p=[...document.querySelectorAll('.paksap-message-bubble p')].find(el=>el.textContent==='Quick reaction test');return !!p&&!!p.closest('.paksap-message-bubble').querySelector('[aria-label="Reaction 👍"]')===${n===1}})()`;
     await until(async()=>await a.eval(applied)&&await b.eval(applied+`&&!document.querySelector('.ps-reaction-strip')`),'reaction delivered or removed on the test message',10000);
   }
   else await until(()=>b.eval(`!!document.querySelector('[aria-label="Quick message actions"]')`),'More actions');
 }
 console.log('Real long press, two-account emoji send/remove and secondary actions: PASS');
 }
 // Exercise the actual encrypted poll flow in the existing two-account
 // mobile fixture. The recipient must not see counts until participating;
 // neither chat may expose the internal vote record.
 await click(a,'button[aria-label="Attach file"]');
 await textClick(a,'Poll','document.querySelector(".ps-chat-attachment-menu")');
 await until(()=>a.eval(`!!document.querySelector('[aria-label="Poll question"]')`),'poll composer');
 await a.eval(`(()=>{const values={'Poll question':'Fixture choice?','Option 1':'First choice','Option 2':'Second choice'};for(const [label,value] of Object.entries(values)){const el=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));}})()`);
 await textClick(a,'Send poll');
 const pollBox="([...document.querySelectorAll('.paksap-message-canvas p')].find(p=>p.textContent==='Fixture choice?')?.parentElement)";
 const voteTotal=browser=>browser.eval(`(${pollBox}?.querySelector('p[aria-live]')?.textContent??null)`);
 const vote=async(browser,index)=>browser.eval(`(()=>{const button=${pollBox}?.querySelectorAll('button[aria-pressed]')[${index}];if(!button||button.disabled)throw Error('Poll choice unavailable');button.click();return true;})()`);
 await until(()=>a.eval(`!!${pollBox}`),'created poll');
 await until(()=>b.eval(`!!${pollBox}`),'received poll');
 check(await voteTotal(a)==='0 votes'&&await voteTotal(b)===null,'Creator sees counts; recipient does not');
 await vote(a,0);
 await until(async()=>await voteTotal(a)==='1 vote','creator vote saved');
 await until(()=>b.eval(`(async()=>{const h=await import('/src/services/localEncryptedHistory.ts'),rows=await h.readLocalOwnerRecords(${JSON.stringify(bp.uid)});return rows.some(r=>typeof r.payload?.plaintext==='string'&&r.payload.plaintext.startsWith('Vote for msg_')&&r.payload.plaintext.endsWith('First choice'));})()`),'creator vote received privately');
 check(await voteTotal(b)===null,'Unvoted recipient still cannot see creator vote count');
 await vote(b,1);
 await until(async()=>await voteTotal(a)==='2 votes'&&await voteTotal(b)==='2 votes','both participants see results');
 for(const browser of [a,b])check(await browser.eval(`!document.querySelector('.paksap-message-canvas').innerText.includes('Vote for msg_')`),'Vote protocol text hidden from chat');
 console.log('PAKSAP social browser fixture: PASS');
}finally{
 for(const {socket,proc} of browsers){socket?.close();if(proc&&proc.exitCode===null){proc.kill('SIGTERM');await Promise.race([once(proc,'exit'),sleep(1500)]);if(proc.exitCode===null)proc.kill('SIGKILL');}}
 if(wss){for(const c of wss.clients)c.terminate();await new Promise(r=>wss.close(r));}
 if(vite)await vite.close();if(server?.listening){server.closeAllConnections();await new Promise(r=>server.close(r));}store?.close();rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
