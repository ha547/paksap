import {test} from 'node:test';
import assert from 'node:assert/strict';
import {callTargets,contactMatches,directCallTargets,savedCallContacts} from '../src/services/callContacts.ts';
import type {ContactEntry} from '../src/types/paksap.ts';

const entry=(uid:string,fields:Partial<ContactEntry>={}):ContactEntry=>({
  id:uid,ownerId:'alice',contactUid:uid,alias:uid,paksapCode:'PK-000123',
  isVerified:false,verifiedFingerprint:'',isMuted:false,...fields,
});
const contacts=savedCallContacts('alice',[
  entry('alice'),entry('eve',{inbox:'request'}),entry('spam',{inbox:'spam'}),
  entry('echo_vault_bot'),entry('bot',{isEchoBot:true}),entry('blocked'),entry('elsewhere',{ownerId:'other'}),
  entry('carol',{outboundUnconfirmed:true}),entry('bob_private_uid',{alias:'Bob'}),
  entry('carol',{alias:'Duplicate'})
],new Set(['blocked']));

test('call search is limited to saved names and display codes on the current account',()=>{
  assert.deepEqual(contacts.map(c=>c.name),['Bob','carol']);
  assert.ok(contactMatches(contacts[0],'  bOb '));
  assert.ok(contactMatches(contacts[0],'PK000123'));
  assert.ok(contactMatches(contacts[0],'#123'));
  assert.ok(!contactMatches(contacts[0],'private_uid'));
  assert.equal(savedCallContacts('',[entry('bob')],new Set()).length,0);
});

test('direct handoff requires the original caller and at least one additional saved contact',()=>{
  const upgrade=(uids:string[])=>directCallTargets(contacts,'alice','bob_private_uid',uids);
  assert.deepEqual(upgrade(['alice','bob_private_uid','blocked','eve','stranger']),[]);
  assert.deepEqual(upgrade(['carol','carol']),['bob_private_uid','carol']);
  assert.deepEqual(directCallTargets(contacts,'alice','stranger',['carol']),[]);
  assert.deepEqual(directCallTargets(contacts.slice(0,1),'alice','bob_private_uid',['carol']),[]);
});

test('group ringing filters out noncontacts and people who have already joined',()=>{
  assert.deepEqual(callTargets(contacts,['alice','bob_private_uid','carol','eve','former','carol'],['alice','bob_private_uid']),['carol']);
});
