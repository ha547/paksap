import type {ContactEntry} from '../types/paksap';
import {GROUP_RING_BATCH_SIZE} from './groupCallProtocol';

export type CallContact={uid:string;name:string;code?:string};

// The local address book is the only source for the picker. A saved outgoing
// contact does not need to have replied to a text message before a call.
export function savedCallContacts(owner:string, entries:readonly ContactEntry[], blocked:ReadonlySet<string>):CallContact[]{
  const saved=new Map<string,CallContact>();
  for(const entry of entries){
    const uid=entry.contactUid;
    if(!owner||entry.ownerId!==owner||!uid||uid===owner||uid==='echo_vault_bot'||entry.isEchoBot||
       entry.inbox||blocked.has(uid)||saved.has(uid))continue;
    saved.set(uid,{uid,name:entry.alias.trim()||entry.paksapCode,code:entry.paksapCode});
  }
  return [...saved.values()].sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:'base',numeric:true}));
}

export function contactMatches(contact:CallContact, query:string){
  const text=query.trim().toLocaleLowerCase();
  if(!text||contact.name.toLocaleLowerCase().includes(text))return true;
  const code=text.replace(/[\s#-]/g,'');
  return !!code&&!!contact.code?.toLocaleLowerCase().replace(/[\s-]/g,'').includes(code);
}

export function callTargets(contacts:readonly CallContact[], selected:readonly string[], excluded:Iterable<string>){
  const eligible=new Set(contacts.map(c=>c.uid));
  for(const uid of excluded)eligible.delete(uid);
  return [...new Set(selected)].filter(uid=>eligible.has(uid));
}

// Never hang up a direct call for an empty, stale, or oversized selection.
export function directCallTargets(contacts:readonly CallContact[],owner:string,peer:string,selected:readonly string[]){
  const targets=callTargets(contacts,[peer,...selected],[owner]);
  return targets[0]===peer&&targets.length>1&&targets.length<=GROUP_RING_BATCH_SIZE?targets:[];
}
