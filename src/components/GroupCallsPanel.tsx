import {VideoQualitySelect} from './VideoQualitySelect';
import {groupIceRecovery} from '../services/groupIceRecovery';
import {FlipHorizontal2} from 'lucide-react';
import {useCameraPreview} from '../hooks/useCameraPreview';
import {useCallWindow} from './CallWindow';
import {VIDEO_QUALITY_EVENT,getVideoQualityPreference,resolveManualVideoHeight,deviceMediaPolicy,tierConstraints,groupMediaTier,newMediaAdaptation,advanceMediaAdaptation,mediaObservation,applyMediaTier,needsMediaUpdate,adaptCapture} from '../services/adaptiveMedia.js';
import {publicOrigin} from '../services/publicOrigin';
import {startOngoingCall,stopOngoingCall,watchCallPlayback,registerAutomaticVideo} from '../services/ongoingCall';
import {MonogramAvatar} from './MonogramAvatar';
import {useAppBackLayer} from '../hooks/useAppBackLayer';
import {useFloatingPreview} from '../hooks/useFloatingPreview';
import {useEffect,useRef,useState} from 'react';
import {groupVideoPage} from '../services/groupPage';
import {Copy,Maximize2,Minimize2,Mic,MicOff,PhoneOff,Plus,Pencil,Share2,Users,Video,VideoOff,SwitchCamera,LayoutGrid,MonitorUp,X,Trash2,Check} from './PaksapIcons';
import {GROUP_RING_BATCH_SIZE,parseGroupInvite,validGroupSignal,type GroupPeer,type GroupSignal} from '../services/groupCallProtocol';
import {CallContactPicker} from './CallContactPicker';
import {deleteLocalMessage} from '../services/localEncryptedHistory';
import {copyChatText} from '../services/chatExport';
import {shareText} from '../services/shareText';
import {openDualCamera,replaceCameraFeed,type DualCameraSession} from '../services/dualCamera';
import {changeCamera,cameraFacingOf,oppositeFacing,type CameraFacing} from '../services/cameraSwitch';
import {requestScreenCapture,stopScreenCapture,screenCaptureKind,screenCaptureHelp} from '../services/screenCapture';
import {isManagedGroup,newGroupRoomId,groupRoom,saveSavedGroup,loadSavedGroups,MAX_GROUP_MEMBERS,type SavedGroup as Group,type ManagedGroup,type GroupMember,type GroupUpdate} from '../services/managedGroups';
type ConnectedPeer={uid:string;name:string;stream:MediaStream|null;status:string};
type PeerConnection={retry?:()=>Promise<boolean>;pc:RTCPeerConnection;video:RTCRtpSender|null;remote:MediaStream;queued:RTCIceCandidateInit[]};
interface Props{
  owner:string;ownerName:string;contacts:GroupMember[];initialInvite?:string;initialSettingsId?:string;acceptedGroup?:Group;initialTargets?:string[];onClose:()=>void;onCallActiveChange?:(active:boolean)=>void;
  signTicket:(roomId:string,memberUid:string)=>Promise<string>;queueUpdate:(memberUid:string,update:GroupUpdate)=>Promise<{ok:boolean;error?:string}>;
  send:(message:Record<string,unknown>)=>boolean;
  subscribe:(callback:(message:Record<string,unknown>)=>void)=>()=>void;
  iceServers:()=>RTCIceServer[];
  refreshIceServers?:()=>Promise<RTCIceServer[]>;
}
function MediaTile({stream,name,status,local=false,previewClass=''}:{previewClass?:string;stream:MediaStream|null;name:string;status:string;local?:boolean}){
  const ref=useRef<HTMLVideoElement>(null);
  useEffect(()=>{
    const media=[ref.current];
    for(const el of media)if(el){
      el.srcObject=stream;
      if(stream)void el.play().catch(()=>{});
    }
    if(!stream)return;
    const stop=watchCallPlayback(()=>media);
    return ()=>{stop();for(const el of media)if(el)el.srcObject=null;};
  },[stream,local]);
  return <div className="paksap-group-tile min-w-0 relative aspect-video bg-[#132529] overflow-hidden">
    <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 flex items-center justify-center text-2xl">{<MonogramAvatar name={name}/>}</div>
    <video ref={ref} autoPlay playsInline muted className={`paksap-group-feed absolute inset-0 w-full h-full object-contain ${previewClass}`}/>
    <div className="absolute bottom-0 inset-x-0 bg-black/60 py-2 px-3 flex items-center justify-between gap-1 text-xs"><span className="truncate">{name}</span><span className="shrink-0 text-[#C2D6D2]">{status}</span></div>
  </div>;
}
// Audio is mounted independently of the visible video page. Swiping does not
// pause or duplicate remote audio, even when the video tile is unmounted.
function GroupPeerAudio({stream}:{stream:MediaStream|null}){
  const ref=useRef<HTMLAudioElement>(null);
  useEffect(()=>{const el=ref.current;if(!el)return;el.srcObject=stream;if(stream)void el.play().catch(()=>{});const stop=stream?watchCallPlayback(()=>[el]):()=>{};return()=>{stop();el.srcObject=null;};},[stream]);
  return <audio className="ps-group-peer-audio" ref={ref} autoPlay playsInline hidden/>;
}
export function GroupCallsPanel({owner,ownerName,contacts,initialInvite,initialSettingsId,acceptedGroup,initialTargets,onClose,onCallActiveChange,send,subscribe,iceServers,signTicket,queueUpdate,refreshIceServers}:Props){
  const [groups,setGroups]=useState<Group[]>([]);
  const [groupSelection,setGroupSelection]=useState<string[]>([]);
  const [selectingGroups,setSelectingGroups]=useState(false);
  const [bulkGroupBusy,setBulkGroupBusy]=useState(false);
  const [name,setName]=useState('');
  const [invite,setInvite]=useState(initialInvite||'');
  const [error,setError]=useState('');
  const [status,setStatus]=useState<'idle'|'joining'|'joined'>('idle');
  const [room,setRoom]=useState<Group|null>(null);
  const [minimized,setMinimized]=useState(false);
  const [showSelf,setShowSelf]=useState(false);
  const [fitFrame,setFitFrame]=useState(true);
  const selfPreview=useFloatingPreview(showSelf&&!minimized);
  const groupStage=useRef<HTMLDivElement>(null);
  useEffect(()=>{const onPip=()=>{if(document.documentElement.dataset.paksapNativePip==='true')setShowSelf(false);};window.addEventListener('paksap:pip-change',onPip);return()=>window.removeEventListener('paksap:pip-change',onPip);},[]);
  const [peers,setPeers]=useState<ConnectedPeer[]>([]);
  const [videoPage,setVideoPage]=useState(0);
  const paging=groupVideoPage(peers,videoPage,minimized?1:4);
  const swipeStart=useRef<{x:number;y:number}|null>(null);
  const swipeHandled=useRef(false);
  useEffect(()=>{if(paging.page!==videoPage)setVideoPage(paging.page);},[paging.page,videoPage]);
  const changePage=(delta:number)=>setVideoPage(p=>groupVideoPage(peers,p+delta,minimized?1:4).page);

  const [ringStatus,setRingStatus]=useState<{ringId:string;total:number;expiresAt:number;responses:Record<string,string>}>();
  const ringRequested=useRef(false),acceptedRef=useRef<Group|undefined>(undefined);
  const [pickContacts,setPickContacts]=useState(false);
  const initialRingTargets=useRef<string[]>(initialTargets||[]);
  const ringQueue=useRef<string[]>([]),ringTimer=useRef<number|undefined>(undefined);
  const [ringsRemaining,setRingsRemaining]=useState(0);
  const clearRingQueue=()=>{if(ringTimer.current!==undefined)clearTimeout(ringTimer.current);ringTimer.current=undefined;ringQueue.current=[];setRingsRemaining(0);};
  const ringTargets=(targets:string[])=>{
    const group=roomRef.current;if(!group||!targets.length)return;
    const allowed=new Set(contacts.map(c=>c.uid));
    ringQueue.current=[...new Set([...ringQueue.current,...targets.filter(uid=>allowed.has(uid)&&uid!==owner)])];setRingsRemaining(ringQueue.current.length);
    if(ringTimer.current!==undefined)return;
    const next=()=>{
      if(dead.current||roomRef.current!==group){clearRingQueue();return;}
      const batch=ringQueue.current.splice(0,GROUP_RING_BATCH_SIZE);
      if(batch.length&&!send({type:'group:ring',roomId:groupRoom(group),targets:batch})){clearRingQueue();setError('Paksap is reconnecting. Try again.');return;}
      setRingsRemaining(ringQueue.current.length);
      // The server enforces a two-second per-caller cooldown. Keep even a
      // single batch on cooldown so repeated clicks do not bypass it.
      ringTimer.current=window.setTimeout(()=>{if(ringQueue.current.length)next();else ringTimer.current=undefined;},2300);
    };
    next();
  };

  const reconnecting=useRef(false);
  const [local,setLocal]=useState<MediaStream|null>(null);
  const [mic,setMic]=useState(true);
  const [camera,setCamera]=useState(false);
  const [facing,setFacing]=useState<CameraFacing>('user');
  const cameraBusyRef=useRef(false);
  const dualRef=useRef<DualCameraSession|null>(null);const [dual,setDual]=useState(false);
  const screenRef=useRef<MediaStream|null>(null),screenAbort=useRef<AbortController|null>(null);
  const [sharing,setSharing]=useState(false),[sharePending,setSharePending]=useState(false);
  const preview=useCameraPreview(local,facing,dual||sharing);
  const [screenNotice,setScreenNotice]=useState('');
  const [copied,setCopied]=useState(false);
  const [shareNotice,setShareNotice]=useState('');
  const [shareFallback,setShareFallback]=useState('');
  const [busy,setBusy]=useState(false);
  const [settingsId,setSettingsId]=useState('');
  const [editName,setEditName]=useState('');
  const [editDescription,setEditDescription]=useState('');
  const [memberPick,setMemberPick]=useState(false);
  const [syncNotice,setSyncNotice]=useState('');
  const activeSettings=groups.find(g=>g.id===settingsId);
  useAppBackLayer(!minimized||status==='idle',80,()=>{
    if(pickContacts){setPickContacts(false);return true;}
    if(memberPick){setMemberPick(false);return true;}
    if(settingsId){setSettingsId('');if(initialSettingsId)onClose();return true;}
    if(selectingGroups){if(!bulkGroupBusy){setSelectingGroups(false);setGroupSelection([]);}return true;}
    if(status!=='idle'){void callWindow.background();return true;}
    onClose();return true;
  });

  const localRef=useRef<MediaStream|null>(null),roomRef=useRef<Group|null>(null);
  const pcs=useRef(new Map<string,PeerConnection>());
  const pending=useRef(new Map<string,RTCIceCandidateInit[]>());
  const dead=useRef(false),generation=useRef(0),timeout=useRef<number|undefined>(undefined);
  const groupConversation='local-groups:'+owner;
  useEffect(()=>{
    let live=true;
    const refresh=()=>void loadSavedGroups(owner).then(rows=>{if(live)setGroups(rows);}).catch(()=>{if(live)setError('Saved groups could not be loaded.');});
    refresh();window.addEventListener('paksap:groups-updated',refresh);
    return()=>{live=false;window.removeEventListener('paksap:groups-updated',refresh);};
  },[groupConversation,owner]);
  const remember=async(group:Group)=>{
    await saveSavedGroup(owner,group);
    if(!dead.current)setGroups(prev=>[group,...prev.filter(g=>g.id!==group.id)]);
  };
  const openSettings=(g:Group)=>{setSettingsId(g.id);setEditName(g.name);setEditDescription(g.description||'');setMemberPick(false);setSyncNotice('');};
  const openedInfo=useRef('');
  useEffect(()=>{if(initialSettingsId&&openedInfo.current!==initialSettingsId){const g=groups.find(g=>g.id===initialSettingsId);if(g){openedInfo.current=initialSettingsId;openSettings(g);}}},[groups,initialSettingsId]);

  const publish=async(group:ManagedGroup,removed:string[]=[]):Promise<boolean>=>{
    setBusy(true);setError('');setSyncNotice('');
    try{
      const pendingRemovals=new Map((group.removedNotices||[]).map(n=>[n.uid,n.revision]));
      if(!group.removed)for(const member of group.members)pendingRemovals.delete(member.uid);
      for(const uid of removed)pendingRemovals.set(uid,group.revision);
      const next={...group,ticket:group.removed?'':await signTicket(group.roomId,owner),removedNotices:[...pendingRemovals].map(([uid,revision])=>({uid,revision}))};
      await remember(next);
      const updates:{uid:string;update:GroupUpdate}[]=next.removed?[]:next.members.filter(m=>m.uid!==owner).map(m=>({uid:m.uid,update:{kind:'snapshot',group:next}}));
      for(const [uid,revision] of pendingRemovals)updates.push({uid,update:{kind:'removed',id:next.id,adminUid:owner,revision}});
      let queued=0;const failed:string[]=[];
      for(const {uid,update} of updates){try{const result=await queueUpdate(uid,update);if(result.ok){queued++;if(update.kind==='removed')pendingRemovals.delete(uid);}else failed.push(uid);}catch{failed.push(uid);}}
      await remember({...next,removedNotices:[...pendingRemovals].map(([uid,revision])=>({uid,revision}))});
      setSyncNotice(failed.length?queued+' updates queued. '+failed.length+' could not be queued; reconnect those contacts and sync again.':updates.length?queued+' updates securely queued for delivery.':'Group saved on this device.');
      return true;
    }catch(e){setError(e instanceof Error?e.message:'Group could not be saved.');return false;}
    finally{setBusy(false);}
  };
  const updateGroup=async(g:ManagedGroup,patch:Partial<ManagedGroup>,removed:string[]=[])=>
    publish({...g,...patch,revision:g.revision+1,...(removed.length?{roomId:newGroupRoomId(owner)}:{})},removed);
  const leaveGroup=async(g:ManagedGroup,confirmed=false)=>{
    if(!confirmed&&!confirm('Leave this group on this device?'))return;
    setBusy(true);try{
      await remember({...g,left:true});
      const result=await queueUpdate(g.adminUid,{kind:'leave',id:g.id,adminUid:g.adminUid,memberUid:owner});
      setSyncNotice(result.ok?'Left group. Your request is queued for the admin.':'Left locally. The admin could not be notified; contact them to remove you.');
      setSettingsId('');
    }catch{setError('Could not leave the group.');}finally{setBusy(false);}
  };
  const deleteManaged=async(g:ManagedGroup,confirmed=false)=>{
    if(!confirmed&&!confirm('Delete this group and queue removal notices for all members?'))return;
    if(await publish({...g,revision:g.revision+1,removed:true,ticket:''},g.members.filter(m=>m.uid!==owner).map(m=>m.uid)))setSettingsId('');
  };
  const removeGroup=async(g:Group,confirmed=false)=>{
    if(isManagedGroup(g)){if(g.adminUid===owner)await deleteManaged(g,confirmed);else await leaveGroup(g,confirmed);return;}
    if(!confirmed&&!confirm('Remove this saved group call link?'))return;
    try{await deleteLocalMessage(groupConversation+':'+g.id);setGroups(prev=>prev.filter(x=>x.id!==g.id));}catch{setError('Could not remove call link.');}
  };
  const bulkRemove=async()=>{
    const chosen=groups.filter(g=>groupSelection.includes(g.id)&&!g.left&&!g.removed);
    if(!chosen.length||!confirm('Remove '+chosen.length+' groups? Admin-owned groups will queue removal notices; other managed groups will be left.'))return;
    setBulkGroupBusy(true);
    try{for(const g of chosen)await removeGroup(g,true);setGroupSelection([]);setSelectingGroups(false);}
    finally{setBulkGroupBusy(false);}
  };
  useEffect(()=>{if(!error)return;const t=window.setTimeout(()=>setError(''),5000);return()=>clearTimeout(t);},[error]);
  const reset=(notify=true)=>{
    clearRingQueue();setVideoPage(0);setPickContacts(false);setMinimized(false);setShowSelf(false);selfPreview.reset();setRingStatus(undefined);ringRequested.current=false;reconnecting.current=false;
    generation.current++;dualRef.current?.close();dualRef.current=null;setDual(false);
    const screen=screenRef.current;screenRef.current=null;stopScreenCapture(screen);screenAbort.current?.abort();screenAbort.current=null;
    if(timeout.current!==undefined)window.clearTimeout(timeout.current);
    if(notify&&roomRef.current)send({type:'group:leave',roomId:groupRoom(roomRef.current)});
    roomRef.current=null;
    for(const {pc} of pcs.current.values()){pc.ontrack=null;pc.onconnectionstatechange=null;pc.close();}
    pcs.current.clear();pending.current.clear();
    localRef.current?.getTracks().forEach(t=>t.stop());localRef.current=null;
    if(!dead.current){setLocal(null);setPeers([]);setFitFrame(true);setRoom(null);setStatus('idle');setCamera(false);setSharing(false);setSharePending(false);setScreenNotice('');setFacing('user');cameraBusyRef.current=false;setMic(true);setBusy(false);}
  };
  useEffect(()=>{
    dead.current=false;
    return()=>{dead.current=true;reset();};
  },[]);
  // Mesh groups share a single bounded camera capture. Each sender adapts
  // separately, without repeatedly changing one shared physical camera.
  useEffect(()=>{
    if(status!=='joined')return;
    const policy=deviceMediaPolicy(),cap=groupMediaTier(policy,Math.max(1,peers.length));
    const bounded={...policy,startTier:cap,maxTier:cap};
    const histories=new Map<RTCPeerConnection,ReturnType<typeof mediaObservation>['history']>();
    const states=new Map<RTCPeerConnection,ReturnType<typeof newMediaAdaptation>>();
    const tracks=new Map<RTCPeerConnection,MediaStreamTrack|null>();
    const manualTargets=new Map<RTCPeerConnection,number|null>();
    let cancelled=false,busy=false;
    const sample=async()=>{
      if(cancelled||busy)return;busy=true;
      try{
        const physical=localRef.current?.getVideoTracks()[0];
        const count=Math.max(1,pcs.current.size),selection=getVideoQualityPreference();
        const captureHeight=resolveManualVideoHeight(selection,cap,{},null,count,policy);
        if(physical&&!dualRef.current&&!screenRef.current&&count>1&&captureHeight!==0)await adaptCapture(physical,cap,captureHeight);
        for(const {pc,video} of pcs.current.values()){
          if(cancelled)break;
          if(pc.connectionState==='closed'||pc.connectionState==='failed')continue;
          try{
            const prior=states.get(pc)||newMediaAdaptation(bounded);
            const reports=await pc.getStats();
            if(cancelled)break;
            const {observation,history}=mediaObservation(reports.values(),histories.get(pc));
            histories.set(pc,history);
            const next=advanceMediaAdaptation(prior,observation,bounded,null,Date.now(),{goodSamples:3,upshiftMs:4000});
            const manualHeight=screenRef.current?null:resolveManualVideoHeight(selection,next.tier,observation,null,count,policy);
            if(!states.has(pc)||needsMediaUpdate(pc,prior,next)||tracks.get(pc)!==(video?.track||null)||manualTargets.get(pc)!==manualHeight){
              await applyMediaTier(pc,next.tier,{screenSharing:!!screenRef.current,capture:count===1&&!dualRef.current,mode:next.mode,manualHeight});
              manualTargets.set(pc,manualHeight);
              tracks.set(pc,video?.track||null);
            }
            states.set(pc,next);
          }catch{/* Preserve the browser's native congestion controller. */}
        }
      }finally{busy=false;}
    };
    void sample();const timer=window.setInterval(()=>void sample(),peers.length<=4?1500:4000);
    window.addEventListener(VIDEO_QUALITY_EVENT,sample);
    return()=>{cancelled=true;window.clearInterval(timer);window.removeEventListener(VIDEO_QUALITY_EVENT,sample);};
  },[status,peers.length,camera,dual,sharing,local]);
  const updatePeer=(uid:string,patch:Partial<ConnectedPeer>)=>setPeers(prev=>prev.map(p=>p.uid===uid?{...p,...patch}:p));
  const signal=(uid:string,packet:GroupSignal)=>{const group=roomRef.current;if(group&&!send({type:'group:signal',roomId:groupRoom(group),targetUid:uid,signal:packet}))throw new Error('Connection to Paksap was lost.');};
  const addPeer=async(peer:GroupPeer,offer:boolean)=>{
    if(!roomRef.current||!localRef.current||peer.uid===owner)return;
    const scope=roomRef.current,epoch=generation.current;
    if(pcs.current.has(peer.uid))return;
    const pc=new RTCPeerConnection({iceServers:iceServers()});
    const remote=new MediaStream();
    // Establish both media slots once. A camera can be enabled without offer glare.
    for(const track of localRef.current.getAudioTracks())pc.addTrack(track,localRef.current);
    // The offerer creates the video slot. The answerer adopts the negotiated
    // transceiver after applying the offer, avoiding an unassociated sender.
    const video=offer?pc.addTransceiver('video',{direction:'sendrecv'}).sender:null;
    const cameraTrack=screenRef.current?.getVideoTracks()[0]||dualRef.current?.track||localRef.current.getVideoTracks()[0];
    if(cameraTrack&&video)await video.replaceTrack(cameraTrack);
    if(roomRef.current!==scope||generation.current!==epoch||dead.current||reconnecting.current){pc.close();return;}
    const state:PeerConnection={pc,video,remote,queued:pending.current.get(peer.uid)||[]};
    pending.current.delete(peer.uid);pcs.current.set(peer.uid,state);
    const current=()=>!dead.current&&!reconnecting.current&&generation.current===epoch&&pcs.current.get(peer.uid)===state;
    if(offer)state.retry=groupIceRecovery(pc,current,packet=>signal(peer.uid,packet));
    // A peer might arrive while a camera mode change awaits replaceTrack.
    // Register the sender before checking the currently selected feed.
    const latest=screenRef.current?.getVideoTracks()[0]||dualRef.current?.track||localRef.current?.getVideoTracks()[0];
    if(video&&latest&&video.track!==latest)await video.replaceTrack(latest);
    if(!current())return;
    setPeers(prev=>prev.some(p=>p.uid===peer.uid)?prev:[...prev,{...peer,stream:null,status:'Connecting'}]);
    pc.ontrack=event=>{
      if(!remote.getTracks().some(t=>t.id===event.track.id))remote.addTrack(event.track);
      updatePeer(peer.uid,{stream:new MediaStream(remote.getTracks())});
    };
    pc.onconnectionstatechange=()=>{
      const connection=pc.connectionState;
      updatePeer(peer.uid,{status:connection==='connected'?'Connected':connection==='failed'||connection==='disconnected'?'Reconnecting':'Connecting'});
      if(connection==='failed')void state.retry?.();
    };
    pc.onicecandidate=event=>{if(event.candidate&&pcs.current.get(peer.uid)?.pc===pc){try{signal(peer.uid,{kind:'ice',candidate:event.candidate.toJSON()});}catch{setError('Connection to Paksap was lost.');}}};
    if(offer){const sdp=await pc.createOffer();if(!current())return;await pc.setLocalDescription(sdp);if(!current())return;signal(peer.uid,{kind:'offer',sdp:{type:'offer',sdp:pc.localDescription?.sdp||sdp.sdp}});}
  };
  useEffect(()=>{
    if(status!=='joined')return;
    const wake=()=>{
      if(!navigator.onLine||dead.current||reconnecting.current)return;
      for(const peer of pcs.current.values())void peer.retry?.();
    };
    const timer=window.setInterval(wake,6000);
    window.addEventListener('online',wake);
    window.addEventListener('pageshow',wake);
    document.addEventListener('resume',wake);
    document.addEventListener('visibilitychange',wake);
    return ()=>{
      window.clearInterval(timer);
      window.removeEventListener('online',wake);
      window.removeEventListener('pageshow',wake);
      document.removeEventListener('resume',wake);
      document.removeEventListener('visibilitychange',wake);
    };
  },[status]);
  useEffect(()=>{
    let chain=Promise.resolve();
    return subscribe(message=>{
      chain=chain.then(async()=>{
        if(dead.current)return;
        if(message.type==='group:disconnected'){
          if(roomRef.current&&localRef.current){clearRingQueue();reconnecting.current=true;setStatus('joining');setError('Connection interrupted. Reconnecting…');ringRequested.current=false;setRingStatus(undefined);
            for(const {pc} of pcs.current.values()){pc.ontrack=null;pc.onconnectionstatechange=null;pc.close();}pcs.current.clear();pending.current.clear();setPeers([]);
            if(timeout.current!==undefined)clearTimeout(timeout.current);
            timeout.current=window.setTimeout(()=>{if(reconnecting.current){reset(false);setError('Connection could not be restored. Join the group again.');}},45000);
          }return;
        }
        if(message.type==='group:reconnected'){
          const group=roomRef.current;if(reconnecting.current&&group){
            if(refreshIceServers)await refreshIceServers();
            if(roomRef.current===group&&reconnecting.current)send({type:'group:join',roomId:groupRoom(group),...(isManagedGroup(group)?{ticket:group.ticket}:{})});
          }return;
        }
        if(message.type==='group:error'){if(roomRef.current){reset();setError(String(message.reason||'Group call could not connect.'));}return;}
        if(!roomRef.current||message.roomId!==groupRoom(roomRef.current))return;
        if(message.type==='group:joined'){
          if(timeout.current!==undefined)window.clearTimeout(timeout.current);
          setStatus('joined');reconnecting.current=false;setError('');
          const group=roomRef.current;
          if(initialRingTargets.current.length){const targets=initialRingTargets.current;initialRingTargets.current=[];ringTargets(targets);}
          else if(ringRequested.current&&isManagedGroup(group)){
            ringRequested.current=false;ringTargets(group.members.filter(m=>m.uid!==owner).map(m=>m.uid));
          }
          if(Array.isArray(message.peers))for(const peer of message.peers as GroupPeer[])await addPeer(peer,true);
        }else if(message.type==='group:ring-failed'){setError('Contacts could not be rung. They may already be invited, unavailable, or you may need to wait a moment.');
        }else if(message.type==='group:ring-started'){
          setRingStatus({ringId:String(message.ringId),total:Number(message.targets),expiresAt:Number(message.expiresAt),responses:{}});
        }else if(message.type==='group:ring-status'){
          setRingStatus(old=>old&&old.ringId===message.ringId?{...old,responses:{...old.responses,[String(message.uid)]:String(message.response)}}:old);
        }else if(message.type==='group:peer'){
          const peer=message.peer as GroupPeer;
          if(peer?.uid)await addPeer(peer,false);
        }else if(message.type==='group:left'){
          const uid=String(message.uid);pcs.current.get(uid)?.pc.close();pcs.current.delete(uid);pending.current.delete(uid);
          setPeers(prev=>prev.filter(p=>p.uid!==uid));
        }else if(message.type==='group:signal'&&validGroupSignal(message.signal)){
          const uid=String(message.fromUid),packet=message.signal,state=pcs.current.get(uid);
          if(!state){
            if(packet.kind==='ice'&&pending.current.size<256){
              const queue=pending.current.get(uid)||[];if(queue.length<64)queue.push(packet.candidate);pending.current.set(uid,queue);
            }
            return;
          }
          if(packet.kind==='ice'){
            if(state.pc.remoteDescription)await state.pc.addIceCandidate(packet.candidate).catch(()=>{});
            else if(state.queued.length<64)state.queued.push(packet.candidate);
          }else{
            const current=()=>!dead.current&&pcs.current.get(uid)===state;
            await state.pc.setRemoteDescription(packet.sdp);
            if(!current())return;
            for(const candidate of state.queued.splice(0))await state.pc.addIceCandidate(candidate).catch(()=>{});
            if(!current())return;
            if(packet.kind==='offer'){
              const transceiver=state.pc.getTransceivers().find(t=>t.receiver.track.kind==='video');
              if(transceiver){transceiver.direction='sendrecv';state.video=transceiver.sender;const cameraTrack=screenRef.current?.getVideoTracks()[0]||dualRef.current?.track||localRef.current?.getVideoTracks()[0];if(cameraTrack)await state.video.replaceTrack(cameraTrack);}
              const answer=await state.pc.createAnswer();await state.pc.setLocalDescription(answer);
              if(!current())return;
              signal(uid,{kind:'answer',sdp:{type:'answer',sdp:state.pc.localDescription?.sdp||answer.sdp}});
            }
          }
        }
      }).catch(()=>{if(!dead.current)setError('A participant could not connect. They can leave and rejoin.');});
    });
  },[subscribe,owner]);
  const join=async(group:Group,ring=false)=>{
    if(roomRef.current||busy)return;
    const current=++generation.current;ringRequested.current=ring;
    setBusy(true);setError('');setCopied(false);
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
      if(dead.current||generation.current!==current){stream.getTracks().forEach(t=>t.stop());return;}
      // Give reset() ownership before the next await, including failed
      // refreshes and a user closing the panel while credentials are pending.
      localRef.current=stream;
      // Refresh short-lived relay credentials at every join, not only at sign-in.
      if(refreshIceServers)await refreshIceServers();
      if(dead.current||generation.current!==current){stream.getTracks().forEach(t=>t.stop());return;}
      setLocal(stream);roomRef.current=group;setRoom(group);setStatus('joining');
      if(!send({type:'group:join',roomId:groupRoom(group),...(isManagedGroup(group)?{ticket:group.ticket}:{})}))throw new Error('Paksap is still connecting. Try again in a moment.');
      timeout.current=window.setTimeout(()=>{if(roomRef.current?.id===group.id){reset();setError('Group join timed out. Rejoin to try again.');}},12000);
      if(!isManagedGroup(group)&&!group.roomId)void remember(group).catch(()=>setError('Group joined, but it could not be saved on this device.'));
    }catch(e){if(generation.current===current){reset();setError(e instanceof Error?e.message:'Allow microphone access to join the group.');}}
    finally{if(generation.current===current)setBusy(false);}
  };
  useEffect(()=>{if(acceptedGroup&&acceptedRef.current!==acceptedGroup){acceptedRef.current=acceptedGroup;initialRingTargets.current=initialTargets||[];void join(acceptedGroup);}},[acceptedGroup]);
  useEffect(()=>{if(!ringStatus)return;const t=window.setTimeout(()=>setRingStatus(undefined),Math.max(0,ringStatus.expiresAt-Date.now()));return()=>clearTimeout(t);},[ringStatus?.expiresAt]);
  const create=async()=>{
    if(!name.trim()||busy)return;
    const group:ManagedGroup={id:'grp_'+crypto.randomUUID().replaceAll('-',''),name:name.trim().slice(0,64),description:'',adminUid:owner,members:[{uid:owner,name:ownerName.slice(0,64)}],revision:1,roomId:newGroupRoomId(owner),ticket:''};
    if(await publish(group)){setName('');openSettings(group);}
  };
  const joinInvite=()=>{const id=parseGroupInvite(invite);if(!id){setError('Enter a valid PAKSAP group invite link or code.');return;}const saved=groups.find(g=>g.id===id);if(saved?.removed||saved?.left){setError('You no longer belong to this group. Ask the admin for an invitation.');return;}void join(saved||{id,name:'Joined call link'});};
  const copy=async(group:Group)=>{
    const url=new URL('/',publicOrigin(window.location.origin));url.hash='group='+group.id;
    setShareFallback('');setShareNotice('');
    try{await copyChatText(url.toString());setCopied(true);setShareNotice('Invite copied. Paste it into any app.');}
    catch{setShareFallback(url.toString());setShareNotice('Copy the link below manually.');}
  };
  const rename=async(group:Group)=>{
    if(isManagedGroup(group)){openSettings(group);return;}
    const value=window.prompt('Rename this saved call link on your device',group.name)?.trim();
    if(!value)return;
    try{const updated={...group,name:value.slice(0,64)};await remember(updated);if(roomRef.current?.id===group.id){roomRef.current=updated;setRoom(updated);}}
    catch{setError('Could not rename group.');}
  };
  const share=async(group:Group)=>{
    const url=new URL('/',publicOrigin(location.origin));url.hash='group='+group.id;
    setShareFallback('');setShareNotice('');
    const result=await shareText({title:'Join PAKSAP group call',url:url.toString()});
    if(result==='copied'){setCopied(true);setShareNotice('Invite copied. Paste it into any app.');}
    else if(result==='shared')setShareNotice('Invite shared.');
    else if(result==='opened')setShareNotice('Choose an app to share the invite.');
    else if(result==='unavailable'){setShareFallback(url.toString());setShareNotice('Copy the link below manually.');}
  };
  const cameraSenders=()=>[...pcs.current.values()].map(p=>p.video).filter((sender):sender is RTCRtpSender=>!!sender);
  const stopDual=async(off=false,notice='')=>{
    const session=dualRef.current,stream=localRef.current,room=roomRef.current,epoch=generation.current;
    if(!session||!stream||!room||cameraBusyRef.current)return;
    cameraBusyRef.current=true;setBusy(true);
    const current=()=>generation.current===epoch&&!!roomRef.current&&groupRoom(roomRef.current)===groupRoom(room)&&localRef.current===stream;
    const primary=!off&&session.primary.readyState==='live'?session.primary:null;
    let restored=primary;
    session.track.enabled=false;session.secondary.stop();
    try{await replaceCameraFeed(cameraSenders,primary,session.track,current);}
    catch{if(current())await Promise.allSettled(cameraSenders().map(sender=>sender.replaceTrack(null)));restored=null;notice='Camera could not be restored. Audio remains connected.';}
    finally{
      session.close();
      if(current()){
        dualRef.current=null;setDual(false);
        if(!restored){for(const track of stream.getVideoTracks()){stream.removeTrack(track);track.stop();}}
        setLocal(new MediaStream(stream.getTracks()));setCamera(!!restored);if(notice)setError(notice);
        cameraBusyRef.current=false;setBusy(false);
      }
    }
  };
  const toggleDual=async()=>{
    if(dualRef.current){await stopDual();return;}
    const stream=localRef.current,room=roomRef.current,epoch=generation.current,primary=stream?.getVideoTracks().find(t=>t.readyState==='live');
    if(!stream||!room||!primary||!camera||cameraBusyRef.current||busy||screenRef.current||screenAbort.current||status!=='joined')return;
    cameraBusyRef.current=true;setBusy(true);setError('');
    const current=()=>generation.current===epoch&&!!roomRef.current&&groupRoom(roomRef.current)===groupRoom(room)&&localRef.current===stream;
    let session:DualCameraSession|undefined;
    try{
      session=await openDualCamera(primary,cameraFacingOf(primary)||facing,current,()=>{if(dualRef.current===session)void stopDual(false,'One camera became unavailable. Returned to the original camera.');});
      if(!current()){session.close();return;}
      await replaceCameraFeed(cameraSenders,session.track,primary,current);
      if(!current()){session.close();return;}
      dualRef.current=session;setDual(true);setLocal(new MediaStream([session.track,...stream.getAudioTracks()]));
    }catch{
      session?.close();if(current()){if(primary.readyState!=='live'){stream.removeTrack(primary);setCamera(false);setLocal(new MediaStream(stream.getTracks()));}setError('Both cameras are not available together on this device. Your group call remains connected.');}
    }finally{if(current()){cameraBusyRef.current=false;setBusy(false);}}
  };
  const toggleCamera=async()=>{
    if(dualRef.current){await stopDual(true);return;}
    if(!localRef.current||!roomRef.current||busy||cameraBusyRef.current||screenRef.current||screenAbort.current)return;
    const current=generation.current;cameraBusyRef.current=true;setBusy(true);setError('');
    try{
      if(camera){for(const p of pcs.current.values())await p.video?.replaceTrack(null);for(const t of localRef.current.getVideoTracks()){localRef.current.removeTrack(t);t.stop();}setCamera(false);}
      else{
        const stream=await navigator.mediaDevices.getUserMedia({video:tierConstraints(groupMediaTier(deviceMediaPolicy(),pcs.current.size),facing),audio:false});
        if(current!==generation.current||!localRef.current){stream.getTracks().forEach(t=>t.stop());return;}
        const track=stream.getVideoTracks()[0];localRef.current.addTrack(track);setFacing(cameraFacingOf(track)||facing);
        for(const p of pcs.current.values()){if(!p.video)continue;await p.video.replaceTrack(track);await applyMediaTier(p.pc,groupMediaTier(deviceMediaPolicy(),pcs.current.size),{capture:false});}
        setCamera(true);
      }
      if(localRef.current)setLocal(new MediaStream(localRef.current.getTracks()));
    }catch(e){setError(e instanceof Error?e.message:'Camera could not be enabled.');}
    finally{if(current===generation.current){cameraBusyRef.current=false;setBusy(false);}}
  };
  const switchCamera=async()=>{
    const stream=localRef.current,room=roomRef.current,epoch=generation.current;
    if(!stream||!room||!camera||dualRef.current||cameraBusyRef.current||busy||screenRef.current||screenAbort.current||status!=='joined')return;
    const previous=cameraFacingOf(stream.getVideoTracks()[0])||facing;
    cameraBusyRef.current=true;setBusy(true);setError('');
    const current=()=>generation.current===epoch&&localRef.current===stream&&roomRef.current?.id===room.id;
    try{
      const result=await changeCamera({stream,senders:()=>[...pcs.current.values()].map(p=>p.video).filter((sender):sender is RTCRtpSender=>!!sender),currentFacing:previous,targetFacing:oppositeFacing(previous),quality:tierConstraints(groupMediaTier(deviceMediaPolicy(),pcs.current.size),null),isCurrent:current});
      if(!current()||result.cancelled)return;
      setLocal(new MediaStream(stream.getTracks()));setFacing(result.facing);setCamera(Boolean(result.track));if(result.notice)setError(result.notice);
    }finally{if(current()){cameraBusyRef.current=false;setBusy(false);}}
  };
  const toggleScreenShare=async()=>{
    const room=roomRef.current,localStream=localRef.current,epoch=generation.current;
    if(!room||!localStream||status!=='joined'||cameraBusyRef.current||sharePending||busy)return;
    if(dualRef.current){setScreenNotice('Turn off Both cameras before sharing your screen.');return;}
    const current=()=>generation.current===epoch&&roomRef.current?.id===room.id&&localRef.current===localStream;
    const cameraTrack=()=>localStream.getVideoTracks().find(t=>t.readyState==='live')||null;
    const replace=async(track:MediaStreamTrack|null)=>{
      if(!current())throw new Error('The group call ended.');
      const results=await Promise.allSettled([...pcs.current.values()].map(p=>p.video).filter((v):v is RTCRtpSender=>!!v).map(sender=>sender.replaceTrack(track)));
      if(results.some(r=>r.status==='rejected'))throw new Error('Unable to send the screen to every participant.');
    };
    const stop=async()=>{
      if(!screenRef.current||!current())return;
      const stream=screenRef.current;screenRef.current=null;cameraBusyRef.current=true;
      stopScreenCapture(stream);
      try{await replace(cameraTrack());}catch{if(current())setScreenNotice('Sharing stopped. A participant may need to reconnect to restore video.');}
      finally{if(current()){screenAbort.current?.abort();screenAbort.current=null;setSharing(false);setLocal(new MediaStream(localStream.getTracks()));cameraBusyRef.current=false;setSharePending(false);}}
    };
    if(screenRef.current){await stop();return;}
    if(screenCaptureKind()==='unavailable'){setScreenNotice(screenCaptureHelp());return;}
    const abort=new AbortController();screenAbort.current=abort;cameraBusyRef.current=true;setSharePending(true);setScreenNotice('');
    let stream:MediaStream|null=null;
    try{
      stream=await requestScreenCapture(abort.signal);const track=stream.getVideoTracks()[0];
      if(!current()||abort.signal.aborted||!track||track.readyState!=='live'){stopScreenCapture(stream);return;}
      track.contentHint='detail';
      // Publish the active track locally before awaiting peers that may join.
      screenRef.current=stream;
      try{await replace(track);}catch(error){screenRef.current=null;await replace(cameraTrack()).catch(()=>{});throw error;}
      if(!current()){stopScreenCapture(stream);return;}
      setLocal(new MediaStream([track,...localStream.getAudioTracks()]));setSharing(true);
      track.onended=()=>void stop();if(track.readyState!=='live')await stop();
    }catch(error){stopScreenCapture(stream);if(current()&&!abort.signal.aborted&&!(error instanceof DOMException&&error.name==='AbortError'))setScreenNotice(error instanceof Error?error.message:'Screen sharing failed.');}
    finally{if(current()){cameraBusyRef.current=false;setSharePending(false);if(!screenRef.current){abort.abort();screenAbort.current=null;}}}
  };
  useEffect(()=>{onCallActiveChange?.(status!=='idle');return()=>onCallActiveChange?.(false);},[status,onCallActiveChange]);
  const hasPeerVideo=peers.some(p=>p.stream?.getVideoTracks().some(t=>t.readyState==='live'));
  const nativeGroupId=status!=='idle'&&room&&local?'group_'+room.id:'';
  const getRemoteVideo=()=>Array.from(groupStage.current?.querySelectorAll<HTMLVideoElement>('.paksap-group-remote video')??[]).find(el=>el.videoWidth>0&&el.readyState>=2)??null;
  const callWindow=useCallWindow({
    id:status!=='idle'&&room?'group_'+room.id:'',group:true,
    video:status==='joined'&&(camera||sharing||hasPeerVideo),getVideo:getRemoteVideo,
    minimize:()=>{setShowSelf(false);setMinimized(true);},end:()=>reset(),
  });
  useEffect(()=>{if(!nativeGroupId)return;return()=>stopOngoingCall(nativeGroupId);},[nativeGroupId]);
  useEffect(()=>{
    if(!nativeGroupId)return;
    const keep=()=>{if(document.visibilityState==='visible')startOngoingCall(nativeGroupId,status==='joined'&&(camera||sharing||hasPeerVideo),!!localRef.current?.getVideoTracks().length,!!localRef.current?.getAudioTracks().length);};
    keep();window.addEventListener('focus',keep);document.addEventListener('visibilitychange',keep);
    const end=()=>reset();const chat=()=>{setShowSelf(false);setMinimized(true);};
    window.addEventListener('paksap:call-end',end);window.addEventListener('paksap:call-chat',chat);
    return()=>{window.removeEventListener('focus',keep);document.removeEventListener('visibilitychange',keep);window.removeEventListener('paksap:call-end',end);window.removeEventListener('paksap:call-chat',chat);};
  },[nativeGroupId,camera,sharing,status,hasPeerVideo]);
  useEffect(()=>{if(status!=='joined')return;return registerAutomaticVideo(getRemoteVideo);},[status,nativeGroupId]);
  return <div role="dialog" aria-modal={!minimized} aria-label="Group calls" data-group-call-active={status!=='idle'} data-group-live={status==='joined'&&!minimized} data-fit={fitFrame?'contain':'cover'} className={minimized?"fixed right-2 top-24 z-50 w-52 max-w-[calc(100vw-16px)] shadow-xl":status==='joined'?"fixed inset-0 z-[80] bg-[#101F25] flex items-stretch justify-center":"fixed inset-0 z-[80] bg-black/70 flex items-stretch sm:items-center justify-center sm:p-5"}>
    <div className={`bg-[#101F25] border border-[#36515A] w-full flex flex-col min-h-0 max-h-full text-[#E9EDEF] shadow-2xl ${!minimized&&status==='joined'?'h-full':'max-w-3xl sm:rounded-2xl'}`}>
      <header className={minimized?'p-1 flex items-center gap-1':'px-3 py-3 border-b border-[#36515A] flex items-center gap-2'}>
        {!minimized&&<Users className="text-[var(--ps-accent)] shrink-0"/>}<div className="flex-1 min-w-0"><h2 className="font-semibold truncate">{room?.name||(initialSettingsId?'Group information':'Group calls')}</h2><p className="text-xs text-[#AEBAC1]">{status==='joined'?`${peers.length+1} participants`: 'Local groups · voice and video'}</p></div>
        {status==='joined'&&!minimized&&<button type="button" aria-label="Add participants" title="Add participants" className="min-h-10 rounded-lg px-2 flex items-center gap-1 bg-[var(--ps-control)]" onClick={()=>setPickContacts(true)}><Plus size={20}/><span className="text-xs">Add</span></button>}
        {status==='joined'&&!minimized&&hasPeerVideo&&<button type="button" className="min-h-10 min-w-10 rounded-lg" aria-label={fitFrame?'Fill screen':'Show full frame'} title={fitFrame?'Fill screen':'Show full frame'} onClick={()=>setFitFrame(v=>!v)}>{fitFrame?<Maximize2 size={20}/>:<Minimize2 size={20}/>}</button>}
        {status==='joined'&&!minimized&&<button type="button" aria-label={showSelf?'Hide your camera preview':'Show your camera preview'} aria-pressed={showSelf} className="min-h-10 min-w-10 rounded-lg" onClick={()=>setShowSelf(v=>!v)}><Video size={20}/></button>}
        {status!=='idle'&&<>{callWindow.floatButton}{callWindow.closeButton}</>}
        {(minimized||status==='idle')&&<button type="button" aria-label={minimized?'Expand group call':status!=='idle'?'Back to workspace':'Close group calls'} onClick={()=>{if(status==='idle')onClose();else{setShowSelf(false);setMinimized(v=>!v);}}} className="p-2 rounded-lg hover:bg-[#253C43]">{minimized?<Video/>:<X/>}</button>}
      </header>
      {status==='joined'&&peers.map(p=><GroupPeerAudio key={p.uid} stream={p.stream}/>)}
      {callWindow.dialog}
      {memberPick&&activeSettings&&isManagedGroup(activeSettings)&&activeSettings.adminUid===owner&&<CallContactPicker memberAdd contacts={contacts} exclude={activeSettings.members.map(m=>m.uid)} onClose={()=>setMemberPick(false)} onInvite={uids=>{const additions=contacts.filter(c=>uids.includes(c.uid)&&!activeSettings.members.some(m=>m.uid===c.uid));if(activeSettings.members.length+additions.length>MAX_GROUP_MEMBERS){setError('This exceeds the current secure membership storage capacity.');setMemberPick(false);return;}setMemberPick(false);void updateGroup(activeSettings,{members:[...activeSettings.members,...additions]});}}/>}
      {pickContacts&&!minimized&&status==='joined'&&<CallContactPicker contacts={contacts} exclude={[owner,...peers.map(p=>p.uid)]} onClose={()=>setPickContacts(false)} onInvite={uids=>{setPickContacts(false);ringTargets(uids);}}/>}
      {callWindow.notice&&<p role="status" className="ps-mini-status">{callWindow.notice}</p>}
      <div className={minimized?"paksap-group-content max-h-28 overflow-auto p-2 space-y-2":"paksap-group-content flex-1 min-h-0 overflow-auto p-4 space-y-4"}>
        {shareNotice&&<div role="status" className="rounded-lg bg-[#253C43] p-3 text-sm break-words">{shareNotice}{shareFallback&&<input aria-label="Group invite link" readOnly value={shareFallback} onFocus={e=>e.target.select()} className="mt-2 w-full min-w-0 rounded-md bg-[#202C33] p-2 text-sm"/>}</div>}
        {error&&<div role="alert" className="rounded-lg border border-red-400/40 bg-[#3A2024] px-3 py-2 text-sm text-red-200 flex items-center gap-2"><span className="flex-1">{error}</span><button type="button" aria-label="Dismiss group alert" onClick={()=>setError('')}><X size={18}/></button></div>}
        {room?<><div className="flex items-center gap-2 flex-wrap">{isManagedGroup(room)?<span className="text-sm text-[#AEBAC1]">{room.members.length} group members · {room.adminUid===owner?'You are the admin':'Member'}</span>:<><button className="rounded-lg bg-[#253C43] px-3 py-2 text-sm inline-flex gap-2 items-center" onClick={()=>void copy(room)}><Copy size={16}/>{copied?'Invite copied':'Copy invite link'}</button><button className="rounded-lg bg-[#253C43] px-3 py-2 text-sm inline-flex gap-2 items-center" onClick={()=>void share(room)}><Share2 size={16}/> Share</button><button className="rounded-lg bg-[#253C43] px-3 py-2 text-sm inline-flex gap-2 items-center" onClick={()=>void rename(room)}><Pencil size={16}/> Rename</button></>}</div>
        {status==='joining'?<p className="text-sm text-[#AEBAC1]">Joining group…</p>:<div ref={groupStage} className="paksap-group-stage grid grid-cols-1 min-[440px]:grid-cols-2 md:grid-cols-3 gap-3" data-count={Math.max(1,paging.visible.length)} role="group" aria-label="Group participant videos"
          onTouchStart={e=>{const t=e.touches[0];if(e.touches.length===1&&t){swipeStart.current={x:t.clientX,y:t.clientY};swipeHandled.current=false;}}}
          onTouchEnd={e=>{const from=swipeStart.current,t=e.changedTouches[0];swipeStart.current=null;if(!from||!t)return;const dx=t.clientX-from.x,dy=t.clientY-from.y;if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.5){swipeHandled.current=true;changePage(dx<0?1:-1);window.setTimeout(()=>{swipeHandled.current=false;},400);}}}
          onTouchCancel={()=>{swipeStart.current=null;}} >
          {peers.length?paging.visible.map(p=><div key={p.uid} className="paksap-group-remote min-w-0 min-h-0" role="button" tabIndex={0} aria-label={minimized?'Return to group call':showSelf?'Hide your camera preview':'Show your camera preview'} onClick={()=>{if(swipeHandled.current)return;if(minimized){setMinimized(false);setShowSelf(false);}else setShowSelf(v=>!v);}} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();if(minimized){setMinimized(false);setShowSelf(false);}else setShowSelf(v=>!v);}}}><MediaTile stream={p.stream} name={p.name} status={p.status}/></div>):<button type="button" className="text-white grid place-items-center" onClick={()=>setShowSelf(v=>!v)}>Waiting for other participants</button>}
          <div ref={selfPreview.ref} hidden={!showSelf||minimized} tabIndex={showSelf&&!minimized?0:-1} className="paksap-group-self" aria-label="Your camera preview; drag or use arrow keys to move" style={selfPreview.position?{left:selfPreview.position.left,top:selfPreview.position.top,right:'auto',bottom:'auto'}:undefined} {...selfPreview.handlers}><MediaTile stream={showSelf&&!minimized?local:null} name={dual?'You · both cameras':'You'} status={mic?'Mic on':'Muted'} local previewClass={preview.className}/></div>
        </div>}
        {status==='joined'&&paging.pages>1&&!minimized&&<nav className="ps-group-page-nav" aria-label="Participant pages"><button type="button" disabled={paging.page===0} onClick={()=>changePage(-1)} aria-label="Previous participants">‹</button><span aria-live="polite">Page {paging.page+1} / {paging.pages} · Swipe</span><button type="button" disabled={paging.page+1>=paging.pages} onClick={()=>changePage(1)} aria-label="Next participants">›</button></nav>}
        {ringsRemaining>0&&<p role="status">Inviting {ringsRemaining} more contacts in batches…</p>}
        {ringStatus&&<div role="status" className="rounded-xl p-3 bg-[var(--ps-control)] text-sm">Latest batch: invited {ringStatus.total} {ringStatus.total===1?'member':'members'} · {Object.values(ringStatus.responses).filter(v=>v==='ringing').length} ringing · {Object.values(ringStatus.responses).filter(v=>v==='accepted').length} accepted · {Object.values(ringStatus.responses).filter(v=>v==='declined'||v==='busy').length} declined or busy</div>}
        {status==='joined'&&!peers.length&&<p className="text-sm text-[#AEBAC1]">Other members can join when their app is open and they are signed in.</p>}</>:<>
          {syncNotice&&<p role="status" className="rounded-lg bg-[#253C43] p-3 text-sm break-words">{syncNotice}</p>}
          {activeSettings&&isManagedGroup(activeSettings)&&!activeSettings.removed&&!activeSettings.left&&<section aria-label="Group settings" className="rounded-xl bg-[#1D3038] border border-[#38525B] p-3 sm:p-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2"><h3 className="font-semibold truncate">Group settings</h3><button type="button" aria-label="Close group settings" onClick={()=>{setSettingsId('');if(initialSettingsId)onClose();}} className="p-2"><X size={19}/></button></div>
            <p className="text-xs text-[#AEBAC1]">Created by {activeSettings.members.find(m=>m.uid===activeSettings.adminUid)?.name||'Admin'} · {activeSettings.members.length} members</p>
            {activeSettings.adminUid===owner?<><label className="block text-xs">Group name<input aria-label="Group name" maxLength={64} value={editName} onChange={e=>setEditName(e.target.value)} className="w-full mt-1 bg-[#101F25] border border-[#38525B] p-2.5 rounded-lg text-base"/></label><label className="block text-xs">Description<textarea aria-label="Group description" value={editDescription} maxLength={256} rows={2} onChange={e=>setEditDescription(e.target.value)} className="w-full mt-1 bg-[#101F25] border border-[#38525B] p-2.5 rounded-lg text-base resize-y"/></label><button disabled={busy||!editName.trim()} onClick={()=>void updateGroup(activeSettings,{name:editName.trim(),description:editDescription.trim()})} className="px-3 py-2 rounded-lg bg-[var(--ps-primary)] text-[var(--ps-on-primary)] font-semibold text-sm">Save group settings</button></>:<><p className="font-semibold break-words">{activeSettings.name}</p>{activeSettings.description&&<p className="text-sm break-words">{activeSettings.description}</p>}</>}
            <h4 className="font-medium text-sm">Members</h4><ul className="space-y-1">{activeSettings.members.map(m=><li key={m.uid} className="flex flex-wrap gap-2 items-center border-b border-[#38525B] py-2"><span className="flex-1 min-w-0 text-sm break-words">{m.name}{m.uid===owner?' (you)':''}</span>{m.uid===activeSettings.adminUid?<span className="text-xs text-[var(--ps-accent)]">Admin</span>:activeSettings.adminUid===owner?<button disabled={busy} type="button" className="text-xs text-red-200 px-2 py-2" onClick={()=>void updateGroup(activeSettings,{members:activeSettings.members.filter(x=>x.uid!==m.uid),leaveRequests:activeSettings.leaveRequests?.filter(x=>x!==m.uid)},[m.uid])}>{activeSettings.leaveRequests?.includes(m.uid)?'Approve leave':'Remove'}</button>:<span className="text-xs text-[#AEBAC1]">Member</span>}</li>)}</ul>
            {activeSettings.adminUid===owner?<><button type="button" disabled={busy||activeSettings.members.length>=MAX_GROUP_MEMBERS} onClick={()=>setMemberPick(true)} className="px-3 py-2 rounded-lg bg-[var(--ps-primary)] text-[var(--ps-on-primary)] text-sm font-semibold flex items-center gap-1"><Plus size={17}/> Add members</button><div className="flex flex-wrap gap-2"><button disabled={busy} onClick={()=>void publish(activeSettings)} className="px-3 py-2 rounded-lg bg-[#253C43] text-sm">Sync members</button><button disabled={busy} onClick={()=>void deleteManaged(activeSettings)} className="px-3 py-2 rounded-lg text-red-200 text-sm">Delete group</button></div></>:<button disabled={busy} onClick={()=>void leaveGroup(activeSettings)} className="px-3 py-2 rounded-lg bg-[#253C43] text-red-200 text-sm">Leave group</button>}
          </section>}
          {!initialSettingsId&&<>          <div className="rounded-xl bg-[#1D3038] p-4 space-y-3"><label className="text-sm font-medium block" htmlFor="new-group-name">Create a group</label><input id="new-group-name" value={name} maxLength={64} onChange={e=>setName(e.target.value)} placeholder="Group name" className="w-full bg-[#101F25] rounded-lg border border-[#38525B] p-3 text-base outline-none focus:border-[var(--ps-accent-line)]"/><button disabled={!name.trim()||busy} onClick={()=>void create()} className="w-full flex items-center justify-center gap-2 bg-[var(--ps-primary)] text-[var(--ps-on-primary)] rounded-lg py-3 font-semibold disabled:opacity-40"><Plus size={19}/> Create group</button></div>
          <div className="rounded-xl bg-[#1D3038] p-4 space-y-3"><label className="text-sm font-medium block" htmlFor="group-invite">Join a group call</label><input id="group-invite" value={invite} onChange={e=>setInvite(e.target.value)} placeholder="Paste invite link or group code" className="w-full bg-[#101F25] rounded-lg border border-[#38525B] p-3 text-base outline-none focus:border-[var(--ps-accent-line)]"/><button disabled={!invite.trim()||busy} onClick={joinInvite} className="w-full bg-[#253C43] border border-[#38525B] rounded-lg py-3 font-semibold disabled:opacity-40">Join call</button></div>
          {groups.some(g=>!g.removed&&!g.left)&&<section><div className="flex gap-2 items-center flex-wrap mb-2"><h3 className="text-sm font-medium flex-1">Saved groups</h3>{selectingGroups?<><span className="text-xs">{groupSelection.length} selected</span><button type="button" className="p-2 text-xs" onClick={()=>setGroupSelection(groups.filter(g=>!g.removed&&!g.left).every(g=>groupSelection.includes(g.id))?[]:groups.filter(g=>!g.removed&&!g.left).map(g=>g.id))}>Select all</button><button type="button" disabled={bulkGroupBusy||busy||!groupSelection.length} onClick={()=>void bulkRemove()} className="p-2 text-red-200" aria-label="Delete selected groups"><Trash2 size={18}/></button><button type="button" onClick={()=>{setGroupSelection([]);setSelectingGroups(false);}} className="p-2" aria-label="Cancel group selection"><X size={18}/></button></>:<button type="button" onClick={()=>setSelectingGroups(true)} className="px-3 py-2 rounded-lg bg-[#253C43] text-xs">Select groups</button>}</div>{groups.filter(g=>!g.removed&&!g.left).map(g=><div key={g.id} className="flex flex-wrap items-center gap-2 border-b border-[#38525B] py-2">{selectingGroups&&<button type="button" aria-label={'Select '+g.name} aria-pressed={groupSelection.includes(g.id)} onClick={()=>setGroupSelection(prev=>prev.includes(g.id)?prev.filter(id=>id!==g.id):[...prev,g.id])} className="w-8 h-8 shrink-0 border border-[#38525B] rounded-lg grid place-items-center">{groupSelection.includes(g.id)&&<Check size={18}/>}</button>}<div className="flex-1 min-w-0"><p className="truncate text-sm">{g.name}</p><p className="text-xs text-[#AEBAC1]">{isManagedGroup(g)?(g.adminUid===owner?'Admin':'Member')+' · '+g.members.length+' members':'Call link'}</p></div>{isManagedGroup(g)?<><button aria-label={'Settings for '+g.name} onClick={()=>openSettings(g)} className="px-2 py-2 text-sm">Settings</button><button type="button" disabled={busy||bulkGroupBusy} onClick={()=>void removeGroup(g)} aria-label={'Remove group '+g.name} className="p-2 text-red-200"><Trash2 size={17}/></button></>:<><button aria-label={'Copy invite for '+g.name} onClick={()=>void copy(g)} className="p-2"><Copy size={18}/></button><button aria-label={'Share invite for '+g.name} onClick={()=>void share(g)} className="p-2"><Share2 size={18}/></button><button aria-label={'Rename '+g.name} onClick={()=>void rename(g)} className="p-2"><Pencil size={16}/></button><button aria-label={'Remove '+g.name} className="p-2" onClick={()=>void deleteLocalMessage(groupConversation+':'+g.id).then(()=>setGroups(prev=>prev.filter(x=>x.id!==g.id))).catch(()=>setError('Could not remove call link.'))}><X size={17}/></button></>}<button disabled={busy} onClick={()=>void join(g,true)} className="rounded-lg bg-[#253C43] px-3 py-2 text-sm">Call</button></div>)}</section>}
          {groups.filter(g=>isManagedGroup(g)&&g.adminUid===owner&&g.removed&&g.removedNotices?.length).map(g=><div key={g.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-[#253C43] p-3"><p className="flex-1 min-w-0 text-sm break-words">{g.name}: {g.removedNotices?.length} pending removal notices</p><button disabled={busy} onClick={()=>{if(isManagedGroup(g))void publish(g);}} className="p-2 text-sm">Retry notices</button></div>)}
          </>}
          <p className="text-xs leading-relaxed text-[#AEBAC1]">Group calls have no fixed participant count; actual capacity depends on available device and network resources. Calls use device-to-device encrypted media, with a relay when configured. Managed group data and pending updates are encrypted on member devices. Delivery requires both devices to be connected. Very large calls need dedicated conferencing infrastructure.</p>
        </>}
      </div>
      {room&&<>{camera&&!minimized&&<div className="flex justify-center px-2 py-1"><VideoQualitySelect disabled={sharing}/></div>}{screenNotice&&<p role="status" className="px-4 py-2 text-sm text-[var(--ps-muted)]">{screenNotice} {screenCaptureKind()==='unavailable'&&<a href="/downloads.html" className="underline text-[var(--ps-accent)]">Installation options</a>}</p>}<footer className={minimized?"flex flex-wrap justify-center gap-1 border-t border-[#36515A] p-2":"flex flex-wrap items-center justify-center gap-2 sm:gap-3 border-t border-[#36515A] p-4"}><button type="button" onClick={()=>{const next=!mic;localRef.current?.getAudioTracks().forEach(t=>t.enabled=next);setMic(next);}} aria-label={mic?'Mute microphone':'Unmute microphone'} className="rounded-full p-3 bg-[#253C43]">{mic?<Mic/>:<MicOff/>}</button><button type="button" disabled={busy||sharing||sharePending||status!=='joined'} onClick={()=>void toggleCamera()} aria-label={camera?'Turn camera off':'Turn camera on'} className="rounded-full p-3 bg-[#253C43] disabled:opacity-50">{camera?<Video/>:<VideoOff/>}</button><button type="button" disabled={dual||busy||sharing||sharePending||!camera||status!=='joined'} onClick={()=>void switchCamera()} aria-label={facing==='user'?'Switch to back camera':'Switch to front camera'} className="rounded-full px-3 py-3 flex items-center gap-1.5 bg-[var(--ps-control)] text-[var(--ps-accent)] disabled:opacity-40"><SwitchCamera size={21}/><span className="text-xs font-semibold">{facing==='user'?'Back':'Front'}</span></button>{showSelf&&!minimized&&camera&&preview.available&&<button type="button" className="ps-group-mirror" title="Mirror your preview only" aria-label="Mirror my preview" aria-pressed={preview.mirrored} onClick={preview.toggle}><FlipHorizontal2 size={20}/></button>}<button type="button" onClick={()=>void toggleDual()} disabled={busy||sharing||sharePending||!camera||status!=='joined'} aria-label={dual?'Turn off both cameras':'Use both cameras'} aria-pressed={dual} className="paksap-dual-camera rounded-full px-3 py-3 flex items-center gap-1.5 bg-[var(--ps-control)] text-[var(--ps-accent)] disabled:opacity-40"><LayoutGrid size={21}/><span className="text-xs font-semibold">{dual?'Both on':'Both cameras'}</span></button><button type="button" disabled={busy||sharePending||status!=='joined'} onClick={()=>void toggleScreenShare()} aria-label={sharing?'Stop group screen sharing':'Share screen with group'} className="rounded-full px-3 py-3 flex items-center gap-1.5 bg-[var(--ps-control)] text-[var(--ps-accent)] disabled:opacity-40"><MonitorUp size={21}/><span className="text-xs font-semibold">{sharing?'Stop share':sharePending?'Requesting…':'Share screen'}</span></button><button type="button" onClick={()=>reset()} data-paksap-action="end-call" className="rounded-full px-5 py-3 bg-red-600 font-semibold flex gap-2 items-center"><PhoneOff size={20}/> Leave</button></footer></>}
    </div>
  </div>;
}
