// Cache only integrity-verified, public build files. Private data stays in
// the encrypted device vault; network APIs and peer traffic are never cached.
/*__PAKSAP_OFFLINE_MANIFEST__*/
const release=typeof RELEASE==='undefined'?{version:'dev',assets:[['/offline.html',null]]}:RELEASE;
const PREFIX='paksap-shell-';
const CACHE=PREFIX+release.version;
const assets=new Set(release.assets.map(([path])=>path));
const staticPath=path=>path==='/'?'/index.html':path;
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
self.addEventListener('install',e=>e.waitUntil((async()=>{
  try{
    const cache=await caches.open(CACHE);
    // A release is usable only when ALL its public assets were saved and verified.
    for(let i=0;i<release.assets.length;i+=8){
      const results=await Promise.allSettled(release.assets.slice(i,i+8).map(async([path,expected])=>{
        const response=await fetch(path,{cache:'reload',credentials:'omit',redirect:'error'});
        if(!response.ok||response.type!=='basic')throw Error('Offline asset unavailable: '+path);
        if(expected&&hex(await crypto.subtle.digest('SHA-256',await response.clone().arrayBuffer()))!==expected)throw Error('Offline asset version mismatch: '+path);
        await cache.put(path,response);
      }));
      if(results.some(r=>r.status==='rejected'))throw Error('Incomplete offline shell');
    }
    await self.skipWaiting();
  }catch(error){await caches.delete(CACHE);throw error;}
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  // Keep old hashed chunks for already-open tabs. Prune old shells when
  // activation occurs without open windows, and remove the legacy placeholder.
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>k==='paksap-offline-v1'||(!clients.length&&k.startsWith(PREFIX)&&k!==CACHE)).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
async function shellResponse(request,path){
  const current=await caches.open(CACHE);
  const cached=await current.match(path);
  if(cached)return cached;
  // Previous open tabs can still request their old lazy chunks.
  if(path.startsWith('/assets/')){
    for(const name of (await caches.keys()).reverse()){
      if(!name.startsWith(PREFIX)||name===CACHE)continue;
      const old=await (await caches.open(name)).match(path);
      if(old)return old;
    }
  }
  try{return await fetch(request);}catch{
    if(request.mode==='navigate')return (await current.match('/offline.html'))||Response.error();
    return Response.error();
  }
}
// Transferred streams are ephemeral and created only when a user presses
// Download. No decrypted attachment is saved in CacheStorage or sent upstream.
const localDownloads=new Map();
const downloadPrefix='/__paksap_download/';
self.addEventListener('message',e=>{
  const m=e.data;
  if(m?.type==='paksap:shell-release'){e.ports[0]?.postMessage(release.version);return;}
  if(m?.type!=='paksap:local-download')return;
  const port=e.ports[0];
  const ok=Boolean(port&&e.source?.id&&/^[a-f0-9]{32}$/.test(m.token)&&typeof m.name==='string'&&m.name.length>0&&m.name.length<=255&&Number.isSafeInteger(m.size)&&m.size>0&&m.size<=2**32*512*1024&&m.stream instanceof ReadableStream&&!localDownloads.has(m.token)&&localDownloads.size<8);
  if(!ok){if(m.stream instanceof ReadableStream)void m.stream.cancel().catch(()=>{});port?.postMessage({ok:false});return;}
  const timer=setTimeout(()=>{const d=localDownloads.get(m.token);if(d){localDownloads.delete(m.token);void d.stream.cancel().catch(()=>{});}},60000);
  localDownloads.set(m.token,{name:m.name,size:m.size,stream:m.stream,clientId:e.source.id,timer});
  port.postMessage({ok:true});
});
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  if(url.origin!==self.location.origin)return;
  if(url.pathname.startsWith(downloadPrefix)){
    const token=url.pathname.slice(downloadPrefix.length),d=localDownloads.get(token);
    if(e.request.method!=='GET'||!d||(e.clientId&&d.clientId!==e.clientId)){
      e.respondWith(new Response('Download unavailable',{status:404,headers:{'Cache-Control':'no-store'}}));return;
    }
    localDownloads.delete(token);clearTimeout(d.timer);
    const name=encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(d.name))).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
    e.respondWith(new Response(d.stream,{headers:{
      'Content-Type':'application/octet-stream','Content-Length':String(d.size),
      'Content-Disposition':"attachment; filename=attachment; filename*=UTF-8''"+name,
      'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'
    }}));return;
  }
  if(e.request.method!=='GET')return;
  // OAuth and connector routes must always use the live server, not an offline shell.
  if(url.pathname==='/mcp'||url.pathname.startsWith('/oauth/paksap/')||url.pathname.startsWith('/.well-known/oauth-')||url.pathname==='/chatgpt'||url.pathname.startsWith('/chatgpt/'))return;
  const path=staticPath(url.pathname);
  if(assets.has(path)||path.startsWith('/assets/'))e.respondWith(shellResponse(e.request,path));
  else if(e.request.mode==='navigate'&&!path.startsWith('/api/')&&!path.startsWith('/__'))e.respondWith(fetch(e.request).catch(async()=> (await (await caches.open(CACHE)).match('/offline.html'))||Response.error()));

});
// Only a signed-in, opted-in recipient can stage an encrypted text. The
// worker has no account secrets and never decrypts or acknowledges a message.
async function stageText(data){
  const m=data.envelope;
  if(!m||m.msgType!=='text'||m.status!=='sent'||JSON.stringify(data).length>3800||
     ![m.id,m.senderUid,m.recipientUid].every(v=>typeof v==='string'&&/^[\w-]{1,128}$/.test(v))||
     ![m.ciphertext,m.iv,m.signature,m.ephemeralPub].every(v=>typeof v==='string'&&/^[\w-]+$/.test(v))||
     !Number.isSafeInteger(m.createdAtMs)||!Number.isSafeInteger(m.ratchetCounter)||
     !Number.isSafeInteger(m.expiresAtMs)||(m.expiresAtMs&&m.expiresAtMs<=Date.now()))return false;
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open('paksap-push-v1',1);
    open.onupgradeneeded=()=>{
      open.result.createObjectStore('settings');
      open.result.createObjectStore('texts',{keyPath:'key'});
    };
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(['texts','settings'],'readwrite');
      let saved=false;
      tx.oncomplete=()=>{db.close();resolve(saved);};
      tx.onabort=()=>{db.close();reject(tx.error);};
      const owner=tx.objectStore('settings').get('owner');
      owner.onsuccess=()=>{
        if(owner.result!==m.recipientUid)return;
        const store=tx.objectStore('texts'),key=m.recipientUid+':'+m.senderUid+':'+m.id;
        const list=store.getAll();
        list.onsuccess=()=>{
          let count=0;
          for(const row of list.result){
            if(row.expiresAt<=Date.now())store.delete(row.key);
            else if(row.key===key)return;
            else count++;
          }
          if(count>=256)return;
          store.add({key,envelope:m,expiresAt:Math.min(data.expiresAt,Date.now()+86400000)});
          saved=true;
        };
      };
    };
  });
}
self.addEventListener('push',e=>{
  e.waitUntil((async()=>{
    let data;
    try{data=e.data?.json();}catch{return;}
    if(!['paksap-call','paksap-file','paksap-message','paksap-text'].includes(data?.kind)||
       !Number.isFinite(data.expiresAt)||data.expiresAt<=Date.now())return;
    const call=data.kind==='paksap-call',file=data.kind==='paksap-file',text=data.kind==='paksap-text';
    if(call&&(typeof data.callId!=='string'||!/^call_[a-z0-9-]{1,128}$/i.test(data.callId)))return;
    if(text&&!await stageText(data))return;
    const title=call?'Incoming call':file?'File waiting':'New message';
    const body=call?'Open Paksap to answer.':text?'An encrypted message arrived on this device.':
      'Open Paksap while your contact is connected to receive the '+(file?'file.':'message.');
    const show=self.registration.showNotification('Paksap · '+title,{
      body,icon:'/paksap-icon-192.png',tag:call?'paksap-incoming-call':file?'paksap-files-waiting':'paksap-messages',
      renotify:true,data:{expiresAt:data.expiresAt},
    });
    const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    if(text)for(const tab of tabs)tab.postMessage({type:'paksap:inbox'});
    await show;
  })());
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(async tabs=>{
    for(const tab of tabs){
      const url=new URL(tab.url);
      if(url.origin!==self.location.origin||!['/','/index.html'].includes(url.pathname))continue;
      tab.postMessage({type:'paksap:inbox'});
      await tab.focus();return;
    }
    await self.clients.openWindow('/');
  }));
});
