/**
 * PAKSAP ephemeral WebRTC data-channel transport.
 * Signalling is supplied by the caller and must be an authenticated,
 * online-only WebSocket relay. This module never persists messages.
 */

import { PSP_HELLO, PSP_VERSION, PSP_MAX_PACKET_BYTES, PSP_FRAME_BYTES, pspFragmentCount, PspEncoder, PspDecoder, encodePspPayload, validPspSessionId } from './psp/codec';

import { LONG_MESSAGE_HELLO, isLongTextPacket } from './longMessages';

export type P2PSignal =
  | { type: 'rtc:offer' | 'rtc:answer'; targetUid: string; sessionId: string; sdp: string }
  | { type: 'rtc:ice'; targetUid: string; sessionId: string; candidate: RTCIceCandidateInit }
  | { type: 'rtc:hangup'; targetUid: string; sessionId: string };

export type P2PIncomingSignal =
  | { type: 'rtc:offer' | 'rtc:answer'; fromUid: string; sessionId: string; sdp: string }
  | { type: 'rtc:ice'; fromUid: string; sessionId: string; candidate: RTCIceCandidateInit }
  | { type: 'rtc:hangup'; fromUid: string; sessionId: string };

export interface P2PDataChannelOptions {
  iceServers: RTCIceServer[];
  sendSignal: (signal: P2PSignal) => void;
  onMessage: (peerUid: string, payload: unknown) => unknown;
  onState?: (peerUid: string, state: RTCPeerConnectionState | 'offline' | 'closed') => void;
  maxMessageBytes?: number;
  longMessageBytes?: number;
  getLocalUid?: () => string | null;
  /** New offers require an authenticated signaling path; established data need not. */
  canSignal?: () => boolean;
  /** Rollback switch; both clients must negotiate PSP. */
  enablePsp?: boolean;
}

interface PendingFragments {
  count: number;
  parts: Array<Uint8Array | undefined>;
  received: number;
  totalBytes: number;
  timer: ReturnType<typeof setTimeout>;
}

interface PeerSession {
  sessionId: string;
  startedAt: number;
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  pendingCandidates: RTCIceCandidateInit[];
  pendingLocalCandidates: RTCIceCandidateInit[];
  descriptionSent: boolean;
  fragments: Map<string, PendingFragments>;
  remoteLongMessageBytes: number;
  pspEncoder: PspEncoder | null;
  pspDecoder: PspDecoder | null;
  pspSentBytes: number;
  pspReceivedBytes: number;
  pspSentFrames: number;
  pspReceivedFrames: number;
  disconnectTimer?: ReturnType<typeof setTimeout>;
  acceptingAnswer?: boolean;
}

const SESSION_ID = /^[A-Za-z0-9_-]{12,80}$/;
const DEFAULT_MAX_MESSAGE_BYTES = 256 * 1024;
const FRAGMENT_PAYLOAD_BYTES = 18 * 1024;
const MAX_PENDING_ICE = 128;
const DISCONNECT_GRACE_MS = 12000;
const FRAGMENT_KIND = '__paksap_fragment:v1';

function newSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class P2PDataChannelTransport {
  private readonly peers = new Map<string, PeerSession>();
  private readonly maxMessageBytes: number;
  private readonly longMessageBytes: number;
  private readonly options: P2PDataChannelOptions;
  private readonly enablePsp: boolean;
  private processingLongMessage=false;

  constructor(options: P2PDataChannelOptions) {
    this.options = options;
    this.maxMessageBytes = options.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES;
    this.longMessageBytes = Math.max(this.maxMessageBytes, options.longMessageBytes ?? this.maxMessageBytes);
    this.enablePsp = options.enablePsp ?? import.meta.env?.VITE_PAKSAP_PSP !== '0';
  }

  setIceServers(iceServers: RTCIceServer[]): void {
    this.options.iceServers = iceServers;
  }

  isConnected(peerUid: string): boolean {
    const session=this.peers.get(peerUid);
    return session?.channel?.readyState==='open'&&!['failed','closed','disconnected'].includes(session.pc.connectionState);
  }

  /** A signalling interruption must not destroy a healthy established
   * encrypted peer path. Retire only unfinished or degraded negotiations. */
  retainEstablished(): void {
    for(const [peer] of this.peers)if(!this.isConnected(peer))this.closePeer(peer,false);
  }

  getMessageByteLimit(peerUid:string):number {
    return Math.max(this.maxMessageBytes,Math.min(this.longMessageBytes,this.peers.get(peerUid)?.remoteLongMessageBytes||0));
  }

  /** Local diagnostics only; no telemetry or address disclosure. */
  getPspStats(peerUid: string) {
    const s=this.peers.get(peerUid);
    return {negotiated:!!s?.pspEncoder&&!!s?.pspDecoder,sentBytes:s?.pspSentBytes??0,receivedBytes:s?.pspReceivedBytes??0,
      sentFrames:s?.pspSentFrames??0,receivedFrames:s?.pspReceivedFrames??0};
  }

  async getSelectedRoute(peerUid:string){
    const pc=this.peers.get(peerUid)?.pc;
    if(!pc)return null;
    const reports=await pc.getStats();
    const selected=[...reports.values()].find(r=>r.type==='transport'&&r.selectedCandidatePairId);
    const pair=selected?reports.get(selected.selectedCandidatePairId):[...reports.values()].find(r=>r.type==='candidate-pair'&&r.nominated&&r.state==='succeeded');
    if(!pair)return null;
    const local=reports.get(pair.localCandidateId),remote=reports.get(pair.remoteCandidateId);
    return {localType:local?.candidateType??null,remoteType:remote?.candidateType??null,protocol:local?.protocol??null,
      route:local?.candidateType==='relay'||remote?.candidateType==='relay'?'relay':'direct',
      rttMs:typeof pair.currentRoundTripTime==='number'?Math.round(pair.currentRoundTripTime*1000):null,
      availableKbps:typeof pair.availableOutgoingBitrate==='number'?Math.round(pair.availableOutgoingBitrate/1000):null};
  }

  async connect(peerUid: string): Promise<void> {
    if (!peerUid) throw new Error('A recipient is required.');
    const existing = this.peers.get(peerUid);
    if(this.isConnected(peerUid))return;
    if(this.options.canSignal&&!this.options.canSignal())throw Error('Waiting for authenticated signaling to reconnect.');
    if(existing){
      // Let ICE recover briefly without creating competing offers.
      if(existing.disconnectTimer!==undefined)return;
      if(!['failed','closed','disconnected'].includes(existing.pc.connectionState)&&Date.now()-existing.startedAt<15000)return;
      this.closePeer(peerUid,false);
    }

    const sessionId=newSessionId();
    const session=this.createSession(peerUid,sessionId);
    try{
      const channel=session.pc.createDataChannel('paksap-chat-v1',{ordered:true});
      this.attachChannel(peerUid,session,channel);
      const offer=await session.pc.createOffer();
      if(this.peers.get(peerUid)!==session||session.sessionId!==sessionId)return;
      await session.pc.setLocalDescription(offer);
      if(this.peers.get(peerUid)!==session||session.sessionId!==sessionId)return;
      const sdp=session.pc.localDescription?.sdp;
      if(!sdp)throw Error('WebRTC did not produce an offer.');
      this.options.sendSignal({type:'rtc:offer',targetUid:peerUid,sessionId,sdp});
      this.flushLocalCandidates(peerUid,session);
    }catch(error){
      if(this.peers.get(peerUid)===session&&session.sessionId===sessionId)this.closePeer(peerUid,false);
      throw error;
    }
  }

  async handleSignal(signal: P2PIncomingSignal): Promise<void> {
    if (!signal.fromUid || !SESSION_ID.test(signal.sessionId)) return;
    if (signal.type === 'rtc:hangup') {
      if(this.peers.get(signal.fromUid)?.sessionId===signal.sessionId)this.closePeer(signal.fromUid, false);
      return;
    }

    let session = this.peers.get(signal.fromUid);
    if (signal.type === 'rtc:offer') {
      if (session && session.pc.signalingState === 'have-local-offer') {
        // Perfect-negotiation glare handling: the lexicographically larger UID
        // is polite and rolls back its offer; the smaller UID ignores the glare.
        const localUid = this.options.getLocalUid?.() || '';
        const polite = Boolean(localUid) && localUid > signal.fromUid;
        if (!polite) return;
        // Retire the locally-created channel belonging to the losing offer.
        // Otherwise both endpoints can choose opposite channels after glare.
        const losingChannel=session.channel;
        if(losingChannel){losingChannel.onclose=null;losingChannel.onmessage=null;losingChannel.onopen=null;losingChannel.close();}
        session.channel=null;session.pspDecoder?.clear();session.pspEncoder=null;session.pspDecoder=null;
        await session.pc.setLocalDescription({ type: 'rollback' });
        if(this.peers.get(signal.fromUid)!==session)return;
        session.sessionId = signal.sessionId;
        session.descriptionSent=false;session.pendingLocalCandidates=[];session.pendingCandidates=[];
      } else if (session && session.sessionId !== signal.sessionId) {
        this.closePeer(signal.fromUid, false);
        session = undefined;
      }
      if (!session) session = this.createSession(signal.fromUid, signal.sessionId);
      try{await session.pc.setRemoteDescription({type:'offer',sdp:signal.sdp});}catch(error){if(this.peers.get(signal.fromUid)===session)this.closePeer(signal.fromUid,false);throw error;}
      if(this.peers.get(signal.fromUid)!==session||session.sessionId!==signal.sessionId)return;
      for (const candidate of session.pendingCandidates.splice(0)) {
        await session.pc.addIceCandidate(candidate).catch(()=>{/* Stale or invalid ICE candidate; keep negotiating. */});
      }
      const answer=await session.pc.createAnswer();
      if(this.peers.get(signal.fromUid)!==session||session.sessionId!==signal.sessionId)return;
      await session.pc.setLocalDescription(answer);
      if(this.peers.get(signal.fromUid)!==session||session.sessionId!==signal.sessionId)return;
      const sdp = session.pc.localDescription?.sdp;
      if (!sdp) throw new Error('WebRTC did not produce an answer.');
      this.options.sendSignal({ type: 'rtc:answer', targetUid: signal.fromUid, sessionId: session.sessionId, sdp });
      this.flushLocalCandidates(signal.fromUid,session);
      return;
    }

    if (!session || session.sessionId !== signal.sessionId) return;
    if (signal.type === 'rtc:answer') {
      // A late or duplicate answer must not tear down a live connection.
      if(session.acceptingAnswer||session.pc.signalingState!=='have-local-offer')return;
      session.acceptingAnswer=true;
      try{await session.pc.setRemoteDescription({type:'answer',sdp:signal.sdp});}
      catch(error){if(this.peers.get(signal.fromUid)===session&&session.sessionId===signal.sessionId)this.closePeer(signal.fromUid,false);throw error;}
      finally{session.acceptingAnswer=false;}
      if(this.peers.get(signal.fromUid)!==session||session.sessionId!==signal.sessionId)return;
      for (const candidate of session.pendingCandidates.splice(0)) {
        await session.pc.addIceCandidate(candidate).catch(()=>{/* Stale or invalid ICE candidate; keep negotiating. */});
      }
      return;
    }
    if (signal.type === 'rtc:ice') {
      if(session.pc.remoteDescription)await session.pc.addIceCandidate(signal.candidate).catch(()=>{});
      else if(session.pendingCandidates.length<MAX_PENDING_ICE)session.pendingCandidates.push(signal.candidate);
    }
  }

  send(peerUid: string, payload: unknown): void {
    const channel = this.peers.get(peerUid)?.channel;
    if (!channel || !this.isConnected(peerUid)) {
      throw new Error('Recipient is not directly connected.');
    }
    const encoded = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(encoded);
    if (bytes.byteLength > this.maxMessageBytes) {
      throw new Error(`Message exceeds the ${this.maxMessageBytes}-byte transport limit.`);
    }
    const session=this.peers.get(peerUid)!;
    const psp=this.pspFrames(session,payload);
    if(psp){for(const frame of psp.frames)this.sendPspFrame(session,channel,frame);return;}
    this.sendFrames(channel, bytes);
  }

  async sendWithBackpressure(peerUid: string, payload: unknown, highWaterMark = 4 * 1024 * 1024): Promise<void> {
    const channel = this.peers.get(peerUid)?.channel;
    if (!channel || !this.isConnected(peerUid)) {
      throw new Error('Recipient is not directly connected.');
    }
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    const limit=isLongTextPacket(payload)?this.getMessageByteLimit(peerUid):this.maxMessageBytes;
    if (bytes.byteLength > limit) {
      throw new Error('Message exceeds the safe capacity negotiated with the recipient device.');
    }
    const session=this.peers.get(peerUid)!;
    const psp=bytes.byteLength<=this.maxMessageBytes?this.pspFrames(session,payload):null;
    if(psp){
      // Allocate each sequence number only after the send buffer drains.
      const iterator=psp.frames[Symbol.iterator]();
      for(let i=0;i<psp.count;i++){
        await this.waitForBuffer(channel,highWaterMark);
        this.assertCurrentChannel(peerUid,session,channel);
        const next=iterator.next();if(next.done)throw Error('Incomplete PSP encoding.');
        this.sendPspFrame(session,channel,next.value);
      }
      return;
    }
    if (bytes.byteLength <= FRAGMENT_PAYLOAD_BYTES) {
      await this.waitForBuffer(channel,highWaterMark);
      this.assertCurrentChannel(peerUid,session,channel);
      channel.send(new TextDecoder().decode(bytes));
      return;
    }
    const fragmentId = newSessionId();
    const count = Math.ceil(bytes.byteLength / FRAGMENT_PAYLOAD_BYTES);
    for (let index = 0; index < count; index++) {
      if (channel.readyState !== 'open') throw new Error('The direct connection closed during file transfer.');
      await this.waitForBuffer(channel,highWaterMark);
      this.assertCurrentChannel(peerUid,session,channel);
      const part = bytes.slice(index * FRAGMENT_PAYLOAD_BYTES, Math.min(bytes.byteLength, (index + 1) * FRAGMENT_PAYLOAD_BYTES));
      channel.send(JSON.stringify({ kind: FRAGMENT_KIND, id: fragmentId, index, count, data: toBase64Url(part) }));
    }
  }

  private assertCurrentChannel(peerUid:string,session:PeerSession,channel:RTCDataChannel){
    if(this.peers.get(peerUid)!==session||session.channel!==channel||!this.isConnected(peerUid))throw Error('The direct connection changed during transfer.');
  }

  private pspFrames(session:PeerSession,payload:unknown){
    if(!session.pspEncoder||!session.pspDecoder)return null;
    // Preserve legacy semantics if an extension cannot be represented in PSP.
    try{
      const encoded=encodePspPayload(payload);
      if(encoded.bytes.length>this.maxMessageBytes)return null;
      return {frames:session.pspEncoder.frames(encoded),count:pspFragmentCount(encoded.bytes.length)};
    }catch{return null;}
  }
  private sendPspFrame(session:PeerSession,channel:RTCDataChannel,frame:ArrayBuffer){
    if(channel.readyState!=='open'||session.channel!==channel)throw Error('The direct connection closed during PSP transfer.');
    channel.send(frame);session.pspSentFrames++;session.pspSentBytes+=frame.byteLength;
  }
  private async waitForBuffer(channel:RTCDataChannel,highWaterMark:number){
    if(!Number.isFinite(highWaterMark)||highWaterMark<PSP_FRAME_BYTES)highWaterMark=PSP_FRAME_BYTES;
    while(channel.bufferedAmount>highWaterMark){
      await new Promise<void>((resolve,reject)=>{
        const cleanup=()=>{clearTimeout(timer);channel.removeEventListener('bufferedamountlow',onLow);channel.removeEventListener('close',onClose);};
        const onLow=()=>{cleanup();resolve();};
        const onClose=()=>{cleanup();reject(Error('The direct connection closed during file transfer.'));};
        const timer=setTimeout(()=>{cleanup();reject(Error('Direct connection send buffer did not drain.'));},30_000);
        channel.bufferedAmountLowThreshold=Math.floor(highWaterMark/2);
        channel.addEventListener('bufferedamountlow',onLow,{once:true});channel.addEventListener('close',onClose,{once:true});
        if(channel.readyState!=='open')onClose();else if(channel.bufferedAmount<=highWaterMark)onLow();
      });
    }
    if(channel.readyState!=='open')throw Error('The direct connection closed during file transfer.');
  }

  private sendFrames(channel: RTCDataChannel, bytes: Uint8Array): void {
    if (bytes.byteLength <= FRAGMENT_PAYLOAD_BYTES) {
      channel.send(new TextDecoder().decode(bytes));
      return;
    }
    const fragmentId = newSessionId();
    const count = Math.ceil(bytes.byteLength / FRAGMENT_PAYLOAD_BYTES);
    for (let index = 0; index < count; index++) {
      const part = bytes.slice(index * FRAGMENT_PAYLOAD_BYTES, Math.min(bytes.byteLength, (index + 1) * FRAGMENT_PAYLOAD_BYTES));
      channel.send(JSON.stringify({ kind: FRAGMENT_KIND, id: fragmentId, index, count, data: toBase64Url(part) }));
    }
  }
  rejectAttempt(peerUid: string, sessionId?: string): void {
    const session = this.peers.get(peerUid);
    if (session && !this.isConnected(peerUid) && (!sessionId || sessionId === session.sessionId)) this.closePeer(peerUid, false);
  }

  closePeer(peerUid: string, notify = true): void {
    const session = this.peers.get(peerUid);
    if (!session) return;
    this.peers.delete(peerUid);
    clearTimeout(session.disconnectTimer);
    if(notify)try{this.options.sendSignal({type:'rtc:hangup',targetUid:peerUid,sessionId:session.sessionId});}catch{/* Local cleanup must finish even without signalling. */}
    for (const pending of session.fragments.values()) clearTimeout(pending.timer);
    session.fragments.clear();
    session.pspDecoder?.clear();
    try { session.channel?.close(); } catch { /* already closed */ }
    try { session.pc.close(); } catch { /* already closed */ }
    this.options.onState?.(peerUid, 'closed');
  }

  closeAll(): void {
    for (const peerUid of [...this.peers.keys()]) this.closePeer(peerUid);
  }

  private flushLocalCandidates(peerUid:string,session:PeerSession){
    session.descriptionSent=true;
    for(const candidate of session.pendingLocalCandidates.splice(0))this.options.sendSignal({type:'rtc:ice',targetUid:peerUid,sessionId:session.sessionId,candidate});
  }

  private createSession(peerUid: string, sessionId: string): PeerSession {
    const pc = new RTCPeerConnection({ iceServers: this.options.iceServers });
    const session: PeerSession = { sessionId, startedAt: Date.now(), pc, channel: null, pendingCandidates: [], pendingLocalCandidates: [], descriptionSent:false, fragments: new Map(), remoteLongMessageBytes:0, pspEncoder:null, pspDecoder:null, pspSentBytes:0, pspReceivedBytes:0, pspSentFrames:0, pspReceivedFrames:0 };
    this.peers.set(peerUid, session);
    pc.onicecandidate = event => {
      if (event.candidate) {
        const candidate=event.candidate.toJSON();
        if(session.descriptionSent){try{this.options.sendSignal({type:'rtc:ice',targetUid:peerUid,sessionId:session.sessionId,candidate});}catch{/* A lost signaling connection will retire unfinished negotiations. */}}
        else if(session.pendingLocalCandidates.length<MAX_PENDING_ICE)session.pendingLocalCandidates.push(candidate);
      }
    };
    pc.onconnectionstatechange = () => {
      if(this.peers.get(peerUid)!==session)return;
      const state=pc.connectionState;
      this.options.onState?.(peerUid,state==='connected'&&session.channel?.readyState!=='open'?'connecting':state);
      if(state==='disconnected'){
        // Do not repeatedly extend this deadline on duplicate state events.
        if(session.disconnectTimer===undefined)session.disconnectTimer=setTimeout(()=>{
          session.disconnectTimer=undefined;
          if(this.peers.get(peerUid)===session&&pc.connectionState==='disconnected')this.closePeer(peerUid,true);
        },DISCONNECT_GRACE_MS);
        return;
      }
      clearTimeout(session.disconnectTimer);session.disconnectTimer=undefined;
      if(state==='failed'||state==='closed')this.closePeer(peerUid,false);
    };
    pc.ondatachannel = event => this.attachChannel(peerUid, session, event.channel);
    return session;
  }

  private attachChannel(peerUid: string, session: PeerSession, channel: RTCDataChannel): void {
    // Only the established ordered chat channel can carry these packets.
    if(channel.label!=='paksap-chat-v1'||!channel.ordered){channel.close();return;}
    if(session.channel&&session.channel!==channel){channel.close();return;}
    session.pspDecoder?.clear();
    session.pspEncoder=this.enablePsp?new PspEncoder():null;session.pspDecoder=null;session.remoteLongMessageBytes=0;
    session.channel = channel;
    channel.binaryType='arraybuffer';
    let announced=false;
    channel.onopen = () => {
      if(announced||session.channel!==channel||this.peers.get(peerUid)!==session)return;
      announced=true;
      if(session.pspEncoder)try{channel.send(JSON.stringify({kind:PSP_HELLO,version:PSP_VERSION,sessionId:session.pspEncoder.sessionId}));}catch{/* legacy fallback */}
      if(this.longMessageBytes>this.maxMessageBytes)try{channel.send(JSON.stringify({kind:LONG_MESSAGE_HELLO,bytes:this.longMessageBytes}));}catch{/* older peer */}
      this.options.onState?.(peerUid, 'connected');
    };
    channel.onclose = () => { if (this.peers.get(peerUid) === session && session.channel === channel) this.closePeer(peerUid, false); };
    channel.onmessage = event => {
      if(this.peers.get(peerUid)!==session||session.channel!==channel)return;
      if(event.data instanceof ArrayBuffer){
        if(!session.pspEncoder||!session.pspDecoder)return;
        try{
          const packet=session.pspDecoder.accept(event.data);
          session.pspReceivedFrames++;session.pspReceivedBytes+=event.data.byteLength;
          if(packet)this.options.onMessage(peerUid,packet);
        }catch{/* invalid, replayed, oversized or unsupported frame */}
        return;
      }
      if (typeof event.data !== 'string' || byteLength(event.data) > this.maxMessageBytes) return;
      try {
        const parsed = JSON.parse(event.data) as Record<string, unknown>;
        if(parsed.kind===LONG_MESSAGE_HELLO){
          if(this.longMessageBytes>this.maxMessageBytes&&typeof parsed.bytes==='number'&&Number.isSafeInteger(parsed.bytes)&&parsed.bytes>=this.maxMessageBytes){
            const first=!session.remoteLongMessageBytes;
            session.remoteLongMessageBytes=parsed.bytes;
            if(first)try{channel.send(JSON.stringify({kind:LONG_MESSAGE_HELLO,bytes:this.longMessageBytes}));}catch{/* closed */}
          }
          return;
        }
        if(parsed.kind===PSP_HELLO){
          if(this.enablePsp&&session.pspEncoder&&!session.pspDecoder&&parsed.version===PSP_VERSION&&validPspSessionId(parsed.sessionId)){
            session.pspDecoder=new PspDecoder(parsed.sessionId,Math.min(this.maxMessageBytes,PSP_MAX_PACKET_BYTES));
          }
          return;
        }
        if (parsed.kind !== FRAGMENT_KIND) {
          this.options.onMessage(peerUid, parsed);
          return;
        }
        const id = typeof parsed.id === 'string' ? parsed.id : '';
        const index = Number(parsed.index);
        const count = Number(parsed.count);
        const data = typeof parsed.data === 'string' ? parsed.data : '';
        const limit=this.getMessageByteLimit(peerUid);
        if (!/^[a-f0-9]{36}$/.test(id) || !Number.isSafeInteger(index) || !Number.isSafeInteger(count) ||
            count < 2 || count > Math.ceil(limit / FRAGMENT_PAYLOAD_BYTES) || index < 0 || index >= count || data.length > 25_000) return;
        let pending = session.fragments.get(id);
        if (!pending) {
          if (session.fragments.size >= 8) return;
          // Large packets share one receive memory budget across all contacts.
          // Reserve the declared frame count before allocating any arrays.
          if(count*FRAGMENT_PAYLOAD_BYTES>this.maxMessageBytes){
            if(this.processingLongMessage)return;
            for(const peer of this.peers.values())for(const existing of peer.fragments.values())
              if(existing.count*FRAGMENT_PAYLOAD_BYTES>this.maxMessageBytes)return;
          }
          pending = {
            count, parts: new Array<Uint8Array | undefined>(count), received: 0, totalBytes: 0,
            timer: setTimeout(() => session.fragments.delete(id), 60_000),
          };
          session.fragments.set(id, pending);
        }
        if (pending.count !== count || pending.parts[index]) return;
        const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
        const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
        const binary = atob(padded);
        const part = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) part[i] = binary.charCodeAt(i);
        if(!part.byteLength||part.byteLength>FRAGMENT_PAYLOAD_BYTES||(index<count-1&&part.byteLength!==FRAGMENT_PAYLOAD_BYTES))return;
        pending.totalBytes += part.byteLength;
        if (pending.totalBytes > limit) {
          clearTimeout(pending.timer);
          session.fragments.delete(id);
          return;
        }
        pending.parts[index] = part;
        pending.received++;
        clearTimeout(pending.timer);
        pending.timer=setTimeout(()=>session.fragments.delete(id),60_000);
        if (pending.received === pending.count) {
          clearTimeout(pending.timer);
          session.fragments.delete(id);
          const joined = new Uint8Array(pending.totalBytes);
          let offset = 0;
          for (const fragment of pending.parts) {
            if (!fragment) return;
            joined.set(fragment, offset);
            offset += fragment.byteLength;
          }
          const decoded = new TextDecoder().decode(joined);
          const packet=JSON.parse(decoded);
          if(pending.totalBytes>this.maxMessageBytes){
            if(!isLongTextPacket(packet)||this.processingLongMessage)return;
            this.processingLongMessage=true;
            try{void Promise.resolve(this.options.onMessage(peerUid,packet)).catch(()=>{}).finally(()=>{this.processingLongMessage=false;});}
            catch{this.processingLongMessage=false;}
          }else this.options.onMessage(peerUid, packet);
        }
      } catch { /* malformed fragment or non-JSON application message */ }
    };
    if(channel.readyState==='open')queueMicrotask(()=>channel.onopen?.(new Event('open')));
  }
}
