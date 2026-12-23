import {GROUP_CALL_CONNECTION_BUDGET,GROUP_RING_BATCH_SIZE,GROUP_ROOM_ID,GROUP_RING_TTL,GROUP_RING_ID,validGroupSignal,type GroupRing} from '../services/groupCallProtocol.ts';
type Ring<S>={packet:GroupRing;caller:S;targets:Map<string,'pending'|'ringing'>;notify:(uid:string,payload:unknown)=>boolean};
type Member<S>={uid:string;name:string;socket:S};
/** Memory-only authenticated invite rooms. Empty rooms are discarded. */
export class GroupCallRooms<S>{
  private rooms=new Map<string,Map<string,Member<S>>>();
  private membership=new Map<S,string>();
  private accounts=new Map<string,S>();
  private rings=new Map<string,Ring<S>>();
  private lastRing=new Map<string,number>();
  private guestAdmission=new Map<string,Map<string,number>>();
  canJoinAsGuest(id:string,uid:string){return this.rooms.has(id)&&(this.guestAdmission.get(id)?.get(uid)||0)>Date.now();}
  constructor(
    private send:(socket:S,payload:unknown)=>void,
    private blocked:(left:string,right:string)=>boolean,
    private hasContact:(owner:string,peer:string)=>boolean,
    private maxRooms=500,
  ){}
  private canRing(from:string,to:string){
    return from!==to&&to!=='echo_vault_bot'&&this.hasContact(from,to)&&!this.blocked(from,to);
  }
  private cancel(r:Ring<S>){
    this.rings.delete(r.packet.ringId);
    for(const uid of r.targets.keys())r.notify(uid,{type:'group:ring-ended',ringId:r.packet.ringId});
  }
  private prune(){
    const now=Date.now();
    for(const r of this.rings.values())if(r.packet.expiresAt<=now)this.cancel(r);
    for(const [uid,at] of this.lastRing)if(now-at>2000)this.lastRing.delete(uid);
  }
  ring(socket:S,uid:string,id:unknown,targets:unknown,notify:(uid:string,payload:unknown)=>boolean,wake?:(uid:string,ringId:string)=>void){
    this.prune();
    if(typeof id!=='string'||this.membership.get(socket)!==id||this.rooms.get(id)?.get(uid)?.socket!==socket||!Array.isArray(targets)||targets.length>GROUP_RING_BATCH_SIZE||this.rings.size>=5000||this.lastRing.has(uid)||this.lastRing.size>=5000)return false;
    const room=this.rooms.get(id)!;
    const pending=new Set<string>();for(const r of this.rings.values())if(r.packet.roomId===id)for(const peer of r.targets.keys())pending.add(peer);
    const peers=[...new Set(targets.filter((v):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v)&&!room.has(v)&&!pending.has(v)&&this.canRing(uid,v)))];
    if(!peers.length)return false;
    const packet:GroupRing={type:'group:ring',roomId:id,ringId:'call_'+crypto.randomUUID(),fromUid:uid,expiresAt:Date.now()+GROUP_RING_TTL};
    const ring:Ring<S>={packet,caller:socket,targets:new Map(peers.map(p=>[p,'pending'])),notify};
    this.rings.set(packet.ringId,ring);this.lastRing.set(uid,Date.now());
    this.send(socket,{type:'group:ring-started',roomId:id,ringId:packet.ringId,targets:peers.length,expiresAt:packet.expiresAt});
    for(const peer of peers){if(!notify(peer,packet))wake?.(peer,packet.ringId);}
    return true;
  }
  attach(socket:S,uid:string){
    this.prune();
    for(const r of this.rings.values())if(r.targets.has(uid)&&this.canRing(r.packet.fromUid,uid))this.send(socket,r.packet);
  }
  reply(uid:string,id:unknown,ringId:unknown,response:unknown){
    this.prune();
    if(typeof id!=='string'||typeof ringId!=='string'||!GROUP_RING_ID.test(ringId)||!['ringing','accepted','declined','busy'].includes(String(response)))return;
    const r=this.rings.get(ringId);if(!r||r.packet.roomId!==id||!r.targets.has(uid)||!this.canRing(r.packet.fromUid,uid))return;
    if(response==='ringing'){
      if(r.targets.get(uid)==='ringing')return;r.targets.set(uid,'ringing');
    }else{
      if(response==='accepted'&&this.rooms.has(id)){
        const guests=this.guestAdmission.get(id)||new Map<string,number>();
        for(const [guest,expiry] of guests)if(expiry<=Date.now())guests.delete(guest);
        if(guests.size<1024||guests.has(uid))guests.set(uid,Date.now()+2*60*60_000);this.guestAdmission.set(id,guests);
      }
      r.targets.delete(uid);r.notify(uid,{type:'group:ring-ended',ringId});
      if(!r.targets.size)this.rings.delete(ringId);
    }
    this.send(r.caller,{type:'group:ring-status',roomId:id,ringId,uid,response});
  }

  leave(socket:S){
    const id=this.membership.get(socket);if(!id)return;
    for(const ring of this.rings.values())if(ring.caller===socket)this.cancel(ring);
    this.membership.delete(socket);
    const room=this.rooms.get(id);if(!room)return;
    const member=[...room.values()].find(m=>m.socket===socket);if(!member)return;
    room.delete(member.uid);if(this.accounts.get(member.uid)===socket)this.accounts.delete(member.uid);
    for(const peer of room.values())this.send(peer.socket,{type:'group:left',roomId:id,uid:member.uid});
    if(!room.size){this.rooms.delete(id);this.guestAdmission.delete(id);}
  }
  join(socket:S,uid:string,name:string,id:unknown){
    const error=(reason:string)=>this.send(socket,{type:'group:error',reason});
    if(typeof id!=='string'||!GROUP_ROOM_ID.test(id)){error('Invalid group invite.');return false;}
    const existing=this.accounts.get(uid);
    if(existing&&existing!==socket){error('This account is already in a group call on another device.');return false;}
    let room=this.rooms.get(id);
    // A forwarded link alone cannot add a stranger to an active room. Managed
    // memberships have their own verified tickets. Already admitted guests
    // may reconnect even when their original inviter has since disconnected.
    if(room&&id.startsWith('grp_')&&!room.has(uid)&&!this.canJoinAsGuest(id,uid)&&
       ![...room.keys()].some(member=>this.canRing(member,uid))){
      error('Ask someone in the call to save you as a contact and ring you.');
      return false;
    }
    if(room&&[...room.values()].some(m=>m.uid!==uid&&this.blocked(uid,m.uid))){error('This group call is unavailable due to member privacy settings.');return false;}
    if(!room?.has(uid)){
      const connections=[...this.rooms.values()].reduce((sum,members)=>sum+members.size*(members.size-1)/2,0);
      if(connections+(room?.size||0)>GROUP_CALL_CONNECTION_BUDGET){error('Call capacity is temporarily reached. Try again later.');return false;}
    }
    if(!room&&this.rooms.size>=this.maxRooms){error('Group call capacity reached. Try again shortly.');return false;}
    if(this.membership.get(socket)===id&&room?.has(uid)){this.send(socket,{type:'group:joined',roomId:id,peers:[...room.values()].filter(m=>m.uid!==uid).map(({uid,name})=>({uid,name}))});return true;}
    this.leave(socket);room=this.rooms.get(id)||new Map();this.rooms.set(id,room);
    const peers=[...room.values()].map(({uid,name})=>({uid,name}));
    room.set(uid,{uid,name:name.slice(0,64),socket});this.membership.set(socket,id);this.accounts.set(uid,socket);
    this.send(socket,{type:'group:joined',roomId:id,peers});
    for(const ring of this.rings.values())if(ring.packet.roomId===id&&ring.targets.has(uid))this.reply(uid,id,ring.packet.ringId,'accepted');
    for(const peer of room.values())if(peer.socket!==socket)this.send(peer.socket,{type:'group:peer',roomId:id,peer:{uid,name:name.slice(0,64)}});
    return true;
  }
  signal(socket:S,uid:string,id:unknown,target:unknown,signal:unknown){
    if(typeof id!=='string'||this.membership.get(socket)!==id||typeof target!=='string'||target===uid||!validGroupSignal(signal))return;
    const room=this.rooms.get(id),from=room?.get(uid),to=room?.get(target);
    if(!from||from.socket!==socket||!to||this.blocked(uid,target))return;
    // Strip unrecognized properties, including any alleged sender identity.
    const clean=signal.kind==='ice'?{kind:'ice',candidate:{candidate:signal.candidate.candidate,sdpMid:signal.candidate.sdpMid,sdpMLineIndex:signal.candidate.sdpMLineIndex,usernameFragment:signal.candidate.usernameFragment}}:{kind:signal.kind,sdp:{type:signal.sdp.type,sdp:signal.sdp.sdp}};
    this.send(to.socket,{type:'group:signal',roomId:id,fromUid:uid,signal:clean});
  }
  enforcePrivacy(socket:S,uid:string){
    // Withdrawing a contact also withdraws any outstanding invitation before
    // an offline device reconnects or an old notification is accepted.
    for(const r of this.rings.values()){
      if(r.caller!==socket&&!r.targets.has(uid))continue;
      for(const target of r.caller===socket?r.targets.keys():[uid]){
        if(this.canRing(r.packet.fromUid,target))continue;
        r.targets.delete(target);
        r.notify(target,{type:'group:ring-ended',ringId:r.packet.ringId});
      }
      if(!r.targets.size)this.rings.delete(r.packet.ringId);
    }
    const id=this.membership.get(socket),room=id?this.rooms.get(id):undefined;
    if(room&&[...room.values()].some(m=>m.uid!==uid&&this.blocked(uid,m.uid))){
      this.leave(socket);this.send(socket,{type:'group:error',reason:'Group call ended because member privacy settings changed.'});
    }
  }
}
