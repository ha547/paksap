/** Authenticated, call-scoped control over the two participants' own DTLS
 * data channel. It never forwards traffic for other users. Legacy clients
 * simply never complete the proof and retain WebSocket signalling. */
export const PEER_CALL_CONTROL_LABEL='paksap-call-control-v1';
const MAX_FRAME=65536;
const TYPES=new Set(['call:ice','call:restart_request','call:restart_offer','call:restart_answer','call:upgrade_video','call:hangup','call:media-budget']);
type Signal=Record<string,unknown>;
type Role='incoming'|'outgoing';
type Channel=Pick<EventTarget,'addEventListener'|'removeEventListener'>&{
  readonly readyState:RTCDataChannelState;readonly bufferedAmount:number;send(data:string):void;close():void;
};
/** Existing verified contacts resolve locally; first contact and key recovery
 * still use the authenticated discovery service. */
export function hasPinnedCallIdentity(contact:{verifiedFingerprint?:string;identityKeyPub?:string;ecdhKeyPub?:string}|undefined):boolean {
  return Boolean(contact?.verifiedFingerprint&&contact.identityKeyPub&&contact.ecdhKeyPub);
}
const bytes=(s:string)=>new TextEncoder().encode(s);
const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('');
const proofBytes=(s:string)=>Uint8Array.from(s.match(/../g)??[],x=>parseInt(x,16));
const proofText=(callId:string,role:Role)=>JSON.stringify(['paksap-call-control-v1',callId,role]);
function validPayload(type:unknown,body:Signal):boolean {
  if(typeof type!=='string'||!TYPES.has(type))return false;
  if(type==='call:media-budget')return (body.fullFrame===undefined||typeof body.fullFrame==='boolean')&&Number.isInteger(body.maxTier)&&Number(body.maxTier)>=0&&Number(body.maxTier)<=5;
  if(type==='call:ice')return !!body.candidate&&typeof body.candidate==='object'&&!Array.isArray(body.candidate)&&JSON.stringify(body.candidate).length<=4000;
  if(type==='call:restart_offer'||type==='call:restart_answer'){
    const s=body.sdp as RTCSessionDescriptionInit|undefined;
    return !!s&&s.type===(type==='call:restart_offer'?'offer':'answer')&&typeof s.sdp==='string'&&s.sdp.length>0&&s.sdp.length<=60000;
  }
  return true;
}
export class PeerCallControl {
  private authenticated=false;
  private stopped=false;
  private sent=0;
  private received=0;
  private queue=Promise.resolve();
  private readyKey:Promise<CryptoKey>|null=null;
  private readonly remoteRole:Role;
  constructor(private readonly channel:Channel,private readonly callId:string,private readonly role:Role,
    private readonly key:()=>Uint8Array|null,private readonly current:()=>boolean,
    private readonly onSignal:(signal:Signal)=>void) {
    this.remoteRole=role==='incoming'?'outgoing':'incoming';
    channel.addEventListener('open',this.open);
    channel.addEventListener('message',this.message);
    channel.addEventListener('close',this.closed);
    if(channel.readyState==='open')this.open();
  }
  private getKey(){
    const key=this.key();
    if(!key||key.byteLength!==32)return null;
    return this.readyKey??=crypto.subtle.importKey('raw',Uint8Array.from(key),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  }
  private get valid(){return !this.stopped&&this.current()&&this.channel.readyState==='open';}
  get ready(){return this.valid&&this.authenticated;}
  private open=()=>{void(async()=>{
    try{
      const k=this.getKey();if(!k)return;
      const proof=hex(await crypto.subtle.sign('HMAC',await k,bytes(proofText(this.callId,this.role))));
      if(this.valid)this.channel.send(JSON.stringify({v:1,callId:this.callId,kind:'proof',role:this.role,proof}));
    }catch{/* No proof means no direct control; the caller uses the authenticated fallback. */}
  })();};
  private message=(event:Event)=>{const data=(event as MessageEvent).data;if(typeof data!=='string'||data.length>MAX_FRAME)return;
    this.queue=this.queue.then(()=>this.receive(data)).catch(()=>{});
  };
  private async receive(data:string){
    if(!this.valid)return;
    const f=JSON.parse(data) as Signal;
    if(!f||f.v!==1||f.callId!==this.callId)return;
    if(f.kind==='proof'){
      if(f.role!==this.remoteRole||typeof f.proof!=='string'||!/^[0-9a-f]{64}$/.test(f.proof))return;
      const k=this.getKey();if(!k)return;
      const verified=await crypto.subtle.verify('HMAC',await k,proofBytes(f.proof),bytes(proofText(this.callId,this.remoteRole)));
      if(this.valid&&verified)this.authenticated=true;
      return;
    }
    if(!this.ready||f.kind!=='signal'||!Number.isSafeInteger(f.seq)||Number(f.seq)<=this.received||!validPayload(f.type,f))return;
    this.received=Number(f.seq);
    // Discard all routing fields supplied by the remote client.
    this.onSignal({type:f.type,callId:this.callId,...(f.type==='call:media-budget'?{maxTier:f.maxTier,...(f.fullFrame===undefined?{}:{fullFrame:f.fullFrame})}:{}),...(f.type==='call:ice'?{candidate:f.candidate}:{}),...(f.type==='call:restart_offer'||f.type==='call:restart_answer'?{sdp:f.sdp}:{})});
  }
  send(signal:Signal):boolean{
    if(!this.ready||signal.callId!==this.callId||!validPayload(signal.type,signal)||this.channel.bufferedAmount>MAX_FRAME*2)return false;
    const data=JSON.stringify({v:1,callId:this.callId,kind:'signal',seq:this.sent+1,type:signal.type,...(signal.type==='call:media-budget'?{maxTier:signal.maxTier,...(signal.fullFrame===undefined?{}:{fullFrame:signal.fullFrame})}:{}),...(signal.type==='call:ice'?{candidate:signal.candidate}:{}),...(signal.type==='call:restart_offer'||signal.type==='call:restart_answer'?{sdp:signal.sdp}:{})});
    if(data.length>MAX_FRAME)return false;
    try{this.channel.send(data);this.sent++;return true;}catch{return false;}
  }
  private closed=()=>{this.authenticated=false;};
  dispose(close=true){
    this.stopped=true;this.authenticated=false;
    this.channel.removeEventListener('open',this.open);
    this.channel.removeEventListener('message',this.message);
    this.channel.removeEventListener('close',this.closed);
    if(close)try{this.channel.close();}catch{}
  }
}
