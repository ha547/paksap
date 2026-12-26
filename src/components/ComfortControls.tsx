import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {PhoneCall,Video,Search,UserPlus,X} from './PaksapIcons';
import {MonogramAvatar} from './MonogramAvatar';

const KEY='paksap-reading-comfort-v1',EVENT='paksap:reading-comfort';
function readComfort(){try{return localStorage.getItem(KEY)==='large';}catch{return document.documentElement.dataset.paksapComfort==='large';}}
function applyComfort(large:boolean){document.documentElement.dataset.paksapComfort=large?'large':'standard';}
export function initReadingComfort(){
  applyComfort(readComfort());
  window.addEventListener('storage',event=>{if(event.key===KEY||event.key===null){applyComfort(readComfort());window.dispatchEvent(new Event(EVENT));}});
}
function getComfort(){return document.documentElement.dataset.paksapComfort==='large';}
function subscribeComfort(fn:()=>void){window.addEventListener(EVENT,fn);return()=>window.removeEventListener(EVENT,fn);}
export function ComfortControl({compact=false}:{compact?:boolean}){
  const large=useSyncExternalStore(subscribeComfort,getComfort,()=>false);
  const toggle=()=>{const next=!large;applyComfort(next);try{localStorage.setItem(KEY,next?'large':'standard');}catch{}window.dispatchEvent(new Event(EVENT));};
  return <button type="button" className={'ps-comfort-toggle'+(compact?' ps-comfort-compact':'')} aria-label="Larger text" title={large?'Switch to compact text':'Use larger text'} aria-pressed={large} onClick={toggle}>
    <span aria-hidden="true" className="ps-comfort-icon">Aa</span>
    <span>{large?'Larger text on':'Larger text'}</span>
    {!compact&&<span className="ps-comfort-switch" aria-hidden="true"><i/></span>}
  </button>;
}
type Contact={uid:string;name:string};
export function QuickCallDialog({contacts,onClose,onCall,onAdd}:{contacts:Contact[];onClose:()=>void;onCall:(uid:string,kind:'audio'|'video')=>void;onAdd:()=>void}){
  const [query,setQuery]=useState('');
  const panel=useRef<HTMLElement>(null);
  const closeRef=useRef(onClose);closeRef.current=onClose;
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    panel.current?.querySelector<HTMLElement>('button')?.focus();
    const keys=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeRef.current();return;}
      if(e.key!=='Tab'||!panel.current)return;
      const nodes=[...panel.current.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled])')];
      if(!nodes.length)return;
      const first=nodes[0],last=nodes[nodes.length-1];
      if(e.shiftKey&&(document.activeElement===first||!panel.current.contains(document.activeElement))){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&(document.activeElement===last||!panel.current.contains(document.activeElement))){e.preventDefault();first.focus();}
    };
    document.addEventListener('keydown',keys,true);
    return()=>{document.removeEventListener('keydown',keys,true);if(previous?.isConnected)previous.focus({preventScroll:true});};
  },[]);
  const filtered=contacts.filter(c=>(c.name+' '+c.uid).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <div className="ps-easy-dialog-backdrop" onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <section ref={panel} role="dialog" aria-modal="true" aria-labelledby="ps-quick-call-title" className="ps-easy-dialog">
      <header><div><h2 id="ps-quick-call-title">Make a call</h2><p>Choose a saved contact.</p></div><button type="button" aria-label="Close call contacts" onClick={onClose} className="ps-easy-close"><X size={23}/></button></header>
      <label className="ps-quick-call-search"><Search size={20}/><input aria-label="Search people to call" placeholder="Search contacts" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <div className="ps-quick-call-list">
      {filtered.length?filtered.map(c=><div className="ps-quick-call-person" key={c.uid}>
        <div className="ps-quick-call-avatar"><MonogramAvatar name={c.name}/></div><strong>{c.name}</strong>
        <div className="ps-quick-call-actions"><button type="button" onClick={()=>onCall(c.uid,'audio')} aria-label={'Voice call '+c.name}><PhoneCall size={20}/> Voice</button><button type="button" onClick={()=>onCall(c.uid,'video')} aria-label={'Video call '+c.name}><Video size={21}/> Video</button></div>
      </div>):<div className="ps-quick-call-empty"><p>{contacts.length?'No matching contacts.':'Add a contact before making a call.'}</p>{contacts.length?<button type="button" onClick={()=>setQuery('')}>Clear search</button>:<button type="button" onClick={onAdd}><UserPlus size={19}/> Add contact</button>}</div>}
      </div>
    </section>
  </div>;
}
