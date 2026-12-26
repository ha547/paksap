import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeGroupText,parseGroupText,mayExchangeGroupText,type GroupTextPacket} from '../src/services/groupChat';
import {newGroupRoomId,type ManagedGroup} from '../src/services/managedGroups';
import {groupVideoPage} from '../src/services/groupPage';
const group:ManagedGroup={id:'grp_'+'a'.repeat(32),roomId:newGroupRoomId('admin'),name:'Friends',description:'',revision:1,adminUid:'admin',members:[{uid:'admin',name:'Admin'},{uid:'friend',name:'Friend'}],ticket:'a'.repeat(32)};
const p:GroupTextPacket={kind:'message',id:'gm_'+'b'.repeat(32),groupId:group.id,roomId:group.roomId,revision:1,sentAt:Date.now(),text:'Hello friends'};
test('group text schema validates, strips spoofed author, rejects wrong and oversized packets',()=>{
 assert.deepEqual(parseGroupText(encodeGroupText(p)),p);
 assert.deepEqual(parseGroupText(encodeGroupText({...p,senderUid:'impostor'} as GroupTextPacket)),p);
 assert.equal(parseGroupText(encodeGroupText({...p,id:'bad'})),null);
 assert.equal(parseGroupText(encodeGroupText({...p,text:'x'.repeat(8001)})),null);
 assert.equal(parseGroupText(encodeGroupText({...p,text:'  '})),null);
});
test('group text checks authenticated sender, recipient, revision, room and active membership',()=>{
 assert.equal(mayExchangeGroupText(group,p,'admin','friend'),true);
 assert.equal(mayExchangeGroupText(group,p,'friend','admin'),true);
 assert.equal(mayExchangeGroupText(group,p,'outsider','friend'),false);
 assert.equal(mayExchangeGroupText(group,p,'admin','outsider'),false);
 assert.equal(mayExchangeGroupText(group,p,'admin','admin'),false);
 assert.equal(mayExchangeGroupText({...group,left:true},p,'admin','friend'),false);
 assert.equal(mayExchangeGroupText({...group,removed:true},p,'admin','friend'),false);
 assert.equal(mayExchangeGroupText({...group,revision:2},p,'admin','friend'),false);
 assert.equal(mayExchangeGroupText({...group,roomId:newGroupRoomId('admin')},p,'admin','friend'),false);
});
test('four video slots per page; page clamps after departures and does not mount all items',()=>{
 const peers=Array.from({length:11},(_,i)=>i);
 assert.deepEqual(groupVideoPage(peers,1),{page:1,pages:3,visible:[4,5,6,7]});
 assert.deepEqual(groupVideoPage(peers,99),{page:2,pages:3,visible:[8,9,10]});
 assert.deepEqual(groupVideoPage(peers.slice(0,2),99),{page:0,pages:1,visible:[0,1]});
 assert.deepEqual(groupVideoPage([],0),{page:0,pages:1,visible:[]});
 // Sparse synthetic million-entry directory verifies the page algorithm, not call transport capacity.
 const roster=new Array<number>(1_000_000);roster[999999]=999999;
 const last=groupVideoPage(roster,249999);assert.equal(last.pages,250000);assert.equal(last.visible.length,4);assert.equal(last.visible[3],999999);
});
