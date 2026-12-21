// Browser-only discovery client. Included only in the opt-in discovery page.
let discovery=null, pendingRing=null, discoveryStarting=false;
const meshNotice=text=>{el('discovery-status').textContent=text};
const meshOnline=()=>!!discovery?.sessions.size;
function meshUI(){
 el('discovery-enable').disabled=!identity||discoveryStarting||!!discovery;
 el('discovery-disable').disabled=!discovery&&!discoveryStarting;
 el('discovery-nodes').disabled=!!discovery||discoveryStarting;
 el('auto-call').disabled=!identity||!meshOnline()||busy||!!active||!!pendingRing;
 el('incoming-ring').hidden=!pendingRing;
 if(pendingRing)el('incoming-label').textContent='Incoming '+pendingRing.packet.mode+' call from '+pendingRing.packet.from;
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
async function meshSend(raw){
 const mesh=discovery;if(!mesh)throw Error('Discovery is not enabled.');
 const packet=JSON.parse(raw),owners=await nodeOwners(packet.to,mesh.nodes);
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
  if(active||busy||pendingRing||consumed.has(p.callId)&&consumed.get(p.callId)>Date.now())return;
  pendingRing={raw,packet:p,expires:Math.min(envelope.expires,p.expires)};meshUI();status('Incoming verified device call. Accept to enable camera and microphone.');return;
 }
 if(!active||!active.automatic||active.other!==p.from||active.callId!==p.callId||busy)return;
 if(p.kind==='answer'||isRestart(p.kind))await task(()=>applyInvitation(raw,p.from,true));
}
async function meshTick(mesh){
 if(discovery!==mesh||mesh.running)return;mesh.running=true;
 try{
  const owners=await nodeOwners(identity.address,mesh.nodes);
  await Promise.allSettled(owners.map(async url=>{
   try{
    let s=mesh.sessions.get(url);if(!s||s.expires-Date.now()<55000){await refreshNode(mesh,url);s=mesh.sessions.get(url);}
    if(discovery!==mesh||!s)return;
    const reply=await nodePost(url,'poll',{id:identity.address,token:s.token,ack:s.ack});s.ack=[];
    if(discovery!==mesh)return;
    if(Array.isArray(reply.messages))for(const envelope of reply.messages.slice(0,16)){
     if(discovery!==mesh)break;
     let acknowledged=true;try{acknowledged=await receiveMesh(mesh,envelope)!==false;}catch{/* Forged, expired, undecryptable or unrelated signaling is ignored. */}
     if(acknowledged&&typeof envelope?.id==='string')s.ack.push(envelope.id);
    }
   }catch{mesh.sessions.delete(url);}
  }));
  for(const [id,expiry] of mesh.seen)if(expiry<Date.now())mesh.seen.delete(id);
  if(pendingRing&&pendingRing.expires<Date.now()){pendingRing=null;status('Incoming call expired.');}
  if(discovery===mesh)meshNotice(mesh.sessions.size?'Discovery online • '+mesh.sessions.size+' verified node connection(s). Enter a device ID to call.':'No reachable discovery node. Check your node origins and TLS.');
 }finally{mesh.running=false;meshUI();if(discovery===mesh)mesh.timer=setTimeout(()=>void meshTick(mesh),2500);}
}
async function startDiscovery(){
 if(discovery||discoveryStarting||!identity)return;
 discoveryStarting=true;meshUI();
 try{
  const nodes=normalizeNodes(el('discovery-nodes').value.split(/\s+/).filter(Boolean));
  const exchange=await makeExchange();
  if(!discoveryStarting)return;
  const mesh={nodes,exchange,sessions:new Map(),seen:new Map(),running:false,timer:null};discovery=mesh;
  if(db)await put('discovery-nodes-v1',nodes).catch(()=>{});
  meshNotice('Contacting your configured peer-operated nodes…');void meshTick(mesh);
 }catch(e){meshNotice(e.message||'Could not enable discovery.');}
 finally{discoveryStarting=false;meshUI();}
}
function stopDiscovery(){
 discoveryStarting=false;const mesh=discovery;discovery=null;pendingRing=null;
 if(mesh){clearTimeout(mesh.timer);for(const [url,s] of mesh.sessions)void nodePost(url,'leave',{id:identity.address,token:s.token}).catch(()=>{});}
 meshNotice('Discovery off. No new lookup or polling requests are made.');meshUI();
}
el('discovery-enable').onclick=()=>void startDiscovery();
el('discovery-disable').onclick=()=>stopDiscovery();
el('auto-call').onclick=()=>task(async()=>{
 if(!meshOnline())throw Error('Enable discovery first.');
 // Check reachability BEFORE prompting for camera or microphone.
 const other=peer(),mesh=discovery,owners=await nodeOwners(other,mesh.nodes);
 const checks=await Promise.allSettled(owners.map(async url=>verifyPresence((await nodePost(url,'lookup',{id:other})).presence,other)));
 if(!checks.some(x=>x.status==='fulfilled'&&x.value))throw Error('Contact is not online on your configured discovery network.');
 if(discovery!==mesh)throw Error('Discovery was disabled.');
 await createInvitation(true);
});
el('ring-accept').onclick=()=>task(async()=>{
 const ring=pendingRing;if(!ring||ring.expires<Date.now()||active)return;
 pendingRing=null;meshUI();el('peer-address').value=ring.packet.from;
 await applyInvitation(ring.raw,ring.packet.from,true);
});
el('ring-decline').onclick=()=>{pendingRing=null;meshUI();status('Incoming call declined.');};
async function initDiscovery(){
 if(db){const saved=await get('discovery-nodes-v1').catch(()=>null);if(Array.isArray(saved))el('discovery-nodes').value=saved.join('\n');}
 // A node serving its own page can suggest itself, but no connection is made
 // until the user explicitly enables discovery. Paksap.com is never a seed.
 if(!el('discovery-nodes').value&&/^https?:$/.test(location.protocol)&&!['paksap.com','www.paksap.com'].includes(location.hostname)&&location.hostname!=='paksap-production.up.railway.app'&&!location.hostname.endsWith('.railway.app'))el('discovery-nodes').placeholder='Enter your peer node origin, e.g. '+location.origin;
 meshUI();
}
window.addEventListener('pagehide',stopDiscovery);
