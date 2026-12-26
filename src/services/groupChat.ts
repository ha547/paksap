// Group text is transported using the existing authenticated encrypted envelope,
// one copy per saved contact. No server or plaintext group-message endpoint.
import {GROUP_UPDATE_PREFIX,MANAGED_GROUP_ID,MANAGED_ROOM_ID,isManagedGroup,loadSavedGroups,type SavedGroup} from './managedGroups';
import {readLocalMessages,saveLocalMessage} from './localEncryptedHistory';
import {evaluateMessageSafety} from './messageSafety';
export type GroupTextPacket={kind:'message';id:string;groupId:string;roomId:string;revision:number;text:string;sentAt:number};
export type GroupText={packet:GroupTextPacket;senderUid:string;queued?:number;total?:number;failed?:string[]};
export const GROUP_TEXT_MAX=8000;
export function encodeGroupText(p:GroupTextPacket){return GROUP_UPDATE_PREFIX+JSON.stringify(p);}
export function parseGroupText(raw:string):GroupTextPacket|null{
  if(!raw.startsWith(GROUP_UPDATE_PREFIX)||raw.length>55000)return null;
  try{
    const p=JSON.parse(raw.slice(GROUP_UPDATE_PREFIX.length));
    if(p?.kind!=='message'||typeof p.id!=='string'||!/^gm_[a-f0-9]{32}$/.test(p.id)||
      typeof p.groupId!=='string'||!MANAGED_GROUP_ID.test(p.groupId)||
      typeof p.roomId!=='string'||!MANAGED_ROOM_ID.test(p.roomId)||
      !Number.isSafeInteger(p.revision)||p.revision<1||!Number.isSafeInteger(p.sentAt)||p.sentAt<1||
      p.sentAt>Date.now()+300000||typeof p.text!=='string'||!p.text.trim()||p.text.length>GROUP_TEXT_MAX||evaluateMessageSafety(p.text)!=='allow')return null;
    return {kind:'message',id:p.id,groupId:p.groupId,roomId:p.roomId,revision:p.revision,text:p.text,sentAt:p.sentAt};
  }catch{return null;}
}
export function mayExchangeGroupText(group:SavedGroup|undefined,p:GroupTextPacket,from:string,to:string){
  return Boolean(group&&isManagedGroup(group)&&!group.left&&!group.removed&&group.id===p.groupId&&group.roomId===p.roomId&&group.revision===p.revision&&from!==to&&group.members.some(m=>m.uid===from)&&group.members.some(m=>m.uid===to));
}
const conversation=(owner:string,id:string)=>'group-text:'+owner+':'+id;
export async function loadGroupTexts(owner:string,id:string){
  return (await readLocalMessages<GroupText>(conversation(owner,id),owner)).map(r=>r.payload).filter(r=>r?.packet?.groupId===id).sort((a,b)=>a.packet.sentAt-b.packet.sentAt||a.packet.id.localeCompare(b.packet.id));
}
export async function saveGroupText(owner:string,row:GroupText,onlyIfAbsent=false){
  const conversationId=conversation(owner,row.packet.groupId);
  const saved=await saveLocalMessage({id:conversationId+':'+row.senderUid+':'+row.packet.id,conversationId,ownerId:owner,createdAt:row.packet.sentAt,payload:row},onlyIfAbsent);
  if(saved&&typeof window!=='undefined')window.dispatchEvent(new CustomEvent('paksap:group-text',{detail:{owner,id:row.packet.groupId}}));
  return saved;
}
export async function receiveGroupText(owner:string,sender:string,p:GroupTextPacket){
  const group=(await loadSavedGroups(owner)).find(g=>g.id===p.groupId);
  if(!mayExchangeGroupText(group,p,sender,owner))return false;
  await saveGroupText(owner,{packet:p,senderUid:sender},true);
  return true;
}
