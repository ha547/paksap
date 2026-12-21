/**
 * Paksap peer-operated discovery node, v1. Node >= 24, no dependencies.
 * Only short-lived signed presence and encrypted signaling, never media.
 * Run on your own equipment. Public deployments require HTTPS.
 */
// DISCOVERY_PROTOCOL_START
const DISCOVERY='paksap-discovery-v1', PRESENCE_TTL=120000, SIGNAL_TTL=90000;
const enc=new TextEncoder(), dec=new TextDecoder();
const b64=b=>{let s='';for(const x of new Uint8Array(b))s+=String.fromCharCode(x);return btoa(s).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')};
const un64=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',typeof s==='string'?enc.encode(s):s));
const idOK=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const tokenOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const codeOK=(x,max)=>typeof x==='string'&&x.length>0&&x.length<=max&&/^[A-Za-z0-9_-]+$/.test(x);
const fresh=(p,ttl,now=Date.now())=>Number.isSafeInteger(p.created)&&Number.isSafeInteger(p.expires)&&p.created<=now+15000&&p.expires>now&&p.expires===p.created+ttl;
const signValue=async(key,s)=>b64(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,enc.encode(s)));
async function verifyValue(pub,id,s,sig){
 if(!idOK(id)||!codeOK(pub,256)||!codeOK(sig,128)||await digest(un64(pub))!==id)return false;
 try{const k=await crypto.subtle.importKey('spki',un64(pub),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},k,un64(sig),enc.encode(s));}catch{return false;}
}
const presenceValue=p=>JSON.stringify([DISCOVERY,'presence',p.id,p.pub,p.key,p.created,p.expires]);
const challengeValue=(p,challenge)=>JSON.stringify([DISCOVERY,'register',presenceValue(p),challenge]);
async function presence(identity,exchange,now=Date.now()){
 const p={id:identity.address,pub:identity.publicKey,key:b64(await crypto.subtle.exportKey('spki',exchange.publicKey)),created:now,expires:now+PRESENCE_TTL};
 return {...p,sig:await signValue(identity.privateKey,presenceValue(p))};
}
async function verifyPresence(p,id,now=Date.now()){
 if(!p||p.id!==id||!fresh(p,PRESENCE_TTL,now)||!codeOK(p.key,256))return false;
 try{await crypto.subtle.importKey('spki',un64(p.key),{name:'ECDH',namedCurve:'P-256'},false,[]);return await verifyValue(p.pub,p.id,presenceValue(p),p.sig);}catch{return false;}
}
const makeExchange=()=>crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
const signalHeader=p=>JSON.stringify([DISCOVERY,'signal',p.id,p.from,p.to,p.pub,p.key,p.created,p.expires,p.iv]);
const signalValue=p=>JSON.stringify([signalHeader(p),p.cipher]);
async function deriveEnvelopeKey(priv,pub,header){
 const key=await crypto.subtle.importKey('spki',un64(pub),{name:'ECDH',namedCurve:'P-256'},false,[]);
 const bits=await crypto.subtle.deriveBits({name:'ECDH',public:key},priv,256);
 const material=await crypto.subtle.importKey('raw',bits,'HKDF',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:await crypto.subtle.digest('SHA-256',enc.encode(DISCOVERY)),info:enc.encode(header)},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function seal(identity,recipient,raw,now=Date.now()){
 if(typeof raw!=='string'||raw.length>120000||!await verifyPresence(recipient,recipient?.id,now)||recipient.id===identity.address)throw Error('Invalid discovery recipient.');
 const ep=await makeExchange();
 const p={id:crypto.randomUUID(),from:identity.address,to:recipient.id,pub:identity.publicKey,key:b64(await crypto.subtle.exportKey('spki',ep.publicKey)),created:now,expires:now+SIGNAL_TTL,iv:b64(crypto.getRandomValues(new Uint8Array(12)))};
 const header=signalHeader(p),key=await deriveEnvelopeKey(ep.privateKey,recipient.key,header);
 const cipher=b64(await crypto.subtle.encrypt({name:'AES-GCM',iv:un64(p.iv),additionalData:enc.encode(header)},key,enc.encode(raw)));
 const encrypted={...p,cipher};
 return {...encrypted,sig:await signValue(identity.privateKey,signalValue(encrypted))};
}
async function verifySignal(p,now=Date.now()){
 return !!p&&typeof p.id==='string'&&/^[0-9a-f-]{36}$/.test(p.id)&&idOK(p.to)&&p.to!==p.from&&fresh(p,SIGNAL_TTL,now)&&codeOK(p.key,256)&&codeOK(p.iv,16)&&p.iv.length===16&&codeOK(p.cipher,165000)&&await verifyValue(p.pub,p.from,signalValue(p),p.sig);
}
async function openSignal(p,identity,exchange,now=Date.now()){
 if(p?.to!==identity.address||!await verifySignal(p,now))throw Error('Invalid discovery message.');
 const header=signalHeader(p),key=await deriveEnvelopeKey(exchange.privateKey,p.key,header);
 return dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(p.iv),additionalData:enc.encode(header)},key,un64(p.cipher)));
}
function normalizeNodes(input,allowLocal=true){
 const found=new Set();
 for(const value of input){const u=new URL(value);const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  if((u.protocol!=='https:'&&!(allowLocal&&local&&u.protocol==='http:'))||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Use an HTTPS discovery node origin (HTTP is only allowed on loopback).');
  found.add(u.origin);
 }
 if(!found.size)throw Error('Configure at least one peer-operated discovery node.');
 return [...found].sort();
}
async function nodeOwners(id,nodes,replicas=2){
 if(!idOK(id))throw Error('Invalid device ID.');
 const scored=await Promise.all(nodes.map(async url=>({url,score:await digest(JSON.stringify([DISCOVERY,id,url]))})));
 return scored.sort((a,b)=>b.score.localeCompare(a.score)||a.url.localeCompare(b.url)).slice(0,replicas).map(x=>x.url);
}
// Portable, signed setup links distribute only the public device ID and the
// node origins. They never carry tokens, private keys or ICE information.
// A new list still requires local approval before any network request.
const SETUP_TTL=7*24*60*60*1000, MAX_SETUP_BYTES=12000;
const setupValue=p=>JSON.stringify([DISCOVERY,'setup-v1',p.id,p.pub,p.nodes,p.created,p.expires]);
async function makeSetupLink(identity,nodes,now=Date.now()){
 const normalized=normalizeNodes(nodes,false);
 const p={id:identity.address,pub:identity.publicKey,nodes:normalized,created:now,expires:now+SETUP_TTL};
 p.sig=await signValue(identity.privateKey,setupValue(p));
 const bytes=enc.encode(JSON.stringify(p));if(bytes.length>MAX_SETUP_BYTES)throw Error('Network list is too long to share in one link.');
 return '#join='+b64(bytes);
}
async function readSetupLink(hash,now=Date.now()){
 if(typeof hash!=='string'||!hash.startsWith('#join=')||hash.length>MAX_SETUP_BYTES*2)throw Error('Invalid setup link.');
 const encoded=hash.slice(6);if(!codeOK(encoded,MAX_SETUP_BYTES*2))throw Error('Invalid setup link.');
 const bytes=un64(encoded);if(bytes.length>MAX_SETUP_BYTES)throw Error('Setup link exceeds local safety budget.');
 const p=JSON.parse(dec.decode(bytes));
 if(!p||!Array.isArray(p.nodes)||!fresh(p,SETUP_TTL,now)||!p.nodes.every(x=>typeof x==='string'))throw Error('Expired or invalid setup link.');
 const nodes=normalizeNodes(p.nodes,false);
 if(JSON.stringify(nodes)!==JSON.stringify(p.nodes)||!await verifyValue(p.pub,p.id,setupValue(p),p.sig))throw Error('Setup link signature is invalid.');
 return {id:p.id,nodes};
}
function sameNodeList(a,b){return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((url,i)=>url===b[i]);}
const newToken=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
// DISCOVERY_PROTOCOL_END

import {createServer as httpServer} from 'node:http';
import {createServer as httpsServer} from 'node:https';
import {readFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {dirname,join} from 'node:path';
const directory=dirname(fileURLToPath(import.meta.url));
const MAX_BODY=200000;
export {makeExchange,presence,verifyPresence,seal,openSignal,verifySignal,normalizeNodes,nodeOwners,signValue,challengeValue,digest,b64,makeSetupLink,readSetupLink,sameNodeList};
export function createDiscoveryNode({tls,origins=['https://paksap.com','https://www.paksap.com'],peers=[],maxSessions=10000,maxPendingBytes=32*1024*1024,clock=Date.now}={}){
 const configuredPeers=peers.length?normalizeNodes(peers):[];
 const allowedOrigins=new Set([...origins,...configuredPeers]);
 const registrations=new Map(),challenges=new Map(),rates=new Map();let pendingBytes=0;
 const finishWaiter=(r,code=200)=>{const w=r?.waiter;if(!w)return;r.waiter=null;clearTimeout(w.timer);if(!w.res.destroyed&&!w.res.writableEnded)respond(w.res,code,code===200?{messages:r.queue.filter(p=>p.expires>clock())}:{error:'Registration changed'});};
 const drop=id=>{const old=registrations.get(id);if(old){finishWaiter(old,403);pendingBytes-=old.bytes;registrations.delete(id);}};
 const purge=()=>{const now=clock();for(const [id,r] of registrations)if(r.presence.expires<=now)drop(id);else{r.queue=r.queue.filter(p=>p.expires>now);const bytes=r.queue.reduce((n,p)=>n+p.cipher.length,0);pendingBytes-=r.bytes-bytes;r.bytes=bytes;}
  for(const [id,c] of challenges)if(c.expires<=now)challenges.delete(id);for(const [ip,r] of rates)if(r.until<=now)rates.delete(ip);
 };
 const timer=setInterval(purge,15000);timer.unref();
 const respond=(res,code,obj)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj));};
 const limit=(key,max,now)=>{let v=rates.get(key);if(!v||v.until<=now){if(rates.size>maxSessions*12)return false;v={count:0,until:now+60000};rates.set(key,v);}return ++v.count<=max;};
 const read=async req=>{let chunks=[],n=0;for await(const chunk of req){n+=chunk.length;if(n>MAX_BODY)throw Error('Request too large');chunks.push(chunk);}const p=JSON.parse(Buffer.concat(chunks).toString());if(!p||typeof p!=='object'||Array.isArray(p))throw Error('Invalid body');return p;};
 const routes=new Set(['/v1/challenge','/v1/register','/v1/lookup','/v1/poll','/v1/signal','/v1/leave','/v1/network']);
 const handler=async(req,res)=>{
  const now=clock(),ip=req.socket.remoteAddress||'local',origin=req.headers.origin;
  const self=(tls?'https':'http')+'://'+req.headers.host;
  if(origin){if(!allowedOrigins.has(origin)&&origin!==self){respond(res,403,{error:'Origin not allowed'});return;}res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}
  res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
  if(req.method==='OPTIONS'&&routes.has(req.url)){res.writeHead(204,{'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'600'});res.end();return;}
  if(req.method==='GET'&&['/','/device-discovery.html','/device-p2p.html','/paksap-discovery-node.mjs','/health'].includes(req.url)){
   if(req.url==='/health'){respond(res,200,{protocol:DISCOVERY});return;}
   const file=req.url==='/'?'device-discovery.html':req.url.slice(1);
   try{let body=readFileSync(join(directory,file));if(file==='device-discovery.html')body=body.toString().replace('<meta name="paksap-discovery-host" content="client">','<meta name="paksap-discovery-host" content="node">');res.writeHead(200,{'Content-Type':file.endsWith('.mjs')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});res.end(body);}catch{respond(res,404,{error:'Place the downloaded discovery and manual HTML files beside this node.'});}return;
  }
  if(req.method!=='POST'||!routes.has(req.url)){respond(res,404,{error:'Not found'});return;}
  if(!limit('ip:'+ip,1200,now)){respond(res,429,{error:'Local node rate limit'});return;}
  try{
   const p=await read(req);
   if(req.url==='/v1/network'){respond(res,200,{protocol:DISCOVERY,nodes:normalizeNodes([self,...configuredPeers])});return;}
   if(req.url==='/v1/challenge'){
    if(!idOK(p.id)||!limit('challenge:'+ip,120,now)||challenges.size>=maxSessions*2){respond(res,429,{error:'Challenge unavailable'});return;}
    const nonce=newToken();challenges.set(nonce,{id:p.id,expires:now+30000,ip});respond(res,200,{nonce});return;
   }
   if(req.url==='/v1/register'){
    const c=challenges.get(p.nonce);challenges.delete(p.nonce);
    if(!c||c.ip!==ip||c.expires<=now||c.id!==p.presence?.id||!await verifyPresence(p.presence,c.id,now)||!await verifyValue(p.presence.pub,c.id,challengeValue(p.presence,p.nonce),p.proof)){respond(res,403,{error:'Device authentication failed'});return;}
    const previous=registrations.get(c.id);
    if(!previous&&registrations.size>=maxSessions){respond(res,503,{error:'This node is at local capacity; add peer-operated nodes'});return;}
    const same=previous?.presence.key===p.presence.key;
    if(previous&&!same)drop(c.id);else if(previous)finishWaiter(previous,403);
    const token=newToken();registrations.set(c.id,{presence:p.presence,token,queue:same?previous.queue:[],bytes:same?previous.bytes:0,waiter:null});
    respond(res,200,{token,expires:p.presence.expires});return;
   }
   if(req.url==='/v1/lookup'){
    const r=idOK(p.id)&&registrations.get(p.id);respond(res,r&&r.presence.expires>now?200:404,r&&r.presence.expires>now?{presence:r.presence}:{error:'Not online on this node'});return;
   }
   if(req.url==='/v1/signal'){
    const r=idOK(p.to)&&registrations.get(p.to);
    if(!r||r.presence.expires<=now){respond(res,404,{error:'Contact not online on this node'});return;}
    if(!idOK(p.from)||!await verifySignal(p,now)||!limit('sender:'+p.from,60,now)){respond(res,403,{error:'Invalid or excessive signaling'});return;}
    if(registrations.get(p.to)!==r||r.presence.expires<=clock()){respond(res,404,{error:'Contact registration changed; retry'});return;}
    if(r.queue.some(x=>x.id===p.id)){respond(res,200,{accepted:true});return;}
    if(r.queue.length>=16||r.bytes+p.cipher.length>500000||pendingBytes+p.cipher.length>maxPendingBytes){respond(res,429,{error:'Contact or node signaling queue is busy'});return;}
    // Store only the known authenticated fields; never trust unknown JSON fields.
    const {id,from,to,pub,key,created,expires,iv,cipher,sig}=p;r.queue.push({id,from,to,pub,key,created,expires,iv,cipher,sig});r.bytes+=cipher.length;pendingBytes+=cipher.length;finishWaiter(r);respond(res,200,{accepted:true});return;
   }
   const r=idOK(p.id)&&registrations.get(p.id);
   if(!r||r.presence.expires<=now||!tokenOK(p.token)||p.token!==r.token){respond(res,403,{error:'Registration expired'});return;}
   if(req.url==='/v1/leave'){drop(p.id);respond(res,200,{left:true});return;}
   // Acknowledge on the next poll, so an interrupted HTTP response does not lose a call.
   if(Array.isArray(p.ack)&&p.ack.length<=16){const ids=new Set(p.ack);r.queue=r.queue.filter(x=>!ids.has(x.id)&&x.expires>now);const bytes=r.queue.reduce((n,x)=>n+x.cipher.length,0);pendingBytes-=r.bytes-bytes;r.bytes=bytes;}
   const messages=r.queue.filter(x=>x.expires>now);
   const waitMs=Number.isFinite(p.waitMs)?Math.max(0,Math.min(15000,p.waitMs,r.presence.expires-clock()-1000)):0;
   if(messages.length||!waitMs){respond(res,200,{messages});return;}
   finishWaiter(r);
   const waiter={res,timer:setTimeout(()=>finishWaiter(r),waitMs)};r.waiter=waiter;
   res.once('close',()=>{if(r.waiter===waiter){clearTimeout(waiter.timer);r.waiter=null;}});return;
  }catch{if(!res.headersSent)respond(res,400,{error:'Invalid discovery request'});else res.end();}
 };
 const server=tls?httpsServer(tls,handler):httpServer(handler);server.requestTimeout=10000;server.headersTimeout=10000;server.maxConnections=Math.max(100,Math.min(maxSessions*2,50000));server.on('close',()=>clearInterval(timer));return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const key=process.env.PAKSAP_TLS_KEY,cert=process.env.PAKSAP_TLS_CERT,host=process.env.PAKSAP_DISCOVERY_HOST||'127.0.0.1',port=Number(process.env.PAKSAP_DISCOVERY_PORT||8787);
 if(!!key!==!!cert)throw Error('Configure both PAKSAP_TLS_KEY and PAKSAP_TLS_CERT.');
 if(!key&&!['127.0.0.1','::1','localhost'].includes(host))throw Error('Public discovery nodes require trusted TLS certificates.');
 const extra=(process.env.PAKSAP_DISCOVERY_ORIGINS||'').split(',').filter(Boolean);
 const peers=(process.env.PAKSAP_DISCOVERY_PEERS||'').split(',').map(x=>x.trim()).filter(Boolean);
 if(peers.length)normalizeNodes(peers);
 const server=createDiscoveryNode({peers,tls:key?{key:readFileSync(key),cert:readFileSync(cert)}:undefined,origins:['https://paksap.com','https://www.paksap.com',...extra],maxSessions:Math.max(1,Number(process.env.PAKSAP_DISCOVERY_CAPACITY)||10000)});
 server.listen(port,host,()=>console.log('Paksap peer discovery node listening on '+host+':'+port+' (no media relay)'));
}
