// Transient signaling only; all audio/video remains on participating devices.
// Admission scales with available memory, not an arbitrary global call count.
type Signal=Record<string,unknown>;
interface Call<S>{id:string;callerUid:string;targetUid:string;caller:S;ringing:Set<S>;callee?:S;expires:number;offer:Signal;ice:Signal[];wake:boolean;callerResume?:string;calleeResume?:string;answerRetries?:number;callerGone?:number;calleeGone?:number}
const resumeKey=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value)?value:undefined;
const RESUME_GRACE=10*60_000;
// Per-device abuse protection, independent of the number of connected users.
const MAX_CALLS_PER_SOCKET=32;
type Deadline={id:string;at:number};
// An indexed heap keeps exactly one expiry record per call even when sessions
// are restarted or resumed. Normal routing does not scan unrelated calls.
class Deadlines {
  private heap:Deadline[]=[];
  private positions=new Map<string,number>();
  peek(){return this.heap[0];}
  private swap(a:number,b:number){const x=this.heap[a],y=this.heap[b];this.heap[a]=y;this.heap[b]=x;this.positions.set(y.id,a);this.positions.set(x.id,b);}
  private up(i:number){while(i>0){const parent=(i-1)>>1;if(this.heap[parent].at<=this.heap[i].at)break;this.swap(parent,i);i=parent;}return i;}
  private down(i:number){for(;;){const l=2*i+1,r=l+1;if(l>=this.heap.length)return;const child=r<this.heap.length&&this.heap[r].at<this.heap[l].at?r:l;if(this.heap[i].at<=this.heap[child].at)return;this.swap(i,child);i=child;}}
  set(id:string,at:number){const i=this.positions.get(id);if(i===undefined){this.positions.set(id,this.heap.length);this.heap.push({id,at});this.up(this.heap.length-1);return;}this.heap[i].at=at;this.down(this.up(i));}
  delete(id:string){const i=this.positions.get(id);if(i===undefined)return;const last=this.heap.pop()!;this.positions.delete(id);if(i===this.heap.length)return;this.heap[i]=last;this.positions.set(last.id,i);this.down(this.up(i));}
}

export class DirectCallRouter<S>{
  private calls=new Map<string,Call<S>>();
  private expiry=new Deadlines();
  private bySocket=new Map<S,Set<Call<S>>>();
  private wakeByTarget=new Map<string,Set<Call<S>>>();
  constructor(private send:(socket:S,signal:Signal)=>void,private isOpen:(socket:S)=>boolean,private now=()=>Date.now(),private canAdmit:()=>boolean=()=>true){}
  private index(socket:S,c:Call<S>){let set=this.bySocket.get(socket);if(!set)this.bySocket.set(socket,set=new Set());set.add(c);}
  private unindex(socket:S,c:Call<S>){const set=this.bySocket.get(socket);set?.delete(c);if(set?.size===0)this.bySocket.delete(socket);}
  private socketHasRoom(socket:S){return (this.bySocket.get(socket)?.size??0)<MAX_CALLS_PER_SOCKET;}
  private removeWake(c:Call<S>){const set=this.wakeByTarget.get(c.targetUid);set?.delete(c);if(set?.size===0)this.wakeByTarget.delete(c.targetUid);}
  private schedule(c:Call<S>){this.expiry.set(c.id,Math.min(c.expires,c.callerGone===undefined?Infinity:c.callerGone+RESUME_GRACE,c.calleeGone===undefined?Infinity:c.calleeGone+RESUME_GRACE));}
  private end(c:Call<S>){
    this.calls.delete(c.id);this.expiry.delete(c.id);this.removeWake(c);
    this.unindex(c.caller,c);if(c.callee!==undefined)this.unindex(c.callee,c);
    for(const target of c.ringing)this.unindex(target,c);
  }
  private sweep(){const now=this.now();for(;;){
    const due=this.expiry.peek();if(!due||due.at>now)return;
    const c=this.calls.get(due.id);if(!c){this.expiry.delete(due.id);continue;}
    if(c.callee!==undefined&&(c.callerGone!==undefined&&now-c.callerGone>=RESUME_GRACE||c.calleeGone!==undefined&&now-c.calleeGone>=RESUME_GRACE)){
      if(c.callerGone===undefined)this.send(c.caller,{type:'call:hangup',fromUid:c.targetUid,callId:c.id,interrupted:true});
      if(c.calleeGone===undefined)this.send(c.callee,{type:'call:hangup',fromUid:c.callerUid,callId:c.id,interrupted:true});
    }else if(c.callee===undefined){for(const target of c.ringing)this.send(target,{type:'call:hangup',fromUid:c.callerUid,callId:c.id});this.send(c.caller,{type:'call:unavailable',fromUid:c.targetUid,callId:c.id});}
    this.end(c);
  }}
  offer(caller:S,callerUid:string,targetUid:string,targets:Iterable<S>,signal:Signal,wake=false,resume?:unknown){
    this.sweep();const id=typeof signal.callId==='string'?signal.callId:'';
    const sdp=signal.sdp as {type?:unknown;sdp?:unknown}|undefined;
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)||this.calls.has(id)||!this.canAdmit()||!this.socketHasRoom(caller)||!sdp||sdp.type!=='offer'||typeof sdp.sdp!=='string'||!sdp.sdp||sdp.sdp.length>60000)return false;
    const ringing=new Set([...targets].filter(socket=>socket!==caller&&this.isOpen(socket)&&this.socketHasRoom(socket)));
    if(!ringing.size&&!wake)return false;
    const call:Call<S>={id,callerUid,targetUid,caller,ringing,offer:signal,ice:[],wake,callerResume:resumeKey(resume),expires:this.now()+(wake?30_000:120_000)};
    this.calls.set(id,call);this.schedule(call);this.index(caller,call);
    for(const socket of ringing)this.index(socket,call);
    if(wake){let set=this.wakeByTarget.get(targetUid);if(!set)this.wakeByTarget.set(targetUid,set=new Set());set.add(call);}
    for(const socket of ringing)this.send(socket,signal);
    return true;
  }
  attach(socket:S,uid:string,allowed:(callerUid:string)=>boolean){
    this.sweep();
    for(const c of this.wakeByTarget.get(uid)??[]){
      if(!this.socketHasRoom(socket))break;
      if(c.callee!==undefined||!this.isOpen(c.caller)||c.ringing.has(socket)||!allowed(c.callerUid))continue;
      c.ringing.add(socket);this.index(socket,c);this.send(socket,c.offer);for(const candidate of c.ice)this.send(socket,candidate);
    }
  }
  expire(){this.sweep();}
  route(socket:S,uid:string,targetUid:string,signal:Signal){
    this.sweep();const id=typeof signal.callId==='string'?signal.callId:'',c=this.calls.get(id);
    if(!c)return;
    if(signal.type==='call:resume'){
      const key=resumeKey(signal.resumeKey);
      // A random, call-scoped capability is never forwarded to the peer and
      // can only rebind a disconnected socket belonging to the same account.
      if(c.callee===undefined||!key)return;
      const caller=uid===c.callerUid&&targetUid===c.targetUid&&key===c.callerResume&&(c.callerGone!==undefined||socket===c.caller);
      const callee=uid===c.targetUid&&targetUid===c.callerUid&&key===c.calleeResume&&(c.calleeGone!==undefined||socket===c.callee);
      if(!caller&&!callee)return;
      if(signal.end===true){this.send(caller?c.callee:c.caller,{type:'call:hangup',fromUid:uid,callId:id});this.end(c);return;}
      const previous=caller?c.caller:c.callee;
      if(socket!==previous&&!this.socketHasRoom(socket))return;
      this.unindex(previous,c);this.index(socket,c);
      if(caller){c.caller=socket;c.callerGone=undefined;}else{c.callee=socket;c.calleeGone=undefined;}
      this.schedule(c);
      this.send(socket,{type:'call:resumed',callId:id,fromUid:targetUid,peerOnline:caller?c.calleeGone===undefined:c.callerGone===undefined});
      if(c.callerGone===undefined&&c.calleeGone===undefined)this.send(caller?c.callee:c.caller,{type:'call:resumed',callId:id,fromUid:uid,peerOnline:true});
      return;
    }
    const fromCaller=socket===c.caller&&uid===c.callerUid&&targetUid===c.targetUid;
    const fromTarget=uid===c.targetUid&&targetUid===c.callerUid&&(c.callee===socket||c.ringing.has(socket));
    if(!fromCaller&&!fromTarget)return;
    const type=signal.type;
    const {resumeKey:privateResume,interrupted:_untrustedInterrupted,...publicSignal}=signal;const payload={...publicSignal,fromUid:uid};
    if(type==='call:answer'){
      if(!fromTarget)return;
      const sdp=signal.sdp as {type?:unknown;sdp?:unknown}|undefined;
      if(!sdp||sdp.type!=='answer'||typeof sdp.sdp!=='string'||!sdp.sdp||sdp.sdp.length>60000)return;
      // An accepted answer can be lost during a socket change. Only the
      // winning device can retry, without re-selecting a device, extending
      // expiry, or keeping any SDP on this server. Stop at the first restart.
      if(c.callee!==undefined){
        if(signal.retry!==true||c.callee!==socket||!c.calleeResume||privateResume!==c.calleeResume||
           c.callerGone!==undefined||c.calleeGone!==undefined||!c.answerRetries)return;
        c.answerRetries--;
        this.send(c.caller,payload);
        return;
      }
      if(!c.ringing.has(socket))return;
      c.answerRetries=3;
      c.callee=socket;c.calleeResume=resumeKey(privateResume);c.expires=this.now()+24*60*60_000;this.schedule(c);this.removeWake(c);
      for(const other of c.ringing)if(other!==socket){this.send(other,{type:'call:hangup',fromUid:c.callerUid,callId:id});this.unindex(other,c);}
      c.ringing.clear();c.offer={};c.ice.length=0;this.send(c.caller,payload);return;
    }
    if(type==='call:decline'||type==='call:busy'||type==='call:hangup'){
      if(fromCaller){for(const target of c.callee!==undefined?[c.callee]:c.ringing)this.send(target,payload);this.end(c);return;}
      if(c.callee===socket){this.send(c.caller,payload);this.end(c);return;}
      if(c.callee!==undefined)return;
      c.ringing.delete(socket);this.unindex(socket,c);
      if(!c.ringing.size){this.send(c.caller,payload);this.end(c);}
      return;
    }
    if(type==='call:restart_offer'||type==='call:restart_answer'||type==='call:restart_request'){
      if(c.callee===undefined||c.callerGone!==undefined||c.calleeGone!==undefined)return;
      if(type==='call:restart_request'){if(c.callee===socket)this.send(c.caller,{type,fromUid:uid,callId:id});return;}
      const sdp=signal.sdp as {type?:unknown;sdp?:unknown}|undefined;
      if(!sdp||sdp.type!==(type==='call:restart_offer'?'offer':'answer')||typeof sdp.sdp!=='string'||!sdp.sdp||sdp.sdp.length>60000)return;
      if(type==='call:restart_offer'&&fromCaller){c.answerRetries=0;this.send(c.callee,{type,fromUid:uid,callId:id,sdp});}
      if(type==='call:restart_answer'&&c.callee===socket)this.send(c.caller,{type,fromUid:uid,callId:id,sdp});
      return;
    }
    if(type==='call:ice'||type==='call:media_state'||type==='call:upgrade_video'){
      if(type==='call:ice'){
        const candidate=signal.candidate;
        if(!candidate||typeof candidate!=='object'||Array.isArray(candidate)||JSON.stringify(candidate).length>4000)return;
        // Do not retain arbitrary fields from the wire in a pending wake-up.
        const icePayload={type,callId:id,fromUid:uid,candidate};
        if(fromCaller){if(c.wake&&c.callee===undefined&&c.ice.length<64)c.ice.push(icePayload);for(const target of c.callee!==undefined?[c.callee]:c.ringing)this.send(target,icePayload);}
        else if(c.callee===socket)this.send(c.caller,icePayload);
        return;
      }
      if(fromCaller){for(const target of c.callee!==undefined?[c.callee]:c.ringing)this.send(target,payload);}
      else if(c.callee===socket)this.send(c.caller,payload);
    }
  }
  disconnect(socket:S,immediate=false){
    for(const c of [...(this.bySocket.get(socket)??[])]){
      if(c.caller===socket){if(!immediate&&c.callee!==undefined&&c.callerResume){c.callerGone=this.now();this.schedule(c);this.unindex(socket,c);if(c.calleeGone===undefined)this.send(c.callee,{type:'call:peer_disconnected',fromUid:c.callerUid,callId:c.id});continue;}for(const target of c.callee!==undefined?[c.callee]:c.ringing)this.send(target,{type:'call:hangup',fromUid:c.callerUid,callId:c.id});this.end(c);}
      else if(c.callee===socket){if(!immediate&&c.calleeResume){c.calleeGone=this.now();this.schedule(c);this.unindex(socket,c);if(c.callerGone===undefined)this.send(c.caller,{type:'call:peer_disconnected',fromUid:c.targetUid,callId:c.id});continue;}this.send(c.caller,{type:'call:hangup',fromUid:c.targetUid,callId:c.id});this.end(c);}
      else if(c.ringing.delete(socket)){this.unindex(socket,c);if(!c.ringing.size&&c.callee===undefined&&!c.wake){this.send(c.caller,{type:'call:unavailable',fromUid:c.targetUid,callId:c.id});this.end(c);}}
    }
  }
}
