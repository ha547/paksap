// Browser-only discovery client. Included only in the opt-in discovery page.
let discovery=null, pendingRing=null, discoveryStarting=false, setupGeneration=0, resumeApproved=false;
const UI_BRIDGE='paksap-device-ui-v1';
const embeddedDiscovery=window.parent!==window&&new URLSearchParams(location.search).get('embedded')==='1';
let hostAllowed=!embeddedDiscovery,hostBlocked=embeddedDiscovery,bridgeReady=false,lastBridgeState='';
function hostPost(message){if(embeddedDiscovery)window.parent.postMessage({protocol:UI_BRIDGE,...message},location.origin);}
function reportHostState(){
 if(!embeddedDiscovery)return;
 const state={ready:bridgeReady,online:!!discovery?.sessions.size,configured:!!el('discovery-nodes').value.trim(),ringing:!!pendingRing,active:!!active,busy:!!busy||discoveryStarting};
 const serialized=JSON.stringify(state);
 if(serialized!==lastBridgeState){lastBridgeState=serialized;hostPost({type:'state',state});}
}
function newCallAllowed(){return hostAllowed&&!hostBlocked;}

const meshNotice=text=>{el('discovery-status').textContent=text};
const meshOnline=()=>!!discovery?.sessions.size;
function meshUI(){
 el('discovery-enable').disabled=!identity||!hostAllowed||discoveryStarting||!!discovery;
 el('discovery-disable').disabled=!discovery&&!discoveryStarting;
 el('discovery-nodes').disabled=!!discovery||discoveryStarting;
 el('remember-discovery').disabled=!!discovery||discoveryStarting;
 el('share-setup').disabled=!identity||!discovery||!meshOnline();
 el('auto-call').disabled=!identity||!newCallAllowed()||!meshOnline()||busy||!!active||!!pendingRing;
 if(!newCallAllowed()&&!active){el('create').disabled=true;el('apply').disabled=true;}
 el('ring-accept').disabled=!newCallAllowed()||!pendingRing||!!active||busy;
 el('incoming-ring').hidden=!pendingRing;
 if(pendingRing)el('incoming-label').textContent='Incoming '+pendingRing.packet.mode+' call from '+pendingRing.packet.from;
 reportHostState();
}
async function nodePost(origin,path,body,timeout=7000){
 const response=await fetch(origin+'/v1/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(timeout)});
 if(!response.ok)throw Error('Discovery node returned '+response.status);
 const reader=response.body?.getReader();if(!reader)throw Error('Empty node response.');let total=0,parts=[];try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>1000000)throw Error('Discovery response exceeds local safety budget.');parts.push(value);}}finally{await reader.cancel().catch(()=>{});}
 const bytes=new Uint8Array(total);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}return JSON.parse(new TextDecoder().decode(bytes));
}
async function refreshNode(mesh,url){
 const p=await presence(identity,mesh.exchange);
 const {nonce}=await nodePost(url,'challenge',{id:identity.address});
 if(!tokenOK(nonce))throw Error('Invalid challenge');
 const {token,expires}=await nodePost(url,'register',{presence:p,nonce,proof:await signValue(identity.privateKey,challengeValue(p,nonce))});
 if(!tokenOK(token)||expires!==p.expires)throw Error('Invalid registration');
 if(discovery!==mesh){void nodePost(url,'leave',{id:identity.address,token}).catch(()=>{});return;}
 mesh.sessions.set(url,{token,expires,ack:mesh.sessions.get(url)?.ack||[]});
}
const discoveryRoutes=(id,nodes)=>nodeOwners(id,nodes,Math.min(4,nodes.length));
async function meshSend(raw){
 const mesh=discovery;if(!mesh)throw Error('Discovery is not enabled.');
 const packet=JSON.parse(raw),owners=await discoveryRoutes(packet.to,mesh.nodes);
 // Each recipient has deterministic replicas. No all-user directory and no
 // server fan-out; sender attaches to the destination nodes for lookup/send.
 const deliveries=await Promise.allSettled(owners.map(async url=>{
  const lookup=await nodePost(url,'lookup',{id:packet.to});
  if(discovery!==mesh||!await verifyPresence(lookup.presence,packet.to))throw Error('Contact identity could not be verified.');
  // Each envelope is encrypted to the exact authenticated device key. Nodes
  // never receive plaintext ICE candidates, SDP or media.
  const envelope=await seal(identity,lookup.presence,raw);
  const result=await nodePost(url,'signal',envelope);if(result.accepted!==true)throw Error('Signal not accepted.');
 }));
 if(!deliveries.some(x=>x.status==='fulfilled'))throw Error('Contact is not reachable on the configured discovery network. Both devices must enable discovery with the same node list.');
}
async function receiveMesh(mesh,envelope){
 if(discovery!==mesh||!envelope||mesh.seen.has(envelope.id))return;
 const raw=await openSignal(envelope,identity,mesh.exchange);
 const p=await verifyInvite(raw,identity.address,envelope.from);
 // Separate replicas generate separate outer envelope IDs: dedupe by signed
 // inner call/round/message type too. Do not let stale or unrelated packets
 // initiate media, access camera/microphone or change an ongoing call.
 const token=p.from+':'+p.callId+':'+p.kind+':'+(p.round||0);
 if(mesh.seen.has(token))return;
 if(p.kind!=='offer'&&active?.automatic&&active.other===p.from&&active.callId===p.callId&&busy)return false;
 if(mesh.seen.size>=4096)return;
 mesh.seen.set(envelope.id,p.expires);mesh.seen.set(token,p.expires);
 if(p.kind==='offer'){
  if(!newCallAllowed()||active||busy||pendingRing||consumed.has(p.callId)&&consumed.get(p.callId)>Date.now())return;
  pendingRing={raw,packet:p,expires:Math.min(envelope.expires,p.expires)};meshUI();status('Incoming verified device call. Accept to enable camera and microphone.');return;
 }
 if(!active||!active.automatic||active.other!==p.from||active.callId!==p.callId||busy)return;
 if(p.kind==='answer'||isRestart(p.kind))await task(()=>applyInvitation(raw,p.from,true));
}
function reportMesh(mesh){
 if(discovery!==mesh)return;
 for(const [id,expiry] of mesh.seen)if(expiry<Date.now())mesh.seen.delete(id);
 if(pendingRing&&pendingRing.expires<Date.now()){pendingRing=null;status('Incoming call expired.');}
 meshNotice(mesh.sessions.size?'Discovery online • '+mesh.sessions.size+' verified node connection(s). Enter a device ID to call.':'Contacting approved peer-operated nodes…');
 meshUI();
}
async function meshPollNode(mesh,url){
 try{
  while(discovery===mesh&&mesh.pollers.has(url)){
   let s=mesh.sessions.get(url);
   if(!s||s.expires-Date.now()<55000){await refreshNode(mesh,url);s=mesh.sessions.get(url);reportMesh(mesh);}
   if(discovery!==mesh||!s)return;
   const started=Date.now();
   const reply=await nodePost(url,'poll',{id:identity.address,token:s.token,ack:s.ack,waitMs:15000},21000);s.ack=[];
   if(discovery!==mesh)return;
   if(Array.isArray(reply.messages))for(const envelope of reply.messages.slice(0,16)){
    if(discovery!==mesh)break;
    let acknowledged=true;try{acknowledged=await receiveMesh(mesh,envelope)!==false;}catch{/* Invalid signaling is ignored. */}
    if(acknowledged&&typeof envelope?.id==='string')s.ack.push(envelope.id);
   }
   reportMesh(mesh);
   // Legacy nodes respond immediately; avoid a tight polling loop. Also
   // back off briefly while a busy device defers a valid message.
   if(Date.now()-started<500)await new Promise(resolve=>setTimeout(resolve,2500));
  }
 }catch{if(discovery===mesh){mesh.sessions.delete(url);mesh.failures.set(url,Date.now()+15000);}}
 finally{mesh.pollers.delete(url);reportMesh(mesh);}
}
function meshTick(mesh){
 if(discovery!==mesh)return;
 // Only two live replicas per device. Select bounded fallback routes if
 // either primary is unreachable; lookup checks the same candidate set.
 for(const url of mesh.candidates){
  if(mesh.pollers.size>=2)break;
  if(!mesh.pollers.has(url)&&(mesh.failures.get(url)||0)<=Date.now()){
   mesh.pollers.add(url);void meshPollNode(mesh,url);
  }
 }
 reportMesh(mesh);mesh.timer=setTimeout(()=>meshTick(mesh),2500);
}
// An automatic reconnect is a prior local opt-in, not a new signup. One
// discovery session per device/browser origin avoids tabs replacing tokens.
async function lockDiscovery(){
 if(!navigator.locks?.request)return ()=>{};
 return new Promise((resolve,reject)=>{
  navigator.locks.request('paksap-discovery-'+identity.address,{ifAvailable:true},lock=>{
   if(!lock){resolve(null);return;}
   return new Promise(release=>resolve(release));
  }).catch(reject);
 });
}
async function savePreference(nodes,auto){
 if(db)await put('discovery-preference-v2',{nodes,auto:!!auto}).catch(()=>{});
}
async function startDiscovery(){
 if(discovery||discoveryStarting||!identity||!hostAllowed)return;
 const generation=++setupGeneration;discoveryStarting=true;meshUI();let release;
 try{
  const nodes=normalizeNodes(el('discovery-nodes').value.split(/\s+/).filter(Boolean));
  const auto=el('remember-discovery').checked;
  release=await lockDiscovery();if(!release)throw Error('Discovery is active in another tab on this device. Close that tab before enabling here.');
  const exchange=await makeExchange(),candidates=await discoveryRoutes(identity.address,nodes);
  if(generation!==setupGeneration){release();return;}
  const mesh={nodes,candidates,exchange,sessions:new Map(),seen:new Map(),pollers:new Set(),failures:new Map(),timer:null,release};discovery=mesh;release=null;
  resumeApproved=auto;el('setup-review').hidden=true;
  await savePreference(nodes,auto);
  if(discovery!==mesh||generation!==setupGeneration)return;
  meshNotice('Contacting your approved peer-operated nodes…');void meshTick(mesh);
 }catch(e){release?.();meshNotice(e.message||'Could not enable discovery.');}
 finally{if(generation===setupGeneration){discoveryStarting=false;meshUI();}}
}
function stopDiscovery(explicit=false){
 ++setupGeneration;discoveryStarting=false;const mesh=discovery;discovery=null;pendingRing=null;
 if(mesh){clearTimeout(mesh.timer);for(const [url,s] of mesh.sessions)void nodePost(url,'leave',{id:identity.address,token:s.token}).catch(()=>{});mesh.release?.();}
 if(explicit){resumeApproved=false;const nodes=mesh?.nodes||el('discovery-nodes').value.split(/\s+/).filter(Boolean);void savePreference(nodes,false);}
 meshNotice('Discovery off. No new lookup or polling requests are made.');meshUI();
}
el('discovery-enable').onclick=()=>void startDiscovery();
el('discovery-disable').onclick=()=>stopDiscovery(true);
el('share-setup').onclick=()=>task(async()=>{
 if(!discovery||!meshOnline())throw Error('Enable a reachable discovery network first.');
 const fragment=await makeSetupLink(identity,discovery.nodes);
 const origin=location.protocol==='file:'?'https://paksap.com':location.origin;
 const link=origin+'/device-discovery.html'+fragment;
 try{await navigator.clipboard.writeText(link);status('Automatic setup link copied. Your contact can approve the network and call your device ID directly.');}
 catch{window.prompt('Copy your signed setup link:',link);}
});
el('auto-call').onclick=()=>task(async()=>{
 if(!newCallAllowed())throw Error('Finish the regular Paksap call or unlock the app first.');
 if(!meshOnline())throw Error('Enable discovery first.');
 // Check reachability BEFORE prompting for camera or microphone.
 const other=peer(),mesh=discovery,owners=await discoveryRoutes(other,mesh.nodes);
 const checks=await Promise.allSettled(owners.map(async url=>verifyPresence((await nodePost(url,'lookup',{id:other})).presence,other)));
 if(!checks.some(x=>x.status==='fulfilled'&&x.value))throw Error('Contact is not online on your configured discovery network.');
 if(discovery!==mesh)throw Error('Discovery was disabled.');
 await createInvitation(true);
});
el('ring-accept').onclick=()=>task(async()=>{
 const ring=pendingRing;if(!newCallAllowed()||!ring||ring.expires<Date.now()||active)return;
 pendingRing=null;meshUI();el('peer-address').value=ring.packet.from;
 await applyInvitation(ring.raw,ring.packet.from,true);
});
el('ring-decline').onclick=()=>{pendingRing=null;meshUI();status('Incoming call declined.');};
async function initDiscovery(){
 if(!identity){bridgeReady=true;meshUI();hostPost({type:'ready'});return;}
 let saved=null,previous=null;
 if(db){saved=await get('discovery-preference-v2').catch(()=>null);previous=await get('discovery-nodes-v1').catch(()=>null);}
 let approved=[];
 try{if(Array.isArray(saved?.nodes))approved=normalizeNodes(saved.nodes);else if(Array.isArray(previous)&&previous.length)approved=normalizeNodes(previous);}catch{}
 if(approved.length)el('discovery-nodes').value=approved.join('\n');
 resumeApproved=!!saved?.auto&&approved.length>0;
 el('remember-discovery').checked=saved?.auto!==false;
 const hash=location.hash;
 if(hash.startsWith('#join=')){
  try{
   const incoming=await readSetupLink(hash);
   if(incoming.id!==identity.address)el('peer-address').value=incoming.id;
   if(resumeApproved&&sameNodeList(approved,incoming.nodes)){
    meshNotice('Setup verified. Reconnecting to your previously approved network…');
   }else{
    el('discovery-nodes').value=incoming.nodes.join('\n');
    el('setup-review').hidden=false;
    el('setup-review').textContent='Signed setup link verified. Review the node origins and verify the contact ID before enabling. No requests have been sent.';
    meshNotice('Network configuration loaded on this device. Enable discovery to approve it.');
    resumeApproved=false;
   }
  }catch{meshNotice('Invalid or expired network setup link. No configuration was accepted.');resumeApproved=false;}
  try{history.replaceState(history.state,'',location.pathname+location.search);}catch{}
 }
 if(!el('discovery-nodes').value&&document.querySelector('meta[name="paksap-discovery-host"]')?.content==='node'){
  try{
   let nodes=normalizeNodes([location.origin]);
   // A node-hosted page can obtain its operator's public peer configuration
   // from the same origin. No cross-origin requests until local approval.
   try{const manifest=await nodePost(location.origin,'network',{},5000);const advertised=normalizeNodes(manifest.nodes);if(manifest.protocol===DISCOVERY&&advertised.includes(location.origin))nodes=advertised;}catch{}
   el('discovery-nodes').value=nodes.join('\n');meshNotice('Your device node was detected automatically. Enable discovery to approve this network.');
  }
  catch{meshNotice('This node needs a trusted HTTPS or loopback origin.');}
 }
 bridgeReady=true;meshUI();hostPost({type:'ready'});
 if(resumeApproved&&hostAllowed)void startDiscovery();
}
window.addEventListener('pagehide',()=>stopDiscovery(false));
window.addEventListener('pageshow',event=>{if(event.persisted&&resumeApproved&&hostAllowed&&!discovery)void startDiscovery();});
if(embeddedDiscovery){
 // A same-origin parent can pause the independent engine during app lock or
 // sign-in and block new independent calls while a regular call is underway.
 // This control channel carries booleans or a user-selected public contact ID,
 // not private identity keys or call credentials.
 window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==window.parent||event.data?.protocol!==UI_BRIDGE)return;
  if(event.data.type==='select-contact'){
   const contact=event.data.contact;
   if(!bridgeReady||!identity||!newCallAllowed()||active||busy||pendingRing||!validAddress(contact?.id))return;
   if(contact.id===identity.address){status('This is your own device ID.');hostPost({type:'contact-selected'});return;}
   el('peer-address').value=contact.id;el('contact-name').value=typeof contact.alias==='string'?contact.alias.slice(0,60):'';
   // Use the same local contact storage action as the standalone interface.
   hostPost({type:'contact-selected'});el('save-contact').click();return;
  }
  if(event.data.type!=='availability'||typeof event.data.allowed!=='boolean'||typeof event.data.blocked!=='boolean')return;
  hostAllowed=event.data.allowed;hostBlocked=event.data.blocked;
  if(!hostAllowed){if(active)stop(false,'Device calling paused by the Paksap workspace.');if(discovery||discoveryStarting)stopDiscovery(false);}
  else if(bridgeReady&&resumeApproved&&!discovery&&!discoveryStarting)void startDiscovery();
  if(hostBlocked&&pendingRing){pendingRing=null;status('Finish the regular Paksap call before accepting independent calls.');}
  update();
 });
 el('back-to-paksap').onclick=event=>{event.preventDefault();hostPost({type:'close'});};
 // Navigation must not replace the persistent embedded engine. Manual mode
 // can still be opened as its own top-level standalone application.
 for(const link of document.querySelectorAll('a[href="device-p2p.html"]:not([download])')){link.target='_blank';link.rel='noopener noreferrer';}
}
