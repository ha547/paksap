import type {DecryptedMessage} from '../types/paksap';

// Votes are encrypted text records on the wire for backward compatibility.
// Their internal payload is not a chat message to display, search or export.
const votePattern=/^Vote for (msg_\d+_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}): ([1-6])\. (.+)$/i;

export function isPollVoteMessage(message:DecryptedMessage):boolean {
  return message.msgType==='text' && votePattern.test(message.plaintext);
}

export function pollParts(text:string) {
  const lines=text.split('\n');
  if(!lines[0]?.startsWith('Poll: ')||lines.length<3||lines.length>7)return null;
  const choices=lines.slice(1).map((line,i)=>line.startsWith((i+1)+'. ')?line.slice(String(i+1).length+2).trim():'');
  const question=lines[0].slice(6).trim();
  return question&&choices.every(Boolean)?{question,choices}:null;
}

export function pollVoteText(pollId:string,index:number,choice:string):string {
  return 'Vote for '+pollId+': '+(index+1)+'. '+choice;
}

export function pollView(message:DecryptedMessage,history:DecryptedMessage[],viewer:string) {
  if(message.msgType!=='text'||!message.verifiedSignature||
    (viewer!==message.senderUid&&viewer!==message.recipientUid))return null;
  const poll=pollParts(message.plaintext);
  if(!poll)return null;

  const latest=new Map<string,{index:number;time:number;id:string}>();
  for(const vote of history){
    if(!isPollVoteMessage(vote)||!vote.verifiedSignature||
      !Number.isFinite(vote.createdAtMs)||vote.createdAtMs<message.createdAtMs)continue;
    const inConversation=(vote.senderUid===message.senderUid&&vote.recipientUid===message.recipientUid)||
      (vote.senderUid===message.recipientUid&&vote.recipientUid===message.senderUid);
    if(!inConversation)continue;
    const index=poll.choices.findIndex((choice,i)=>vote.plaintext===pollVoteText(message.id,i,choice));
    if(index<0)continue;
    const prior=latest.get(vote.senderUid);
    if(!prior||vote.createdAtMs>prior.time||(vote.createdAtMs===prior.time&&vote.id>prior.id)){
      latest.set(vote.senderUid,{index,time:vote.createdAtMs,id:vote.id});
    }
  }
  const selected=latest.get(viewer)?.index;
  // Give the creator access from the start; everyone else must participate first.
  const canViewResults=viewer===message.senderUid||selected!==undefined;
  const counts=canViewResults?poll.choices.map((_,index)=>[...latest.values()].filter(v=>v.index===index).length):null;
  return {...poll,selected,counts,total:canViewResults?latest.size:null};
}
