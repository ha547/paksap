import {useEffect,useRef,useState} from 'react';
import {validGroupRing,type GroupRing} from '../services/groupCallProtocol';
import {isManagedGroup,loadSavedGroups,type ManagedGroup,type SavedGroup} from '../services/managedGroups';
import {clearCallNotification,deviceNotificationsEnabled,notifyDevice} from '../services/deviceNotifications';

type Incoming={packet:GroupRing;group:SavedGroup;caller:string};
type Options={owner:string;locked:boolean;busy:boolean;blocked:Set<string>;contacts:{uid:string;name:string}[];subscribe:(cb:(m:Record<string,unknown>)=>void)=>()=>void;send:(m:Record<string,unknown>)=>boolean};
export function useGroupCallInvitations(options:Options){
  const current=useRef(options);current.current=options;
  const [incoming,setIncoming]=useState<Incoming|null>(null);
  const pending=useRef<Incoming|null>(null);
  const update=(next:Incoming|null)=>{pending.current=next;setIncoming(next);};
  const reply=(ring:GroupRing,response:string)=>current.current.send({type:'group:ring-reply',roomId:ring.roomId,ringId:ring.ringId,response});
  useEffect(()=>{
    update(null);let stopped=false;
    const cancelled=new Set<string>(),seen=new Set<string>();
    const unsubscribe=options.subscribe(message=>{
      if(message.type==='group:ring-ended'&&typeof message.ringId==='string'){
        if(cancelled.size>=256)cancelled.clear();cancelled.add(message.ringId);
        if(pending.current?.packet.ringId===message.ringId)update(null);return;
      }
      if(message.type==='group:disconnected'){seen.clear();update(null);return;}
      if(!validGroupRing(message)||seen.has(message.ringId)||!options.owner)return;
      const packet=message;
      // Only an existing roster member or a saved contact can ring this device.
      // Guests are admitted to the live session only; no saved membership changes.
      if(current.current.locked||current.current.blocked.has(packet.fromUid))return;
      if(seen.size>=256)seen.clear();seen.add(packet.ringId);
      void loadSavedGroups(options.owner).then(groups=>{
        const now=current.current;
        if(stopped||now.owner!==options.owner||now.locked||now.blocked.has(packet.fromUid)||cancelled.has(packet.ringId)||!validGroupRing(packet))return;
        const group=groups.find((g):g is ManagedGroup=>isManagedGroup(g)&&!g.removed&&!g.left&&g.roomId===packet.roomId&&
          g.members.some(m=>m.uid===options.owner)&&g.members.some(m=>m.uid===packet.fromUid));
        if(groups.some(g=>g.roomId===packet.roomId&&(g.removed||g.left)))return;
        const contact=now.contacts.find(c=>c.uid===packet.fromUid);
        if(!group&&!contact)return;
        const callGroup:SavedGroup=group||{id:'grp_'+packet.roomId.slice(4,36),roomId:packet.roomId,name:'Group call'};

        if(now.busy||pending.current){reply(packet,'busy');return;}
        update({packet,group:callGroup,caller:contact?.name||group?.members.find(m=>m.uid===packet.fromUid)?.name||'Group member'});
        reply(packet,'ringing');
      }).catch(()=>{});
    });
    const sync=()=>{if(!current.current.locked&&document.visibilityState==='visible')current.current.send({type:'group:ring-sync'});};
    sync();window.addEventListener('online',sync);window.addEventListener('focus',sync);document.addEventListener('visibilitychange',sync);
    return()=>{stopped=true;unsubscribe();pending.current=null;window.removeEventListener('online',sync);window.removeEventListener('focus',sync);document.removeEventListener('visibilitychange',sync);};
  },[options.owner,options.subscribe]);
  useEffect(()=>{if(options.owner&&!options.locked)options.send({type:'group:ring-sync'});},[options.owner,options.locked,options.send]);
  useEffect(()=>{if(incoming&&(options.locked||options.busy||options.blocked.has(incoming.packet.fromUid))){reply(incoming.packet,'busy');update(null);}},[options.locked,options.busy,options.blocked,incoming]);
  useEffect(()=>{
    if(!incoming)return;
    const timer=window.setTimeout(()=>{if(pending.current===incoming)update(null);},Math.max(0,incoming.packet.expiresAt-Date.now()));
    let audio:AudioContext|undefined,tone:number|undefined;
    if(deviceNotificationsEnabled()){
      void notifyDevice('call');
      try{
        const Audio=window.AudioContext||(window as unknown as {webkitAudioContext:typeof AudioContext}).webkitAudioContext;
        audio=new Audio();const ctx=audio;
        const ring=()=>{try{const osc=ctx.createOscillator(),gain=ctx.createGain();osc.frequency.value=587;gain.gain.setValueAtTime(.04,ctx.currentTime);gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.5);osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+.5);}catch{}};
        void ctx.resume().catch(()=>{});ring();tone=window.setInterval(ring,1800);
        navigator.vibrate?.([200,120,200]);
      }catch{}
    }
    return()=>{clearTimeout(timer);if(tone!==undefined)clearInterval(tone);if(audio)void audio.close().catch(()=>{});void clearCallNotification();};
  },[incoming]);
  const accept=()=>{
    const next=pending.current;if(!next||!validGroupRing(next.packet)||current.current.busy||current.current.locked){update(null);return undefined;}
    if(!reply(next.packet,'accepted')){update(null);return undefined;}
    update(null);return next.group;
  };
  const decline=()=>{if(pending.current)reply(pending.current.packet,'declined');update(null);};
  return {incoming,accept,decline};
}
