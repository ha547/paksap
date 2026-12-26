import {useState} from 'react';
import {Plus,X} from './PaksapIcons';
export function CallContactPicker({contacts,exclude=[],onClose,onInvite,transition=false,memberAdd=false}:{contacts:{uid:string;name:string}[];exclude?:string[];onClose:()=>void;onInvite:(uids:string[])=>void;transition?:boolean;memberAdd?:boolean}){
  const [query,setQuery]=useState(''),[selected,setSelected]=useState<string[]>([]);
  const available=contacts.filter(c=>!exclude.includes(c.uid));
  const filtered=available.filter(c=>(c.name+' '+c.uid).toLowerCase().includes(query.trim().toLowerCase()));
  const chosen=selected.filter(uid=>available.some(c=>c.uid===uid));
  return <div className="fixed inset-0 z-[130] bg-black/70 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={memberAdd?"Add group members":"Add participants"}><section className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-2xl border border-[var(--ps-line)] bg-[var(--ps-surface)] text-[var(--ps-text)] p-4 gap-3 shadow-2xl">
    <header className="flex items-center gap-2"><h2 className="flex-1 text-lg font-semibold">{memberAdd?"Add group members":"Add participants"}</h2><button type="button" onClick={onClose} aria-label="Close contacts" className="p-2"><X size={20}/></button></header>
    {transition&&<p className="text-sm text-[var(--ps-muted)]">Start a group call and ring your current caller along with the selected contacts. Your current call will end first.</p>}
    <input autoFocus aria-label="Search contacts" placeholder="Search contacts or IDs" value={query} onChange={e=>setQuery(e.target.value)} className="w-full rounded-lg p-3 bg-[var(--ps-control)]"/>
    <div className="flex-1 overflow-auto min-h-0 max-h-[48dvh]">{filtered.length?filtered.map(c=><label key={c.uid} className="flex gap-3 items-center min-h-12 p-2 border-b border-[var(--ps-line)]"><input type="checkbox" checked={chosen.includes(c.uid)} onChange={e=>setSelected(old=>e.target.checked?[...old,c.uid]:old.filter(uid=>uid!==c.uid))}/><span className="min-w-0 flex-1 break-words">{c.name}</span></label>):<p className="p-3 text-sm text-[var(--ps-muted)]">No available contacts.</p>}</div>
    <button type="button" disabled={!chosen.length} onClick={()=>onInvite(chosen)} className="min-h-12 rounded-xl bg-[var(--ps-primary)] text-[var(--ps-on-primary)] flex gap-2 items-center justify-center font-semibold disabled:opacity-40"><Plus size={20}/>{memberAdd?'Add members':transition?'Start group call':'Ring contacts'} ({chosen.length})</button>
  </section></div>;
}
