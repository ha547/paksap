import {useEffect,useRef,useState} from 'react';
import {Lock,Search,X} from './PaksapIcons';
import {MonogramAvatar} from './MonogramAvatar';
import type {ContactEntry} from '../types/paksap';
import {advanceHiddenLock,createHiddenLock,failHiddenPin,hiddenContactIds,validHiddenPin,verifyHiddenPin,type HiddenContactsLock} from '../services/hiddenContacts';

type Props={
  lock?:HiddenContactsLock; contacts:ContactEntry[]; blocked:Set<string>;
  save:(expectedRevision:string|undefined,next:HiddenContactsLock)=>Promise<boolean>;
  onClose:()=>void; onChat:(uid:string)=>void;
  preferenceOnly?:boolean;
};
export function HiddenContactsPanel({lock,contacts,blocked,save,onClose,onChat,preferenceOnly=false}:Props){
  const [pin,setPin]=useState(''),[confirmPin,setConfirmPin]=useState('');
  const [unlocked,setUnlocked]=useState(false),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[query,setQuery]=useState('');
  const [now,setNow]=useState(Date.now),[adding,setAdding]=useState(false);
  const alive=useRef(true),working=useRef(false),pinInput=useRef<HTMLInputElement>(null),dialog=useRef<HTMLElement>(null);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{if(!unlocked)pinInput.current?.focus();else dialog.current?.focus();},[unlocked]);
  useEffect(()=>{if(!lock?.retryAt||lock.retryAt<=Date.now())return;const timer=window.setInterval(()=>setNow(Date.now()),500);return()=>clearInterval(timer);},[lock?.retryAt]);
  const wait=Math.max(0,Math.ceil(((lock?.retryAt||0)-now)/1000));
  const ids=hiddenContactIds(lock);
  const eligible=contacts.filter(c=>!c.isEchoBot&&!c.inbox);
  const hidden=eligible.filter(c=>ids.has(c.contactUid));
  const matches=(c:ContactEntry)=>!query.trim()||(c.alias+' '+c.paksapCode).toLowerCase().includes(query.trim().toLowerCase());
  const run=async(action:()=>Promise<void>)=>{
    if(working.current)return;
    working.current=true;setBusy(true);setError('');
    try{await action();}catch(e){if(alive.current)setError(e instanceof Error?e.message:'Could not save. Try again.');}
    finally{working.current=false;if(alive.current)setBusy(false);}
  };
  const persist=async(next:HiddenContactsLock)=>{
    if(!await save(lock?.revision,next))throw Error('The privacy settings changed on this device. Please reopen this screen.');
  };
  const submit=()=>void run(async()=>{
    if(!validHiddenPin(pin))throw Error('Enter exactly four digits.');
    if(lock&&lock.retryAt>Date.now())throw Error('Wait until the retry timer finishes.');
    if(!lock){
      if(pin!==confirmPin)throw Error('Your PINs do not match.');
      await persist(await createHiddenLock(pin));
    }else if(!await verifyHiddenPin(lock,pin)){
      await persist(failHiddenPin(lock));if(alive.current){setPin('');setNow(Date.now());}throw Error('Incorrect PIN.');
    }else if(lock.failures||lock.retryAt){await persist(advanceHiddenLock(lock,{failures:0,retryAt:0}));}
    if(alive.current){setPin('');setConfirmPin('');setUnlocked(true);}
  });
  const move=(uid:string,hide:boolean)=>void run(async()=>{
    if(!unlocked||!lock)return;
    const next=new Set(lock.hiddenUids);
    if(hide)next.add(uid);else next.delete(uid);
    await persist(advanceHiddenLock(lock,{hiddenUids:[...next]}));
  });
  const setShortcut=(enabled:boolean)=>void run(async()=>{
    if(unlocked&&lock)await persist(advanceHiddenLock(lock,{profileShortcut:enabled}));
  });
  const button='min-h-11 rounded-xl px-3 py-2 border border-[var(--ps-line)] disabled:opacity-50 text-sm font-semibold';
  const field='w-full min-h-12 rounded-xl border border-[var(--ps-line)] bg-[var(--ps-canvas)] text-[var(--ps-text)] px-3 text-base';
  return <div className="fixed inset-0 z-[110] bg-black/70 flex items-center justify-center p-4" onKeyDown={e=>{
    if(e.key==='Escape'){e.stopPropagation();onClose();return;}
    if(e.key==='Tab'){
      const controls=[...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')||[])];
      if(!controls.length)return;
      const first=controls[0],last=controls[controls.length-1],active=document.activeElement;
      if(e.shiftKey&&(active===first||active===dialog.current)){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&active===last){e.preventDefault();first.focus();}
    }
  }}>
    <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="hidden-contacts-title" className="w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--ps-surface)] text-[var(--ps-text)] border border-[var(--ps-line)] shadow-2xl p-4 sm:p-6 space-y-4">
      <header className="flex items-center gap-3"><Lock size={22}/><h2 id="hidden-contacts-title" className="text-lg font-semibold flex-1">{unlocked?'Private contacts':lock?'Enter private PIN':'Create private PIN'}</h2><button type="button" aria-label="Close and lock private contacts" className="min-w-11 min-h-11 grid place-items-center" onClick={onClose}><X size={22}/></button></header>
      {!unlocked?<form className="space-y-3" onSubmit={e=>{e.preventDefault();submit();}}>
        <p className="text-sm text-[var(--ps-muted)]">{lock?'Enter your four-digit PIN to unlock this area.':'Set your own four-digit PIN. Do not forget it; it cannot be recovered from the app.'}</p>
        <label className="block text-sm">PIN<input ref={pinInput} value={pin} onChange={e=>setPin(e.target.value.replace(/[^0-9]/g,'').slice(0,4))} type="password" inputMode="numeric" autoComplete={lock?'off':'new-password'} maxLength={4} className={field+' tracking-[.35em]'} /></label>
        {!lock&&<label className="block text-sm">Confirm PIN<input value={confirmPin} onChange={e=>setConfirmPin(e.target.value.replace(/[^0-9]/g,'').slice(0,4))} type="password" inputMode="numeric" autoComplete="new-password" maxLength={4} className={field+' tracking-[.35em]'}/></label>}
        <button disabled={busy||wait>0||!validHiddenPin(pin)||(!lock&&pin!==confirmPin)} type="submit" className="w-full min-h-12 rounded-xl bg-[var(--ps-primary)] text-[var(--ps-on-primary)] font-semibold disabled:opacity-50">{wait>0?'Try again in '+wait+'s':busy?'Checking…':lock?'Unlock':'Create PIN'}</button>
      </form>:<>
        {lock&&<label className="flex gap-3 items-center justify-between rounded-xl border border-[var(--ps-line)] p-3"><span><strong className="block text-sm">Paksap logo shortcut</strong><span className="block text-xs text-[var(--ps-muted)]">Turn off to make the logo non-interactive. Private contacts remain locked and accessible in Settings.</span></span><input type="checkbox" checked={lock.profileShortcut} disabled={busy} onChange={e=>setShortcut(e.target.checked)} className="w-5 h-5 shrink-0 accent-[var(--ps-primary)]"/></label>}
        {!preferenceOnly&&<>
          <div className="flex items-center gap-2"><button type="button" className={button+' flex-1'} aria-pressed={!adding} onClick={()=>{setAdding(false);setQuery('');}}>Hidden contacts</button><button type="button" className={button+' flex-1'} aria-pressed={adding} onClick={()=>{setAdding(true);setQuery('');}}>Add contacts</button></div>
          <div className="flex items-center gap-2"><Search size={18}/><input aria-label="Search contacts inside private area" placeholder="Search contacts" value={query} onChange={e=>setQuery(e.target.value)} className={field}/></div>
          <div className="space-y-2">{(adding?eligible.filter(c=>!ids.has(c.contactUid)&&!blocked.has(c.contactUid)):hidden).filter(matches).map(c=><div key={c.contactUid} className="flex items-center gap-3 rounded-xl border border-[var(--ps-line)] p-2.5"><span className="w-10 h-10 shrink-0 grid place-items-center rounded-full overflow-hidden bg-[var(--ps-selected)]"><MonogramAvatar name={c.alias}/></span><span className="flex-1 min-w-0"><strong className="block text-sm break-words">{c.alias}</strong><small className="text-[var(--ps-muted)] break-all">{c.paksapCode}</small></span>{adding?<button type="button" disabled={busy} onClick={()=>move(c.contactUid,true)} className={button}>Hide</button>:<><button type="button" disabled={busy||blocked.has(c.contactUid)} className={button} onClick={()=>onChat(c.contactUid)}>Chat</button><button type="button" disabled={busy} onClick={()=>move(c.contactUid,false)} className={button}>Unhide</button></>}</div>)}
          {!(adding?eligible.filter(c=>!ids.has(c.contactUid)&&!blocked.has(c.contactUid)):hidden).some(matches)&&<p className="text-sm text-[var(--ps-muted)] text-center py-5">{query?'No matching contacts.':adding?'No contacts available to hide.':'No hidden contacts yet.'}</p>}</div>
        </>}
        <button type="button" className={button+' w-full'} onClick={onClose}>Lock and close</button>
      </>}
      {error&&<p role="alert" className="text-sm text-red-500 break-words">{error}</p>}
    </section>
  </div>;
}
