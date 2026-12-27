import {useEffect,useRef,useState} from 'react';
import {MessageAvatar} from './MessageAvatar';
import {ArrowLeft,Users,Search,Check,Send,PhoneCall,X,Lock} from './PaksapIcons';
import {useAppBackLayer} from '../hooks/useAppBackLayer';
import {holdAppUpdate} from '../services/appUpdates';
import {evaluateMessageSafety,safetyNotice} from '../services/messageSafety';
import {loadSavedGroups,saveSavedGroup,isManagedGroup,newGroupRoomId,MAX_GROUP_MEMBERS,type ManagedGroup,type GroupMember,type GroupUpdate} from '../services/managedGroups';
import {loadGroupTexts,saveGroupText,GROUP_TEXT_MAX,type GroupText,type GroupTextPacket} from '../services/groupChat';
type Result={ok:boolean;error?:string};
type QueueUpdate=(peer:string,update:GroupUpdate)=>Promise<Result>;
type QueueText=(peer:string,packet:GroupTextPacket)=>Promise<Result>;
export function useWorkspaceGroups(owner:string){
  const [state,setState]=useState<{owner:string;groups:ManagedGroup[]}>({owner:'',groups:[]});
  useEffect(()=>{
    if(!owner){setState({owner:'',groups:[]});return;}
    let live=true;
    const refresh=()=>void loadSavedGroups(owner).then(rows=>{if(live)setState({owner,groups:rows.filter(g=>isManagedGroup(g)&&!g.removed&&!g.left) as ManagedGroup[]});}).catch(()=>{});
    refresh();window.addEventListener('paksap:groups-updated',refresh);
    return()=>{live=false;window.removeEventListener('paksap:groups-updated',refresh);};
  },[owner]);
  return state.owner===owner?state.groups:[];
}
export function NewGroupDialog({owner,ownerName,contacts,signTicket,queueUpdate,onClose,onCreated}:{owner:string;ownerName:string;contacts:GroupMember[];signTicket:(room:string,member:string)=>Promise<string>;queueUpdate:QueueUpdate;onClose:()=>void;onCreated:(group:ManagedGroup,failed:number)=>void}){
  const [query,setQuery]=useState(''),[ids,setIds]=useState<string[]>([]),[name,setName]=useState(''),[step,setStep]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const scope=useRef(true);useEffect(()=>{scope.current=true;return()=>{scope.current=false;};},[]);
  useAppBackLayer(true,145,()=>{if(!busy){if(step)setStep(0);else onClose();}return true;});
  const chosen=contacts.filter(c=>ids.includes(c.uid));
  const create=async()=>{
    if(!name.trim()||!chosen.length||busy)return;
    if(chosen.length+1>MAX_GROUP_MEMBERS){setError('This group exceeds the current secure membership storage capacity.');return;}
    setBusy(true);setError('');const release=holdAppUpdate();
    try{
      const roomId=newGroupRoomId(owner);
      const g:ManagedGroup={id:'grp_'+crypto.randomUUID().replaceAll('-',''),name:name.trim().slice(0,64),description:'',adminUid:owner,members:[{uid:owner,name:ownerName.slice(0,64)},...chosen.map(c=>({...c,name:c.name.slice(0,64)}))],revision:1,roomId,ticket:await signTicket(roomId,owner)};
      if(!scope.current)return;
      await saveSavedGroup(owner,g);
      let failed=0;
      for(const c of chosen){if(!scope.current)return;try{if(!(await queueUpdate(c.uid,{kind:'snapshot',group:g})).ok)failed++;}catch{failed++;}}
      if(scope.current)onCreated(g,failed);
    }catch(e){if(scope.current)setError(e instanceof Error?e.message:'Could not create the group.');}
    finally{release();if(scope.current)setBusy(false);}
  };
  return <div className="ps-easy-dialog-backdrop"><section className="ps-easy-dialog ps-group-create" role="dialog" aria-modal="true" aria-label="New group">
    <header><div><h2>{step?'Name your group':'New group'}</h2><p>{step?chosen.length+' selected':'Select saved contacts'}</p></div><button className="ps-easy-close" type="button" aria-label="Close new group" disabled={busy} onClick={onClose}><X size={20}/></button></header>
    {step===0?<><label className="ps-quick-call-search"><Search size={18}/><input autoFocus aria-label="Search group contacts" placeholder="Search contacts" value={query} onChange={e=>setQuery(e.target.value)}/></label><div className="ps-group-contact-list">
      {contacts.filter(c=>(c.name+' '+c.uid).toLowerCase().includes(query.toLowerCase())).map(c=><label key={c.uid}><span className="ps-group-icon"><Users size={17}/></span><span>{c.name}</span><input type="checkbox" checked={ids.includes(c.uid)} onChange={e=>setIds(old=>e.target.checked?[...new Set([...old,c.uid])]:old.filter(id=>id!==c.uid))}/></label>)}
      {!contacts.length&&<p>Add a contact before creating a group.</p>}
    </div><button className="ps-group-main-button" disabled={!chosen.length||chosen.length+1>MAX_GROUP_MEMBERS} onClick={()=>setStep(1)}>Next · {chosen.length} selected</button>{chosen.length+1>MAX_GROUP_MEMBERS&&<p role="alert">The current secure group size limit is {MAX_GROUP_MEMBERS} members.</p>}</>:
    <><label className="ps-quick-call-search"><Users size={18}/><input aria-label="New group name" autoFocus maxLength={64} placeholder="Group name" value={name} onChange={e=>setName(e.target.value)}/></label><div className="ps-group-name-actions"><button type="button" disabled={busy} onClick={()=>setStep(0)}>Back</button><button className="ps-group-main-button" disabled={busy||!name.trim()} onClick={()=>void create()}>{busy?'Creating…':'Create group'}</button></div></>}
    {error&&<p role="alert">{error}</p>}
  </section></div>;
}
export function GroupChatWorkspace({group,owner,contacts,contactPhotos,blockedOrHidden,queueText,onBack,onInfo,onCall,callBusy,notice}:{group:ManagedGroup;owner:string;contacts:GroupMember[];contactPhotos?:ReadonlyMap<string,string>;blockedOrHidden:ReadonlySet<string>;queueText:QueueText;onBack:()=>void;onInfo:()=>void;onCall:()=>void;callBusy:boolean;notice?:string}){
  const [rows,setRows]=useState<GroupText[]>([]),[draft,setDraft]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const live=useRef(true),bottom=useRef<HTMLDivElement>(null),scope=useRef({owner,group});
  scope.current={owner,group};
  useEffect(()=>{live.current=true;let current=true;const refresh=()=>void loadGroupTexts(owner,group.id).then(m=>{if(current)setRows(m);}).catch(()=>{if(current)setError('Group history could not be opened.');});refresh();window.addEventListener('paksap:group-text',refresh);return()=>{live.current=false;current=false;window.removeEventListener('paksap:group-text',refresh);};},[owner,group.id]);
  useEffect(()=>{bottom.current?.scrollIntoView({block:'end'});},[rows.length]);
  // Retain typed drafts while an automated update is waiting.
  useEffect(()=>{if(draft.trim())return holdAppUpdate();},[draft]);
  const send=async()=>{
    const text=draft.trim();if(!text||busy)return;
    const decision=evaluateMessageSafety(text);if(decision!=='allow'){setError(safetyNotice(decision));return;}
    if(text.length>GROUP_TEXT_MAX){setError('The message is too long. Split it into smaller messages.');return;}
    setBusy(true);setError('');const release=holdAppUpdate();
    try{
      const packet:GroupTextPacket={kind:'message',id:'gm_'+crypto.randomUUID().replaceAll('-',''),groupId:group.id,roomId:group.roomId,revision:group.revision,text,sentAt:Date.now()};
      const targets=group.members.filter(c=>c.uid!==owner);
      const permitted=new Set(contacts.map(c=>c.uid));
      const failed:string[]=[];let queued=0;
      for(const target of targets){
        if(!live.current||scope.current.owner!==owner||scope.current.group.revision!==packet.revision||!permitted.has(target.uid)||blockedOrHidden.has(target.uid)){failed.push(target.uid);continue;}
        try{if((await queueText(target.uid,packet)).ok)queued++;else failed.push(target.uid);}catch{failed.push(target.uid);}
      }
      // Store the true queue outcome, not a blanket "delivered" indicator.
      await saveGroupText(owner,{packet,senderUid:owner,queued,total:targets.length,failed});
      if(live.current){setDraft('');if(failed.length)setError('Queued for '+queued+' of '+targets.length+' members. '+failed.length+' unavailable; ensure they are saved, unblocked contacts and the group is synced.');}
    }catch(e){if(live.current)setError(e instanceof Error?e.message:'Could not save the group message.');}
    finally{release();if(live.current)setBusy(false);}
  };
  return <>
    <header className="paksap-chat-header ps-group-chat-header"><button type="button" className="min-[960px]:hidden ps-group-icon-button" onClick={onBack} aria-label="Back to chats"><ArrowLeft size={19}/></button><button className="ps-group-chat-title" onClick={onInfo} type="button" aria-label="Group information"><span className="ps-group-icon"><Users size={19}/></span><span><h2>{group.name}</h2><p>{group.members.length} members</p></span></button><button type="button" aria-label="Start group call" title="Start group call" disabled={callBusy} className="ps-group-icon-button" onClick={onCall}><PhoneCall size={19}/></button></header>
    <div className="paksap-message-canvas ps-group-messages flex-1 min-h-0 overflow-y-auto">
      <p className="ps-group-security"><Lock size={13}/> Group messages are encrypted individually for saved contacts.</p>
      {notice&&<p className="ps-group-notice" role="status">{notice}</p>}
      {!rows.length&&<p className="ps-group-notice">Start the conversation.</p>}
      {rows.map(row=>{
        const mine=row.senderUid===owner,privateSender=blockedOrHidden.has(row.senderUid);
        const name=privateSender?'Private contact':group.members.find(m=>m.uid===row.senderUid)?.name||'Group member';
        return <div key={row.senderUid+':'+row.packet.id} className={'ps-group-message '+(mine?'is-own':'')} data-direction={mine?'outgoing':'incoming'}>
          {!mine&&<MessageAvatar name={name} photo={privateSender?undefined:contactPhotos?.get(row.senderUid)}/>}
          <div className="ps-group-message-body">
            {!mine&&<strong>{name}</strong>}
            <p>{row.packet.text}</p><small>{new Date(row.packet.sentAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}{mine&&' · Queued '+(row.queued??0)+'/'+(row.total??0)}</small>
          </div>
        </div>;
      })}<div ref={bottom}/>
    </div>
    {error&&<p className="ps-group-notice" role="status">{error}</p>}
    <form className="paksap-composer ps-group-composer" onSubmit={e=>{e.preventDefault();void send();}}><textarea aria-label="Type a group message" rows={1} maxLength={GROUP_TEXT_MAX} placeholder="Message" value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}} className="paksap-message-input"/><button type="submit" className="paksap-composer-tool" aria-label="Send group message" disabled={!draft.trim()||busy}><Send size={20}/></button></form>
  </>;
}
