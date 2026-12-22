import {createHmac,randomBytes} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import * as webpush from 'web-push';
type Subscription={endpoint:string;keys:{p256dh:string;auth:string}};
const validId=/^[A-Za-z0-9_-]{1,128}$/;
const MAX_CONTACTS=5000;
export function validPushSubscription(value:unknown):value is Subscription {
  try{
    const p=value as Subscription,u=new URL(p.endpoint);
    // Only known browser push providers; never fetch a client-chosen arbitrary
    // URL (including redirects, IP addresses, private hosts or credentials).
    const host=u.hostname;
    if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||p.endpoint.length>2048||
      !(host==='fcm.googleapis.com'||host==='updates.push.services.mozilla.com'||host==='web.push.apple.com'||host.endsWith('.web.push.apple.com')||host.endsWith('.notify.windows.com')))return false;
    return /^[A-Za-z0-9_-]{87}$/.test(p.keys.p256dh)&&/^[A-Za-z0-9_-]{22}$/.test(p.keys.auth)
      &&Buffer.from(p.keys.p256dh,'base64url')[0]===4;
  }catch{return false;}
}
/** No message mailbox. DeviceOnlyAccountStore passes its RAM database here.
 * A native listener has only an opaque receive capability, never a login. */
type Listener = {send:(payload:string)=>boolean;close:()=>void};
const DAY=86_400_000;
const WEB_PUSH_LIMIT=3800; // room for aes128gcm framing inside 4096 bytes

export class BackgroundCallPush {
  private keys:{publicKey:string;privateKey:string};
  private recent=new Map<string,number>();
  private inFlight=0;
  private listeners=new Map<string,Listener>();
  private budget=new Map<string,{start:number;count:number}>();
  private nextSweep=0;
  constructor(private db:DatabaseSync,private now=Date.now,private send=webpush.sendNotification.bind(webpush)){
    db.exec(`CREATE TABLE IF NOT EXISTS push_settings(id INTEGER PRIMARY KEY CHECK(id=1), keys TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS call_push(session_id TEXT PRIMARY KEY, uid TEXT NOT NULL, endpoint TEXT UNIQUE NOT NULL, subscription TEXT NOT NULL, allowed TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS call_push_uid ON call_push(uid);
      CREATE TEMP TABLE IF NOT EXISTS linked_push(session_id TEXT PRIMARY KEY, owner TEXT, device TEXT, expires_at INTEGER);
      CREATE TEMP VIEW IF NOT EXISTS push_sessions AS
        SELECT session_id,owner,expires_at FROM account_sessions UNION ALL
        SELECT session_id,owner,expires_at FROM linked_push;`);
    db.prepare('INSERT OR IGNORE INTO push_settings(id,keys) VALUES(1,?)').run(JSON.stringify(webpush.generateVAPIDKeys()));
    try{db.exec("ALTER TABLE call_push ADD COLUMN muted TEXT NOT NULL DEFAULT '[]'");}catch{/* Schema already includes mute preferences. */}
    this.keys=JSON.parse(String(db.prepare('SELECT keys FROM push_settings WHERE id=1').get()!.keys));
  }
  get publicKey(){return this.keys.publicKey;}
  private hash(uid:string){return createHmac('sha256',this.keys.privateKey).update(uid).digest('base64url');}
  private allowed(contacts:Iterable<string>,blocked:Iterable<string>){
    const denied=new Set(blocked);
    return JSON.stringify([...new Set([...contacts].filter(c=>validId.test(c)&&!denied.has(c)).slice(0,MAX_CONTACTS))].map(c=>this.hash(c)));
  }
  // Called only with the result of PairingEngine.verifyPcSessionToken.
  linked(session:{sessionId:string;uid:string;deviceId:string;expiresAt:number}){
    const id='linked:'+session.sessionId;
    this.db.prepare('INSERT OR REPLACE INTO linked_push VALUES(?,?,?,?)').run(id,session.uid,session.deviceId,session.expiresAt);
    return id;
  }
  revokeLinked(uid:string,device?:string){
    this.db.prepare('DELETE FROM linked_push WHERE owner=? AND (? IS NULL OR device=?)').run(uid,device??null,device??null);
    this.sweep(true);
  }
  sweep(force=false){
    const now=this.now();
    if(!force&&this.nextSweep>now)return;
    this.nextSweep=now+60_000;
    for(const [key,time] of this.recent)if(time<=now)this.recent.delete(key);
    for(const [key,b] of this.budget)if(b.start+60000<=now)this.budget.delete(key);
    this.db.prepare('DELETE FROM linked_push WHERE expires_at<=?').run(now);
    this.db.prepare('DELETE FROM call_push WHERE NOT EXISTS(SELECT 1 FROM push_sessions s WHERE s.session_id=call_push.session_id AND s.owner=call_push.uid AND s.expires_at>?)').run(now);
    for(const id of this.listeners.keys())if(!this.db.prepare('SELECT 1 FROM call_push WHERE session_id=?').get(id))this.detach(id);
  }
  private detach(id:string){
    const previous=this.listeners.get(id);
    this.listeners.delete(id);
    previous?.close();
  }
  registerAndroid(uid:string,id:string,contacts:Iterable<string>,blocked:Iterable<string>,muted:unknown){
    if(!this.db.prepare('SELECT 1 FROM push_sessions WHERE owner=? AND session_id=? AND expires_at>?').get(uid,id,this.now()))return;
    const ticket=randomBytes(32).toString('base64url');
    this.unregister(uid,id);
    this.db.prepare('INSERT INTO call_push(session_id,uid,endpoint,subscription,allowed) VALUES(?,?,?,?,?)')
      .run(id,uid,'android:'+this.hash(ticket),'android',this.allowed(contacts,blocked));
    this.preferences(uid,id,muted);
    return ticket;
  }
  listen(ticket:unknown,listener:Listener){
    if(typeof ticket!=='string'||!/^[\w-]{43}$/.test(ticket))return;
    const row=this.db.prepare(`SELECT p.session_id FROM call_push p JOIN push_sessions s ON p.session_id=s.session_id AND p.uid=s.owner
      WHERE p.endpoint=? AND s.expires_at>?`).get('android:'+this.hash(ticket),this.now());
    if(!row)return;
    const id=String(row.session_id);
    this.detach(id);
    this.listeners.set(id,listener);
    return ()=>{if(this.listeners.get(id)===listener)this.listeners.delete(id);};
  }
  subscribe(uid:string,sessionId:string,subscription:unknown,contacts:Iterable<string>,blocked:Iterable<string>,muted:unknown=[]){
    if(!validPushSubscription(subscription)||!this.db.prepare('SELECT 1 FROM push_sessions WHERE owner=? AND session_id=? AND expires_at>?').get(uid,sessionId,this.now()))return false;
    this.detach(sessionId);
    this.db.prepare('DELETE FROM call_push WHERE endpoint=? OR session_id=?').run(subscription.endpoint,sessionId);
    this.db.prepare('INSERT INTO call_push(session_id,uid,endpoint,subscription,allowed) VALUES(?,?,?,?,?)').run(sessionId,uid,subscription.endpoint,JSON.stringify({endpoint:subscription.endpoint,keys:{auth:subscription.keys.auth,p256dh:subscription.keys.p256dh}}),this.allowed(contacts,blocked));this.preferences(uid,sessionId,muted);return true;
  }
  unregister(uid:string,sessionId:string){if(this.db.prepare('DELETE FROM call_push WHERE uid=? AND session_id=?').run(uid,sessionId).changes)this.detach(sessionId);}
  sync(uid:string,contacts:Iterable<string>,blocked:Iterable<string>){this.db.prepare('UPDATE call_push SET allowed=? WHERE uid=?').run(this.allowed(contacts,blocked),uid);}
  preferences(uid:string,sessionId:string,muted:unknown){
    const values=Array.isArray(muted)?muted.filter((id):id is string=>typeof id==='string'&&validId.test(id)).slice(0,MAX_CONTACTS):[];
    this.db.prepare('UPDATE call_push SET muted=? WHERE uid=? AND session_id=?').run(JSON.stringify([...new Set(values)].map(id=>this.hash(id))),uid,sessionId);
  }
  private eligible(caller:string,target:string,kind:'call'|'file'|'message'){
    this.sweep();
    const hash=this.hash(caller);
    return this.db.prepare(`SELECT p.session_id,p.endpoint,p.subscription,p.allowed,p.muted,s.expires_at
      FROM call_push p JOIN push_sessions s ON s.session_id=p.session_id AND s.owner=p.uid
      WHERE p.uid=? AND s.expires_at>? LIMIT 100`).all(target,this.now())
      .filter(row=>(JSON.parse(String(row.allowed)) as string[]).includes(hash)
        &&(kind==='call'||!(JSON.parse(String(row.muted)) as string[]).includes(hash)));
  }
  private dispatch(row:Record<string,unknown>,payload:string,expiresAt:number,key:string,interval:number,topic?:string){
    const now=this.now(),id=String(row.session_id),dedup=id+':'+key;
    const ttl=Math.floor((Math.min(expiresAt,Number(row.expires_at))-now)/1000);
    if(ttl<1||this.recent.size>=50000||(this.recent.get(dedup)??0)>now)return false;
    const limit=this.budget.get(id);
    if(limit&&limit.start+60000>now&&limit.count>=60&&topic!=='paksap-call')return false;
    if(row.subscription==='android'){
      if(!this.listeners.get(id)?.send(payload))return false;
    }else{
      if(this.inFlight>=100)return false;
      const sub=JSON.parse(String(row.subscription)) as Subscription;
      if(!validPushSubscription(sub))return false;
      this.inFlight++;
      // Individual messages MUST NOT share a collapse topic or later texts replace earlier ones.
      void Promise.resolve().then(()=>this.send(sub,payload,{
        TTL:ttl,urgency:topic==='paksap-file'?'normal':'high',timeout:8000,...(topic?{topic}:{}),
        vapidDetails:{subject:'https://paksap.com',...this.keys},
      })).catch(error=>{
        this.recent.set(dedup,this.now()+15000);
        if([404,410].includes(error?.statusCode)){
          try{this.db.prepare('DELETE FROM call_push WHERE session_id=? AND endpoint=?').run(id,sub.endpoint);}catch{/* server closing */}
        }
      }).finally(()=>this.inFlight--);
    }
    this.recent.set(dedup,now+interval);
    if(!limit||limit.start+60000<=now)this.budget.set(id,{start:now,count:1});else limit.count++;
    return true;
  }
  // Accept only the server's allowlisted live envelope. Never put a plaintext
  // preview, a login token, a file or a private key into a push request.
  deliverText(caller:string,target:string,e:Record<string,unknown>,active:ReadonlySet<string>){
    const now=this.now();
    if(e.msgType!=='text'||e.status!=='sent'||e.senderUid!==caller||e.recipientUid!==target||
       typeof e.id!=='string'||!validId.test(e.id)||!Number.isSafeInteger(e.createdAtMs)||!Number.isSafeInteger(e.expiresAtMs)||
       !Number.isSafeInteger(e.ratchetCounter)||Number(e.expiresAtMs)<0||
       ![e.ciphertext,e.iv,e.ephemeralPub,e.signature].every(v=>typeof v==='string'&&/^[A-Za-z0-9_-]+$/.test(v)))return;
    const expiresAt=Math.min(Number(e.expiresAtMs)||Infinity,now+DAY);
    if(expiresAt<=now)return;
    const {id,senderUid,recipientUid,msgType,status,ciphertext,iv,ephemeralPub,signature,ratchetCounter,createdAtMs,expiresAtMs,retention}=e;
    const envelope={id,senderUid,recipientUid,msgType,status,ciphertext,iv,ephemeralPub,signature,ratchetCounter,createdAtMs,expiresAtMs,retention};
    const data=JSON.stringify({kind:'paksap-text',expiresAt,envelope});
    const size=Buffer.byteLength(data);
    for(const row of this.eligible(caller,target,'message')){
      if(active.has(String(row.session_id)))continue;
      if(size>WEB_PUSH_LIMIT&&row.subscription!=='android'){
        const until=Math.min(expiresAt,now+120000);
        this.dispatch(row,JSON.stringify({kind:'paksap-message',expiresAt:until}),until,'large:'+caller,600000,'paksap-message');
      }else this.dispatch(row,data,expiresAt,'text:'+caller+':'+id,DAY);
    }
  }
  wake(caller:string,target:string,callId:string,kind:'call'|'file'|'message'='call'):boolean{
    const expiresAt=this.now()+(kind==='call'?30000:120000);
    const topic='paksap-'+kind;
    const payload=JSON.stringify({kind:topic,...(kind==='call'?{callId}:{}),expiresAt});
    let sent=false;
    for(const row of this.eligible(caller,target,kind)){
      if(this.dispatch(row,payload,expiresAt,kind+':'+caller,kind==='call'?20000:kind==='message'?30000:600000,topic))sent=true;
    }
    return sent;
  }
}
