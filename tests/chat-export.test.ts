import test from 'node:test';
import assert from 'node:assert/strict';
import {chatTranscript,exportableMessages,imageChatEntries,conversationMessages,messageSearchText} from '../src/services/chatExport';
import type {DecryptedMessage} from '../src/types/paksap';
import {isPollVoteMessage,pollVoteText,pollView} from '../src/services/polls';
const make=(updates:Partial<DecryptedMessage>={}):DecryptedMessage=>({id:'m',senderUid:'my',recipientUid:'peer',plaintext:'A local message',msgType:'text',status:'delivered',verifiedSignature:true,ratchetCounter:0,expiresAtMs:0,createdAtMs:1234567890,...updates});
test('chat copy is scoped to the current conversation and skips disappearing and system messages',()=>{
 const messages=[make(),make({senderUid:'peer',recipientUid:'my',plaintext:'reply'}),make({recipientUid:'stranger',plaintext:'MUST NOT LEAK'}),make({expiresAtMs:Date.now()+60000,plaintext:'DISAPPEARING'}),make({msgType:'key_notice',plaintext:'INTERNAL'})];
 assert.equal(conversationMessages(messages,'my','peer').length,4);
 assert.equal(exportableMessages(messages,'my','peer').length,2);
 const transcript=chatTranscript(messages,'my','peer','Peer');
 assert.match(transcript,/You: A local message/);assert.match(transcript,/Peer: reply/);
 assert.doesNotMatch(transcript,/MUST NOT LEAK|DISAPPEARING|INTERNAL/);
});
test('chat search and export show attachment labels, never raw encrypted metadata or audio bytes',()=>{
 const file=make({msgType:'file',plaintext:'PAKSAP_FILE_V1:'+JSON.stringify({name:'lesson.pdf',key:'secret',chunks:['secret']})});
 const voice=make({msgType:'voice_note',plaintext:'PAKSAP_VOICE_V1:'+JSON.stringify({data:'SECRET_BASE64'})});
 const malformed=make({msgType:'file',plaintext:'secret'});
 assert.equal(messageSearchText(file),'Attachment: lesson.pdf');
 assert.equal(messageSearchText(voice),'Voice message');
 assert.equal(messageSearchText(malformed),'Attachment');
 assert.doesNotMatch(chatTranscript([file,voice,malformed],'my','peer','Peer'),/secret|SECRET_BASE64/);
});
test('image copy bounds processing to twelve eligible messages and abbreviates long messages',()=>{
 const messages=Array.from({length:20},(_,i)=>make({id:String(i),plaintext:String(i)+'🟢'.repeat(600)}));
 const result=imageChatEntries(messages,'my','peer','Peer');
 assert.equal(result.length,12);assert.ok(result[0].text.startsWith('8'));
 assert.ok(result[0].text.endsWith('…'));assert.equal([...result[0].text].length,281);
});

test('invite sharing invokes native or browser sharing and falls back to clipboard without silently succeeding',async()=>{
 const {shareText}=await import('../src/services/shareText');
 const previousNavigator=Object.getOwnPropertyDescriptor(globalThis,'navigator');
 const previousWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
 const data={title:'Invite',url:'https://paksap-production.up.railway.app/#group=fixture'};
 let copied='',shared=0;
 const set=(w:object,n:object)=>{
   Object.defineProperty(globalThis,'window',{configurable:true,value:w});
   Object.defineProperty(globalThis,'navigator',{configurable:true,value:n});
 };
 try{
   set({PaksapChatExport:{shareInvite:(text:string)=>{copied=text;return true}}},{});
   assert.equal(await shareText(data),'opened');assert.equal(copied,data.url);
   set({},{share:async()=>{shared++}});assert.equal(await shareText(data),'shared');assert.equal(shared,1);
   set({PaksapChatExport:{copyChatText:(text:string)=>{copied=text;return true}}},{share:async()=>{throw new DOMException('Cancelled','AbortError')}});
   assert.equal(await shareText(data),'cancelled');
   set({PaksapChatExport:{copyChatText:(text:string)=>{copied=text;return true}}},{share:async()=>{throw Error('unsupported')}});
   assert.equal(await shareText(data),'copied');assert.equal(copied,data.url);
   set({},{clipboard:{writeText:async(text:string)=>{copied=text}}});assert.equal(await shareText(data),'copied');assert.equal(copied,data.url);
   set({},{});assert.equal(await shareText(data),'unavailable');
 }finally{
   if(previousNavigator)Object.defineProperty(globalThis,'navigator',previousNavigator);else Reflect.deleteProperty(globalThis,'navigator');
   if(previousWindow)Object.defineProperty(globalThis,'window',previousWindow);else Reflect.deleteProperty(globalThis,'window');
 }
});

const pollId='msg_1234567890_12345678-1234-4234-8234-123456789abc';
const pollMessage=make({id:pollId,plaintext:'Poll: Which day?\n1. Monday\n2. Tuesday'});
const pollVote=(index:number,updates:Partial<DecryptedMessage>={}):DecryptedMessage=>make({
  id:'v'+index,senderUid:'peer',recipientUid:'my',createdAtMs:1234567891+index,
  plaintext:pollVoteText(pollId,index,['Monday','Tuesday'][index]),...updates,
});
test('poll records never appear in exported or searchable chat text, even without the original poll',()=>{
 const vote=pollVote(0);
 const ordinary=make({plaintext:'Vote for Monday if you prefer.'});
 assert.equal(isPollVoteMessage(vote),true);
 assert.equal(isPollVoteMessage(ordinary),false);
 assert.equal(messageSearchText(vote),'');
 assert.deepEqual(exportableMessages([vote,pollMessage,ordinary],'my','peer'),[pollMessage,ordinary]);
 assert.doesNotMatch(chatTranscript([vote,pollMessage,ordinary],'my','peer','Peer'),/Vote for msg_/);
 assert.deepEqual(imageChatEntries([vote],'my','peer','Peer'),[]);
});
test('poll results are visible to the creator and only to recipients who have voted',()=>{
 const creatorVote=pollVote(1,{senderUid:'my',recipientUid:'peer'});
 const history=[pollMessage,creatorVote];
 assert.deepEqual(pollView(pollMessage,history,'my')?.counts,[0,1]);
 assert.equal(pollView(pollMessage,history,'peer')?.counts,null);
 assert.equal(pollView(pollMessage,history,'peer')?.total,null);
 assert.equal(pollView(pollMessage,history,'stranger'),null);
 history.push(pollVote(0));
 assert.deepEqual(pollView(pollMessage,history,'peer')?.counts,[1,1]);
 assert.equal(pollView(pollMessage,history,'peer')?.selected,0);
 assert.equal(pollView(pollMessage,history,'peer')?.total,2);
});
test('latest verified, matching vote from the same conversation counts once',()=>{
 const history=[pollMessage,pollVote(1),pollVote(0),
   pollVote(0,{id:'bad',createdAtMs:1234567899,verifiedSignature:false}),
   pollVote(0,{id:'stranger',senderUid:'stranger',createdAtMs:1234567900}),
   pollVote(0,{id:'old',createdAtMs:1234567889}),
   pollVote(0,{id:'invalid option',createdAtMs:1234567901,plaintext:pollVoteText(pollId,0,'Wrong text')})];
 assert.deepEqual(pollView(pollMessage,history,'my')?.counts,[0,1]);
 assert.equal(pollView(pollMessage,history,'peer')?.selected,1);
 assert.equal(pollView(pollMessage,history,'my')?.total,1);
});

test('reserved poll vote records stay private even when malformed or restored without their poll',()=>{
 const ordinary=make({plaintext:'Vote for the best option.'});
 const malformed=[
   'Vote for '+pollId+':',
   'Vote for '+pollId+': 9. Invalid',
   'Vote for '+pollId+': 1. ',
   'Vote for '+pollId+': 1. Monday\nExtra internal text',
   'Vote for '+pollId+': 0. Invalid'
 ].map(plaintext=>make({plaintext}));
 for(const vote of malformed){
   assert.equal(isPollVoteMessage(vote),true);
   assert.equal(messageSearchText(vote),'');
   assert.equal(pollView(pollMessage,[vote], 'my')?.total,0);
 }
 assert.deepEqual(exportableMessages([...malformed,ordinary],'my','peer'),[ordinary]);
 assert.doesNotMatch(chatTranscript([...malformed,ordinary],'my','peer','Peer'),/Vote for msg_/);
 assert.equal(isPollVoteMessage(ordinary),false);
});
test('expired or invalid poll records do not reveal results or count toward participation',()=>{
 const now=1234568000;
 const expired=pollVote(0,{expiresAtMs:now});
 const invalid=pollVote(1,{expiresAtMs:NaN});
 const live=pollVote(1,{expiresAtMs:now+1});
 assert.equal(pollView(pollMessage,[expired,invalid],'peer',now)?.counts,null);
 assert.deepEqual(pollView(pollMessage,[expired,invalid,live],'my',now)?.counts,[0,1]);
 assert.equal(pollView({...pollMessage,expiresAtMs:now},[live],'my',now),null);
 assert.equal(pollView({...pollMessage,createdAtMs:NaN},[live],'my',now),null);
});
