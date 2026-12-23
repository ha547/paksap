import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Check,PhoneCall,Search,UserPlus,Users,X} from './PaksapIcons';
import {MonogramAvatar} from './MonogramAvatar';
import {useAppBackLayer} from '../hooks/useAppBackLayer';
import {contactMatches,type CallContact} from '../services/callContacts';
import {GROUP_RING_BATCH_SIZE} from '../services/groupCallProtocol';
import './callContactPicker.css';

type Props={
  contacts:CallContact[];
  exclude:string[];
  onClose:()=>void;
  onInvite:(uids:string[])=>void;
  transition?:boolean;
};

export function CallContactPicker({contacts,exclude,onClose,onInvite,transition=false}:Props){
  const [query,setQuery]=useState('');
  const [selected,setSelected]=useState<string[]>([]);
  const dialog=useRef<HTMLDialogElement>(null);
  const search=useRef<HTMLInputElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const limit=GROUP_RING_BATCH_SIZE-(transition?1:0);
  const available=useMemo(()=>{
    const skip=new Set(exclude);
    return new Map(contacts.filter(c=>!skip.has(c.uid)).map(c=>[c.uid,c]));
  },[contacts,exclude]);
  const filtered=[...available.values()].filter(c=>contactMatches(c,query));
  const chosen=selected.filter(uid=>available.has(uid));
  const checked=new Set(chosen);
  const full=chosen.length>=limit;
  const remove=(uid:string)=>setSelected(prev=>prev.filter(id=>id!==uid));
  useAppBackLayer(true,200,()=>{onClose();return true;});
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    if(window.matchMedia('(pointer:fine)').matches)search.current?.focus();
    return ()=>el.close();
  },[]);
  useEffect(()=>{if(list.current)list.current.scrollTop=0;},[query]);
  useEffect(()=>{
    // A contact who joined or was deleted must not silently become selected again.
    if(chosen.length!==selected.length)setSelected(chosen);
  },[available,selected]);
  const clear=()=>{setQuery('');search.current?.focus();};
  return createPortal(
    <dialog ref={dialog} className="ps-call-picker" aria-label="Add participants"
      onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===dialog.current)onClose();}}>
      <div className="ps-picker-body">
        <div className="flex items-center gap-3">
          <span className="ps-picker-badge"><UserPlus size={23}/></span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-lg leading-tight">Add participants</h2>
            <p className="text-sm text-[var(--ps-muted)]">Saved contacts only</p>
          </div>
          <button type="button" aria-label="Close contacts" onClick={onClose}><X size={21}/></button>
        </div>
        {transition&&<p className="ps-picker-note">This ends your current call and rings your caller again with the contacts you select.</p>}
        <div className="ps-picker-search">
          <Search size={19}/>
          <input ref={search} type="text" autoComplete="off" placeholder="Name or PAKSAP code"
            aria-label="Search contacts" value={query} onChange={e=>setQuery(e.target.value)}/>
          {query&&<button type="button" aria-label="Clear search" onClick={clear}><X size={17}/></button>}
        </div>
        {chosen.length>0&&<div className="ps-picker-chips" aria-label="Selected contacts">
          {chosen.map(uid=>{
            const c=available.get(uid)!;
            return <button type="button" key={uid} aria-label={'Remove '+c.name+' '+(c.code||'')} onClick={()=>remove(uid)}>
              <bdi className="truncate">{c.name}</bdi><X size={15}/>
            </button>;
          })}
        </div>}
        <div className="ps-picker-list" ref={list}>
          {filtered.length?filtered.map(c=>{
            const active=checked.has(c.uid);
            return <label key={c.uid} data-selected={active}>
              <input type="checkbox" checked={active} disabled={full&&!active}
                onChange={()=>active?remove(c.uid):setSelected(prev=>[...prev,c.uid])}/>
              <span className="size-10 shrink-0"><MonogramAvatar name={c.name}/></span>
              <span className="min-w-0 flex-1">
                <bdi className="block truncate font-medium">{c.name}</bdi>
                {c.code&&c.name!==c.code&&<span className="block truncate text-sm text-[var(--ps-muted)]" dir="ltr">{c.code}</span>}
              </span>
              <span className="ps-picker-check" aria-hidden>{active&&<Check size={16} strokeWidth={3}/>}</span>
            </label>;
          }):<div role="status" className="ps-picker-empty">
            <Users size={28}/>
            <strong>{available.size?'No matching contacts':'No contacts to add'}</strong>
            <p>{available.size?'Try another name or saved code.':contacts.length?'Everyone available is already in this call.':'Save someone in Contacts to invite them.'}</p>
          </div>}
        </div>
        {full&&<p className="ps-picker-note" role="status">Invite the selected contacts first. You can add more in the call.</p>}
        <button type="button" className="ps-picker-send" disabled={!chosen.length} onClick={()=>onInvite(chosen)}>
          <PhoneCall size={20}/><span aria-live="polite">{transition?'Start group call':'Ring contacts'}{chosen.length?' ('+chosen.length+')':''}</span>
        </button>
      </div>
    </dialog>,document.body);
}
