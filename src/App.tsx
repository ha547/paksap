import {HiddenContactsPanel} from './components/HiddenContactsPanel';
import {hiddenContactIds} from './services/hiddenContacts';
import {VoiceComposer,type VoiceHandle} from './components/VoiceComposer';
import {VoiceMessage,DeleteVoice} from './components/VoicePlayer';
import {voiceFile} from './services/voiceNote';
import {useBeginSetup} from './components/StartupPermissions';
import {publicOrigin,samePaksapOrigin} from './services/publicOrigin';
import {setAppUpdateGuard,holdAppUpdate} from './services/appUpdates';
import {PublicReelsLink} from './components/YouTubeReels';
import {youtubeReelsAllowed} from './services/youtubeReels';
import {useReels} from './hooks/useReels';
import {ReelPanel} from './components/ReelPanel';
import {ExpandableMessage} from './components/ExpandableMessage';
import {useConnectivity} from './hooks/useConnectivity';
import {usePromotions} from './hooks/usePromotions';
import {BusinessProfileSettings,PromotionPrivacySettings,PromotionDirectory} from './components/PromotionPanels';
import {useGroupCallInvitations} from './hooks/useGroupCallInvitations';
import {ComfortControl,QuickCallDialog} from './components/ComfortControls';
import {CallContactPicker} from './components/CallContactPicker';
import type {SavedGroup,ManagedGroup} from './services/managedGroups';
import {useWorkspaceGroups,NewGroupDialog,GroupChatWorkspace} from './components/GroupChatWorkspace';
import {useSocialFeatures} from './hooks/useSocialFeatures';
import {ContactLocationPanel,ChatAttachmentMenu,ChatLocationMessages,LocationSettings,LocationCard,UpdatesView,StatusPrivacySettings} from './components/SocialPanels';
import {parseCurrentLocation} from './services/socialProtocol';
import {MapPin} from './components/PaksapIcons';
import {CircleDashed,Play,Pause,Headphones,Camera,BarChart3,CalendarDays} from 'lucide-react';
import {useVoicePlayback} from './hooks/useVoicePlayback';
import {MonogramAvatar} from './components/MonogramAvatar';
import {MessageAvatar} from './components/MessageAvatar';
import {contactPicture,type ContactPictureMode} from './services/contactPictures';
import {prepareProfilePicture} from './services/profileMedia';
import {isPendingContact,evaluateMessageSafety,safetyNotice} from './services/messageSafety';
import {flushSync} from 'react-dom';
import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  MessageSquare,
  Bell,
  PhoneCall,
  Users,
  Ban,
  Settings,
  Lock,
  Video,
  Search,
  UserPlus,
  Send,
  Mic,
  Check,
  CheckCheck,
  ShieldCheck,
  ArrowLeft,
  Copy,
  Link2,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  ShieldAlert,
  Paperclip,
  Download,
  File as FileIcon,
  CloudDownload,
  CloudUpload,
  Image as ImageIcon,
  X,
  Trash2,Pin,Archive,Smile,Share2,Menu,Pencil,MoreHorizontal,Eye,Info,Reply,Clock,LogOut,
} from './components/PaksapIcons';
import {isOwnedUser} from './services/ownedAccountClient';
import {ChatgptConnectionPanel} from './components/ChatgptConnectionPanel';
import {shareText} from './services/shareText';
import {AttachmentViewer} from './components/AttachmentViewer';
import {previewKind} from './services/attachmentPreview';
import type {DecryptedMessage} from './types/paksap';
import {MessageReaction,ReactionPicker,QuickReactions} from './components/ReactionPicker';
import { ErrorBoundary } from './components/ErrorBoundary';
import {IntegratedDeviceDiscovery,EMPTY_DISCOVERY_STATE,discoveryLabel,type DiscoveryAvailability,type DiscoveryState,type DiscoveryContact} from './components/IntegratedDeviceDiscovery';
import { QuietAuthOpening } from './components/AuthOpeningScreen';
const AuthGate = lazy(() => import('./components/AuthGate').then(module => ({ default: module.AuthGate })));
const AppLockScreen = lazy(() => import('./components/AppLockScreen').then(module => ({ default: module.AppLockScreen })));
const CallOverlay = lazy(() => import('./components/CallOverlay').then(module => ({ default: module.CallOverlay })));
const SafetyCodeModal = lazy(() => import('./components/SafetyCodeModal').then(module => ({ default: module.SafetyCodeModal })));
const BlockModal = lazy(() => import('./components/BlockModal').then(module => ({ default: module.BlockModal })));
const AddContactModal = lazy(() => import('./components/AddContactModal').then(module => ({ default: module.AddContactModal })));
const ContactInfoDrawer = lazy(() => import('./components/ContactInfoDrawer').then(module => ({ default: module.ContactInfoDrawer })));
const SettingsView = lazy(() => import('./components/SettingsView').then(module => ({ default: module.SettingsView })));
const LinkDeviceScannerModal = lazy(() => import('./components/LinkDeviceScannerModal').then(module => ({ default: module.LinkDeviceScannerModal })));
const GroupCallsPanel=lazy(()=>import('./components/GroupCallsPanel').then(module=>({default:module.GroupCallsPanel})));
const ChatExportDialog=lazy(()=>import('./components/ChatExportDialog').then(module=>({default:module.ChatExportDialog})));
const QuickBackupPanel=lazy(()=>import('./components/BackupPanel').then(module=>({default:module.BackupPanel})));
import {conversationMessages,messageSearchText,copyChatText} from './services/chatExport';
import {isPollVoteMessage,pollParts,pollVoteText,pollView} from './services/polls';
import {useChatWallpaper} from './hooks/useChatWallpaper';
import {chatWallpaperStyle} from './components/ChatWallpaperSettings';
import {readThemePreference,persistThemePreference,type ThemePreference} from './services/themePreference';
import {installAppBackNavigation,closeBrowserApp} from './services/appNavigation';
import {useAppBackLayer} from './hooks/useAppBackLayer';
import { usePaksapEngine } from './hooks/usePaksapEngine';
import { applyWhatsAppPrivacyMask } from './services/paksapPrivacy';

const formatPlaybackTime=(seconds:number)=>{const n=Math.max(0,Math.floor(Number.isFinite(seconds)?seconds:0));return Math.floor(n/60)+':'+String(n%60).padStart(2,'0');};

type NavTab = 'chats' | 'reels' | 'updates' | 'calls' | 'contacts' | 'blocked' | 'settings';

function parseRoomFromHash(): string {
  const hash = window.location.hash || '';
  const match = hash.match(/room=([a-zA-Z0-9_\-]+)/);
  return match ? match[1] : '';
}

function parseFileMessagePayload(plaintext: string): { name: string; size: number; mimeType: string } | null {
  const prefix = 'PAKSAP_FILE_V1:';
  if (!plaintext.startsWith(prefix)) return null;
  try {
    const value = JSON.parse(plaintext.slice(prefix.length)) as { name?: unknown; size?: unknown; mimeType?: unknown; version?: unknown };
    if ((value.version === 1 || value.version === 2) && typeof value.name === 'string' && Number.isSafeInteger(value.size) && Number(value.size) > 0) {
      return { name: value.name, size: Number(value.size), mimeType: typeof value.mimeType === 'string' ? value.mimeType : 'application/octet-stream' };
    }
  } catch { /* invalid attachment manifest */ }
  return null;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unit]}`;
}

function PaksapWorkspace({onOpenIndependent,onIndependentAvailability,independentState}:{onOpenIndependent:(contact?:DiscoveryContact)=>void;onIndependentAvailability:(state:DiscoveryAvailability)=>void;independentState:DiscoveryState}) {
  const engine = usePaksapEngine();
  const hiddenLock=engine.privateSettings?.hiddenContacts;
  const hiddenIds=useMemo(()=>hiddenContactIds(hiddenLock),[hiddenLock]);
  const publicContacts=useMemo(()=>engine.contacts.filter(c=>!hiddenIds.has(c.contactUid)),[engine.contacts,hiddenIds]);
  const publicCallHistory=engine.callHistory.filter(c=>!hiddenIds.has(c.peerUid));
  const publicBlocked=engine.blockedList.filter(c=>!hiddenIds.has(c.blockedUid));
  const [privateGrant,setPrivateGrant]=useState<{owner:string;peer:string}|null>(null);
  const [privatePanel,setPrivatePanel]=useState<{owner:string;preferences:boolean}|null>(null);
  const [navTab,setNavTabState]=useState<NavTab>('chats');
  const setNavTab=(next:NavTab)=>{setPrivateGrant(null);setNavTabState(next);};
  const privateChat=!!privateGrant&&!engine.isAppLocked&&privateGrant.owner===engine.activeUid&&privateGrant.peer===engine.activePeerUid&&navTab==='chats'&&hiddenIds.has(privateGrant.peer);
  const lockedHiddenPeer=hiddenIds.has(engine.activePeerUid)&&!privateChat;
  const privateCall=!!engine.activeCall&&hiddenIds.has(engine.activeCall.peerUid)&&!(privateChat&&privateGrant?.peer===engine.activeCall.peerUid);
  const closePrivate=()=>{setPrivatePanel(null);setPrivateGrant(null);};
  const openPrivate=(preferences=false)=>{if(engine.activeUid&&engine.firebaseUser&&!engine.isAppLocked){setPrivateGrant(null);setPrivatePanel({owner:engine.activeUid,preferences});}};
  useEffect(()=>{closePrivate();},[engine.activeUid,engine.isAppLocked]);
  useEffect(()=>{
    const lock=()=>{if(document.visibilityState!=='visible')closePrivate();};
    document.addEventListener('visibilitychange',lock);window.addEventListener('pagehide',closePrivate);
    return()=>{document.removeEventListener('visibilitychange',lock);window.removeEventListener('pagehide',closePrivate);};
  },[]);
  useEffect(()=>{
    if(lockedHiddenPeer){engine.setViewedPeer('');engine.setActivePeerUid('echo_vault_bot');}
    if(privateGrant&&privateGrant.peer!==engine.activePeerUid)setPrivateGrant(null);
  },[lockedHiddenPeer,engine.activePeerUid,privateGrant]);
  useAppBackLayer(Boolean(privatePanel),180,()=>{closePrivate();return true;});
  const beginSetup = useBeginSetup();
  useEffect(()=>{
    if(engine.activeUid||engine.recoveryOwnerId)beginSetup();
  },[beginSetup,engine.activeUid,engine.recoveryOwnerId]);
  const voice=useVoicePlayback(engine.activeUid||'',engine.activePeerUid||'',engine.isAppLocked||lockedHiddenPeer,engine.messages);
  const online=useConnectivity();
  const offlineNotice=!online?<div role="status" className="ps-offline-notice"><span aria-hidden="true"/> Offline · saved data is available. New deliveries wait for internet.</div>:null;
  const social=useSocialFeatures({owner:engine.activeUid&&engine.profile&&engine.privateSettings&&!engine.isAppLocked?engine.activeUid:'',contacts:engine.contacts,blocked:engine.blockedUidSet,presence:engine.presenceMap,send:engine.sendSocial,subscribe:engine.subscribeSocial,connectionEpoch:engine.statusConnectionEpoch,discovery:engine.statusDiscovery,discoverPublic:engine.discoverPublicStatuses,announcePublic:engine.announcePublicStatus,registerIncomingStatusFile:engine.registerIncomingStatusFile,transmitStatusFile:engine.transmitStatusFile,downloadFile:engine.downloadFile});
  const publicSocial={...social,statuses:social.statuses.filter(([peer])=>!hiddenIds.has(peer)),statusContacts:social.statusContacts.filter(c=>!hiddenIds.has(c.contactUid))};
  const promotions=usePromotions(!engine.isAppLocked&&engine.activeUid&&engine.profile&&isOwnedUser(engine.firebaseUser)?engine.firebaseUser:undefined,online);
  const reels=useReels({owner:engine.activeUid&&engine.profile&&engine.privateSettings&&!engine.isAppLocked?engine.activeUid:'',name:engine.profile?.displayName||'',ready:!!engine.privateSettings&&!engine.isLinkedPcSession,online,policy:{audience:'contacts'},viewPolicy:'everyone',contacts:engine.contacts,blocked:engine.blockedUidSet,connectionEpoch:engine.statusConnectionEpoch,discovery:engine.reelDiscovery,send:engine.sendSocial,subscribe:engine.subscribeSocial,announce:engine.announceReel,authorReady:engine.reelAuthorReady,discover:engine.discoverReels,check:engine.checkReels,stop:engine.stopReels,registerIncoming:engine.registerIncomingReelFile,transmit:engine.transmitStatusFile});
  const [showLocation,setShowLocation]=useState(false);
  const [viewPeerLocation,setViewPeerLocation]=useState(false);
  useEffect(()=>{setShowLocation(false);setViewPeerLocation(false);},[engine.activePeerUid,engine.activeUid,engine.isAppLocked]);


  const wallpaper=useChatWallpaper(engine.isAppLocked?'':engine.activeUid||'');
  const [quickCallOpen,setQuickCallOpen]=useState(false);
  useEffect(()=>{setQuickCallOpen(false);},[engine.activeUid,engine.isAppLocked,engine.activeCall?.callId]);
  useAppBackLayer(quickCallOpen,125,()=>{setQuickCallOpen(false);return true;});
  const [appearance,setAppearance]=useState<ThemePreference>(readThemePreference);
  useEffect(()=>{
    const media=matchMedia('(prefers-color-scheme: dark)');
    const apply=()=>{const resolved=appearance==='system'?(media.matches?'dark':'light'):appearance;document.documentElement.dataset.paksapTheme=resolved;document.documentElement.classList.toggle('dark',resolved==='dark');document.querySelector('meta[name=theme-color]')?.setAttribute('content',resolved==='light'?'#ffffff':'#0b1422');};
    apply();persistThemePreference(appearance);media.addEventListener('change',apply);
    return()=>media.removeEventListener('change',apply);
  },[appearance]);
  const [profileFocus,setProfileFocus]=useState(0);
  const openMyProfile=()=>{setShowWorkspaceMenu(false);setProfileFocus(v=>v+1);setNavTab('settings');};
  // Keep the existing saved shortcut preference for compatibility with already-created PINs.
  const logoShortcutAllowed=Boolean(engine.firebaseUser)&&hiddenLock?.profileShortcut!==false&&!engine.isAppLocked;
  const openLogoPrivate=()=>{if(logoShortcutAllowed){setShowWorkspaceMenu(false);openPrivate();}};
  const [quickReact,setQuickReact]=useState<{id:string;x:number;y:number}|null>(null);
  const [quickAction,setQuickAction]=useState('');
  const [selectedMessageIds,setSelectedMessageIds]=useState<string[]>([]);
  const [selectingMessages,setSelectingMessages]=useState(false);
  const [previewMessage,setPreviewMessage]=useState<DecryptedMessage|null>(null);
  const [forwardTexts,setForwardTexts]=useState<string[]|null>(null);
  const [forwardTargets,setForwardTargets]=useState<string[]>([]);
  const [forwardBusy,setForwardBusy]=useState(false);
  const [forwardError,setForwardError]=useState('');
  useEffect(()=>setForwardError(''),[forwardTexts]);
  const longPress=useRef<{timer:number;x:number;y:number}|null>(null);
  const cancelLongPress=()=>{if(longPress.current)window.clearTimeout(longPress.current.timer);longPress.current=null;};
  const toggleMessage=(id:string)=>setSelectedMessageIds(v=>v.includes(id)?v.filter(x=>x!==id):[...v,id]);
  useEffect(()=>{setQuickReact(null);setQuickAction('');setPreviewMessage(null);setSelectingMessages(false);setSelectedMessageIds([]);setForwardTexts(null);setForwardTargets([]);cancelLongPress();},[engine.activePeerUid,engine.activeUid,engine.isAppLocked,navTab]);
  useEffect(()=>()=>cancelLongPress(),[]);

  const [searchQuery, setSearchQuery] = useState('');
  const [callFilter,setCallFilter]=useState<'all'|'missed'|'incoming'|'outgoing'>('all');
  const [callDeleteBusy,setCallDeleteBusy]=useState(false);
  const [callHistoryNotice,setCallHistoryNotice]=useState('');
  const [unreadOnly,setUnreadOnly]=useState(false);
  const [inboxFilter,setInboxFilter]=useState<'normal'|'request'|'spam'>('normal');
  const [archivedOnly,setArchivedOnly]=useState(false);
  const [chatSearchOpen,setChatSearchOpen]=useState(false);
  const [chatSearch,setChatSearch]=useState('');
  const [showChatExport,setShowChatExport]=useState(false);
  const [quickBackup,setQuickBackup]=useState<'backup'|'restore'|null>(null);
  const [showWorkspaceMenu,setShowWorkspaceMenu]=useState(false);
  const [selectingContacts,setSelectingContacts]=useState(false);
  const [selectedContacts,setSelectedContacts]=useState<string[]>([]);
  const [bulkBusy,setBulkBusy]=useState(false);
  const [forwardContacts,setForwardContacts]=useState(false);
  const [inviteCode,setInviteCode]=useState(()=>{const raw=new URLSearchParams(location.hash.slice(1)).get('connect')||'';return /^PK-[A-Z0-9]{6,39}$/.test(raw.toUpperCase())?raw.toUpperCase():'';});
  const inviteAttempt=useRef('');
  useEffect(()=>{const read=()=>{const raw=new URLSearchParams(location.hash.slice(1)).get('connect')||'';if(/^PK-[A-Z0-9]{6,39}$/.test(raw.toUpperCase())){inviteAttempt.current='';setInviteCode(raw.toUpperCase());}};window.addEventListener('hashchange',read);return()=>window.removeEventListener('hashchange',read);},[]);

  useEffect(()=>{setSelectingContacts(false);setSelectedContacts([]);setShowWorkspaceMenu(false);setForwardContacts(false);},[navTab,engine.activeUid,engine.isAppLocked,inboxFilter]);
  useEffect(()=>{
    if(!inviteCode||!engine.activeUid||!engine.profile||engine.isAppLocked||!engine.firebaseUser)return;
    const key=engine.activeUid+':'+inviteCode;
    if(inviteAttempt.current===key)return;
    inviteAttempt.current=key;
    const existing=engine.contacts.find(c=>c.paksapCode===inviteCode&&!c.isEchoBot);
    if(existing&&hiddenIds.has(existing.contactUid)){setInviteCode('');setActionStatus('Open the contact from your private area.');return;}
    const connect=existing?(engine.setActivePeerUid(existing.contactUid),Promise.resolve({ok:true,error:undefined})):engine.addContactByCode(inviteCode);
    void connect.then(result=>{
      if(result.ok){setNavTab('chats');setMobileShowChat(true);setInviteCode('');const hash=new URLSearchParams(location.hash.slice(1));hash.delete('connect');history.replaceState(history.state,'',location.pathname+location.search+(hash.size?'#'+hash.toString():''));}
      else setActionStatus(result.error||'Invitation could not be opened. Use Connect to try again.');
    }).catch(()=>setActionStatus('Invitation could not be opened.'));
  },[inviteCode,engine.activeUid,engine.profile,engine.isAppLocked,engine.firebaseUser]);
  useEffect(()=>{if(!engine.authError||!engine.activeUid||!engine.profile||!engine.privateSettings)return;const timer=window.setTimeout(engine.dismissAuthError,5000);return()=>clearTimeout(timer);},[engine.authError,engine.activeUid,engine.profile,engine.privateSettings]);
  const [actionStatus,setActionStatus]=useState('');
  useEffect(()=>{if(voice.error){setActionStatus(voice.error);voice.clearError();}},[voice.error]);
  const chatSearchRef=useRef<HTMLInputElement>(null);
  useEffect(()=>{setChatSearchOpen(false);setChatSearch('');setShowChatExport(false);setActionStatus('');},[engine.activePeerUid,engine.activeUid,engine.isAppLocked]);
  useEffect(()=>{if(engine.isAppLocked||!engine.activeUid)setQuickBackup(null);},[engine.isAppLocked,engine.activeUid]);
  useEffect(()=>{if(chatSearchOpen)chatSearchRef.current?.focus();},[chatSearchOpen]);
  useEffect(()=>{if(!actionStatus)return;const timer=window.setTimeout(()=>setActionStatus(''),3500);return()=>clearTimeout(timer);},[actionStatus]);
  const draftKey=JSON.stringify([engine.activeUid,engine.activePeerUid]);
  const [drafts,setDrafts]=useState<Record<string,string>>({});
  const draftsRef=useRef<Record<string,string>>({});
  const composerText=drafts[draftKey]||'';
  const setComposerText=(text:string)=>{
    draftsRef.current={...draftsRef.current,[draftKey]:text};
    setDrafts(draftsRef.current);
  };
  type UnsentText={id:string;text:string;error:string};
  const [unsentTexts,setUnsentTexts]=useState<Record<string,UnsentText[]>>({});
  const [preparingTexts,setPreparingTexts]=useState<Record<string,number>>({});
  const draftSessionRef=useRef({owner:engine.activeUid,locked:engine.isAppLocked});
  if(draftSessionRef.current.owner!==engine.activeUid||draftSessionRef.current.locked!==engine.isAppLocked)
    draftSessionRef.current={owner:engine.activeUid,locked:engine.isAppLocked};
  useEffect(()=>{draftsRef.current={};setDrafts({});setUnsentTexts({});setPreparingTexts({});},[engine.activeUid,engine.isAppLocked]);
  const unsent=unsentTexts[draftKey]||[];
  const removeUnsent=(id:string)=>setUnsentTexts(prev=>({...prev,[draftKey]:(prev[draftKey]||[]).filter(item=>item.id!==id)}));
  const [editingMessage,setEditingMessage]=useState<{id:string;text:string}|null>(null);
  const [reactionMessage,setReactionMessage]=useState('');
  const [messageActionBusy,setMessageActionBusy]=useState(false);
  useEffect(()=>{setEditingMessage(null);setReactionMessage('');setMessageActionBusy(false);},[draftKey,engine.isAppLocked]);
  const [composerError, setComposerError] = useState('');
  useEffect(()=>setComposerError(''),[draftKey,engine.isAppLocked]);
  const [isSending, setIsSending] = useState(false);
  const [fileProgress, setFileProgress] = useState<number | null>(null);
  const [fileBatchLabel,setFileBatchLabel]=useState('');
  const fileBatchBusy=useRef(false);
  const fileBatchScope=useRef(draftKey);fileBatchScope.current=draftKey;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [attachMode,setAttachMode]=useState<'contact'|'poll'|'event'|'camera'|''>('');
  const [attachTitle,setAttachTitle]=useState('');
  const [attachOptions,setAttachOptions]=useState(['','']);
  const [attachDate,setAttachDate]=useState('');
  const [attachPlace,setAttachPlace]=useState('');
  const pickerScope=useRef('');
  const cameraVideo=useRef<HTMLVideoElement|null>(null);
  const cameraStream=useRef<MediaStream|null>(null);
  const cameraRequest=useRef(0);
  const [cameraReady,setCameraReady]=useState(false);
  const attachScope=useRef(draftKey);
  attachScope.current=engine.isAppLocked?'':draftKey;
  const closeAttach=()=>{cameraRequest.current++;cameraStream.current?.getTracks().forEach(track=>track.stop());cameraStream.current=null;setCameraReady(false);setAttachMode('');setAttachTitle('');setAttachOptions(['','']);setAttachDate('');setAttachPlace('');};
  useEffect(()=>{closeAttach();pickerScope.current='';return()=>{cameraRequest.current++;cameraStream.current?.getTracks().forEach(track=>track.stop());cameraStream.current=null;};},[draftKey,engine.isAppLocked,navTab]);
  const composerInputRef=useRef<HTMLTextAreaElement>(null);
  const [emojiOpen,setEmojiOpen]=useState(false);
  useEffect(()=>setEmojiOpen(false),[draftKey,engine.isAppLocked]);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const recorderControl=useRef<VoiceHandle>(null);
  const [mobileShowChat,setMobileShowChatState]=useState(false);
  const setMobileShowChat=(show:boolean)=>{if(!show)setPrivateGrant(null);setMobileShowChatState(show);};

  const [showInfoDrawer, setShowInfoDrawer] = useState(false);
  useEffect(()=>{setShowInfoDrawer(false);},[engine.activePeerUid,navTab,engine.isAppLocked]);
  const [showSafetyModal, setShowSafetyModal] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [groupInvite]=useState(()=>new URLSearchParams(window.location.hash.replace(/^#/, '')).get('group')||'');
  const [showGroups,setShowGroups]=useState(Boolean(groupInvite));
  const [groupCallActive,setGroupCallActive]=useState(false);
  const [acceptedGroup,setAcceptedGroup]=useState<SavedGroup>();
  const workspaceGroups=useWorkspaceGroups(engine.isAppLocked?'':engine.activeUid||'');
  const [groupChatId,setGroupChatId]=useState('');
  const [newGroupOpen,setNewGroupOpen]=useState(false);
  const [groupInfoId,setGroupInfoId]=useState('');
  const [groupNotice,setGroupNotice]=useState('');
  const activeGroup=navTab==='chats'?workspaceGroups.find(g=>g.id===groupChatId):undefined;
  useEffect(()=>{setGroupChatId('');setNewGroupOpen(false);setGroupInfoId('');setGroupNotice('');},[engine.activeUid,engine.isAppLocked]);
  useEffect(()=>{if(navTab!=='chats')setGroupChatId('');},[navTab]);
  useAppBackLayer(newGroupOpen,140,()=>{setNewGroupOpen(false);return true;});

  const [addCallContacts,setAddCallContacts]=useState(false);
  const [initialCallTargets,setInitialCallTargets]=useState<string[]>([]);
  const callContacts=publicContacts.filter(c=>!c.isEchoBot&&!c.inbox&&!engine.blockedUidSet.has(c.contactUid)).map(c=>({uid:c.contactUid,name:c.alias}));
  const groupContactPhotos=activeGroup?new Map(publicContacts.filter(c=>!c.isEchoBot&&!c.inbox&&!engine.blockedUidSet.has(c.contactUid)).map(c=>[c.contactUid,contactPicture(c,applyWhatsAppPrivacyMask({profile:{uid:c.contactUid,displayName:c.alias,paksapCode:c.paksapCode,about:c.about||'',photoUrl:c.photoUrl||'',identityKeyPub:c.identityKeyPub||'',ecdhKeyPub:c.ecdhKeyPub||'',keyFingerprint:c.verifiedFingerprint,privacyLastSeen:c.privacyLastSeen||'everyone',privacyPhoto:c.privacyPhoto||'everyone',privacyAbout:c.privacyAbout||'everyone',privacyCalls:c.privacyCalls||'everyone',readReceipts:c.readReceipts??true},isBlocked:false,viewerIsKnownContact:true}).photoUrl,Boolean(engine.privateSettings?.hideContactPictures))])):undefined;

  const ringContacts=engine.contacts.filter(c=>!c.isEchoBot&&!c.inbox&&!engine.blockedUidSet.has(c.contactUid)).map(c=>({uid:c.contactUid,name:hiddenIds.has(c.contactUid)?'Private contact':c.alias}));
  useEffect(()=>{setAddCallContacts(false);},[engine.activeCall?.callId]);
  const groupRinging=useGroupCallInvitations({owner:engine.activeUid||'',locked:engine.isAppLocked,busy:!!engine.activeCall||groupCallActive,blocked:engine.blockedUidSet,contacts:ringContacts,subscribe:engine.subscribeGroupEvents,send:engine.sendGroupSignal});
  useEffect(()=>{if(engine.activeCall||groupRinging.incoming)setPrivatePanel(null);},[engine.activeCall?.callId,groupRinging.incoming]);
  useEffect(()=>{if(!showGroups){setAcceptedGroup(undefined);setInitialCallTargets([]);setGroupInfoId('');}},[showGroups]);

  useEffect(()=>{if(engine.isAppLocked||(!engine.activeUid&&!groupInvite))setShowGroups(false);},[engine.isAppLocked,engine.activeUid,groupInvite]);
  const [showLinkScanner, setShowLinkScanner] = useState(false);
  // A ready release may wait for a draft, call, encrypted transfer or a
  // settings workflow, but never erase in-memory work to refresh the UI.
  useLayoutEffect(()=>setAppUpdateGuard((manualDomainSwitch)=>engine.authReady&&!engine.signingIn&&!engine.activeCall&&!groupCallActive&&!showGroups&&!groupRinging.incoming&&!newGroupOpen&&
    !isSending&&!isRecordingVoice&&!editingMessage&&!messageActionBusy&&!forwardBusy&&!bulkBusy&&!quickBackup&&!showChatExport&&!showLinkScanner&&
    !showLocation&&!attachMode&&(manualDomainSwitch||navTab!=='settings')&&navTab!=='updates'&&navTab!=='reels'&&
    !Object.values(draftsRef.current).some(text=>text.length>0)&&!Object.values(unsentTexts).some(items=>items.length>0)&&!Object.values(preparingTexts).some(n=>n>0)));

  const [blockModalState, setBlockModalState] = useState<{ open: boolean; report: boolean }>({
    open: false,
    report: false,
  });
  const [copiedCode, setCopiedCode] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const messageCanvasRef=useRef<HTMLDivElement>(null);
  const followsLatestRef=useRef(true);
  const conversationViewRef=useRef('');
  const [awayFromLatest,setAwayFromLatest]=useState(false);
  const scrollToLatest=()=>{
    followsLatestRef.current=true;
    setAwayFromLatest(false);
    const canvas=messageCanvasRef.current;
    if(canvas)canvas.scrollTop=canvas.scrollHeight;
  };
  const trackChatScroll=()=>{
    const canvas=messageCanvasRef.current;
    if(!canvas)return;
    const near=canvas.scrollHeight-canvas.clientHeight-canvas.scrollTop<=96;
    followsLatestRef.current=near;
    setAwayFromLatest(!near);
  };
  const typingTimeoutRef = useRef<number | null>(null);
  useEffect(()=>()=>{if(typingTimeoutRef.current!==null){window.clearTimeout(typingTimeoutRef.current);typingTimeoutRef.current=null;}},[engine.activePeerUid,engine.activeUid]);
  const initialRoomCode = useMemo(() => parseRoomFromHash(), []);
  const [wideLayout,setWideLayout]=useState(()=>matchMedia('(min-width: 960px)').matches);
  useEffect(()=>{if(!mobileShowChat&&!wideLayout)setShowInfoDrawer(false);},[mobileShowChat,wideLayout]);
  useEffect(()=>{const query=matchMedia('(min-width: 960px)');const update=()=>setWideLayout(query.matches);query.addEventListener('change',update);return()=>query.removeEventListener('change',update);},[]);
  useEffect(()=>{
    const update=()=>engine.setViewedPeer(!engine.isAppLocked&&!lockedHiddenPeer&&document.visibilityState==='visible'&&!groupChatId&&navTab!=='settings'&&navTab!=='updates'&&navTab!=='reels'&&(wideLayout||mobileShowChat)?engine.activePeerUid:'');
    const leave=()=>engine.setViewedPeer('');
    update();document.addEventListener('visibilitychange',update);window.addEventListener('pagehide',leave);return()=>{document.removeEventListener('visibilitychange',update);window.removeEventListener('pagehide',leave);};
  },[engine.activePeerUid,engine.isAppLocked,lockedHiddenPeer,navTab,wideLayout,mobileShowChat,groupChatId,engine.setViewedPeer]);
  useEffect(()=>{if(!engine.lastAlert)return;const timer=window.setTimeout(engine.dismissAlert,6500);return()=>clearTimeout(timer);},[engine.lastAlert,engine.dismissAlert]);
  const unreadTotal=publicContacts.filter(c=>!isPendingContact(c)).reduce((sum,c)=>sum+Math.max(engine.unreadByPeer[c.contactUid]||0,c.manuallyUnread?1:0),0);


  useLayoutEffect(() => {
    const canvas=messageCanvasRef.current;
    // A newly opened conversation starts at the latest message. Subsequent
    // incoming messages must not interrupt reading older history.
    const view=JSON.stringify([engine.activeUid,engine.activePeerUid,navTab,mobileShowChat,wideLayout,showInfoDrawer,chatSearchOpen]);
    const changed=conversationViewRef.current!==view;
    conversationViewRef.current=view;
    if(changed){followsLatestRef.current=true;setAwayFromLatest(false);}
    if(!chatSearchOpen&&canvas&&followsLatestRef.current)canvas.scrollTop=canvas.scrollHeight;
  }, [engine.messages,engine.activeUid,engine.activePeerUid,navTab,mobileShowChat,wideLayout,showInfoDrawer,chatSearchOpen,viewPeerLocation,social.requests[engine.activePeerUid||'']?.id,social.shares[engine.activePeerUid||'']?.until,!!social.remoteLocation(engine.activePeerUid||'','chat'),!!social.remoteLocation(engine.activePeerUid||'','profile')]);

  useEffect(()=>{
    // Only a focused text entry with a substantially occluded visual viewport
    // is treated as a keyboard. An unfocused/stale viewport must never shorten
    // the workspace or leave a blank strip beneath the navigation.
    const viewport=window.visualViewport;
    const root=document.documentElement;
    let viewportFrame=0;
    const measure=()=>{
      viewportFrame=0;
      const field=document.activeElement;
      const editing=field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement &&
        !field.readOnly && !['button','checkbox','radio','range','file','color','submit','reset','hidden'].includes(field.type)) ||
        (field instanceof HTMLElement && field.isContentEditable);
      const keyboard=viewport&&editing&&window.innerWidth<960&&Math.abs(viewport.scale-1)<0.01&&window.innerHeight-viewport.height>100;
      if(keyboard)root.style.setProperty('--paksap-keyboard-height',Math.floor(viewport.height)+'px');
      else root.style.removeProperty('--paksap-keyboard-height');
    };
    const update=()=>{if(!viewportFrame)viewportFrame=window.requestAnimationFrame(measure);};
    measure();viewport?.addEventListener('resize',update);viewport?.addEventListener('scroll',update);
    window.addEventListener('resize',update);window.addEventListener('pageshow',update);
    document.addEventListener('focusin',update);document.addEventListener('focusout',update);
    document.addEventListener('visibilitychange',update);
    return()=>{
      if(viewportFrame)window.cancelAnimationFrame(viewportFrame);
      viewport?.removeEventListener('resize',update);viewport?.removeEventListener('scroll',update);
      window.removeEventListener('resize',update);window.removeEventListener('pageshow',update);
      document.removeEventListener('focusin',update);document.removeEventListener('focusout',update);
      document.removeEventListener('visibilitychange',update);
      root.style.removeProperty('--paksap-keyboard-height');
    };
  },[]);
  useEffect(()=>{
    const field=composerInputRef.current;
    if(field){field.style.height='auto';field.style.height=Math.min(field.scrollHeight,112)+'px';}
  },[composerText,draftKey,mobileShowChat,wideLayout,showInfoDrawer]);

  const [exitPrompt,setExitPrompt]=useState(false);
  const openExit=()=>{
    if(engine.activeCall||groupCallActive){window.dispatchEvent(new Event('paksap:background-call'));return;}
    const native=(window as Window&{PaksapNavigation?:{exitApp:()=>void}}).PaksapNavigation;
    if(typeof native?.exitApp==='function'){native.exitApp();return;}
    setExitPrompt(true);
  };
  const resetHome=()=>{
    setNavTab('chats');setMobileShowChat(false);setShowInfoDrawer(false);
    setInboxFilter('normal');setUnreadOnly(false);setArchivedOnly(false);setSearchQuery('');
  };
  // Each Back closes only the foremost app surface. A repeated Back on the
  // home screen is a no-op, not logout, history deletion, or app termination.
  useAppBackLayer(true,0,()=>{
    if(!engine.authReady||engine.isAppLocked||!engine.activeUid)return false;
    if(previewMessage){setPreviewMessage(null);return true;}
    if(forwardTexts){if(!forwardBusy)setForwardTexts(null);return true;}
    if(forwardContacts){if(!bulkBusy)setForwardContacts(false);return true;}
    if(quickBackup){setQuickBackup(null);return true;}
    if(showChatExport){setShowChatExport(false);return true;}
    if(showLinkScanner){setShowLinkScanner(false);return true;}
    if(blockModalState.open){setBlockModalState({open:false,report:false});return true;}
    if(showSafetyModal){setShowSafetyModal(false);return true;}
    if(showAddModal){setShowAddModal(false);return true;}
    if(showGroups&&!groupCallActive){setShowGroups(false);return true;}
    if(showInfoDrawer){setShowInfoDrawer(false);return true;}
    if(showLocation){setShowLocation(false);return true;}
    if(showWorkspaceMenu){setShowWorkspaceMenu(false);return true;}
    if(quickReact){setQuickReact(null);return true;}
    if(quickAction){setQuickAction('');return true;}
    if(reactionMessage){setReactionMessage('');return true;}
    if(editingMessage){if(!messageActionBusy)setEditingMessage(null);return true;}
    if(attachMode){closeAttach();return true;}
    if(emojiOpen){setEmojiOpen(false);return true;}
    if(selectingMessages){setSelectingMessages(false);setSelectedMessageIds([]);return true;}
    if(selectingContacts){setSelectingContacts(false);setSelectedContacts([]);return true;}
    if(chatSearchOpen){setChatSearchOpen(false);setChatSearch('');return true;}
    if(navTab==='reels'){setNavTab('settings');return true;}
    if(navTab==='settings'){resetHome();return true;}
    if(isRecordingVoice){recorderControl.current?.review();setActionStatus('Review, send or delete your voice note before leaving.');return true;}
    if(privateChat){closePrivate();setMobileShowChat(false);return true;}
    if(mobileShowChat){setMobileShowChat(false);return true;}
    if(navTab!=='chats'||inboxFilter!=='normal'||unreadOnly||archivedOnly||searchQuery){resetHome();return true;}
    return false;
  });
  useAppBackLayer(exitPrompt,200,()=>{setExitPrompt(false);return true;});
  useEffect(()=>installAppBackNavigation(),[]);
  useEffect(()=>{if(engine.activeCall||groupCallActive)setExitPrompt(false);},[Boolean(engine.activeCall),groupCallActive]);
  const exitControls=exitPrompt&&<div className="fixed inset-0 z-[120] bg-black/70 p-4 flex items-center justify-center">
    <section role="dialog" aria-modal="true" data-paksap-action="exit" aria-label="Exit PAKSAP" className="w-full max-w-sm bg-[#111B21] text-[#E9EDEF] p-5 rounded-2xl border border-[#34505b] space-y-4">
      <h2 className="font-semibold text-lg">Exit PAKSAP?</h2>
      <p className="text-sm text-[#AEBAC1]">Your encrypted data and account stay on this device. Active transfers may be interrupted.</p>
      <div className="flex gap-2"><button type="button" onClick={()=>setExitPrompt(false)} className="flex-1 min-h-11 rounded-lg bg-[#202C33]">Cancel</button><button type="button" onClick={()=>{setExitPrompt(false);if(engine.activeCall||groupCallActive){window.dispatchEvent(new Event('paksap:background-call'));return;}setShowGroups(false);resetHome();closeBrowserApp();}} className="flex-1 min-h-11 rounded-lg bg-[#00A884] text-[#0B141A] font-semibold">Exit app</button></div>
    </section>
  </div>;

  // Keep the local discovery engine mounted independently of the account
  // interface; prevent new independent calls during ordinary calls or lock.
  const independentBlocked=Boolean(engine.activeCall||groupCallActive||showGroups||groupRinging.incoming||isRecordingVoice);
  useLayoutEffect(()=>onIndependentAvailability({ready:engine.authReady&&!engine.signingIn,locked:engine.isAppLocked,blocked:independentBlocked}),[engine.authReady,engine.signingIn,engine.isAppLocked,independentBlocked,onIndependentAvailability]);
  const canOpenIndependent=()=>{
    if(engine.isAppLocked||engine.activeCall||groupCallActive||showGroups||groupRinging.incoming||
      isSending||isRecordingVoice||editingMessage||messageActionBusy||forwardBusy||bulkBusy||quickBackup||showChatExport||showLinkScanner||showLocation||attachMode||
      Object.values(draftsRef.current).some(text=>text.length>0)||Object.values(unsentTexts).some(items=>items.length>0)||Object.values(preparingTexts).some(n=>n>0)){
      window.alert('Finish your call, draft, transfer or current action before switching to independent device calling.');return false;
    }
    return true;
  };
  const openIndependentP2P=()=>{if(canOpenIndependent()){closePrivate();onOpenIndependent();}};

  const openingPhase = engine.signingIn ? 'sign-in' : !engine.authReady ? 'startup' :
    engine.firebaseUser && (!engine.profile || !engine.privateSettings) && !engine.authError ? 'workspace' : null;

  // Unauthenticated state (still supports Direct Room CallOverlay if guest joined)
  if (
    openingPhase ||
    (!engine.firebaseUser && !engine.linkedPcSession) ||
    !engine.profile ||
    !engine.privateSettings ||
    !engine.activeUid
  ) {
    return (
      <>
        {openingPhase==='startup'||openingPhase==='workspace'?<QuietAuthOpening phase={openingPhase} onRetry={()=>window.location.reload()}/>:<Suspense fallback={<QuietAuthOpening phase="startup" onRetry={()=>window.location.reload()}/>}><AuthGate
          onOpenIndependentP2P={openIndependentP2P}
          independentDiscoveryStatus={discoveryLabel(independentState)}
          onSignInOwned={engine.signInOwned}
          onJoinDirectRoom={(roomCode, name, mediaType) =>
            void engine.startDirectRoom(roomCode, mediaType, name)
          }
          onPcPaired={engine.completePcQrLogin}
          initialRoomCode={initialRoomCode}
          authError={engine.authError}
          recoveryOwnerId={engine.recoveryOwnerId}
          accountUser={isOwnedUser(engine.firebaseUser)?engine.firebaseUser:undefined}
          onRecoverPrimary={engine.recoveryFingerprint&&isOwnedUser(engine.firebaseUser)?engine.recoverPrimaryBrowser:undefined}
          onRecoverySignOut={engine.firebaseUser&&engine.authError?engine.signOut:undefined}
          signingIn={Boolean(openingPhase)}
          openingPhase={openingPhase}
        /></Suspense>}
        {engine.activeCall && (
          <Suspense fallback={null}>
            <CallOverlay
          call={engine.activeCall}
          localStream={engine.localStream}
          remoteStream={engine.remoteStream}
          callStats={engine.callStats}
          onAcceptCall={(v) => void engine.acceptIncomingCall(v)}
          onDeclineCall={engine.declineIncomingCall}
          onHangup={engine.hangupCall} reconnectNotice={engine.callReconnectNotice} onRejoin={engine.activeCall?.startedAtMs&&engine.contacts.some(c=>c.contactUid===engine.activeCall?.peerUid&&!c.isEchoBot)?()=>void engine.rejoinCall():undefined}
          onToggleMic={engine.toggleMic}
          onToggleCamera={engine.toggleCamera}
          onSwitchCamera={engine.switchCamera} onToggleDualCamera={()=>void engine.toggleDualCamera()} dualCamera={engine.dualCamera} cameraFacing={engine.cameraFacing} cameraSwitching={engine.cameraSwitching} cameraNotice={engine.cameraNotice}
          onToggleSpeaker={engine.toggleSpeaker}
          onToggleScreenShare={() => void engine.toggleScreenShare()} screenSharePending={engine.screenSharePending} screenShareFeedback={engine.screenShareNotice}
          onUpgradeToVideo={() => void engine.upgradeToVideo()}
        />
          </Suspense>
        )}
      </>
    );
  }

  // App Screen Lock Screen
  if (
    engine.isAppLocked &&
    engine.privateSettings.appLockEnabled &&
    engine.privateSettings.appLockPinHash
  ) {
    return (
      <><Suspense fallback={<div className="min-h-screen bg-[#0B141A]" />}><AppLockScreen
        uid={engine.activeUid}
        expectedHash={engine.privateSettings.appLockPinHash}
        onUnlock={() => engine.setIsAppLocked(false)}
        onSignOut={() => void engine.signOut()}
      /></Suspense>{engine.activeCall&&<Suspense fallback={null}><CallOverlay call={privateCall?{...engine.activeCall,peerName:'Private contact',peerPhoto:''}:engine.activeCall} localStream={engine.localStream} remoteStream={engine.remoteStream} callStats={engine.callStats} onAcceptCall={v=>void engine.acceptIncomingCall(v)} onDeclineCall={engine.declineIncomingCall} onHangup={engine.hangupCall} reconnectNotice={engine.callReconnectNotice} onRejoin={engine.activeCall?.startedAtMs&&engine.contacts.some(c=>c.contactUid===engine.activeCall?.peerUid&&!c.isEchoBot)?()=>void engine.rejoinCall():undefined} onToggleMic={engine.toggleMic} onToggleCamera={engine.toggleCamera} onToggleSpeaker={engine.toggleSpeaker} onToggleScreenShare={()=>void engine.toggleScreenShare()} onUpgradeToVideo={()=>void engine.upgradeToVideo()}/></Suspense>}</>
    );
  }

  const activeContact = lockedHiddenPeer?undefined:engine.selectedContact;
  const isPending=Boolean(activeContact?.inbox);
  const requestCount=publicContacts.filter(c=>c.inbox==='request').length;
  const spamCount=publicContacts.filter(c=>c.inbox==='spam').length;
  const isBlockedByMe = activeContact ? engine.blockedUidSet.has(activeContact.contactUid) : false;

  const maskedActive = applyWhatsAppPrivacyMask({
    profile: activeContact
      ? {
          uid: activeContact.contactUid,
          displayName: activeContact.alias,
          paksapCode: activeContact.paksapCode,
          about: activeContact.about || '',
          photoUrl: activeContact.photoUrl || '',
          identityKeyPub: activeContact.identityKeyPub || '',
          ecdhKeyPub: activeContact.ecdhKeyPub || '',
          keyFingerprint: activeContact.verifiedFingerprint,
          privacyLastSeen: activeContact.privacyLastSeen || 'everyone',
          privacyPhoto: activeContact.privacyPhoto || 'everyone',
          privacyAbout: activeContact.privacyAbout || 'everyone',
          privacyCalls: activeContact.privacyCalls || 'everyone',
          readReceipts: activeContact.readReceipts ?? true,
        }
      : null,
    isBlocked: isBlockedByMe,
    viewerIsKnownContact: !isPending,
  });

  const maskedActivePhoto=contactPicture(activeContact,activeContact?.isEchoBot?'/paksap-icon-192.png?v=3':maskedActive.photoUrl,Boolean(engine.privateSettings?.hideContactPictures),isBlockedByMe);
  const setContactPicture=async(uids:string[],mode:ContactPictureMode,file?:File)=>{
    try{const photo=mode==='custom'&&file?await prepareProfilePicture(file,'photoUrl'):'';
      const r=await engine.updateContactPictures(uids,mode,photo);
      const message=r.ok?(mode==='hidden'?'Contact pictures hidden.':mode==='custom'?'Custom contact picture saved.':mode==='original'?'Original profile picture restored.':'Global picture preference restored.'):r.error||'Could not update contact picture.';
      setActionStatus(message);return {ok:r.ok,message};
    }catch(e){const message=e instanceof Error?e.message:'Could not prepare contact picture.';setActionStatus(message);return {ok:false,message};}
  };
  const activePresence = activeContact ? engine.presenceMap[activeContact.contactUid] : undefined;
  const activeStatusLine = isPending ? (activeContact?.inbox==='spam'?'Spam · notifications muted':'Message request') : isBlockedByMe
    ? 'Blocked contact'
    : activeContact?.isEchoBot
    ? 'online · E2EE WebRTC test line'
    : activePresence?.typing
    ? 'typing...'
    : !activePresence ? 'Checking connection…'
    : activePresence.hidden || !maskedActive.canSeeLastSeen ? 'Status unavailable'
    : activePresence.online ? 'Online' : 'Offline';

  const pendingMessageLabel=activeContact?.isEchoBot||activePresence?.online?'Sending…':activePresence&&!activePresence.hidden?'Offline':engine.p2pConnectionMap[activeContact?.contactUid||'']==='failed'?'Offline or unavailable':'Waiting for contact';

  const keyChangedWarning = Boolean(
    engine.privateSettings.securityNotifications &&
      activeContact &&
      !activeContact.isEchoBot &&
      activeContact.verifiedFingerprint &&
      activeContact.liveKeyFingerprint &&
      activeContact.verifiedFingerprint !== activeContact.liveKeyFingerprint
  );

  const conversationHistory=activeContact?conversationMessages(engine.messages,engine.activeUid,activeContact.contactUid):[];
  const currentMessages=conversationHistory.filter(m=>!isPollVoteMessage(m));
  const visibleMessages=currentMessages.filter(m=>!chatSearch.trim()||messageSearchText(m).toLocaleLowerCase().includes(chatSearch.trim().toLocaleLowerCase()));
  const copyMessage=async (text:string)=>{try{await copyChatText(text);setActionStatus('Copied to clipboard.');}catch{setActionStatus('Clipboard unavailable. Select the message text to copy it.');}};
  const filteredContacts = publicContacts.filter(
    (c) =>
      (navTab==='chats'?(inboxFilter==='normal'?!c.inbox:c.inbox===inboxFilter):!c.inbox) &&
      (navTab!=='chats'||inboxFilter!=='normal'||Boolean(c.isArchived)===archivedOnly) &&
      (navTab!=='chats'||inboxFilter!=='normal'||!unreadOnly||Boolean(engine.unreadByPeer[c.contactUid])||c.manuallyUnread) &&
      (c.alias.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      c.paksapCode.toLowerCase().includes(searchQuery.trim().toLowerCase()))
  ).sort((a,b)=>Number(Boolean(b.isPinned))-Number(Boolean(a.isPinned)));

  const selectable=filteredContacts.filter(c=>!c.isEchoBot&&!c.inbox);
  const picked=publicContacts.filter(c=>selectedContacts.includes(c.contactUid)&&!c.isEchoBot);
  const toggleSelected=(uid:string)=>setSelectedContacts(prev=>prev.includes(uid)?prev.filter(x=>x!==uid):[...prev,uid]);
  const sharedContactsText=()=>picked.map(c=>c.alias+' · '+c.paksapCode+'\n'+publicOrigin(location.origin)+'/#connect='+encodeURIComponent(c.paksapCode)).join('\n\n');
  const bulkDelete=async()=>{
    if(!picked.length||!confirm('Remove '+picked.length+' selected contact(s)? Local chat history stays saved.'))return;
    setBulkBusy(true);let done=0;
    try{for(const c of picked){const result=await engine.deleteContact(c);if(result.ok)done++;}setActionStatus(done+' of '+picked.length+' contacts removed.');setSelectedContacts([]);setSelectingContacts(false);}
    finally{setBulkBusy(false);}
  };
  const bulkArchive=async()=>{
    setBulkBusy(true);let done=0;try{for(const c of picked){const r=await engine.updateChatOrganization(c,{isArchived:!archivedOnly});if(r.ok)done++;}setActionStatus(done+' chats updated.');setSelectedContacts([]);setSelectingContacts(false);}finally{setBulkBusy(false);}
  };
  const bulkShare=async()=>{const result=await shareText({title:'PAKSAP contacts',text:sharedContactsText()});setActionStatus(result==='copied'?'Contact links copied.':result==='unavailable'?'Sharing unavailable.':'Choose an app to share contacts.');};
  const forwardSelected=async(uid:string)=>{
    // Each contact card is a bounded text message with an exact PAKSAP ID.
    setBulkBusy(true);let sent=0;try{for(const c of picked){const r=await engine.sendMessage(c.alias+' · '+c.paksapCode+'\n'+publicOrigin(location.origin)+'/#connect='+encodeURIComponent(c.paksapCode),'text',uid);if(r.ok)sent++;}setActionStatus(sent+' contact links queued.');setForwardContacts(false);setSelectedContacts([]);setSelectingContacts(false);}finally{setBulkBusy(false);}
  };

  const manageRequest=async(action:'accept'|'spam'|'ignore')=>{
    if(!activeContact)return;
    if(action==='ignore'&&!confirm('Stop receiving new messages from this person? They will not appear in your blocked contacts. You can reconnect manually using their PAKSAP ID.'))return;
    const r=await engine.manageInboxContact(activeContact,action);
    if(!r.ok){setComposerError(r.error||'Could not update this conversation.');return;}
    setShowInfoDrawer(false);
    setInboxFilter(action==='spam'?'spam':'normal');setUnreadOnly(false);setArchivedOnly(false);setNavTab('chats');
    if(action==='ignore')setMobileShowChat(false);
    setActionStatus(action==='accept'?'Message request accepted.':action==='spam'?'Moved to spam.':'Future messages declined.');
  };
  const filteredCalls = publicCallHistory.filter(call=>callFilter==='all'||(callFilter==='missed'?['missed','declined','silenced'].includes(call.outcome):call.direction===callFilter)).filter((call) =>
    call.peerName.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    // Read the synchronous draft, not a render snapshot. A second submit of
    // the same draft sees the already-empty value, even within one React batch.
    const text=draftsRef.current[draftKey]||'';
    if (!text.trim() || isBlockedByMe || isRecordingVoice || engine.isAppLocked) return;
    if(e.nativeEvent instanceof KeyboardEvent && e.nativeEvent.isComposing)return;
    const decision=evaluateMessageSafety(text);
    if(decision!=='allow'){setEmojiOpen(false);setComposerError(safetyNotice(decision));composerInputRef.current?.focus({preventScroll:true});return;}
    const session=draftSessionRef.current,peer=engine.activePeerUid,key=draftKey,id=crypto.randomUUID();
    // Clear accepted text immediately. The engine independently serializes
    // encryption/persistence; a later result may never touch this draft.
    scrollToLatest();
    flushSync(()=>setComposerText(''));
    setPreparingTexts(prev=>({...prev,[key]:(prev[key]||0)+1}));
    composerInputRef.current?.focus({preventScroll:true});
    setEmojiOpen(false);setComposerError('');
    if(typingTimeoutRef.current)window.clearTimeout(typingTimeoutRef.current);
    engine.sendTyping(false);
    const failed=(error:string)=>{
      if(draftSessionRef.current!==session)return;
      setUnsentTexts(previous=>({...previous,[key]:[...(previous[key]||[]),{id,text,error}]}));
    };
    try {
      const result = await engine.sendMessage(text,'text',peer);
      if(!result.ok)failed(result.error||'Message could not be sent. Edit or retry it below.');
    } catch(error) {
      failed(error instanceof Error?error.message:'Message could not be sent.');
    }finally{if(draftSessionRef.current===session)setPreparingTexts(prev=>({...prev,[key]:Math.max(0,(prev[key]||0)-1)}));}
  };

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files=Array.from(event.target.files||[]);
    event.target.value = '';
    if (!files.length || isSending || fileBatchBusy.current || isBlockedByMe || isPending || engine.isAppLocked || pickerScope.current!==attachScope.current) return;
    pickerScope.current='';
    const session=draftSessionRef.current,key=draftKey;
    const current=()=>draftSessionRef.current===session&&fileBatchScope.current===key;
    fileBatchBusy.current=true;
    setIsSending(true);
    setFileProgress(0);
    setComposerError('');
    let sent=0,failed=0,lastError='';
    try {
      for(const [index,file] of files.entries()){
        if(!current())break;
        setFileBatchLabel(`File ${index+1} of ${files.length}: ${file.name}`);
        setFileProgress(0);
        try{
          const result=await engine.sendFile(file,percent=>{if(current())setFileProgress(percent);});
          if(result.ok)sent++;else{failed++;lastError=result.error||'File could not be sent.';}
        }catch(error){failed++;lastError=error instanceof Error?error.message:'File could not be sent.';}
      }
      if(current()&&failed)setComposerError(`${sent} of ${files.length} files queued. ${lastError}`);
    } finally {
      fileBatchBusy.current=false;
      setIsSending(false);
      setFileProgress(null);
      setFileBatchLabel('');
    }
  };

  const chooseAttachment=(accept='',capture=false)=>{
    const input=fileInputRef.current;
    if(!input||isSending||isRecordingVoice||isPending||isBlockedByMe)return;
    input.accept=accept;input.multiple=!capture;
    if(capture)input.setAttribute('capture','environment');else input.removeAttribute('capture');
    pickerScope.current=attachScope.current;
    closeAttach();setShowLocation(false);input.click();
  };
  const openAttachmentCamera=async()=>{
    if(matchMedia('(pointer:coarse)').matches||!navigator.mediaDevices?.getUserMedia){chooseAttachment('image/*,video/*',true);return;}
    setShowLocation(false);setAttachMode('camera');setComposerError('');
    const request=++cameraRequest.current,scope=attachScope.current;
    try{const stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
      if(request!==cameraRequest.current||scope!==attachScope.current){stream.getTracks().forEach(t=>t.stop());return;}
      cameraStream.current=stream;const video=cameraVideo.current;if(!video)throw Error('Camera preview unavailable.');video.srcObject=stream;await video.play();if(request===cameraRequest.current)setCameraReady(true);
    }catch{if(request===cameraRequest.current){cameraStream.current?.getTracks().forEach(t=>t.stop());cameraStream.current=null;setCameraReady(false);setComposerError('Camera unavailable. Choose a photo or video instead.');}}
  };
  const captureAttachmentPhoto=()=>{
    const video=cameraVideo.current;if(!video||!video.videoWidth||!cameraReady||isSending)return;
    const scope=attachScope.current,request=cameraRequest.current;
    const canvas=document.createElement('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;
    const context=canvas.getContext('2d');if(!context)return;context.drawImage(video,0,0);
    canvas.toBlob(async blob=>{if(!blob||scope!==attachScope.current||request!==cameraRequest.current||fileBatchBusy.current)return;
      fileBatchBusy.current=true;
      closeAttach();setIsSending(true);setFileProgress(0);setComposerError('');
      try{const result=await engine.sendFile(new File([blob],'photo-'+Date.now()+'.jpg',{type:'image/jpeg'}),setFileProgress);if(!result.ok&&scope===attachScope.current)setComposerError(result.error||'Photo could not be sent.');}
      catch(e){if(scope===attachScope.current)setComposerError(e instanceof Error?e.message:'Photo could not be sent.');}
      finally{fileBatchBusy.current=false;setIsSending(false);setFileProgress(null);}
    },'image/jpeg',0.9);
  };
  const sendAttachmentText=async(text:string)=>{
    if(isSending||isRecordingVoice||isPending||isBlockedByMe||!activeContact)return;
    const scope=attachScope.current,peer=activeContact.contactUid;
    if(attachMode==='poll'||attachMode==='event'){for(const value of [attachTitle,...attachOptions,attachPlace]){const decision=evaluateMessageSafety(value);if(decision!=='allow'){setComposerError(safetyNotice(decision));return;}}}
    setIsSending(true);setComposerError('');
    try{const result=await engine.sendMessage(text,'text',peer);if(attachScope.current!==scope)return;if(result.ok)closeAttach();else setComposerError(result.error||'Could not send.');}
    catch(error){if(attachScope.current===scope)setComposerError(error instanceof Error?error.message:'Could not send.');}
    finally{setIsSending(false);}
  };
  const renderPoll=(m:DecryptedMessage)=>{
    const poll=pollView(m,conversationHistory,engine.activeUid||'');if(!poll)return null;
    return <div className="space-y-2"><p className="text-xs opacity-80">Poll</p><p className="font-semibold break-words">{poll.question}</p>{poll.choices.map((c,i)=>{const selected=poll.selected===i;return <button key={i} type="button" aria-pressed={selected} disabled={selected||isSending||isPending||isBlockedByMe||isRecordingVoice||!!activeContact?.isEchoBot} onClick={()=>void sendAttachmentText(pollVoteText(m.id,i,c))} className="flex items-center gap-2 text-left w-full rounded-lg border border-current/20 p-2 text-sm disabled:opacity-70"><span>{selected?'●':'○'}</span><span className="flex-1 break-all">{c}</span>{poll.counts!==null&&<span>{poll.counts[i]}</span>}</button>;})}{poll.total!==null&&<p aria-live="polite" className="text-xs opacity-80">{poll.total} {poll.total===1?'vote':'votes'}</p>}</div>;
  };
  const handleFileDownload = async (plaintext: string) => {
    setComposerError('');
    const release=holdAppUpdate();
    try{
      const result = await engine.downloadFile(plaintext);
      if (!result.ok) setComposerError(result.error || 'File could not be downloaded.');
    }finally{release();}
  };

  const handleComposerChange = (val: string) => {
    setComposerError('');
    setComposerText(val);
    engine.sendTyping(val.trim().length > 0);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      engine.sendTyping(false);
    }, 1800);
  };

  const insertEmoji=(emoji:string)=>{
    const input=composerInputRef.current;
    if(!input)return;
    const start=input.selectionStart??composerText.length,end=input.selectionEnd??start;
    const next=composerText.slice(0,start)+emoji+composerText.slice(end);
    handleComposerChange(next);
    input.focus({preventScroll:true});
    requestAnimationFrame(()=>{if(composerInputRef.current===input)input.setSelectionRange(start+emoji.length,start+emoji.length);});
  };

  const handleCopyMyCode = async () => {
    try {
      await copyChatText(engine.profile!.paksapCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setActionStatus('Clipboard unavailable. Select your PAKSAP ID to copy it.');
    }
  };

  const handleShareMyCode=async()=>{
    const text='Connect with me on PAKSAP. My ID: '+engine.profile!.paksapCode+'\n'+publicOrigin(location.origin)+'/#connect='+encodeURIComponent(engine.profile!.paksapCode);
    const result=await shareText({title:'Connect on PAKSAP',text});
    if(result==='copied')setActionStatus('Invitation copied. Paste it into any app.');
    else if(result==='opened')setActionStatus('Choose an app to share your invitation.');
    else if(result==='unavailable'){setActionStatus('Sharing unavailable. Copy your ID to send it manually.');}
  };

  const liveSharingActive=social.enabled||Object.keys(social.shares).length>0;
  const publicReelsAllowed=youtubeReelsAllowed(reels.ready,reels.online,reels.privacy.view);
  const publicReelsNav=<PublicReelsLink navigation allowed={publicReelsAllowed}/>;
  const navItems: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    { id: 'chats', label: 'Chats', icon: <MessageSquare className="w-5 h-5" /> },
    { id: 'updates', label: 'Updates', icon: <CircleDashed className="w-5 h-5" /> },
    { id: 'calls', label: 'Calls', icon: <PhoneCall className="w-5 h-5" /> },
    { id: 'contacts', label: 'Contacts', icon: <Users className="w-5 h-5" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-5 h-5" /> },
  ];

  return (
    <div className="paksap-workspace w-full bg-[#0B141A] text-[#E9EDEF] flex flex-col min-[960px]:flex-row overflow-hidden">
      {!engine.isAppLocked&&<ChatgptConnectionPanel key={engine.activeUid} user={isOwnedUser(engine.firebaseUser)?engine.firebaseUser:undefined} name={engine.profile.displayName}/>}
      {actionStatus&&<div role="status" className="fixed bottom-[max(100px,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[80] w-max max-w-[90vw] rounded-xl bg-[#17383d] text-[#f1fffd] border border-[#396169] px-4 py-3 text-sm shadow-lg">{actionStatus}</div>}
      {engine.lastAlert&&!hiddenIds.has(engine.lastAlert.peerUid)&&!engine.isAppLocked&&<div role="status" className="fixed z-[60] top-[max(12px,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 w-[min(92%,24rem)] bg-[#202C33] border border-[#34505b] rounded-xl shadow-xl flex items-center gap-2 p-3"><Bell className="w-5 h-5 shrink-0 text-[#00A884]"/><button className="flex-1 min-w-0 text-left text-sm" onClick={()=>{setGroupChatId('');engine.setActivePeerUid(engine.lastAlert!.peerUid);setNavTab('chats');setMobileShowChat(true);engine.dismissAlert();}}>{engine.lastAlert.kind==='contact'?'New contact request':'New encrypted message'}</button><button className="text-xs text-[#AEBAC1] shrink-0" onClick={engine.dismissAlert}>Dismiss</button></div>}
      {engine.authError&&<div role="alert" className="fixed z-[70] top-4 left-1/2 -translate-x-1/2 w-[min(90vw,32rem)] rounded-lg bg-[#44232A] border border-[#EA4335] px-4 py-3 text-sm shadow-xl flex gap-3 items-center"><span className="flex-1">{engine.authError}</span><button aria-label="Dismiss alert" onClick={engine.dismissAuthError} className="min-w-9 min-h-9 grid place-items-center shrink-0"><X size={19}/></button></div>}
      {exitControls}
      {privatePanel&&privatePanel.owner===engine.activeUid&&engine.firebaseUser&&!engine.isAppLocked&&<HiddenContactsPanel key={engine.activeUid} lock={hiddenLock} contacts={engine.contacts} blocked={engine.blockedUidSet} save={engine.saveHiddenContacts} preferenceOnly={privatePanel.preferences} onClose={closePrivate} onChat={peer=>{
        if(!hiddenIds.has(peer)||!engine.activeUid)return;
        setPrivatePanel(null);setPrivateGrant({owner:engine.activeUid,peer});setNavTabState('chats');setMobileShowChatState(true);setSearchQuery('');setShowInfoDrawer(false);setGroupChatId('');engine.setActivePeerUid(peer);
      }}/>}
      {!engine.activeCall&&!groupCallActive&&engine.rejoinCandidate&&!hiddenIds.has(engine.rejoinCandidate.peerUid)&&engine.contacts.some(c=>c.contactUid===engine.rejoinCandidate?.peerUid)&&<section aria-label="Interrupted call" className="fixed z-[55] top-[max(8px,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 w-[min(94vw,26rem)] rounded-xl border border-[var(--ps-line)] bg-[var(--ps-surface)] text-[var(--ps-text)] p-3 shadow-xl"><div className="flex gap-2 items-start"><div className="min-w-0 flex-1"><p className="font-semibold text-sm">Interrupted {engine.rejoinCandidate.mediaType==='video'?'video':'voice'} call</p><p className="text-xs text-[var(--ps-muted)] break-words">{engine.contacts.find(c=>c.contactUid===engine.rejoinCandidate?.peerUid)?.alias} · {online&&!engine.canRejoin?'Connecting to Paksap…':engine.presenceMap[engine.rejoinCandidate.peerUid]?.online?'Available to rejoin':online?'Try again when your contact is available':'Reconnect to the internet to rejoin'}</p></div><button type="button" aria-label="Dismiss interrupted call" onClick={engine.dismissRejoin} className="min-w-10 min-h-10 grid place-items-center"><X size={18}/></button></div><button type="button" disabled={!online||!engine.canRejoin} onClick={()=>void engine.rejoinCall()} className="w-full mt-2 min-h-11 rounded-lg font-semibold bg-[var(--ps-primary)] text-[var(--ps-on-primary)] disabled:opacity-50">Rejoin call</button></section>}
      {voice.state&&<section role="region" aria-label="Ongoing voice playback" className="paksap-voice-dock">
        <button type="button" aria-label={voice.state.playing?'Pause voice playback':'Resume voice playback'} onClick={voice.toggle} className="paksap-voice-play">{voice.state.playing?<Pause size={20}/>:<Play size={20}/>}</button>
        <div className="paksap-voice-track"><div className="paksap-voice-time"><span>Voice note</span><span>{formatPlaybackTime(voice.state.elapsed)}{voice.state.duration>0?' / '+formatPlaybackTime(voice.state.duration):''}</span></div>
          {voice.state.duration>0?<input type="range" aria-label="Voice playback progress" aria-valuetext={formatPlaybackTime(voice.state.elapsed)+' of '+formatPlaybackTime(voice.state.duration)} min={0} max={voice.state.duration} step={0.1} value={Math.min(voice.state.elapsed,voice.state.duration)} onChange={e=>voice.seek(Number(e.target.value))}/>:<progress aria-label="Voice playback progress" className="w-full"/>}
        </div>
        <button type="button" aria-label={'Playback speed '+voice.state.speed+'x; change speed'} title="Change playback speed" onClick={voice.changeSpeed} className="paksap-voice-speed">{voice.state.speed}×</button>
        <button type="button" aria-label="Stop voice playback" title="Stop voice playback" onClick={voice.stop} className="paksap-voice-stop"><X size={21}/></button>
      </section>}
      {Object.entries(social.requests).filter(([peer,r])=>!hiddenIds.has(peer)&&r.direction==='incoming'&&!(peer===engine.activePeerUid&&navTab==='chats'&&(mobileShowChat||wideLayout)&&!showInfoDrawer)).slice(0,1).map(([peer])=><button key={peer} type="button" className="ps-location-alert" onClick={()=>{setNavTab('chats');setGroupChatId('');engine.setActivePeerUid(peer);setMobileShowChat(true);requestAnimationFrame(scrollToLatest);}}><MapPin size={20}/><span className="flex-1 text-left">Location request from {engine.contacts.find(c=>c.contactUid===peer)?.alias||'a contact'}. View request.</span></button>)}


      {/* Desktop Left Navigation Rail */}
      <aside className="paksap-desktop-rail hidden min-[960px]:flex w-[68px] shrink-0 bg-[#202C33] border-r border-[#2A3942] flex-col items-center justify-between py-4">
        <div className="flex flex-col items-center gap-4 w-full">
          {logoShortcutAllowed?<button type="button" aria-label="Paksap" onClick={openLogoPrivate} className="w-12 h-12 shrink-0 p-0 bg-transparent border-0 rounded-lg focus-visible:ring-2 focus-visible:ring-[#42dbc0]"><img src="/paksap-icon-192.png" alt="" className="w-12 h-12 object-contain paksap-brand-mark"/></button>:<img src="/paksap-icon-192.png" alt="PAKSAP" className="w-12 h-12 object-contain paksap-brand-mark"/>}

          <nav aria-label="Main navigation" className="paksap-desktop-nav flex flex-col items-center gap-2 w-full px-2">
            {navItems.map((item) => {
              const active = navTab === item.id || ((navTab==='reels'||navTab==='blocked')&&item.id==='settings');
              return (
                <button
                  key={item.id}
                  data-nav={item.id} aria-current={active?'page':undefined}
                  onClick={() => {
                    setNavTab(item.id);
                    setSearchQuery('');
                    setMobileShowChat(false);
                  }}
                  title={item.id==='settings'&&liveSharingActive?'Settings · live location sharing active':item.label}
                  aria-label={item.label}
                  className={`paksap-desktop-nav-button w-11 h-11 rounded-xl flex items-center justify-center transition-colors relative ${
                    active
                      ? 'bg-[#2A3942] text-[#00A884]'
                      : 'text-[#8696A0] hover:text-[#E9EDEF] hover:bg-[#2A3942]/60'
                  }`}
                >
                  <span className="paksap-nav-glyph" aria-hidden="true">{item.icon}{item.id==='settings'&&liveSharingActive&&<span className="ps-live-nav-dot" title="Live location sharing active"/>}</span>
                  {item.id==='chats'&&requestCount>0&&<span className="paksap-request-dot" title={requestCount+' pending requests'} aria-label={requestCount+' pending requests'}/>}{item.id === 'chats' && unreadTotal > 0 && <span className="absolute top-0 right-0 text-[10px] bg-[#00A884] text-[#0B141A] rounded-full min-w-4 px-1">{Math.min(unreadTotal,99)}</span>}
                  <span className="paksap-desktop-nav-label">{item.label}</span>
                </button>
              );
            })}
            {wideLayout&&publicReelsNav}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-3">
          {engine.privateSettings.appLockEnabled && (
            <button
              onClick={() => engine.setIsAppLocked(true)}
              title="Lock Paksap"
              aria-label="Lock Paksap"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-[#8696A0] hover:text-[#E9EDEF] hover:bg-[#2A3942]"
            >
              <Lock className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={openMyProfile}
            title={engine.profile.displayName}
            className="w-9 h-9 rounded-full bg-[#111B21] border border-[#2A3942] overflow-hidden flex items-center justify-center text-xs font-semibold text-[#E9EDEF]"
          >
            {engine.profile.photoUrl ? (
              <img
                src={engine.profile.photoUrl}
                alt={engine.profile.displayName}
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <MonogramAvatar name={engine.profile.displayName}/>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      {navTab === 'reels' ? <ReelPanel reels={{...reels,results:reels.results.filter(r=>!hiddenIds.has(r.uid))}} onBack={()=>setNavTab('settings')} allowSponsors={promotions.settings?.view.scope==='worldwide'}/> : navTab === 'updates' ? <UpdatesView social={publicSocial} contacts={publicContacts} name={engine.profile.displayName} photo={engine.profile.photoUrl} offlineNotice={offlineNotice} promotionSection={<><a href="https://chatgpt.com/" target="_blank" rel="noreferrer" className="ps-social-secondary">Open ChatGPT (your own account)</a><PromotionDirectory promotions={promotions} blocked={new Set([...engine.blockedUidSet,...hiddenIds])} onProfile={openMyProfile} onContact={async listing=>{
        if(hiddenIds.has(listing.uid))return {ok:false,error:'Open this contact from your private area.'};
        if(engine.blockedUidSet.has(listing.uid))return {ok:false,error:'Unblock this contact before opening the chat.'};
        const existing=engine.contacts.find(c=>c.contactUid===listing.uid);
        const result=existing?(engine.setActivePeerUid(existing.contactUid),{ok:true}):await engine.addContactByCode(listing.code);
        if(result.ok){setNavTab('chats');setMobileShowChat(true);}return result;
      }}/></>}/> : navTab === 'settings' ? (
        <Suspense fallback={<div className="flex-1 flex items-center justify-center text-[#AEBAC1]">Loading settings...</div>}>
          <SettingsView
          businessSettings={<BusinessProfileSettings promotions={promotions}/>}
          locationSettings={<>{offlineNotice}{engine.firebaseUser&&<section className="rounded-xl border border-[var(--ps-line)] bg-[var(--ps-surface)] p-4 space-y-3"><h2 className="font-semibold flex gap-2 items-center"><Lock size={18}/> Private contacts</h2><button type="button" className="ps-social-secondary" onClick={()=>openPrivate()}>Open private contacts</button><button type="button" className="ps-social-secondary" onClick={()=>openPrivate(true)}>Paksap logo shortcut: {hiddenLock?.profileShortcut===false?'Off':'On'}</button></section>}<StatusPrivacySettings social={publicSocial}/><a className="ps-social-secondary" href="https://paksap.com/random" target="_blank" rel="noopener noreferrer">Random video chat (18+)</a><button type="button" className="ps-social-secondary" onClick={()=>setNavTab('reels')}>Manage saved reels</button><PromotionPrivacySettings promotions={promotions}/><LocationSettings social={social} contactCount={engine.contacts.filter(c=>social.canShare(c.contactUid)).length}/></>}
          profileFocus={profileFocus}
          appearance={appearance} onAppearanceChange={setAppearance} wallpaperImage={wallpaper.image} wallpaperLoading={wallpaper.loading} onWallpaperChange={wallpaper.change}
          profile={engine.profile}
          privateSettings={engine.privateSettings}
          blockedList={publicBlocked}
          linkedDevices={engine.linkedDevices}
          isLinkedPcSession={engine.isLinkedPcSession}
          pcSessionExpiresAt={engine.linkedPcSession?.sessionExpiresAt}
          onOpenLinkScanner={() => setShowLinkScanner(true)}
          onRevokeDevice={engine.revokeLinkedDevice}
          onPcLogout={engine.logoutLinkedPc}
          onUpdateProfile={engine.updateProfileInfo}
          onUpdateProfileMedia={engine.updateProfileMedia} profileMediaShared={Boolean(engine.profileMediaShared)}
          onUpdatePrivacy={engine.updatePrivacy}
          onUpdatePrivateSettings={engine.updatePrivateSettings}
          onUnblockUser={engine.unblockUser}
          firstPartyAccount={engine.firstPartyAccount}
          accountUser={isOwnedUser(engine.firebaseUser)?engine.firebaseUser:undefined}
          onRotateIdentityKeys={engine.rotateMyIdentityKeys}
          onLockNow={() => engine.setIsAppLocked(true)}
          onSignOut={engine.signOut}
          />
        </Suspense>
      ) : (
        <div className="paksap-chat-workspace flex-1 flex min-w-0 min-h-0 overflow-hidden" data-contact-open={Boolean(activeContact&&showInfoDrawer)}>
          {/* Middle Sidebar List */}
          <section
            className={`${
              mobileShowChat ? 'hidden min-[960px]:flex' : 'flex'
            } paksap-sidebar w-full min-[960px]:w-[min(32vw,340px)] shrink-0 bg-[#111B21] border-r border-[#2A3942] flex-col min-h-0`}
          >
            <header className="paksap-workspace-header">
              <h1 className="paksap-workspace-title" title={navTab==='chats'?'Paksap':navTab==='calls'?'Calls':navTab==='contacts'?'Contacts':'Blocked Contacts'}>
                {navTab==='chats'?<>{logoShortcutAllowed?<button type="button" aria-label="Paksap" onClick={openLogoPrivate} className="inline-flex items-center justify-center shrink-0 p-0 bg-transparent border-0 rounded-md focus-visible:ring-2 focus-visible:ring-[#42dbc0]"><img src="/paksap-icon-192.png?v=3" alt="" className="paksap-workspace-logo"/></button>:<img src="/paksap-icon-192.png?v=3" alt="" className="paksap-workspace-logo"/>}<span>Paksap</span></>:
                  <span>{navTab==='calls'?'Calls':navTab==='contacts'?'Contacts':'Blocked Contacts'}</span>}
              </h1>

              <div className="paksap-header-actions">
              <a href="/downloads.html" data-paksap-install aria-label="Install PAKSAP" title="Install PAKSAP" className="paksap-header-download"><Download size={18}/><span>Install</span></a>
              <button type="button" aria-label="Workspace menu" aria-expanded={showWorkspaceMenu} onClick={()=>setShowWorkspaceMenu(v=>!v)} className="paksap-header-menu"><Menu size={22}/></button>
              {showWorkspaceMenu&&<div role="menu" className="absolute z-50 top-full right-0 mt-2 w-60 max-h-[65dvh] overflow-auto p-1 bg-[#202C33] border border-[#34505b] rounded-xl shadow-2xl">
                <div className="px-3 py-2 border-b border-[#34505b] text-xs text-[#AEBAC1]"><p className="font-semibold">My Paksap ID{engine.isLinkedPcSession?' · Linked device':''}</p><p className="font-mono text-[#00A884] break-all mt-1">{engine.profile.paksapCode}</p></div>
                <button role="menuitem" type="button" onClick={openIndependentP2P} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><ShieldCheck size={17}/> Independent device calling · {discoveryLabel(independentState)}</button>
                <button role="menuitem" type="button" onClick={()=>{setShowWorkspaceMenu(false);void handleCopyMyCode();}} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><Copy size={17}/> Copy my ID</button>
                <button role="menuitem" type="button" onClick={()=>{setShowWorkspaceMenu(false);void handleShareMyCode();}} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><Share2 size={17}/> Share my ID</button>
                {!engine.isLinkedPcSession&&<><button role="menuitem" type="button" onClick={()=>{setShowWorkspaceMenu(false);setQuickBackup('backup');}} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><CloudUpload size={17}/> Back up</button><button role="menuitem" type="button" onClick={()=>{setShowWorkspaceMenu(false);setQuickBackup('restore');}} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><CloudDownload size={17}/> Restore</button><button role="menuitem" type="button" onClick={()=>{setShowWorkspaceMenu(false);setShowLinkScanner(true);}} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><Link2 size={17}/> Link device</button></>}
                <button role="menuitem" type="button" onClick={()=>{setShowWorkspaceMenu(false);setNewGroupOpen(true);}} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><Users size={17}/> New group</button>
                {(navTab==='contacts'||navTab==='chats')&&<button role="menuitem" type="button" onClick={()=>{setShowWorkspaceMenu(false);setSelectingContacts(true);}} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><Check size={17}/> Select contacts</button>}
                <button role="menuitem" type="button" onClick={()=>{setSearchQuery('');setNavTab('blocked');setMobileShowChat(false);setShowWorkspaceMenu(false);}} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><Ban size={17}/> Blocked contacts{publicBlocked.length>0?' ('+publicBlocked.length+')':''}</button>
                <button role="menuitem" type="button" aria-label="Exit PAKSAP" onClick={()=>{setShowWorkspaceMenu(false);openExit();}} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><LogOut size={17}/> Exit Paksap</button>
                <button role="menuitem" type="button" onClick={()=>setShowWorkspaceMenu(false)} className="w-full flex gap-2 text-left items-center p-3 rounded-lg hover:bg-[#2A3942]"><X size={17}/> Close</button>
              </div>}
              <button type="button" onClick={openMyProfile} aria-label="Open My Profile" title="My Profile" className="paksap-header-profile bg-[#183C37] text-[#9AF0CF] grid place-items-center overflow-hidden font-semibold focus-visible:ring-2 focus-visible:ring-[#42dbc0]">
                {engine.profile.photoUrl?<img src={engine.profile.photoUrl} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer"/>:<MonogramAvatar name={engine.profile.displayName}/>}
              </button></div>
            </header>
            {offlineNotice}

            {/* Search Bar */}
            <div className="paksap-inbox-search-wrap p-3">
              <div className="paksap-inbox-search flex items-center gap-2.5 px-3 py-2 bg-[#202C33] rounded-lg">
                <Search className="w-4 h-4 text-[#8696A0] shrink-0" />
                <input
                  type="text"
                  enterKeyHint="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search chats and contacts"
                  placeholder={navTab==='calls'?'Search calls':navTab==='blocked'?'Search blocked contacts':'Search by name or ID'}
                  onKeyDown={e=>{if(e.key==='Escape')setSearchQuery('');}}
                  className="w-full min-w-0 bg-transparent text-base sm:text-sm text-[#E9EDEF] placeholder:text-[#8696A0] focus:outline-none"
                />
                {searchQuery&&<button type="button" className="paksap-search-clear" aria-label="Clear search" onClick={()=>setSearchQuery('')}><X size={17}/></button>}
              </div>
              {(navTab==='chats'||navTab==='contacts')&&!selectingContacts&&<button type="button" className="ps-select-shortcut" disabled={inboxFilter!=='normal'} aria-label="Select contacts" title="Select contacts" onClick={()=>setSelectingContacts(true)}><Check size={17}/><span>Select</span></button>}
            </div>

            {navTab==='chats'&&(
              <div className="paksap-inbox-filters">
                <div role="group" aria-label="Chat filters">
                  <button type="button" aria-pressed={inboxFilter==='normal'&&!unreadOnly&&!archivedOnly}
                    onClick={()=>{setInboxFilter('normal');setUnreadOnly(false);setArchivedOnly(false);}}>All</button>
                  <button type="button" aria-pressed={inboxFilter==='normal'&&unreadOnly&&!archivedOnly}
                    onClick={()=>{setInboxFilter('normal');setUnreadOnly(true);setArchivedOnly(false);}}>
                    Unread{unreadTotal>0&&<span className="ps-filter-count">{' ('+Math.min(unreadTotal,99)+')'}</span>}
                  </button>
                  <button type="button" aria-pressed={inboxFilter==='request'}
                    onClick={()=>{setInboxFilter('request');setMobileShowChat(false);}}>
                    Requests{requestCount>0&&<span className="ps-filter-count">{' ('+requestCount+')'}</span>}
                  </button>
                  <button type="button" aria-pressed={inboxFilter==='normal'&&archivedOnly} aria-label="Archive" title="Archive"
                    onClick={()=>{setInboxFilter('normal');setArchivedOnly(true);setUnreadOnly(false);}}>
                    <Archive size={17} aria-hidden="true"/><span className="ps-filter-label">Archive</span>
                  </button>
                  <button type="button" aria-pressed={inboxFilter==='spam'} title="Spam" aria-label={spamCount?'Spam ('+spamCount+')':'Spam'}
                    onClick={()=>{setInboxFilter('spam');setMobileShowChat(false);}}>
                    <ShieldAlert size={17} aria-hidden="true"/><span className="ps-filter-label">Spam</span>{spamCount>0&&<span className="ps-filter-count">{' ('+spamCount+')'}</span>}
                  </button>
                </div>
              </div>
            )}
            {(navTab==='chats'||navTab==='contacts')&&selectingContacts&&<div className="paksap-selection-bar px-3 py-2 flex flex-wrap items-center gap-2">

                <span className="text-xs font-semibold">{picked.length} selected</span>
                <button type="button" onClick={()=>setSelectedContacts(selectable.every(c=>selectedContacts.includes(c.contactUid))?[]:selectable.map(c=>c.contactUid))} className="px-2 py-2 rounded-lg bg-[#202C33] text-xs">{selectable.length&&selectable.every(c=>selectedContacts.includes(c.contactUid))?'Deselect all':'Select all'}</button>
                <button aria-label="Cancel contact selection" type="button" onClick={()=>{setSelectingContacts(false);setSelectedContacts([]);}} className="p-2"><X size={18}/></button>
                {picked.length>0&&<><button type="button" disabled={!engine.firebaseUser} onClick={()=>void setContactPicture(picked.map(c=>c.contactUid),'hidden')} className="min-h-10 px-2 text-xs rounded-lg border border-[#34505b]">Hide pictures</button><button type="button" disabled={!engine.firebaseUser} onClick={()=>void setContactPicture(picked.map(c=>c.contactUid),'original')} className="min-h-10 px-2 text-xs rounded-lg border border-[#34505b]">Restore pictures</button><button disabled={bulkBusy||!engine.firebaseUser} type="button" onClick={()=>void bulkDelete()} className="p-2 rounded-lg text-red-200" aria-label="Delete selected contacts"><Trash2 size={18}/></button><button type="button" onClick={()=>void bulkShare()} className="p-2 rounded-lg" aria-label="Share selected contacts"><Share2 size={18}/></button><button type="button" onClick={()=>setForwardContacts(true)} className="p-2 rounded-lg" aria-label="Forward selected contacts"><Send size={18}/></button>{navTab==='chats'&&<button type="button" disabled={bulkBusy||!engine.firebaseUser} onClick={()=>void bulkArchive()} className="p-2 rounded-lg" aria-label="Archive selected chats"><Archive size={18}/></button>}</>}
            </div>}
            {/* List Body */}
            <div className="paksap-inbox-list flex-1 min-h-0 overflow-y-auto">
              {navTab==='chats'&&inboxFilter==='normal'&&!archivedOnly&&!unreadOnly&&workspaceGroups.filter(g=>g.name.toLowerCase().includes(searchQuery.toLowerCase())).map(g=><button type="button" key={g.id} data-active-chat={activeGroup?.id===g.id} aria-label={'Open group '+g.name} disabled={selectingContacts} className="paksap-inbox-row ps-group-inbox-row w-full flex items-center text-left" onClick={()=>{if(selectingContacts)return;setGroupChatId(g.id);setGroupNotice('');setShowInfoDrawer(false);setMobileShowChat(true);engine.setViewedPeer('');}}><span className="ps-group-icon"><Users size={19}/></span><div className="flex-1 min-w-0"><span className="paksap-inbox-name block truncate">{g.name}</span><span className="text-xs block truncate">{g.members.length} members</span></div></button>)}
              {navTab==='chats'&&!filteredContacts.length&&!workspaceGroups.some(g=>inboxFilter==='normal'&&!archivedOnly&&!unreadOnly&&g.name.toLowerCase().includes(searchQuery.toLowerCase()))&&<div className="paksap-inbox-empty"><MessageSquare size={28}/><p>{searchQuery?'No matching contacts.':inboxFilter==='spam'?'No spam conversations.':inboxFilter==='request'?'No pending message requests.':archivedOnly?'No archived chats.':unreadOnly?'No unread chats.':'No conversations yet.'}</p>{searchQuery?<button type="button" onClick={()=>setSearchQuery('')}>Reset search</button>:inboxFilter==='normal'&&!unreadOnly&&!archivedOnly?<button type="button" onClick={()=>setShowAddModal(true)}><UserPlus size={17}/> Add your first contact</button>:<button type="button" onClick={()=>{setInboxFilter('normal');setUnreadOnly(false);setArchivedOnly(false);}}>Show all chats</button>}</div>}
              {navTab === 'chats' &&
                filteredContacts.map((c) => {
                  const isSelected = !activeGroup&&activeContact?.contactUid === c.contactUid;
                  const blocked = engine.blockedUidSet.has(c.contactUid);
                  const masked = applyWhatsAppPrivacyMask({
                    profile: {
                      uid: c.contactUid,
                      displayName: c.alias,
                      paksapCode: c.paksapCode,
                      about: c.about || '',
                      photoUrl: c.photoUrl || '',
                      identityKeyPub: c.identityKeyPub || '',
                      ecdhKeyPub: c.ecdhKeyPub || '',
                      keyFingerprint: c.verifiedFingerprint,
                      privacyLastSeen: c.privacyLastSeen || 'everyone',
                      privacyPhoto: c.privacyPhoto || 'everyone',
                      privacyAbout: c.privacyAbout || 'everyone',
                      privacyCalls: c.privacyCalls || 'everyone',
                      readReceipts: c.readReceipts ?? true,
                    },
                    isBlocked: blocked,
                    viewerIsKnownContact: !c.inbox,
                  });

                  const presence=engine.presenceMap[c.contactUid];
                  const showOnline=!blocked&&!c.isEchoBot&&presence?.online&&!presence.hidden;
                  const visiblePhoto=contactPicture(c,c.isEchoBot?'/paksap-icon-192.png?v=3':masked.photoUrl,Boolean(engine.privateSettings?.hideContactPictures),blocked);
                  return (
                    <button
                      key={c.contactUid}
                      aria-pressed={selectingContacts?selectedContacts.includes(c.contactUid):undefined}
                      data-active-chat={isSelected&&!selectingContacts}
                      onClick={() => {
                        if(selectingContacts){if(!c.isEchoBot)toggleSelected(c.contactUid);return;}
                        setGroupChatId('');engine.setActivePeerUid(c.contactUid);
                        if(c.manuallyUnread)void engine.updateChatOrganization(c,{manuallyUnread:false});
                        setMobileShowChat(true);
                      }}
                      className={`paksap-inbox-row w-full px-4 py-3.5 flex items-center gap-3.5 text-left transition-colors ${
                        isSelected ? 'bg-[#2A3942]/70' : 'hover:bg-[#182229]'
                      }`}
                    >
                      {selectingContacts&&!c.isEchoBot&&<span className={"w-5 h-5 shrink-0 border rounded grid place-items-center "+(selectedContacts.includes(c.contactUid)?'bg-[#00A884] text-[#0B141A]':'border-[#8696A0]')}>{selectedContacts.includes(c.contactUid)&&<Check size={14}/>}</span>}
                      <div className="ps-inbox-portrait" data-online={Boolean(showOnline)}>
                        <span className="ps-inbox-image">
                          {visiblePhoto ? (
                            <img
                              src={visiblePhoto}
                              alt={c.alias}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <MonogramAvatar name={c.alias}/>
                          )}
                        </span>
                      </div>
                      <div className="ps-inbox-details flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="paksap-inbox-name text-sm font-medium text-[#E9EDEF] truncate">
                            {c.isPinned&&<Pin size={12} className="inline mr-1 text-[#00A884]"/>}{c.alias}
                          </span>
                          {(!!engine.unreadByPeer[c.contactUid]||c.manuallyUnread)&&<span className="ps-unread-badge">{Math.min(Math.max(engine.unreadByPeer[c.contactUid]||0,c.manuallyUnread?1:0),99)}</span>}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-[#8696A0] mt-0.5 truncate">
                          {blocked ? (
                            <span className="text-[#EA4335]">Blocked</span>
                          ) : (
                            <>
                              <Lock className="w-3 h-3 text-[#00A884] shrink-0" />
                              <span className="truncate">
                                {c.isEchoBot
                                  ? 'Practice messaging and calls'
                                  : presence && !presence.hidden ? (presence.online?'Online':'Offline') : masked.about || 'End-to-end encrypted'}
                              </span>
                            </>
                          )}
                          <span className="paksap-inbox-code text-[11px] font-mono text-[#8696A0] shrink-0" title={c.paksapCode}>
                            {c.paksapCode}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}

              {navTab === 'calls' && (
                <>
                  <button id="paksap-device-calls" type="button" onClick={openIndependentP2P} className="mx-3 mt-3 p-3 rounded-xl border border-blue-400/40 text-[var(--ps-text)] flex items-center gap-3 text-left"><ShieldCheck size={22}/><span><strong className="block">Independent device calls</strong><small>{discoveryLabel(independentState)} · Use device IDs for direct audio and video</small></span></button>
                  <div className="px-3 pt-3 pb-2 border-b border-[#2A3942] space-y-2">
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter call history">{(['all','missed','incoming','outgoing'] as const).map(filter=><button key={filter} type="button" aria-pressed={callFilter===filter} onClick={()=>setCallFilter(filter)} className={`rounded-full px-3 py-2 text-xs capitalize border ${callFilter===filter?'bg-[#183C37] border-[#327B69] text-[#9AF0CF]':'bg-[#202C33] border-[#2A3942] text-[#AEBAC1]'}`}>{filter}</button>)}</div>
                    {!engine.isLinkedPcSession&&publicCallHistory.length>0&&<button type="button" disabled={callDeleteBusy} onClick={async()=>{
                      if(!window.confirm('Clear visible call history on this device? Private call history, chats and contacts will not be deleted.'))return;
                      setCallDeleteBusy(true);try{const result=await engine.removeCallHistory();setCallHistoryNotice(result.ok?'Call history cleared.':result.error||'Unable to clear history.');}finally{setCallDeleteBusy(false);}
                    }} className="w-full py-2.5 inline-flex items-center justify-center gap-2 rounded-lg border border-red-400/30 text-[#EA4335] text-xs font-medium"><Trash2 size={16}/> Clear call history</button>}
                    {callHistoryNotice&&<p role="status" className="text-xs text-[#AEBAC1]">{callHistoryNotice}</p>}
                  </div>

                  {filteredCalls.length === 0 ? (
                    <div className="p-6 text-center space-y-3">
                      <p className="text-xs text-[#8696A0]">
                        {publicCallHistory.length?'No calls match this filter.':'No call history on this device yet.'}
                      </p>
                      <button
                        onClick={() => void engine.startCall('video','echo_vault_bot')}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-[#00A884] text-[#0B141A] text-xs font-semibold rounded-lg hover:bg-[#06CF9C]"
                      >
                        <Video className="w-3.5 h-3.5" />
                        Test Video Call
                      </button>
                    </div>
                  ) : (
                    filteredCalls.map((call) => {
                      const blocked = engine.blockedUidSet.has(call.peerUid)||!engine.contacts.some(c=>c.contactUid===call.peerUid)&&call.peerUid!=='echo_vault_bot';
                      return (
                        <div
                          key={call.id}
                          className="ps-person-row px-3 sm:px-4 py-3.5 flex items-center justify-between gap-1.5 hover:bg-[#182229]"
                        >
                          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-full bg-[#202C33] flex items-center justify-center shrink-0">
                              {call.outcome === 'missed' ||
                              call.outcome === 'declined' ||
                              call.outcome === 'silenced' ? (
                                <PhoneMissed className="w-4 h-4 text-[#EA4335]" />
                              ) : call.direction === 'incoming' ? (
                                <PhoneIncoming className="w-4 h-4 text-[#00A884]" />
                              ) : (
                                <PhoneOutgoing className="w-4 h-4 text-[#00A884]" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-[#E9EDEF] truncate">
                                {call.peerName}
                              </p>
                              <div className="flex items-center gap-1.5 text-xs text-[#8696A0] tabular-nums">
                                <span>{call.outcome}</span>
                                <span aria-hidden="true">·</span>
                                <span>{call.durationSeconds}s</span>
                                <time className="truncate" title={new Date(call.createdAtMs).toLocaleString()}>{new Date(call.createdAtMs).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</time>
                                {call.sasCode && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono">{call.sasCode}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              disabled={blocked}
                              onClick={() => {
                                setGroupChatId('');engine.setActivePeerUid(call.peerUid);
                                void engine.startCall('audio',call.peerUid);
                              }}
                              data-paksap-action="call" aria-label={`Voice call ${call.peerName}`}
                              className="p-2 text-[#00A884] hover:bg-[#202C33] rounded-lg disabled:opacity-30"
                            >
                              <PhoneCall className="w-4 h-4" />
                            </button>
                            <button
                              disabled={blocked}
                              onClick={() => {
                                setGroupChatId('');engine.setActivePeerUid(call.peerUid);
                                void engine.startCall('video',call.peerUid);
                              }}
                              data-paksap-action="call" aria-label={`Video call ${call.peerName}`}
                              className="p-2 text-[#00A884] hover:bg-[#202C33] rounded-lg disabled:opacity-30"
                            >
                              <Video className="w-4 h-4" />
                            </button>
                            {!engine.isLinkedPcSession&&<button type="button" disabled={callDeleteBusy} aria-label={`Delete call with ${call.peerName}`} title="Delete call record" onClick={async()=>{
                              setCallDeleteBusy(true);try{const result=await engine.removeCallHistory(call.id);setCallHistoryNotice(result.ok?'Call record deleted.':result.error||'Unable to delete call.');}finally{setCallDeleteBusy(false);}
                            }} className="p-2 text-[#8696A0] hover:text-[#EA4335] rounded-lg"><Trash2 size={16}/></button>}
                          </div>
                        </div>
                      );
                    })
                  )}
                </>
              )}

              {navTab === 'contacts' && (
                <div className="p-4 space-y-4">
                  <button id="paksap-device-contacts" type="button" onClick={openIndependentP2P} className="w-full p-3 rounded-xl border border-blue-400/40 text-[var(--ps-text)] flex items-center gap-3 text-left"><ShieldCheck size={22}/><span><strong className="block">Device IDs &amp; contacts</strong><small>{discoveryLabel(independentState)} · Private, locally saved contacts</small></span></button>
                  <div className="bg-[#0B141A] border border-[#2A3942] rounded-xl p-4 space-y-2.5">
                    <p className="text-xs text-[#8696A0]">Share your Paksap Code</p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-[#00A884]">
                        {engine.profile.paksapCode}
                      </span>
                      <button
                        onClick={() => void handleCopyMyCode()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#202C33] rounded-md text-xs text-[#E9EDEF] hover:bg-[#2A3942]"
                      >
                        {copiedCode ? (
                          <Check className="w-3.5 h-3.5 text-[#00A884]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedCode ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <button type="button" onClick={()=>void handleShareMyCode()} className="w-full min-h-11 flex items-center justify-center gap-2 rounded-lg bg-[#202C33] text-sm"><Share2 size={16}/> Share my ID</button>
                  </div>

                  <button
                    onClick={() => setShowAddModal(true)}
                    className="w-full py-2.5 px-3 bg-[#202C33] border border-[#2A3942] rounded-lg text-xs font-semibold text-[#E9EDEF] hover:bg-[#2A3942] flex items-center justify-center gap-2"
                  >
                    <Link2 className="w-4 h-4 text-[#00A884]" />
                    Create a call link
                  </button>

                  <div className="divide-y divide-[#2A3942]">
                    {filteredContacts.map((c) => (
                      <button
                        key={c.contactUid}
                        aria-pressed={selectingContacts?selectedContacts.includes(c.contactUid):undefined}
                        onClick={() => {
                          if(selectingContacts){if(!c.isEchoBot)toggleSelected(c.contactUid);return;}
                          setGroupChatId('');engine.setActivePeerUid(c.contactUid);
                          setNavTab('chats');
                          setMobileShowChat(true);
                        }}
                        className="ps-person-row w-full py-3 flex items-center justify-between text-left hover:bg-[#182229] px-2 rounded-lg"
                      >
                        {selectingContacts&&!c.isEchoBot&&<span className={"w-5 h-5 shrink-0 mr-2 border rounded grid place-items-center "+(selectedContacts.includes(c.contactUid)?'bg-[#00A884] text-[#0B141A]':'border-[#8696A0]')}>{selectedContacts.includes(c.contactUid)&&<Check size={14}/>}</span>}
                        <span className="w-10 h-10 mr-3 shrink-0 rounded-full overflow-hidden flex items-center justify-center">{(()=>{const photo=contactPicture(c,c.isEchoBot?'/paksap-icon-192.png?v=3':applyWhatsAppPrivacyMask({profile:{uid:c.contactUid,displayName:c.alias,paksapCode:c.paksapCode,about:c.about||'',photoUrl:c.photoUrl||'',identityKeyPub:c.identityKeyPub||'',ecdhKeyPub:c.ecdhKeyPub||'',keyFingerprint:c.verifiedFingerprint,privacyLastSeen:c.privacyLastSeen||'everyone',privacyPhoto:c.privacyPhoto||'everyone',privacyAbout:c.privacyAbout||'everyone',privacyCalls:c.privacyCalls||'everyone',readReceipts:c.readReceipts??true},isBlocked:engine.blockedUidSet.has(c.contactUid),viewerIsKnownContact:!c.inbox}).photoUrl,Boolean(engine.privateSettings?.hideContactPictures),engine.blockedUidSet.has(c.contactUid));return photo?<img src={photo} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer"/>:<MonogramAvatar name={c.alias}/>;})()}</span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-[#E9EDEF]">{c.alias}</p>
                          <p className="text-xs font-mono text-[#8696A0]">{c.paksapCode}</p>
                        </div>
                        {c.isVerified && <ShieldCheck className="w-4 h-4 text-[#00A884]" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {navTab === 'blocked' && (
                <div className="p-4 space-y-3">
                  {publicBlocked.filter(b=>b.displayName.toLowerCase().includes(searchQuery.trim().toLowerCase())).length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#8696A0] border border-dashed border-[#2A3942] rounded-lg">
                      {searchQuery?'No matching blocked contacts.':'No blocked contacts.'}
                    </div>
                  ) : (
                    publicBlocked.filter(b=>b.displayName.toLowerCase().includes(searchQuery.trim().toLowerCase())).map((b) => (
                      <div
                        key={b.blockedUid}
                        className="p-3 bg-[#0B141A] border border-[#2A3942] rounded-lg flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#E9EDEF] truncate">
                            {b.displayName}
                          </p>
                          <p className="text-xs text-[#8696A0] truncate">
                            {b.reported ? 'Reported & Blocked' : 'Blocked'}
                            {b.reason ? ` · ${b.reason}` : ''}
                          </p>
                        </div>
                        <button
                          onClick={() => void engine.unblockUser(b.blockedUid)}
                          className="px-3 py-1.5 bg-[#202C33] text-xs font-medium text-[#E9EDEF] rounded-md hover:bg-[#2A3942] shrink-0"
                        >
                          Unblock
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
            {navTab!=='blocked'&&<div className="ps-inbox-intro">
              <div className="ps-inbox-intro-heading"><h2>{navTab==='chats'?'Your chats':navTab==='calls'?'Call someone':'Your contacts'}</h2><ComfortControl compact/></div>
              <div className="ps-quick-actions">
                {navTab!=='calls'&&<button type="button" aria-label="Connect" title="Add a contact by their PAKSAP ID" onClick={()=>setShowAddModal(true)} className="ps-quick-action ps-quick-action-main"><span className="ps-quick-action-icon"><UserPlus size={22}/></span><span><strong>Add contact</strong><small>Connect by ID</small></span></button>}
                {navTab==='chats'?<button type="button" onClick={()=>setNewGroupOpen(true)} className="ps-quick-action"><span className="ps-quick-action-icon"><Users size={22}/></span><span><strong>New group</strong><small>Choose contacts</small></span></button>:<button type="button" disabled={Boolean(engine.activeCall)||groupCallActive} onClick={()=>setQuickCallOpen(true)} className={'ps-quick-action '+(navTab==='calls'?'ps-quick-action-main':'')}><span className="ps-quick-action-icon"><PhoneCall size={22}/></span><span><strong>Make a call</strong><small>Voice or video</small></span></button>}
                {navTab==='calls'&&<button type="button" disabled={Boolean(engine.activeCall)||groupCallActive} onClick={()=>setShowGroups(true)} className="ps-quick-action"><span className="ps-quick-action-icon"><Users size={22}/></span><span><strong>Group calls</strong><small>Call together</small></span></button>}
              </div>
            </div>}
          </section>

          {/* Active Chat & Call Stage */}
          <main
            className={`${
              mobileShowChat ? 'flex' : 'hidden min-[960px]:flex'
            } paksap-main-chat flex-1 flex-col min-w-0 min-h-0 bg-[#0B141A] relative`}
          >
            {activeGroup&&engine.activeUid?<GroupChatWorkspace key={activeGroup.id} group={activeGroup} owner={engine.activeUid} contacts={callContacts} contactPhotos={groupContactPhotos} blockedOrHidden={new Set([...engine.blockedUidSet,...hiddenIds])} queueText={engine.sendGroupText} notice={groupNotice} onBack={()=>setMobileShowChat(false)} onInfo={()=>{setGroupInfoId(activeGroup.id);setShowGroups(true);}} callBusy={!!engine.activeCall||groupCallActive} onCall={()=>{setInitialCallTargets(activeGroup.members.filter(m=>m.uid!==engine.activeUid&&callContacts.some(c=>c.uid===m.uid)).map(m=>m.uid));setAcceptedGroup(activeGroup);setShowGroups(true);}}/>:activeContact ? (
              <>
                {/* Chat Top Bar */}
                <header className="paksap-chat-header px-2 sm:px-4 py-2.5 bg-[#202C33] border-b border-[#2A3942] flex items-center justify-between gap-1 sm:gap-4 shrink-0 min-w-0">
                  <div className="flex-1 flex items-center gap-1.5 sm:gap-3 min-w-0">
                    {privateChat&&<button type="button" className="min-w-10 min-h-10 grid place-items-center" aria-label="Lock private chat" title="Lock private chat" onClick={()=>{closePrivate();setMobileShowChat(false);}}><Lock size={18}/></button>}
                    <button
                      onClick={() => {if(isRecordingVoice){recorderControl.current?.review();setActionStatus('Review, send or delete your voice note before leaving.');}else setMobileShowChat(false);}}
                      data-paksap-action="back" aria-label="Back to chats"
                      className="min-[960px]:hidden shrink-0 p-1.5 text-[#8696A0] hover:text-[#E9EDEF]"
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </button>

                    <button
                      aria-controls="paksap-contact-info"
                      aria-expanded={showInfoDrawer}
                      onClick={() => setShowInfoDrawer((prev) => !prev)}
                      className="flex-1 flex items-center gap-1.5 sm:gap-3 min-w-0 overflow-hidden text-left"
                    >
                      <div className="w-10 h-10 rounded-full bg-[#111B21] border border-[#2A3942] overflow-hidden flex items-center justify-center text-sm font-semibold text-[#E9EDEF] shrink-0">
                        {maskedActivePhoto ? (
                          <img
                            src={maskedActivePhoto}
                            alt={activeContact.alias}
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <MonogramAvatar name={activeContact.alias}/>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h2 className="text-sm font-semibold text-[#E9EDEF] truncate">
                            {activeContact.alias}
                          </h2>
                          {activeContact.isVerified && (
                            <ShieldCheck className="w-3.5 h-3.5 text-[#00A884] shrink-0" />
                          )}
                        </div>
                        <p
                          className={`text-xs truncate ${
                            isBlockedByMe
                              ? 'text-[#EA4335]'
                              : activePresence?.typing
                              ? 'text-[#00A884]'
                              : 'text-[#8696A0]'
                          }`}
                        >
                          {activeStatusLine || activeContact.paksapCode}
                        </p>
                      </div>
                    </button>
                  </div>

                  <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0">
                    <button
                      disabled={isBlockedByMe||isPending||Boolean(engine.activeCall)||groupCallActive}
                      onClick={() => void engine.startCall('video')}
                      data-paksap-action="call" aria-label="Start encrypted video call"
                      title={isBlockedByMe ? 'Unblock contact to call' : 'Video Call'}
                      className="min-w-[34px] sm:min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#E9EDEF] hover:bg-[#2A3942] disabled:opacity-30 transition-colors"
                    >
                      <Video className="w-5 h-5 text-[#00A884]" /><span className="ps-call-label">Video</span>
                    </button>

                    <button
                      disabled={isBlockedByMe||isPending||Boolean(engine.activeCall)||groupCallActive}
                      onClick={() => void engine.startCall('audio')}
                      data-paksap-action="call" aria-label="Start encrypted voice call"
                      title={isBlockedByMe ? 'Unblock contact to call' : 'Voice Call'}
                      className="min-w-[34px] sm:min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#E9EDEF] hover:bg-[#2A3942] disabled:opacity-30 transition-colors"
                    >
                      <PhoneCall className="w-5 h-5 text-[#00A884]" /><span className="ps-call-label">Voice</span>
                    </button>

                    <button
                      onClick={() => setShowSafetyModal(true)}
                      aria-label="Verify security code"
                      title="Verify Security Code"
                      className="min-w-[34px] sm:min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#8696A0] hover:text-[#E9EDEF] hover:bg-[#2A3942] transition-colors"
                    >
                      <Lock className="w-4 h-4" /><span className="ps-call-label">Safety</span>
                    </button>


                  </div>
                </header>
                <div className="min-[960px]:hidden">{offlineNotice}</div>

                <div className="paksap-chat-tools shrink-0 border-b border-[#2A3942] bg-[#15232b] px-2 py-1.5">
                  <div className="flex gap-1 flex-wrap items-center">
                    <button type="button" aria-expanded={chatSearchOpen} onClick={()=>{setChatSearchOpen(v=>!v);setChatSearch('');}} className="min-h-10 px-2.5 rounded-lg flex items-center gap-1.5 text-xs hover:bg-[#2A3942]"><Search size={16} className="text-[#42dbc0]"/> Find</button>
                    <button type="button" onClick={()=>setShowChatExport(true)} className="min-h-10 px-2.5 rounded-lg flex items-center gap-1.5 text-xs hover:bg-[#2A3942]"><ImageIcon size={16} className="text-[#42dbc0]"/> Copy & save chat</button>
                    <button type="button" aria-label="Open contact info" aria-controls="paksap-contact-info" aria-expanded={showInfoDrawer} onClick={()=>setShowInfoDrawer(true)} className="min-h-10 px-2.5 rounded-lg flex items-center gap-1.5 text-xs hover:bg-[#2A3942]"><Users size={16} className="text-[#42dbc0]"/> Contact</button>
                  </div>
                  {selectingMessages&&<div role="group" aria-label="Selected messages" className="flex flex-wrap items-center gap-2 p-2 text-xs">
                    <span>{selectedMessageIds.length} selected</span><button type="button" onClick={()=>setSelectedMessageIds(visibleMessages.filter(m=>m.msgType==='text'&&m.expiresAtMs===0&&!m.retention).map(m=>m.id))} className="min-h-9 px-2 border border-[#34505b] rounded">Select all text</button>
                    <button type="button" disabled={!selectedMessageIds.length} onClick={()=>void copyMessage(currentMessages.filter(m=>selectedMessageIds.includes(m.id)&&m.msgType==='text'&&m.expiresAtMs===0&&!m.retention).map(m=>m.plaintext).join('\n\n'))} className="min-h-9 px-2 border border-[#34505b] rounded">Copy selected</button>
                    <button type="button" disabled={!selectedMessageIds.length||isPending||isBlockedByMe} onClick={()=>{setForwardTexts(currentMessages.filter(m=>selectedMessageIds.includes(m.id)&&m.msgType==='text'&&m.expiresAtMs===0&&!m.retention).map(m=>m.plaintext));setForwardTargets([]);}} className="min-h-9 px-2 border border-[#34505b] rounded">Forward selected</button>
                    <button type="button" onClick={()=>{setSelectingMessages(false);setSelectedMessageIds([]);}} className="min-h-9 px-2">Cancel</button>
                  </div>}
                  {chatSearchOpen&&<div className="flex items-center gap-2 p-1"><input ref={chatSearchRef} aria-label="Find messages in this chat" value={chatSearch} onChange={e=>setChatSearch(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){setChatSearchOpen(false);setChatSearch('');}}} placeholder="Find messages in this chat" className="min-w-0 flex-1 min-h-10 rounded-lg px-3 bg-[#0B141A] border border-[#34505b] text-base"/><span role="status" className="shrink-0 text-xs">{visibleMessages.length} found</span><button className="p-2" aria-label="Clear chat search" onClick={()=>{setChatSearch('');setChatSearchOpen(false);}}><X size={18}/></button></div>}
                </div>
                {/* Encrypted Message Canvas */}
                <div
                  ref={messageCanvasRef}
                  onScroll={trackChatScroll}
                  className="paksap-message-canvas paksap-chat-wallpaper flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden px-2 sm:px-4 lg:px-10 py-4 space-y-3"
                  data-custom={!!wallpaper.image}
                  style={chatWallpaperStyle(wallpaper.image)}
                >
                  {/* End-to-end encryption verification */}
                  <div className="flex justify-center pb-2">
                    <button
                      onClick={() => setShowSafetyModal(true)}
                      className="max-w-lg text-center px-4 py-2.5 bg-[#182229] border border-[#2A3942] rounded-lg text-xs text-[#8696A0] hover:border-[#00A884]/50 transition-colors leading-relaxed"
                    >
                      <Lock className="w-3 h-3 text-[#00A884] inline mr-1.5 -mt-0.5" />
                      End-to-end encrypted · Verify safety code
                    </button>
                  </div>

                  {keyChangedWarning && (
                    <div className="flex justify-center">
                      <div className="max-w-full min-w-0 sm:max-w-md px-4 py-2 bg-[#202C33] border border-[#D97706]/50 rounded-lg text-xs text-[#E9EDEF] flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 text-[#D97706] shrink-0" />
                        <span>
                          Your security code with {activeContact.alias} changed. Tap lock icon to
                          verify.
                        </span>
                      </div>
                    </div>
                  )}

                  {chatSearch.trim()&&!visibleMessages.length&&<p className="mx-auto w-fit max-w-full rounded-lg bg-[#182229] px-4 py-3 text-sm text-center text-[#AEBAC1]">No matching messages in this chat.</p>}
                  {visibleMessages.map((m) => {
                    const isMine = m.senderUid === engine.activeUid;
                    const hasValidMessageTime =
                      Number.isFinite(m.createdAtMs) && m.createdAtMs > 0;
                    const messageDate = new Date(hasValidMessageTime ? m.createdAtMs : 0);
                    // Browser locale/timezone is deliberately used so sender and recipient
                    // each see the same instant expressed in their own local timezone.
                    const timeStr = hasValidMessageTime
                      ? messageDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                      : '—';
                    const fullLocalTimestamp = hasValidMessageTime
                      ? messageDate.toLocaleString()
                      : 'Timestamp unavailable';
                    const isVoice=m.msgType==='voice_note'||(m.msgType==='file'&&m.verifiedSignature&&
                      (!!m.voiceRecallState||!!voiceFile(m.plaintext,m.senderUid,m.recipientUid)));

                    const compactText=m.msgType==='text'&&m.plaintext.length<=72&&!m.plaintext.includes('\n')&&!m.reaction&&!m.retention&&!m.edited&&!m.editState&&!pollParts(m.plaintext)&&!parseCurrentLocation(m.plaintext)&&!selectingMessages&&editingMessage?.id!==m.id&&quickAction!==m.id&&reactionMessage!==m.id;
                    const canReact=m.msgType==='text'&&!isPending&&!activeContact.isEchoBot&&!isMine&&m.verifiedSignature&&!m.retention&&!isBlockedByMe;
                    const held=(x:number,y:number)=>{
                      cancelLongPress();setReactionMessage('');
                      if(canReact&&!selectingMessages){setQuickAction('');setQuickReact({id:m.id,x,y});}
                      else setQuickAction(m.id);
                    };
                    const sendReaction=async(value:string)=>{
                      if(messageActionBusy||!canReact)return;
                      setMessageActionBusy(true);setComposerError('');
                      try{
                        const result=await engine.reactToMessage(m.id,value);
                        if(result.ok){
                          setQuickReact(r=>r?.id===m.id?null:r);
                          setReactionMessage(current=>current===m.id?'':current);
                        }else setComposerError(result.error||'Reaction failed.');
                      }finally{setMessageActionBusy(false);}
                    };
                    if (m.msgType === 'key_notice') {
                      return (
                        <div key={m.id} className="flex justify-center py-1">
                          <div className="max-w-full min-w-0 sm:max-w-lg px-4 py-2 bg-[#182229] border border-[#2A3942] rounded-lg text-xs text-[#8696A0] text-center leading-relaxed">
                            {m.plaintext}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={m.id}
                        className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          data-quick-react={!!canReact}
                          onContextMenu={e=>{
                            if((e.target as Element).closest('button,input,textarea,a,audio,video,label'))return;
                            e.preventDefault();held(e.clientX,e.clientY);
                          }}
                          onPointerDown={e=>{
                            cancelLongPress();
                            if(!e.isPrimary||e.button!==0||(e.target as Element).closest('button,input,textarea,a,audio,video,label'))return;
                            const {clientX:x,clientY:y}=e;
                            longPress.current={x,y,timer:window.setTimeout(()=>held(x,y),400)};
                          }}
                          onPointerMove={e=>{const p=longPress.current;if(p&&Math.hypot(e.clientX-p.x,e.clientY-p.y)>10)cancelLongPress();}}
                          onPointerUp={cancelLongPress} onPointerCancel={cancelLongPress} onPointerLeave={cancelLongPress}
                          data-direction={isMine?'outgoing':'incoming'}
                          data-compact={compactText}
                          className={`paksap-message-bubble min-w-0 max-w-[92%] sm:max-w-md px-3 py-2.5 rounded-xl border ${
                            isMine
                              ? 'bg-[#005C4B] border-[#00A884]/30 text-[#E9EDEF]'
                              : 'bg-[#202C33] border-[#2A3942] text-[#E9EDEF]'
                          }`}
                        >
                          {!isMine&&<MessageAvatar name={activeContact.alias} photo={maskedActivePhoto}/>}
                          <div className="ps-message-body">
                          {selectingMessages&&m.msgType==='text'&&m.expiresAtMs===0&&!m.retention&&<label className="flex items-center gap-2 mb-2 text-xs"><input type="checkbox" checked={selectedMessageIds.includes(m.id)} onChange={()=>toggleMessage(m.id)} className="w-5 h-5 accent-[#00A884]"/> Select message</label>}
                          {isVoice ? (
                            <VoiceMessage message={m} player={voice} disabled={isRecordingVoice||!!engine.activeCall||groupCallActive}/>
                          ) : m.msgType === 'file' ? (
                            (() => {
                              const attachment = parseFileMessagePayload(m.plaintext);
                              return attachment ? (
                                <div className="flex items-center gap-3 min-w-0 max-w-full">
                                  <div className="w-10 h-10 rounded-lg bg-[#2A3942] flex items-center justify-center shrink-0"><FileIcon className="w-5 h-5" /></div>
                                  <div className="min-w-0 flex-1">
                                    <p className="text-sm font-medium break-all">{attachment.name}</p>
                                    <p className="text-[11px] text-[#AEBAC1]">{formatFileSize(attachment.size)}</p>
                                    {isMine && m.fileTransferComplete === false ? (
                                      <span className="mt-1 inline-flex items-center gap-1 text-xs text-[#AEBAC1]"><Clock size={14}/> Sends automatically when connected</span>
                                    ) : (
                                      <div className="flex flex-wrap gap-3">{previewKind(attachment.mimeType,attachment.size)&&m.verifiedSignature&&!isPending&&<button type="button" onClick={()=>setPreviewMessage(m)} className="min-h-9 inline-flex items-center gap-1 text-xs text-[#53BDEB]"><Eye size={16}/> Open</button>}<button type="button" onClick={() => void handleFileDownload(m.plaintext)} className="min-h-9 inline-flex items-center gap-1 text-xs text-[#53BDEB]"><Download className="w-3.5 h-3.5" /> Download</button></div>
                                    )}
                                  </div>
                                </div>
                              ) : <p className="text-sm text-[#8696A0]">Attachment information is invalid.</p>;
                            })()
                          ) : m.msgType==='text'&&m.verifiedSignature&&pollParts(m.plaintext)?renderPoll(m) : m.msgType==='text'&&parseCurrentLocation(m.plaintext)?<LocationCard fix={parseCurrentLocation(m.plaintext)!} title="Current location"/> : (
                            <ExpandableMessage key={m.id} text={m.plaintext} render={text=>m.msgType==='text'?text.split(/(https?:\/\/[^\s]+)/g).map((part,i)=>{
                                try{const url=new URL(part);if(samePaksapOrigin(url.origin,location.origin)&&url.pathname==='/'&&/^PK-[A-Z0-9]{6,39}$/i.test(new URLSearchParams(url.hash.slice(1)).get('connect')||''))return <a key={i} href={url.href} className="underline text-[#9AF0CF]" onClick={e=>{e.preventDefault();inviteAttempt.current='';setInviteCode(new URLSearchParams(url.hash.slice(1)).get('connect')!.toUpperCase());}}>Open contact invitation</a>;}catch{}
                                return <React.Fragment key={i}>{part}</React.Fragment>;
                              }):text}/> 
                          )}
                          {m.msgType==='text'&&m.reaction&&<MessageReaction value={m.reaction}/>}
                          {m.msgType==='text'&&isMine&&m.status==='queued'&&evaluateMessageSafety(m.plaintext)!=='allow'&&<p role="status" className="text-xs mt-1 font-medium text-[var(--ps-danger)]">Not sent: safety check. Edit this message to retry.</p>}
                          {m.msgType==='text'&&m.edited&&<span className="text-[11px] block text-[#AEBAC1] mt-1">Edited</span>}
                          {m.msgType==='text'&&isMine&&m.editState==='requested'&&<p className="text-xs text-[#AEBAC1] mt-1">Edit requested · awaiting recipient</p>}
                          {m.msgType==='text'&&isMine&&m.editState==='not-confirmed'&&<p className="text-xs text-[#AEBAC1] mt-1">Edit not confirmed · original message kept</p>}
                          {editingMessage?.id===m.id&&<form className="mt-2 flex flex-col gap-2 min-w-0" onSubmit={async e=>{e.preventDefault();if(messageActionBusy)return;setMessageActionBusy(true);try{const r=await engine.editTextMessage(m.id,editingMessage.text);if(r.ok)setEditingMessage(null);else setComposerError(r.error||'Edit could not be requested.');}finally{setMessageActionBusy(false);}}}>
                            <textarea aria-label="Edit message text" autoFocus  rows={3} value={editingMessage.text} onChange={e=>setEditingMessage({id:m.id,text:e.target.value})} className="min-w-0 w-full p-2 rounded-md bg-[#111B21] text-[#E9EDEF] outline-none border border-[#4B635F]"/>
                            <div className="flex flex-wrap gap-2"><button disabled={messageActionBusy||!editingMessage.text.trim()} className="rounded-md px-3 py-2 bg-[#42dbc0] text-[#0B141A] text-xs disabled:opacity-40" type="submit">Save edit</button><button type="button" onClick={()=>setEditingMessage(null)} className="text-xs px-2 py-2">Cancel</button></div>
                          </form>}
                          {canReact&&quickReact?.id===m.id&&<QuickReactions point={quickReact} current={m.reaction} busy={messageActionBusy}
                            onSelect={sendReaction} dismiss={()=>setQuickReact(null)}
                            more={()=>{setQuickReact(null);setReactionMessage(m.id);}}
                            actions={()=>{setQuickReact(null);setQuickAction(m.id);}}/>}
                          {canReact&&reactionMessage===m.id&&<ReactionPicker busy={messageActionBusy} onSelect={sendReaction}/>}
                          {isVoice&&isMine&&m.voiceRecallState==='requested'&&<p className="text-xs mt-2 text-[var(--ps-muted)]">Deletion requested · awaiting confirmation</p>}
                          {isVoice&&isMine&&m.voiceRecallState==='not-confirmed'&&<p className="text-xs mt-2 text-[var(--ps-muted)]">The other device could not confirm deletion.</p>}
                          <div className="ps-message-meta tabular-nums">
                            {isVoice&&<DeleteVoice message={m} mine={isMine} remove={engine.deleteVoiceForMe} withdraw={engine.withdrawVoiceNote}
                              stop={()=>{voice.stop();document.querySelectorAll<HTMLAudioElement>('audio[data-voice-inline]').forEach(a=>a.pause());}}/>}
                            <button type="button" aria-label="Message actions" aria-expanded={quickAction===m.id} onClick={()=>setQuickAction(v=>v===m.id?'':m.id)} className="ps-message-menu-trigger"><MoreHorizontal size={17}/></button>
                            {(m.expiresAtMs > 0 || m.retention==='seen') && <span>· {m.retention==='seen'?'After seen':'Ephemeral'}</span>}
                            <time dateTime={hasValidMessageTime ? messageDate.toISOString() : undefined} title={fullLocalTimestamp}>{timeStr}</time>
                            {isMine && (
                              <span className="inline-flex items-center">
                                {m.voiceRecallState ? null : m.status === 'queued' ? (
                                  <span title="Saved on this device; PAKSAP sends automatically when both devices can connect" className="inline-flex items-center gap-1"><Check className="w-3.5 h-3.5 shrink-0" /> {pendingMessageLabel}</span>
                                ) : m.status === 'read' && engine.profile?.readReceipts ? (
                                  <CheckCheck className="w-3.5 h-3.5 text-[#53BDEB]" />
                                ) : m.status === 'delivered' || m.status === 'read' ? (
                                  <CheckCheck className="w-3.5 h-3.5 text-[#8696A0]" />
                                ) : (
                                  <Check className="w-3.5 h-3.5 text-[#8696A0]" />
                                )}
                              </span>
                            )}
                          </div>
                          {quickAction===m.id&&<div role="group" aria-label="Quick message actions" className="mt-2 flex flex-wrap gap-1 p-2 rounded-lg bg-[#111B21] border border-[#34505b]">
                            {canReact&&<button type="button" aria-label="React to message" aria-expanded={reactionMessage===m.id} title="React to message" onClick={()=>{setQuickAction('');setReactionMessage(m.id);}} className="min-h-10 px-2 gap-1 text-xs flex items-center rounded-md text-[#E9EDEF] hover:bg-black/20"><Smile size={17}/> React</button>}
                            {m.msgType==='text'&&!isPending&&!activeContact.isEchoBot&&isMine&&m.status!=='read'&&m.editState!=='requested'&&editingMessage?.id!==m.id&&<button type="button" aria-label="Edit message before read" title="Edit message before read" onClick={()=>{setQuickAction('');setEditingMessage({id:m.id,text:m.plaintext});}} className="min-h-10 px-2 gap-1 text-xs flex items-center rounded-md text-[#E9EDEF] hover:bg-black/20"><Pencil size={17}/> Edit</button>}

                            {m.msgType==='text'&&m.expiresAtMs===0&&!m.retention&&<>
                              <button type="button" onClick={()=>{void copyMessage(m.plaintext);setQuickAction('');}} className="min-h-10 px-2 flex items-center gap-1 text-xs"><Copy size={16}/> Copy</button>
                              {!isPending&&!isBlockedByMe&&<><button type="button" onClick={()=>{setComposerText('> '+m.plaintext.split('\n').join('\n> ')+'\n\n');setQuickAction('');composerInputRef.current?.focus();}} className="min-h-10 px-2 flex gap-1 items-center text-xs"><Reply size={16}/> Reply with quote</button><button type="button" onClick={()=>{setForwardTexts([m.plaintext]);setForwardTargets([]);setQuickAction('');}} className="min-h-10 px-2 flex gap-1 items-center text-xs"><Send size={16}/> Forward</button></>}
                              <button type="button" onClick={()=>{setSelectingMessages(true);toggleMessage(m.id);setQuickAction('');}} className="min-h-10 px-2 flex items-center gap-1 text-xs"><Check size={16}/> Select</button>
                              <button type="button" onClick={()=>{void shareText({title:'PAKSAP message',text:m.plaintext}).then(r=>setActionStatus(r==='copied'?'Copied to clipboard.':r==='unavailable'?'Sharing unavailable.':'Choose an app to share.'));setQuickAction('');}} className="min-h-10 px-2 flex items-center gap-1 text-xs"><Share2 size={16}/> Share</button>
                            </>}
                            {m.msgType==='file'&&!isVoice&&m.verifiedSignature&&!isPending&&<><button type="button" onClick={()=>{setPreviewMessage(m);setQuickAction('');}} className="min-h-10 px-2 flex items-center gap-1 text-xs"><Eye size={16}/> Open</button><button type="button" onClick={()=>{void handleFileDownload(m.plaintext);setQuickAction('');}} className="min-h-10 px-2 flex items-center gap-1 text-xs"><Download size={16}/> Save</button></>}
                            <button type="button" onClick={()=>{setActionStatus('Message: '+m.status+' · '+fullLocalTimestamp+(m.verifiedSignature?' · Signature verified':''));setQuickAction('');}} className="min-h-10 px-2 flex items-center gap-1 text-xs"><Info size={16}/> Message info</button>
                            <button type="button" aria-label="Close message actions" onClick={()=>setQuickAction('')} className="min-h-10 px-2 text-xs"><X size={17}/></button>
                          </div>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {!chatSearchOpen&&social.canShare(activeContact.contactUid)&&<ChatLocationMessages key={activeContact.contactUid} social={social} contact={activeContact} viewPeer={viewPeerLocation} onHidePeer={()=>setViewPeerLocation(false)}/>}
                  <div ref={messagesEndRef} />
                </div>

                {awayFromLatest&&!chatSearchOpen&&<div className="paksap-latest-bar"><button type="button" onClick={scrollToLatest} className="paksap-latest-button"><span aria-hidden="true">↓</span> Jump to latest</button></div>}
                {/* Composer or blocked contact banner */}
                {isPending&&!isBlockedByMe ? (
                  <section aria-label="Message request actions" className="px-3 py-3 bg-[#202C33] border-t border-[#34505b] space-y-2 shrink-0">
                    <p className="text-sm font-semibold">{activeContact.inbox==='spam'?'Spam conversation':'Message request'}</p>
                    <p className="text-xs text-[#AEBAC1]">Accept before replying, receiving attachments or taking calls. Declining does not add this person to your block list.</p>
                    <div className="flex flex-wrap gap-2"><button onClick={()=>void manageRequest('accept')} className="px-3 py-2 rounded-lg bg-[#42dbc0] text-[#0B141A] text-sm font-semibold">Accept</button>
                    {activeContact.inbox!=='spam'&&<button onClick={()=>void manageRequest('spam')} className="px-3 py-2 rounded-lg bg-[#111B21] text-sm">Mark as spam</button>}
                    <button onClick={()=>void manageRequest('ignore')} className="px-3 py-2 rounded-lg bg-[#111B21] text-sm">Don't receive again</button>
                    <button onClick={()=>setBlockModalState({open:true,report:false})} className="px-3 py-2 rounded-lg bg-[#3A2024] text-red-200 text-sm">Block</button></div>
                  </section>
                ) : isBlockedByMe ? (
                  <div className="px-4 py-3.5 bg-[#202C33] border-t border-[#2A3942] flex items-center justify-center">
                    <button
                      onClick={() => void engine.unblockUser(activeContact.contactUid)}
                      className="text-xs text-[#8696A0] hover:text-[#E9EDEF] transition-colors"
                    >
                      You blocked this contact.{' '}
                      <span className="text-[#00A884] font-semibold">Tap to unblock.</span>
                    </button>
                  </div>
                ) : (
                  <>{(preparingTexts[draftKey]||0)>0&&<p role="status" className="shrink-0 text-xs bg-[var(--ps-surface)] text-[var(--ps-muted)] px-3 py-1">Encrypting {preparingTexts[draftKey]} {preparingTexts[draftKey]===1?'message':'messages'}…</p>}<form
                    onSubmit={handleSend}
                    className="paksap-composer relative w-full min-w-0 shrink-0 px-2 sm:px-4 py-3 bg-[#202C33] border-t border-[#2A3942] flex items-center gap-1.5 sm:gap-3"
                  >
                    {fileProgress !== null && (
                      <div className="absolute bottom-full left-2 right-2 sm:left-4 sm:right-4 z-10 rounded-lg bg-[#182229] px-3 py-2 text-xs text-[#E9EDEF]">
                        <span className="block truncate">{fileBatchLabel}</span>Preparing encrypted local file: {fileProgress}%
                        <div className="mt-1 h-1.5 rounded bg-[#2A3942] overflow-hidden"><div className="h-full bg-[#00A884] transition-all" style={{ width: `${fileProgress}%` }} /></div>
                      </div>
                    )}
                    {composerError && (
                      <div role="alert" className="absolute bottom-full left-2 right-2 sm:left-4 sm:right-4 z-10 rounded-lg border border-red-500/40 bg-[#3A2024] px-3 py-2 text-xs text-red-200">
                        <div className="flex items-center gap-2"><span className="flex-1">{composerError}</span><button type="button" aria-label="Dismiss composer error" onClick={()=>setComposerError('')} className="p-1"><X size={17}/></button></div>
                      </div>
                    )}
                    {emojiOpen&&<section aria-label="Emoji picker" className="absolute bottom-full left-2 right-2 z-30 rounded-t-xl border border-[#2A3942] bg-[#202C33] p-2 shadow-xl">
                      <div className="flex items-center justify-between px-1 text-[#E9EDEF] text-sm font-semibold"><span>Emoji</span><button type="button" aria-label="Close emoji picker" onClick={()=>setEmojiOpen(false)} className="min-h-9 min-w-9 grid place-items-center"><X size={19}/></button></div>
                      <div className="grid grid-cols-6 sm:grid-cols-10 gap-1 max-h-[35dvh] overflow-y-auto">
                        {['😀','😂','😊','😍','🥰','😎','😅','🤔','😭','😢','😡','😮','👍','👎','👏','🙏','🙌','🤝','❤️','💚','🔥','🎉','✨','✅','👋','💯','🥳','🤗','😴','🤩','😁','🤣','😇','😉','🌟','🎂'].map(emoji=><button type="button" key={emoji} aria-label={'Insert '+emoji} onPointerDown={e=>{if(document.activeElement===composerInputRef.current)e.preventDefault();}} onClick={()=>insertEmoji(emoji)} className="paksap-emoji min-w-0 min-h-10 rounded-md text-2xl text-[#E9EDEF] hover:bg-[#2A3942]">{emoji}</button>)}
                      </div>
                    </section>}
                    {attachMode&&<section aria-label="Attachment options" onKeyDown={e=>{if(e.key==='Enter'&&e.target instanceof HTMLInputElement)e.preventDefault();if(e.key==='Escape'){e.stopPropagation();closeAttach();}}} className="absolute bottom-full left-2 right-2 sm:right-auto sm:w-[min(420px,95%)] z-40 rounded-2xl border border-[var(--ps-line)] bg-[var(--ps-surface)] text-[var(--ps-text)] p-3 shadow-xl max-h-[55dvh] overflow-y-auto">
                      <div className="flex items-center justify-between mb-2"><h3 className="font-semibold text-sm">{attachMode==='contact'?'Share a contact':attachMode==='poll'?'Create a poll':attachMode==='camera'?'Take a photo':'Create an event'}</h3><button type="button" aria-label="Close attachment options" className="min-w-10 min-h-10 grid place-items-center" onClick={closeAttach}><X size={20}/></button></div>
                      {attachMode==='camera'?<div className="space-y-2"><video ref={cameraVideo} autoPlay muted playsInline className="w-full max-h-48 rounded-xl bg-black object-contain"/><button type="button" disabled={!cameraReady||isSending} onClick={captureAttachmentPhoto} className="w-full min-h-11 rounded-lg bg-[var(--ps-primary)] text-[var(--ps-on-primary)] disabled:opacity-40">Take and send photo</button><button type="button" className="w-full min-h-10 underline text-sm" onClick={()=>chooseAttachment('image/*,video/*')}>Choose a photo or video instead</button></div>:attachMode==='contact'?<div className="space-y-1">{publicContacts.filter(c=>!c.isEchoBot&&!c.inbox&&!engine.blockedUidSet.has(c.contactUid)).map(c=><button key={c.contactUid} type="button" disabled={isSending} className="w-full text-left rounded-lg border border-[var(--ps-line)] p-2.5" onClick={()=>void sendAttachmentText(c.alias+' · '+c.paksapCode+'\n'+publicOrigin(location.origin)+'/#connect='+encodeURIComponent(c.paksapCode))}><strong className="block text-sm">{c.alias}</strong><span className="text-xs text-[var(--ps-muted)]">{c.paksapCode}</span></button>)}{!publicContacts.some(c=>!c.isEchoBot&&!c.inbox&&!engine.blockedUidSet.has(c.contactUid))&&<p className="text-sm">No contacts to share yet.</p>}</div>:<div className="space-y-2">
                        <input aria-label={attachMode==='poll'?'Poll question':'Event name'} placeholder={attachMode==='poll'?'Ask a question':'Event name'} maxLength={150} value={attachTitle} onChange={e=>setAttachTitle(e.target.value)} className="w-full min-h-11 rounded-lg border border-[var(--ps-line)] bg-[var(--ps-canvas)] px-3 text-sm"/>
                        {attachMode==='poll'?<>{attachOptions.map((choice,i)=><input key={i} aria-label={'Option '+(i+1)} placeholder={'Option '+(i+1)} maxLength={100} value={choice} onChange={e=>setAttachOptions(v=>v.map((x,j)=>i===j?e.target.value:x))} className="w-full min-h-10 rounded-lg border border-[var(--ps-line)] bg-[var(--ps-canvas)] px-3 text-sm"/>)}{attachOptions.length<6&&<button type="button" className="text-sm underline" onClick={()=>setAttachOptions(v=>[...v,''])}>Add option</button>}</>:<><label className="block text-xs">Date and time (your time zone)<input aria-label="Event date and time" type="datetime-local" value={attachDate} onChange={e=>setAttachDate(e.target.value)} className="w-full min-h-11 rounded-lg border border-[var(--ps-line)] bg-[var(--ps-canvas)] px-3 text-sm"/></label><input aria-label="Event location" placeholder="Location (optional)" maxLength={150} value={attachPlace} onChange={e=>setAttachPlace(e.target.value)} className="w-full min-h-10 rounded-lg border border-[var(--ps-line)] bg-[var(--ps-canvas)] px-3 text-sm"/></>}
                        <button type="button" disabled={isSending||!attachTitle.trim()||(attachMode==='poll'?attachOptions.filter(v=>v.trim()).length<2||new Set(attachOptions.filter(v=>v.trim()).map(v=>v.trim().toLowerCase())).size!==attachOptions.filter(v=>v.trim()).length:!attachDate||!Number.isFinite(Date.parse(attachDate)))} className="w-full min-h-11 rounded-lg bg-[var(--ps-primary)] text-[var(--ps-on-primary)] font-semibold disabled:opacity-40" onClick={()=>void sendAttachmentText(attachMode==='poll'?'Poll: '+attachTitle.trim()+'\n'+attachOptions.filter(v=>v.trim()).map((v,i)=>(i+1)+'. '+v.trim()).join('\n'):'Event: '+attachTitle.trim()+'\nWhen: '+new Date(attachDate).toLocaleString(undefined,{timeZoneName:'short'})+'\nUTC: '+new Date(attachDate).toISOString()+(attachPlace.trim()?'\nWhere: '+attachPlace.trim():''))}>Send {attachMode}</button>
                      </div>}
                      {composerError&&<p role="alert" className="text-xs mt-2 text-red-500">{composerError}</p>}
                    </section>}
                    {showLocation&&<ChatAttachmentMenu key={activeContact.contactUid} social={social} contact={activeContact} onClose={()=>setShowLocation(false)} onFile={()=>chooseAttachment()} extraOptions={<div className="grid grid-cols-2 gap-2">{[
{label:'Document',icon:FileIcon,action:()=>chooseAttachment(),disabled:!!activeContact.isEchoBot},
{label:'Photos & videos',icon:ImageIcon,action:()=>chooseAttachment('image/*,video/*'),disabled:!!activeContact.isEchoBot},
{label:'Camera',icon:Camera,action:()=>void openAttachmentCamera(),disabled:!!activeContact.isEchoBot},
{label:'Audio',icon:Headphones,action:()=>chooseAttachment('audio/*'),disabled:!!activeContact.isEchoBot},
{label:'Voice note',icon:Mic,action:()=>{setShowLocation(false);closeAttach();recorderControl.current?.start();},disabled:!!activeContact.isEchoBot},
{label:'Contact',icon:Users,action:()=>{setShowLocation(false);setAttachMode('contact');},disabled:!!activeContact.isEchoBot},
{label:'Poll',icon:BarChart3,action:()=>{setShowLocation(false);setAttachMode('poll');},disabled:!!activeContact.isEchoBot},
{label:'Event',icon:CalendarDays,action:()=>{setShowLocation(false);setAttachMode('event');},disabled:!!activeContact.isEchoBot}].map(({label,icon:Icon,action,disabled})=><button key={label} type="button" disabled={disabled||isSending||isRecordingVoice} onClick={action} className="ps-attachment-option min-w-0"><Icon size={19}/><span>{label}</span></button>)}</div>} onViewPeer={()=>{setViewPeerLocation(true);setShowLocation(false);requestAnimationFrame(scrollToLatest);}} sendCurrent={text=>engine.sendMessage(text,'text',activeContact.contactUid)} onShared={()=>{setShowLocation(false);requestAnimationFrame(scrollToLatest);}}/>}
                    <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileSelected} />
                    <button type="button" aria-label="Open emoji picker" aria-expanded={emojiOpen} title="Emoji" onPointerDown={e=>{if(document.activeElement===composerInputRef.current)e.preventDefault();}} onClick={()=>{closeAttach();setShowLocation(false);setEmojiOpen(open=>!open)}} className="paksap-composer-tool w-10 h-11 shrink-0 rounded-lg flex items-center justify-center text-[#E9EDEF] hover:bg-[#2A3942]">
                      <Smile className="w-6 h-6" strokeWidth={2}/><span className="ps-tool-label">Emoji</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {setEmojiOpen(false);closeAttach();setComposerError('');if(!showLocation)composerInputRef.current?.blur();setShowLocation(open=>!open);}}
                      disabled={isSending || isRecordingVoice}
                      aria-label="Attach file"
                      aria-expanded={showLocation}
                      title="Attachments and location"
                      className="paksap-composer-tool w-10 h-11 shrink-0 rounded-lg flex items-center justify-center bg-[#2A3942] text-[#E9EDEF] hover:bg-[#354751] disabled:opacity-40"
                    >
                      <Paperclip className="w-5 h-5" /><span className="ps-tool-label">Attach</span>
                    </button>
                    <VoiceComposer key={draftKey} ref={recorderControl} disabled={isSending||!!activeContact.isEchoBot}
                      interrupted={!!engine.activeCall||groupCallActive||showGroups||showInfoDrawer||engine.isAppLocked||(!mobileShowChat&&!wideLayout)||['reels','settings','updates'].includes(navTab)}
                      beforeStart={()=>{voice.stop();document.querySelectorAll<HTMLAudioElement>('audio[data-voice-inline]').forEach(a=>a.pause());
                        setEmojiOpen(false);closeAttach();setShowLocation(false);composerInputRef.current?.blur();}}
                      onBusy={setIsRecordingVoice} onError={setComposerError}
                      send={payload=>engine.sendMessage(payload,'voice_note')} sendFile={engine.sendFile}/>
                    <textarea
                      ref={composerInputRef}
                      rows={1}
                      aria-label="Type a message"
                      enterKeyHint="send"
                      autoComplete="off"
                      onKeyDown={e=>{
                        if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){
                          e.preventDefault();e.currentTarget.form?.requestSubmit();
                        }
                      }}
                      
                      value={composerText}
                      onChange={(e) => handleComposerChange(e.target.value)}
                      placeholder="Type a message…"
                      className="paksap-message-input flex-1 min-w-0 w-0 min-h-11 max-h-28 resize-none px-2 sm:px-4 py-2.5 bg-[#2A3942] rounded-lg text-base sm:text-sm text-[#E9EDEF] placeholder:text-[#8696A0] focus:outline-none focus:ring-1 focus:ring-[#00A884]"
                    />
                    <button
                      type="submit"
                      onPointerDown={e=>{if(document.activeElement===composerInputRef.current)e.preventDefault();}}
                      disabled={!composerText.trim() || isRecordingVoice}
                      aria-label="Send encrypted message"
                      className="paksap-composer-tool w-11 h-11 shrink-0 bg-[#00A884] text-[#0B141A] rounded-lg font-semibold flex items-center justify-center hover:bg-[#06CF9C] disabled:opacity-40 transition-colors"
                    >
                      <Send className="w-5 h-5" strokeWidth={2.25}/><span className="ps-send-label">Send</span>
                    </button>
                  </form>
                  {unsent.length>0&&<section aria-label="Unsent messages" role="status" className="shrink-0 max-h-40 overflow-y-auto border-t border-[var(--ps-line)] bg-[var(--ps-surface)] px-3 py-2 space-y-2">
                    {unsent.map(item=><div key={item.id} className="rounded-lg border border-red-500/40 px-3 py-2 text-xs space-y-1">
                      <p className="font-semibold text-[var(--ps-text)]">Not sent · {item.error}</p>
                      <p className="break-words text-[var(--ps-muted)] max-h-12 overflow-y-auto">{item.text}</p>
                      <div className="flex flex-wrap gap-2"><button type="button" disabled={!!composerText} onClick={()=>{if(draftsRef.current[draftKey])return;setComposerText(item.text);setComposerError('');removeUnsent(item.id);composerInputRef.current?.focus({preventScroll:true});}} className="rounded-lg px-2 py-2 bg-[var(--ps-primary)] text-[var(--ps-on-primary)] disabled:opacity-40">Edit and resend</button><button type="button" onClick={()=>removeUnsent(item.id)} className="px-2 py-2 text-[var(--ps-muted)]">Discard</button></div>
                    </div>)}
                    {!!composerText&&<p className="text-xs text-[var(--ps-muted)]">Finish your current draft before editing an unsent message.</p>}
                  </section>}</>
                )}
              </>
            ) : (
              <div className="paksap-chat-wallpaper flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4" data-custom={!!wallpaper.image} style={chatWallpaperStyle(wallpaper.image)}>
                <img
                  src="/paksap-icon-512.png?v=3"
                  alt="Paksap encrypted vault"
                  className="w-24 h-24 object-contain paksap-brand-mark"
                  referrerPolicy="no-referrer"
                />
                <div className="ps-empty-chat-card"><h2>Start a conversation</h2><p>Choose a person from your chat list, or add a contact using their PAKSAP ID.</p><button type="button" onClick={()=>setShowAddModal(true)}><UserPlus size={21}/> Add a contact</button><span><Lock size={15}/> Private, encrypted messaging</span></div>
              </div>
            )}
          </main>

          {/* Right Slide-Over Contact Info & Blocking Drawer */}
          {!activeGroup && activeContact && showInfoDrawer && (
            <Suspense fallback={<aside className="paksap-contact-drawer bg-[#111B21] p-4 text-sm"><button className="min-h-11 px-2 rounded-lg bg-[#202C33]" onClick={()=>setShowInfoDrawer(false)}>Back to chat</button><p className="mt-4" role="status">Loading contact info…</p></aside>}>
              <ContactInfoDrawer
              isOpen={showInfoDrawer}
              onClose={() => setShowInfoDrawer(false)}
              contact={activeContact}
              locationPanel={<ContactLocationPanel social={social} contact={activeContact}/>}              maskedPhotoUrl={maskedActivePhoto}
              maskedCoverUrl={!isBlockedByMe&&!isPending&&activeContact.privacyPhoto!=='nobody'&&activeContact.localPictureMode!=='hidden'&&(!engine.privateSettings.hideContactPictures||activeContact.localPictureMode==='original')?activeContact.coverUrl||'':''}
              onContactPicture={!activeContact.isEchoBot&&engine.firebaseUser?(mode,file)=>setContactPicture([activeContact.contactUid],mode,file):undefined}
              maskedAbout={maskedActive.about}
              isBlockedByMe={isBlockedByMe}
              disappearingSeconds={engine.disappearingSeconds}
              onChangeDisappearing={(s) => void engine.updateConversationDisappearing(s)}
              onToggleMute={() => void engine.toggleContactMuted(activeContact)}
              onTogglePin={activeContact.isEchoBot||!engine.firebaseUser?undefined:async()=>{const r=await engine.updateChatOrganization(activeContact,{isPinned:!activeContact.isPinned});if(!r.ok)setActionStatus(r.error||'Could not pin chat.');}}
              onToggleArchive={activeContact.isEchoBot||!engine.firebaseUser?undefined:async()=>{const r=await engine.updateChatOrganization(activeContact,{isArchived:!activeContact.isArchived});if(r.ok){setShowInfoDrawer(false);setArchivedOnly(!activeContact.isArchived);setMobileShowChat(false);}else setActionStatus(r.error||'Could not archive chat.');}}
              onMarkUnread={activeContact.isEchoBot||!engine.firebaseUser?undefined:async()=>{const r=await engine.updateChatOrganization(activeContact,{manuallyUnread:true});if(r.ok){setShowInfoDrawer(false);setMobileShowChat(false);engine.setActivePeerUid('echo_vault_bot');}else setActionStatus(r.error||'Could not mark unread.');}}
              onOpenSafetyCode={() => setShowSafetyModal(true)}
              onStartVoiceCall={() => void engine.startCall('audio')}
              onStartVideoCall={() => void engine.startCall('video')}
              onOpenBlockModal={(report) => setBlockModalState({ open: true, report })}
              onUnblock={() => void engine.unblockUser(activeContact.contactUid)}
              onClearChat={engine.clearCurrentChat}
              onMarkSpam={activeContact.isEchoBot||isBlockedByMe||isPending?undefined:()=>void manageRequest('spam')}
              onDeclineMessages={activeContact.isEchoBot||isBlockedByMe?undefined:()=>void manageRequest('ignore')}
              onDeleteContact={activeContact.isEchoBot || !engine.firebaseUser ? undefined : async () => {
                if (!window.confirm('Remove this contact? Local history stays on this device and queued delivery pauses until you reconnect the contact.')) return;
                const result = await engine.deleteContact(activeContact);
                if (result.ok) setShowInfoDrawer(false);
                else setComposerError(result.error || 'Contact could not be removed.');
              }}
              />
            </Suspense>
          )}
        </div>
      )}

      {/* Mobile Bottom Tab Navigation (Hidden when inside mobile chat view) */}
      {(!mobileShowChat || navTab === 'settings'||navTab==='updates'||navTab==='reels') && (
        <nav aria-label="Main navigation" className="paksap-mobile-nav min-[960px]:hidden shrink-0 w-full z-30 bg-[#202C33] border-t border-[#2A3942] grid grid-cols-6">
          {navItems.map((item) => {
            const active = navTab === item.id || ((navTab==='reels'||navTab==='blocked')&&item.id==='settings');
            return (
              <button
                key={item.id}
                data-nav={item.id} aria-current={active?'page':undefined}
                onClick={() => {setNavTab(item.id);setSearchQuery('');setMobileShowChat(false);}}
                className={`relative min-w-0 flex flex-col items-center justify-center gap-1 ${
                  active ? 'text-[#00A884]' : 'text-[#8696A0]'
                }`}
              >
                <span className="paksap-nav-glyph" aria-hidden="true">{item.icon}{item.id==='settings'&&liveSharingActive&&<span className="ps-live-nav-dot" title="Live location sharing active"/>}</span>
                {item.id==='chats'&&requestCount>0&&<span className="paksap-request-dot" title={requestCount+' pending requests'} aria-label={requestCount+' pending requests'}/>}{item.id==='chats'&&unreadTotal>0&&<span className="absolute top-1 right-2 rounded-full bg-[#00A884] text-[#0B141A] text-[10px] px-1">{Math.min(unreadTotal,99)}</span>}
                <span className="text-[10px] font-medium">{item.label}</span>
              </button>
            );
          })}
          {!wideLayout&&publicReelsNav}
        </nav>
      )}

      {newGroupOpen&&engine.activeUid&&!engine.isAppLocked&&<NewGroupDialog owner={engine.activeUid} ownerName={engine.profile.displayName} contacts={callContacts} signTicket={engine.signGroupTicket} queueUpdate={engine.sendManagedGroupUpdate} onClose={()=>setNewGroupOpen(false)} onCreated={(g:ManagedGroup,failed:number)=>{setNewGroupOpen(false);setNavTab('chats');setSearchQuery('');setInboxFilter('normal');setUnreadOnly(false);setArchivedOnly(false);setGroupChatId(g.id);setMobileShowChat(true);setGroupNotice(failed?failed+' invitations could not be queued. Open group information to sync again.':'Group created. Invitations queued for encrypted delivery.');}}/>}
      {quickCallOpen&&!engine.isAppLocked&&!engine.activeCall&&!groupCallActive&&<QuickCallDialog contacts={publicContacts.filter(c=>!c.isEchoBot&&!c.inbox&&!engine.blockedUidSet.has(c.contactUid)&&!isPendingContact(c)).map(c=>({uid:c.contactUid,name:c.alias}))} onClose={()=>setQuickCallOpen(false)} onAdd={()=>{setQuickCallOpen(false);setShowAddModal(true);}} onCall={(uid,kind)=>{setQuickCallOpen(false);void engine.startCall(kind,uid);}}/>}
      {previewMessage&&engine.messages.some(m=>m.id===previewMessage.id)&&previewMessage.verifiedSignature&&activeContact&&!engine.isAppLocked&&!isPending&&!isBlockedByMe&&(previewMessage.senderUid===activeContact.contactUid||previewMessage.recipientUid===activeContact.contactUid)&&<AttachmentViewer key={previewMessage.id} descriptor={previewMessage.plaintext} sender={previewMessage.senderUid} recipient={previewMessage.recipientUid} name={parseFileMessagePayload(previewMessage.plaintext)?.name||'Attachment'} onClose={()=>setPreviewMessage(null)} onDownload={()=>void handleFileDownload(previewMessage.plaintext)}/>}
      {forwardTexts&&!lockedHiddenPeer&&<div className="fixed inset-0 z-[93] bg-black/70 flex items-center justify-center p-4"><section role="dialog" aria-modal="true" aria-label="Forward messages" className="w-full max-w-md max-h-[85dvh] overflow-auto bg-[#111B21] border border-[#34505b] rounded-xl p-4">
        <header className="flex justify-between gap-2 items-center"><h2 className="font-semibold">Forward {forwardTexts.length} text messages</h2><button type="button" disabled={forwardBusy} aria-label="Close forward messages" onClick={()=>setForwardTexts(null)} className="p-2"><X/></button></header>
        <p className="text-xs text-[#AEBAC1] my-2">New encrypted messages will be sent to the selected contacts.</p>
        {publicContacts.filter(c=>!c.isEchoBot&&!c.inbox&&!engine.blockedUidSet.has(c.contactUid)).map(c=><label key={c.contactUid} className="flex items-center gap-3 p-3 border-b border-[#34505b]"><input type="checkbox" checked={forwardTargets.includes(c.contactUid)} disabled={forwardBusy} onChange={()=>setForwardTargets(v=>v.includes(c.contactUid)?v.filter(x=>x!==c.contactUid):[...v,c.contactUid])} className="w-5 h-5 accent-[#00A884]"/><span className="min-w-0 break-words">{c.alias}</span></label>)}
        {forwardError&&<p role="alert" className="rounded-lg bg-[var(--ps-danger-surface)] text-[var(--ps-danger)] p-3 text-sm">{forwardError}</p>}
        <button type="button" disabled={forwardBusy||!forwardTargets.length||!forwardTexts.length} onClick={async()=>{const rejected=forwardTexts.map(text=>evaluateMessageSafety(text)).find(decision=>decision!=='allow');if(rejected){setForwardError(safetyNotice(rejected));return;}setForwardBusy(true);let success=0;let lastError='';const total=forwardTexts.length*forwardTargets.length;try{for(const target of forwardTargets)for(const text of forwardTexts){const r=await engine.sendMessage('Forwarded:\n'+text,'text',target);if(r.ok)success++;else lastError=r.error||'A message could not be sent.';}setActionStatus(success+' of '+total+' messages queued.'+(lastError?' '+lastError:''));setForwardTexts(null);setSelectingMessages(false);setSelectedMessageIds([]);}finally{setForwardBusy(false);}}} className="mt-3 min-h-11 w-full rounded-lg bg-[#00A884] text-[#0B141A] font-semibold disabled:opacity-40">{forwardBusy?'Queuing…':'Forward to '+forwardTargets.length+' contacts'}</button>
      </section></div>}
      {forwardContacts&&<div className="fixed inset-0 z-[90] bg-black/70 flex items-center justify-center p-4"><section role="dialog" aria-label="Forward contacts" className="w-full max-w-md max-h-[85dvh] overflow-auto bg-[#111B21] border border-[#34505b] rounded-xl p-4"><header className="flex items-center justify-between mb-2"><h2 className="font-semibold">Forward {picked.length} contacts</h2><button type="button" aria-label="Close forward contacts" onClick={()=>setForwardContacts(false)} className="p-2"><X/></button></header>{publicContacts.filter(c=>!c.isEchoBot&&!c.inbox&&!engine.blockedUidSet.has(c.contactUid)).map(c=><button type="button" disabled={bulkBusy} key={c.contactUid} onClick={()=>void forwardSelected(c.contactUid)} className="w-full p-3 text-left border-b border-[#34505b] rounded-lg hover:bg-[#202C33]">{c.alias}</button>)}</section></div>}
      {quickBackup&&!engine.isLinkedPcSession&&!engine.isAppLocked&&<Suspense fallback={null}><QuickBackupPanel ownerId={engine.profile.uid} initialMode={quickBackup} onClose={()=>setQuickBackup(null)}/></Suspense>}
      {showChatExport&&activeContact&&!engine.isAppLocked&&<Suspense fallback={null}><ChatExportDialog messages={currentMessages} me={engine.activeUid} peer={activeContact.contactUid} name={activeContact.alias} onClose={()=>setShowChatExport(false)}/></Suspense>}
      {/* Modals & Live Call Viewport */}
      <Suspense fallback={null}>
        {activeContact && showSafetyModal && (
          <SafetyCodeModal
            isOpen={showSafetyModal}
            onClose={() => setShowSafetyModal(false)}
            peerName={activeContact.alias}
            myUid={engine.activeUid}
            peerUid={activeContact.contactUid}
            safetyNumber={engine.safetyNumber}
            isVerified={activeContact.isVerified}
            onToggleVerified={() => void engine.toggleContactVerified(activeContact)}
          />
        )}

        {activeContact && blockModalState.open && (
          <BlockModal
            isOpen={blockModalState.open}
            onClose={() => setBlockModalState({ open: false, report: false })}
            peerName={activeContact.alias}
            initialReport={blockModalState.report}
            onConfirm={async ({ reason, report }) => {
              await engine.blockUser({
                targetUid: activeContact.contactUid,
                displayName: activeContact.alias,
                reason,
                report,
              });
            }}
          />
        )}

        {showAddModal && (
          <AddContactModal
            isOpen={showAddModal}
            onClose={() => setShowAddModal(false)}
            myPaksapCode={engine.profile.paksapCode}
            onAddByCode={async (code,alias)=>{
              if(/^[a-f0-9]{64}$/i.test(code.trim())){
                if(!canOpenIndependent()||independentState.busy||independentState.active||independentState.ringing)return {ok:false,error:'Finish your current activity before opening this device contact.'};
                onOpenIndependent({id:code.trim().toLowerCase(),alias});return {ok:true};
              }
              if(engine.contacts.some(c=>hiddenIds.has(c.contactUid)&&c.paksapCode.toUpperCase()===code.trim().toUpperCase()))return {ok:false,error:'Open this contact from your private area.'};
              const result=await engine.addContactByCode(code,alias);if(result.ok){setNavTab('chats');setMobileShowChat(true);}return result;}}
            onStartDirectRoom={(roomId, mediaType) =>
              void engine.startDirectRoom(roomId, mediaType)
            }
          />
        )}

        {showLinkScanner && (
          <LinkDeviceScannerModal
            isOpen={showLinkScanner}
            onClose={() => setShowLinkScanner(false)}
            onInspectQr={engine.inspectQrPairing}
            onApprovePairing={engine.approveQrPairing}
            onRejectPairing={engine.rejectQrPairing}
          />
        )}
      </Suspense>

      {groupRinging.incoming&&!engine.isAppLocked&&!engine.activeCall&&!groupCallActive&&<div className="fixed inset-0 z-[115] flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-label="Incoming group call">
        <section className="w-full max-w-sm rounded-3xl border border-[var(--ps-line)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl p-6 text-center space-y-4">
          <div className="mx-auto grid place-items-center w-16 h-16 rounded-2xl bg-[var(--ps-selected)] text-[var(--ps-accent)] animate-pulse"><Users size={32}/></div>
          <h2 className="text-2xl font-semibold break-words">{groupRinging.incoming.group.name}</h2>
          <p className="text-sm text-[var(--ps-muted)]">{groupRinging.incoming.caller} is calling the group</p>
          <div className="flex gap-3"><button type="button" onClick={groupRinging.decline} className="flex-1 min-h-12 rounded-xl border border-red-400 text-red-400 font-semibold">Decline</button>
          <button type="button" onClick={()=>{const group=groupRinging.accept();if(group){setAcceptedGroup(group);setShowGroups(true);}}} className="flex-1 min-h-12 rounded-xl bg-[var(--ps-primary)] text-[var(--ps-on-primary)] font-semibold flex items-center justify-center gap-2"><PhoneIncoming size={19}/> Accept</button></div>
        </section>
      </div>}
      {showGroups&&engine.activeUid&&!engine.isAppLocked&&!engine.activeCall&&<Suspense fallback={null}><GroupCallsPanel onCallActiveChange={setGroupCallActive} key={engine.activeUid} owner={engine.activeUid} ownerName={engine.profile.displayName} contacts={publicContacts.filter(c=>!c.isEchoBot&&!c.inbox&&!engine.blockedUidSet.has(c.contactUid)).map(c=>({uid:c.contactUid,name:c.alias}))} signTicket={engine.signGroupTicket} queueUpdate={engine.sendManagedGroupUpdate} initialInvite={groupInvite} initialSettingsId={groupInfoId} acceptedGroup={acceptedGroup} initialTargets={initialCallTargets} onClose={()=>setShowGroups(false)} send={engine.sendGroupSignal} subscribe={engine.subscribeGroupEvents} iceServers={engine.groupIceServers} refreshIceServers={engine.refreshCallIce}/></Suspense>}

      {addCallContacts&&engine.activeCall?.status==='connected'&&<CallContactPicker transition contacts={callContacts} exclude={[engine.activeUid||'',engine.activeCall.peerUid]} onClose={()=>setAddCallContacts(false)} onInvite={uids=>{
        const peer=engine.activeCall?.peerUid;if(!peer)return;
        const targets=[...new Set([peer,...uids])];
        const id='grp_'+crypto.randomUUID().replaceAll('-','');
        setAddCallContacts(false);setInitialCallTargets(targets);setAcceptedGroup({id,name:'Group call'});setShowGroups(true);engine.hangupCall();
      }}/>}
      {engine.activeCall && (
          <Suspense fallback={null}>
            <CallOverlay
        call={{...engine.activeCall,peerName:privateCall?'Private contact':engine.activeCall.peerName,peerPhoto:privateCall?'':(()=>{const c=engine.contacts.find(x=>x.contactUid===engine.activeCall?.peerUid);return c?contactPicture(c,c.isEchoBot?'/paksap-icon-192.png?v=3':applyWhatsAppPrivacyMask({profile:{uid:c.contactUid,displayName:c.alias,paksapCode:c.paksapCode,about:c.about||'',photoUrl:c.photoUrl||'',identityKeyPub:c.identityKeyPub||'',ecdhKeyPub:c.ecdhKeyPub||'',keyFingerprint:c.verifiedFingerprint,privacyLastSeen:c.privacyLastSeen||'everyone',privacyPhoto:c.privacyPhoto||'everyone',privacyAbout:c.privacyAbout||'everyone',privacyCalls:c.privacyCalls||'everyone',readReceipts:c.readReceipts??true},isBlocked:engine.blockedUidSet.has(c.contactUid),viewerIsKnownContact:!c.inbox}).photoUrl,Boolean(engine.privateSettings?.hideContactPictures),engine.blockedUidSet.has(c.contactUid)):'';})()}}
        localStream={engine.localStream}
        remoteStream={engine.remoteStream}
        callStats={engine.callStats}
        onAcceptCall={(v) => void engine.acceptIncomingCall(v)}
        onDeclineCall={engine.declineIncomingCall}
        onHangup={engine.hangupCall} reconnectNotice={engine.callReconnectNotice} onRejoin={engine.activeCall?.startedAtMs&&engine.contacts.some(c=>c.contactUid===engine.activeCall?.peerUid&&!c.isEchoBot)?()=>void engine.rejoinCall():undefined}
        onToggleMic={engine.toggleMic}
        onToggleCamera={engine.toggleCamera}
          onSwitchCamera={engine.switchCamera} onToggleDualCamera={()=>void engine.toggleDualCamera()} dualCamera={engine.dualCamera} cameraFacing={engine.cameraFacing} cameraSwitching={engine.cameraSwitching} cameraNotice={engine.cameraNotice}
        onToggleSpeaker={engine.toggleSpeaker}
        onToggleScreenShare={() => void engine.toggleScreenShare()} screenSharePending={engine.screenSharePending} screenShareFeedback={engine.screenShareNotice}
        onUpgradeToVideo={() => void engine.upgradeToVideo()}
        onAddParticipants={!privateCall&&callContacts.some(c=>c.uid===engine.activeCall?.peerUid)?()=>setAddCallContacts(true):undefined}
        onOpenChat={!privateCall&&engine.contacts.some(c=>c.contactUid===engine.activeCall?.peerUid)?()=>{
          flushSync(()=>{if(privateChat)setNavTabState('chats');else setNavTab('chats');setMobileShowChat(true);setShowInfoDrawer(false);setGroupChatId('');engine.setActivePeerUid(engine.activeCall!.peerUid);});
          composerInputRef.current?.focus({preventScroll:true});
        }:undefined}
      />
          </Suspense>
        )}
    </div>
  );
}

function IntegratedWorkspace(){
  const [open,setOpen]=useState(false);
  const [deviceContact,setDeviceContact]=useState<DiscoveryContact|null>(null);
  const [availability,setAvailability]=useState<DiscoveryAvailability>({ready:false,locked:false,blocked:true});
  const [discoveryState,setDiscoveryState]=useState<DiscoveryState>(EMPTY_DISCOVERY_STATE);
  // Keep the independent document in one React position as sign-in, guest,
  // account, chat or settings views change. No account data is passed to it.
  const reportAvailability=React.useCallback((next:DiscoveryAvailability)=>setAvailability(previous=>previous.ready===next.ready&&previous.locked===next.locked&&previous.blocked===next.blocked?previous:next),[]);
  const showDiscovery=React.useCallback((contact?:DiscoveryContact)=>{setDeviceContact(contact||null);setOpen(true);},[]);
  const contactHandled=React.useCallback(()=>setDeviceContact(null),[]);
  return <>
    <div style={{display:'contents'}} inert={open&&!availability.locked} aria-hidden={open&&!availability.locked?true:undefined}>
      <PaksapWorkspace onOpenIndependent={showDiscovery} onIndependentAvailability={reportAvailability} independentState={discoveryState}/>
    </div>
    <IntegratedDeviceDiscovery open={open} setOpen={setOpen} availability={availability} state={discoveryState} setState={setDiscoveryState} contact={deviceContact} onContactHandled={contactHandled}/>
  </>;
}
export default function App() {
  return <ErrorBoundary><IntegratedWorkspace /></ErrorBoundary>;
}
