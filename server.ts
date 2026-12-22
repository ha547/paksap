import express from 'express';
import {installSiteDownloads} from './src/server/siteDownloads.ts';
import {createYouTubeReelsFeed} from './src/server/youtubeReels.ts';
import {configuredReelsSponsor} from './src/services/reelsSponsor.ts';
import type { Request, Response } from 'express';
import http from 'http';
import crypto from 'node:crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createStaggeredSchedule, decodeSignal, rawSignalBytes, sendSerializedSignal, watchSignalHeartbeat } from './src/server/signalingRuntime.ts';
import dotenv from 'dotenv';
import { cloudflareRelayConfig,cloudflareRelayConfigured,createCloudflareTurnBroker } from './src/server/turnCredentials.ts';
import {MANAGED_ROOM_ID,groupTicketPayload} from './src/services/managedGroups.ts';
import {verifyCallPayload} from './src/crypto/paksapCallCrypto.ts';
import {isReelAuthorReady,isStatusCategory,validReelDuration,reelKey,reelSearchMatches} from './src/services/reels.ts';
import { DeviceTransferRooms } from './src/server/deviceTransferRooms.ts';
import { GroupCallRooms } from './src/server/groupCallRooms.ts';
import {createCallAdmission} from './src/server/callAdmission.ts';
import { isVoiceRecallPacket } from './src/services/voiceRecall.ts';
import { canRelayDeviceMessage, canRelayEnvelope, isLiveFilePacket, LIVE_MAX_FRAME_BYTES, LIVE_SOCKET_BUFFER_BYTES } from './src/services/liveDelivery.ts';
import { type OwnedAccountStore } from './src/server/ownedAccountStore.ts';
import { DeviceOnlyAccountStore } from './src/server/deviceOnlyAccountStore.ts';
import { createChatgptConnector } from './src/server/chatgptConnector.ts';
import { InMemoryPairingStorage } from './src/server/inMemoryPairingStorage.ts';
import { createOwnedAccountRouter } from './src/server/ownedAccountRouter.ts';
import { DirectCallRouter } from './src/server/directCallRouter.ts';
import { verifyOwnedSocketProof } from './src/server/ownedProfileStore.ts';
import type { PairingEngineOptions } from './src/server/pairingEngine.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);

const PORT = Number(process.env.PORT) || 3000;
const ID_REGEX = /^[a-zA-Z0-9_\-]{1,128}$/;

interface PrivacySettings {
  privacyLastSeen: 'everyone' | 'contacts' | 'nobody';
  privacyPhoto: 'everyone' | 'contacts' | 'nobody';
  privacyAbout: 'everyone' | 'contacts' | 'nobody';
  privacyCalls: 'everyone' | 'contacts' | 'silence_unknown';
  readReceipts: boolean;
}

interface UserSessionRecord {
  uid: string;
  paksapCode: string;
  displayName: string;
  keyFingerprint: string;
  identityKeyPub: string;
  ecdhKeyPub: string;
  privacy: PrivacySettings;
  contacts: Set<string>;
  blocked: Set<string>;
  lastSeenAt: number;
  sockets: Set<WebSocket>;
}

interface RoomPeer {
  peerId: string;
  displayName: string;
  ecdhKeyPub: string;
  identityKeyPub: string;
  keyFingerprint: string;
  ws: WebSocket;
}

export async function createPaksapApp(pairingOptions: Partial<PairingEngineOptions> = {}, configuredAccountStore?: OwnedAccountStore) {
  // Load local environment configuration before initializing storage.
  dotenv.config();
  const { PairingEngine } = await import('./src/server/pairingEngine.ts');
  const app = express();
  const users = new Map<string, UserSessionRecord>();
  // Transient reverse presence subscribers: no scan of every account at each update.
  const presenceSubscribers=new Map<string,Set<string>>();
  // Presence-only index of explicitly public updates; no content or audience lists.
  const publicUpdates=new Map<string,number>();
  // Online-only reel discovery: no media or durable reel data on the server.
  const reelConnectedAt=new WeakMap<WebSocket,number>();
  type OnlineReel={uid:string;socket:WebSocket;revision:number;audience:string;at:number;category:import('./src/services/reels.ts').StatusCategory;caption:string;duration:number};
  const reels=new Map<string,Map<WebSocket,OnlineReel>>();
  const reelWatchers=new Map<WebSocket,Set<string>>();
  function revokeReel(uid:string,source?:WebSocket,keep=new Set<string>()){
    for(const [key,sources] of reels){if(!key.startsWith(uid+':')||keep.has(key))continue;
      if(source)sources.delete(source);else sources.clear();
      if(!sources.size){reels.delete(key);for(const [viewer,watched] of reelWatchers)if(watched.delete(key))safeSend(viewer,{type:'reel:invalidate',uid,revision:Number(key.split(':')[1])});}
    }
  }
  function eligibleReel(viewer:string,key:string){
    for(const entry of reels.get(key)?.values()||[]){const {uid,socket}=entry,author=users.get(uid);
      if(!author||uid===viewer||isBlockedEitherWay(viewer,uid)||socket.readyState!==WebSocket.OPEN||socketToUid.get(socket)!==uid||!socketToOwnedToken.has(socket)||!isReelAuthorReady(reelConnectedAt.get(socket)||0)||Date.now()-entry.at>35000)continue;
      if(entry.audience==='everyone'||entry.audience==='contacts'&&author.contacts.has(viewer))return entry;
    }
  }

  const rooms = new Map<string, Map<string, RoomPeer>>();
  const socketToUid = new Map<WebSocket, string>();
  const socketToDeviceId = new Map<WebSocket, string>();
  const socketToPcToken = new Map<WebSocket, string>();
  const socketToOwnedToken = new Map<WebSocket,string>();
  const socketToPcValidatedAt = new Map<WebSocket, number>();
  const pairingSockets = new Map<string, Set<WebSocket>>();
  const socketToPairings = new Map<WebSocket, Set<string>>();
  const socketToRoom = new Map<WebSocket, { roomId: string; peerId: string }>();

  function safeSend(ws: WebSocket, payload: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      sendSerializedSignal(ws, JSON.stringify(payload), true);
    }
  }

  function sendToUser(uid: string, payload: unknown) {
    const user = users.get(uid);
    if (!user) return false;
    let delivered = false;
    let serialized: string | undefined;
    for (const sock of user.sockets) {
      if (sock.readyState === WebSocket.OPEN && sock.bufferedAmount < LIVE_SOCKET_BUFFER_BYTES) {
        serialized ??= JSON.stringify(payload);
        if (sendSerializedSignal(sock, serialized)) delivered = true;
      }
    }
    return delivered;
  }

  function isBlockedEitherWay(uidA: string, uidB: string): boolean {
    const userA = users.get(uidA);
    const userB = users.get(uidB);
    if (userA && userA.blocked.has(uidB)) return true;
    if (userB && userB.blocked.has(uidA)) return true;
    return false;
  }

  const deviceTransfers=new DeviceTransferRooms(safeSend);
  const groupCalls=new GroupCallRooms<WebSocket>(safeSend,isBlockedEitherWay);
  const directCalls=new DirectCallRouter<WebSocket>(safeSend,socket=>socket.readyState===WebSocket.OPEN&&socket.bufferedAmount<LIVE_SOCKET_BUFFER_BYTES,Date.now,createCallAdmission());

  function canViewPresence(viewerUid: string, target: UserSessionRecord): boolean {
    if (isBlockedEitherWay(viewerUid, target.uid)) return false;
    if (target.privacy.privacyLastSeen === 'nobody') return false;
    if (target.privacy.privacyLastSeen === 'contacts') {
      return target.contacts.has(viewerUid);
    }
    return true;
  }

  function hasOpenSocket(target: UserSessionRecord): boolean {
    for (const socket of target.sockets) if (socket.readyState === WebSocket.OPEN) return true;
    return false;
  }
  function presencePayload(targetUid: string, target?: UserSessionRecord) {
    return {type:'presence:update',uid:targetUid,online:target ? hasOpenSocket(target) : false,
      lastSeenAt:target?.lastSeenAt ?? null,hidden:!target};
  }
  function sendPresence(ws: WebSocket, viewerUid: string, targetUid: string) {
    const target = users.get(targetUid);
    safeSend(ws,presencePayload(targetUid,target && canViewPresence(viewerUid,target) ? target : undefined));
  }
  function syncContactPresence(ws: WebSocket, viewer: UserSessionRecord) {
    for (const uid of viewer.contacts) sendPresence(ws,viewer.uid,uid);
  }
  function replaceContactSubscriptions(viewer:UserSessionRecord,next:Set<string>){
    for(const target of viewer.contacts){if(next.has(target))continue;const subscribers=presenceSubscribers.get(target);subscribers?.delete(viewer.uid);if(subscribers?.size===0)presenceSubscribers.delete(target);}
    for(const target of next){let subscribers=presenceSubscribers.get(target);if(!subscribers){subscribers=new Set();presenceSubscribers.set(target,subscribers);}subscribers.add(viewer.uid);}
    viewer.contacts=next;
  }
  function broadcastPresenceToContacts(targetUid:string){
    const subscribers=presenceSubscribers.get(targetUid);
    if(!subscribers?.size)return;
    const target=users.get(targetUid);
    // Compute the visible and hidden variants once, independent of device
    // fanout; privacy is still evaluated separately for each viewer.
    const visible=JSON.stringify(presencePayload(targetUid,target));
    const hidden=JSON.stringify(presencePayload(targetUid));
    for(const viewerUid of subscribers){
      const viewer=users.get(viewerUid);
      if(!viewer||viewerUid===targetUid)continue;
      const serialized=target&&canViewPresence(viewerUid,target)?visible:hidden;
      for(const ws of viewer.sockets)sendSerializedSignal(ws,serialized,true);
    }
  }
  function removeOfflineUser(record:UserSessionRecord){
    if(record.sockets.size)return;
    record.lastSeenAt=Date.now();revokeReel(record.uid);broadcastPresenceToContacts(record.uid);
    replaceContactSubscriptions(record,new Set());users.delete(record.uid);publicUpdates.delete(record.uid);
    if(accountStore instanceof DeviceOnlyAccountStore)accountStore.setOnline(record.uid,false);
  }

  // Railway terminates TLS at its proxy. Trust the single platform proxy so
  // Express rate limits use the originating client IP rather than one shared proxy IP.
  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const reelPlayer=req.path==='/youtube-player.html',deviceDiscovery=req.path==='/device-discovery.html';
    // Railway redirects HTTP at the edge and supplies the original HTTPS scheme.
    // Scope HSTS to our public domain; local development and health checks stay unchanged.
    if (req.secure && req.hostname.toLowerCase() === 'paksap.com') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', reelPlayer?'strict-origin-when-cross-origin':'no-referrer');
    res.setHeader('X-Frame-Options', reelPlayer||deviceDiscovery?'SAMEORIGIN':'DENY');
    if(deviceDiscovery)res.setHeader('Content-Security-Policy',"frame-ancestors 'self'");
    next();
  });
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '128kb' }));

  const counterPath=process.env.PAKSAP_COUNTER_DB;
  const secret=process.env.PAKSAP_ID_ISSUER_SECRET;
  if(process.env.NODE_ENV==='production'&&process.env.RAILWAY_ENVIRONMENT_ID&&(!process.env.RAILWAY_VOLUME_MOUNT_PATH||!counterPath||!path.resolve(counterPath).startsWith(path.resolve(process.env.RAILWAY_VOLUME_MOUNT_PATH)+path.sep)))throw Error('PAKSAP_COUNTER_DB must reside on the persistent Railway volume.');
  if(process.env.PAKSAP_LEGACY_MIGRATION==='1'&&!process.env.PAKSAP_ACCOUNT_DB)throw Error('Legacy migration requires the original PAKSAP_ACCOUNT_DB path.');
  const accountStore = configuredAccountStore ?? (counterPath&&secret?new DeviceOnlyAccountStore(counterPath,secret,Date.now,process.env.PAKSAP_LEGACY_MIGRATION==='1'?process.env.PAKSAP_ACCOUNT_DB:undefined):undefined);
  const deviceOnly=accountStore instanceof DeviceOnlyAccountStore;
  // Device-only accounts (including guests) use the ephemeral session DB.
  const callPush=accountStore?.backgroundCallPush();
  const pushSessions=new WeakMap<WebSocket,string>();
  // Explicit opt-in, restricted to the device-only architecture. All grants
  // live in the transient account database, never in the durable ID counter.
  const connectorOrigin=process.env.PAKSAP_CHATGPT_ORIGIN?.trim();
  const chatgptConnector=deviceOnly&&accountStore&&connectorOrigin?createChatgptConnector(connectorOrigin,{
    grants:accountStore.chatgptGrants(),
    verify:token=>accountStore.verify(token),
    ownProfile:uid=>accountStore.profiles.own(uid),
    deviceOnline:uid=>Boolean([...users.get(uid)?.sockets||[]].some(socket=>socket.readyState===WebSocket.OPEN&&socketToOwnedToken.has(socket))),
    rateLimit:(scope,key,max,windowMs)=>accountStore.rateLimit(scope,key,max,windowMs),
  }):null;
  if(chatgptConnector)app.use((req,res,next)=>{
    if(!chatgptConnector.matches(req)){next();return;}
    void chatgptConnector.handle(req,res).catch(()=>{
      if(!res.headersSent)res.status(503).json({error:'Paksap connector temporarily unavailable.'});
      else if(!res.writableEnded)res.end();
    });
  });
  // Only explicit isolated legacy protocol fixtures can inject a verifier.
  const ownOnly = !(process.env.NODE_ENV !== 'production' && pairingOptions.verifyFirebaseIdToken && process.env.PAKSAP_OWNED_ONLY !== '1');
  if (ownOnly && !deviceOnly && process.env.NODE_ENV === 'production') throw new Error('Production requires PAKSAP_COUNTER_DB and PAKSAP_ID_ISSUER_SECRET.');
  if (accountStore) app.use('/api/account', createOwnedAccountRouter(accountStore, (uid,recovered)=>{
    if(recovered)callPush?.revokeLinked(uid);
    else callPush?.sweep(true);
    const sockets=users.get(uid)?.sockets;
    if(!sockets)return;
    for(const sock of sockets){
      const token=socketToOwnedToken.get(sock);
      if(recovered&&socketToPcToken.has(sock)){safeSend(sock,{type:'session:revoked'});sock.close(4001,'Account identity recovered');}
      else if(token&&(recovered||!accountStore.verify(token))){
        safeSend(sock,{type:'account:revoked'});
        sock.close(4003,'Account session revoked');
      }
    }
  },uid=>Boolean([...users.get(uid)?.sockets||[]].some(socket=>socket.readyState===WebSocket.OPEN&&socketToOwnedToken.has(socket)))));
  else app.get('/api/account/capability', (_req,res) => res.json({enabled:false,version:1,legacyGoogle:false}));

  const pairingEngine = new PairingEngine({
    ...pairingOptions,
    ...(deviceOnly ? {storage:new InMemoryPairingStorage(),ephemeralDeviceOnly:true,sessionSecret:crypto.randomBytes(32).toString('hex')} : {}),
    ...(ownOnly ? { verifyFirebaseIdToken: async () => { throw new Error('Legacy Firebase sessions are disabled.'); } } : {}),
    ...(accountStore ? {allowLinkedSession:(uid:string,issuedAt:number)=>(!ownOnly||/^pk_[a-f0-9]{32}$/.test(uid))&&accountStore.linkedSessionAllowed(uid,issuedAt),verifyOwnedAccountToken: async (token: string) => {
      const session = accountStore.verify(token);
      return session ? {uid:session.account.uid} : null;
    }} : {}),
    onPairingStatusPush: (pairingId, payload) => {
      const sockets = pairingSockets.get(pairingId);
      if (!sockets) return;
      const serialized = JSON.stringify(payload);
      for (const s of sockets) {
        sendSerializedSignal(s, serialized, true);
      }
    },
    onDeviceRevokedPush: (uid, deviceId) => {
      callPush?.revokeLinked(uid,deviceId);
      const user = users.get(uid);
      if (!user) return;
      for (const sock of Array.from(user.sockets)) {
        if (socketToDeviceId.get(sock) === deviceId) {
          safeSend(sock, { type: 'session:revoked', deviceId });
          sock.close(4001, 'Device session revoked');
          // The close handler owns socket cleanup, including last-device
          // presence, reel discovery, and reverse subscription indexes.
          // CLOSING sockets cannot send or receive more signaling.
        }
      }
      // Notify remaining active devices (e.g. mobile/other PCs) to refresh device list
      sendToUser(uid, { type: 'devices:updated' });
    },
    onSnapshotUpdatedPush: (uid, targetDeviceId, encryptedSnapshot) => {
      const user = users.get(uid);
      if (!user) return;
      for (const sock of user.sockets) {
        if (socketToDeviceId.get(sock) === targetDeviceId) {
          safeSend(sock, { type: 'linked:snapshot', encryptedSnapshot });
        }
      }
    },
  });

  app.use('/api', pairingEngine.router());
  const managedTurn=createCloudflareTurnBroker();

  app.get('/api/health', (_req, res) => {
    const turnConfigured = cloudflareRelayConfigured(cloudflareRelayConfig()) || Boolean(
      process.env.TURN_URLS?.trim() &&
      (process.env.TURN_SHARED_SECRET?.trim() || (process.env.TURN_USERNAME?.trim() && process.env.TURN_CREDENTIAL?.trim()))
    );
    const production = process.env.NODE_ENV === 'production';
    const durablePairing = !deviceOnly && (!production || Boolean(process.env.PAKSAP_PAIRING_DB));
    res.json({
      ok: true,
      service: 'paksap-signaling',
      capabilities: {
        websocketSignaling: true,
        qrPairing: deviceOnly||durablePairing,
        counterOnly:deviceOnly&&!(accountStore instanceof DeviceOnlyAccountStore&&accountStore.migrationAvailable),
        legacyMigration:accountStore instanceof DeviceOnlyAccountStore&&accountStore.migrationAvailable,
        offlineBackgroundCalls:Boolean(callPush),
        backgroundEncryptedTexts:Boolean(callPush),
        durablePairing,
        ownedAccounts: Boolean(accountStore),
        chatgptConnector: Boolean(chatgptConnector),
        turnRelay: turnConfigured,
        reelsDiscovery: Boolean(process.env.YOUTUBE_DATA_API_KEY?.trim()),
        reelsSponsorship: Boolean(configuredReelsSponsor(process.env.PAKSAP_REELS_SPONSOR)),
      },
      warnings: [
        ...(!durablePairing ? [deviceOnly?'Linked sessions are deliberately temporary and expire on server restart.':'Persistent pairing database is not configured.'] : []),
        ...(production && !deviceOnly && !process.env.PAKSAP_SESSION_SECRET ? ['PAKSAP_SESSION_SECRET is missing; the service cannot start safely.'] : []),
        ...(!turnConfigured ? ['TURN is not configured; calls may fail on restrictive networks.'] : []),
      ],
    });
  });

  app.get('/api/ice-servers', async (req, res) => {
    const iceServers: Array<Record<string, unknown>> = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ];
    const turnUrls = (process.env.TURN_URLS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    // Guests get STUN only. Never return shared TURN credentials to anonymous callers.
    const auth = await pairingEngine.authenticateBearer(req.headers.authorization);
    if (auth && turnUrls.length) {
      const sharedSecret = process.env.TURN_SHARED_SECRET;
      if (sharedSecret) {
        const username = `${Math.floor(Date.now() / 1000) + 3600}:${auth.uid}`;
        const credential = crypto.createHmac('sha1', sharedSecret).update(username).digest('base64');
        iceServers.push({ urls: turnUrls, username, credential });
      } else if (process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
        iceServers.push({ urls: turnUrls, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
      }
    }
    if(auth&&cloudflareRelayConfigured(cloudflareRelayConfig()))iceServers.push(...await managedTurn(auth.uid,cloudflareRelayConfig()));
    const relayAvailable=iceServers.some(server=>(Array.isArray(server.urls)?server.urls:[server.urls]).some(url=>typeof url==='string'&&/^turns?:/i.test(url)));
    res.json({ iceServers, relayAvailable });
  });

  installSiteDownloads(app);
  const youtubeReelsFeed=createYouTubeReelsFeed();
  app.get('/api/reels/youtube',async (req,res)=>{
    res.set('Cache-Control','no-store');
    if((req.query.q!==undefined&&typeof req.query.q!=='string')||(req.query.page!==undefined&&typeof req.query.page!=='string'))return res.status(400).json({error:'Invalid discovery query.'});
    return res.json(await youtubeReelsFeed(Number(req.query.page||0),req.query.q));
  });
  app.get('/api/reels/sponsor',(_req,res)=>{
    res.set('Cache-Control','no-store');
    res.json({sponsor:configuredReelsSponsor(process.env.PAKSAP_REELS_SPONSOR)});
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: LIVE_MAX_FRAME_BYTES });
  const heartbeatSchedule = createStaggeredSchedule(20_000);
  const revalidationSchedule = createStaggeredSchedule(15_000);
  const cleanRoutes=setInterval(()=>callPush?.sweep(),60000);cleanRoutes.unref();
  wss.once('close', () => {
    clearInterval(cleanRoutes);
    heartbeatSchedule.close();
    revalidationSchedule.close();
  });

  wss.on('connection', (ws: WebSocket) => {
    // Serialize messages so auth:register finishes before following requests.
    // Bound queued work and close malformed/overloaded clients rather than crashing.
    let queue = Promise.resolve();
    let queued = 0;
    let queuedBytes = 0;
    // Never accept a signed registration captured on a different WebSocket.
    const ownedNonce = accountStore ? crypto.randomBytes(32).toString('base64url') : '';
    if (ownedNonce) safeSend(ws,{type:'auth:challenge',nonce:ownedNonce});
    let receiveOnly=false;
    let firebaseToken = '';
    let lastAuthCheck = Date.now();
    let messageCount = 0;
    let bytesInWindow = 0;
    let windowStart = Date.now();
    const handleMessage = async (raw: import('ws').RawData, size: number) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - windowStart >= 10_000) {
        windowStart = Date.now();
        messageCount = 0;
        bytesInWindow = 0;
      }
      bytesInWindow += size;
      if (++messageCount > 240 || bytesInWindow > 48 * 1024 * 1024) { ws.close(1008, 'Message rate exceeded'); return; }

      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(decodeSignal(raw));
      } catch {
        return;
      }

      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
      const type = typeof msg.type === 'string' ? msg.type : '';
      if(receiveOnly){ws.close(1008,'Receive only');return;}
      if(type==='push:listen'){
        if(!deviceOnly||socketToUid.has(ws)||socketToRoom.has(ws)||socketToPairings.has(ws)){ws.close(1008);return;}
        const unlink=callPush?.listen(msg.ticket,{
          send:payload=>sendSerializedSignal(ws,payload,true),
          close:()=>ws.close(4003,'Receiver disconnected'),
        });
        if(!unlink){ws.close(4003,'Open Paksap to reconnect');return;}
        receiveOnly=true;
        ws.once('close',unlink);
        safeSend(ws,{type:'push:listening'});
        return;
      }
      if(deviceTransfers.handle(ws,msg))return;

      // Re-check persisted linked-PC authorization on every subsequent message,
      // not only at WebSocket connection time. Revocation/expiry therefore
      // blocks further signaling even if a socket was already established.
      const activePcToken = socketToPcToken.get(ws);
      if (activePcToken) {
        const lastValidatedAt = socketToPcValidatedAt.get(ws) || 0;
        if (Date.now() - lastValidatedAt >= 15_000) {
          const activeSession = await pairingEngine.verifyPcSessionToken(activePcToken);
          if (ws.readyState !== WebSocket.OPEN) return;
          if (!activeSession) {
            socketToPcToken.delete(ws);
            socketToPcValidatedAt.delete(ws);
            safeSend(ws, { type: 'session:revoked', reason: 'Linked PC session expired or revoked' });
            ws.close(4001, 'Session invalid');
            return;
          }
          socketToPcValidatedAt.set(ws, Date.now());
        }
      }

      if (type === 'pairing:subscribe') {
        const pid = typeof msg.pairingId === 'string' ? msg.pairingId : '';
        const bind = typeof msg.browserBindToken === 'string' ? msg.browserBindToken : '';
        if (!pid || !await pairingEngine.validatePairingSocketBind(pid, bind) || ws.readyState !== WebSocket.OPEN) {
          return;
        }
        let set = pairingSockets.get(pid);
        if (!set) {
          set = new Set();
          pairingSockets.set(pid, set);
        }
        set.add(ws);
        let subscriptions = socketToPairings.get(ws);
        if (!subscriptions) {
          subscriptions = new Set();
          socketToPairings.set(ws, subscriptions);
        }
        subscriptions.add(pid);
        return;
      }

      if (type === 'auth:register') {
        // If registering as a linked PC session, strictly validate the HMAC session token
        const pcToken = typeof msg.pcSessionToken === 'string' ? msg.pcSessionToken : '';
        const idToken = typeof msg.idToken === 'string' ? msg.idToken : '';
        let ownedProfile: import('./src/types/paksap.ts').UserPublicProfile | null = null;
        let uid = typeof msg.uid === 'string' && ID_REGEX.test(msg.uid) ? msg.uid : '';
        let deviceId = typeof msg.deviceId === 'string' && ID_REGEX.test(msg.deviceId) ? msg.deviceId : '';

        if (pcToken) {
          const verifiedSession = await pairingEngine.verifyPcSessionToken(pcToken);
          if (ws.readyState !== WebSocket.OPEN) return;
          if (!verifiedSession) {
            safeSend(ws, { type: 'session:revoked', reason: 'Invalid or expired PC session' });
            ws.close(4001, 'Session invalid');
            return;
          }
          pushSessions.delete(ws);
          if(callPush&&deviceOnly)pushSessions.set(ws,callPush.linked(verifiedSession));
          uid = verifiedSession.uid;
          if (uid.startsWith('pk_') && accountStore) ownedProfile = accountStore.profiles.own(uid);
          deviceId = verifiedSession.deviceId;
          firebaseToken = '';
          socketToOwnedToken.delete(ws);
          socketToPcToken.set(ws, pcToken);
          socketToPcValidatedAt.set(ws, Date.now());
        } else {
          socketToPcToken.delete(ws);
          socketToPcValidatedAt.delete(ws);
          try {
            const verifiedUser = await pairingEngine.verifyPrimaryToken(idToken);
            if (ws.readyState !== WebSocket.OPEN) return;
            if (uid && uid !== verifiedUser.uid) {
              throw new Error('Account UID does not match.');
            }
            uid = verifiedUser.uid;
            if (verifiedUser.authType === 'owned') {
              ownedProfile = accountStore?.profiles.own(uid) || null;
              if (!ownedProfile || msg.identityKeyPub !== ownedProfile.identityKeyPub ||
                  msg.ecdhKeyPub !== ownedProfile.ecdhKeyPub || msg.keyFingerprint !== ownedProfile.keyFingerprint ||
                  !deviceId || !verifyOwnedSocketProof(uid,deviceId,ownedNonce,ownedProfile.identityKeyPub,msg.deviceProof)) {
                throw new Error('Published primary device identity is required.');
              }
            }
            firebaseToken = idToken;
            pushSessions.delete(ws);
            if(verifiedUser.authType==='owned'){
              socketToOwnedToken.set(ws,idToken);
              const session=accountStore?.listSessions(idToken).find(s=>s.current);
              if(session)pushSessions.set(ws,session.id);
            }else socketToOwnedToken.delete(ws);
            lastAuthCheck = Date.now();
          } catch {
            safeSend(ws, { type: 'auth:error', reason: 'A valid primary account sign-in is required.' });
            ws.close(4003, 'Authentication required');
            return;
          }
        }

        if (ws.readyState !== WebSocket.OPEN) return;
        const previousUid = socketToUid.get(ws);
        if (previousUid && previousUid !== uid) {
          groupCalls.leave(ws);
          const previousUser = users.get(previousUid);
          if (previousUser) {
            previousUser.sockets.delete(ws);
            if (previousUser.sockets.size === 0) {
              removeOfflineUser(previousUser);
            }
          }
          socketToUid.delete(ws);
          socketToDeviceId.delete(ws);
        }

        const existing = users.get(uid);
        const privacyInput = (ownedProfile || (msg.privacy && typeof msg.privacy === 'object' ? msg.privacy : {})) as Partial<PrivacySettings>;
        const privacy: PrivacySettings = {
          privacyLastSeen:
            privacyInput.privacyLastSeen === 'contacts' || privacyInput.privacyLastSeen === 'nobody'
              ? privacyInput.privacyLastSeen
              : 'everyone',
          privacyPhoto:
            privacyInput.privacyPhoto === 'contacts' || privacyInput.privacyPhoto === 'nobody'
              ? privacyInput.privacyPhoto
              : 'everyone',
          privacyAbout:
            privacyInput.privacyAbout === 'contacts' || privacyInput.privacyAbout === 'nobody'
              ? privacyInput.privacyAbout
              : 'everyone',
          privacyCalls:
            privacyInput.privacyCalls === 'contacts' || privacyInput.privacyCalls === 'silence_unknown'
              ? privacyInput.privacyCalls
              : 'everyone',
          readReceipts: typeof privacyInput.readReceipts === 'boolean' ? privacyInput.readReceipts : true,
        };

        const contactsArr = Array.isArray(msg.contacts)
          ? msg.contacts.filter((c): c is string => typeof c === 'string' && ID_REGEX.test(c))
          : [];
        const blockedArr = Array.isArray(msg.blocked)
          ? msg.blocked.filter((b): b is string => typeof b === 'string' && ID_REGEX.test(b))
          : [];

        const record: UserSessionRecord = existing ?? {
          uid,
          paksapCode: typeof msg.paksapCode === 'string' ? msg.paksapCode.slice(0, 32) : '',
          displayName: typeof msg.displayName === 'string' ? msg.displayName.slice(0, 64) : 'Paksap User',
          keyFingerprint: typeof msg.keyFingerprint === 'string' ? msg.keyFingerprint.slice(0, 128) : '',
          identityKeyPub: typeof msg.identityKeyPub === 'string' ? msg.identityKeyPub.slice(0, 512) : '',
          ecdhKeyPub: typeof msg.ecdhKeyPub === 'string' ? msg.ecdhKeyPub.slice(0, 512) : '',
          privacy,
          contacts: new Set(),
          blocked: new Set(blockedArr),
          lastSeenAt: Date.now(),
          sockets: new Set(),
        };

        record.paksapCode = ownedProfile ? ownedProfile.paksapCode : typeof msg.paksapCode === 'string' ? msg.paksapCode.slice(0, 32) : record.paksapCode;
        record.displayName = ownedProfile ? ownedProfile.displayName : typeof msg.displayName === 'string' ? msg.displayName.slice(0, 64) : record.displayName;
        record.keyFingerprint = typeof msg.keyFingerprint === 'string' ? msg.keyFingerprint.slice(0, 128) : record.keyFingerprint;
        record.identityKeyPub = typeof msg.identityKeyPub === 'string' ? msg.identityKeyPub.slice(0, 512) : record.identityKeyPub;
        record.ecdhKeyPub = typeof msg.ecdhKeyPub === 'string' ? msg.ecdhKeyPub.slice(0, 512) : record.ecdhKeyPub;
        record.privacy = privacy;
        replaceContactSubscriptions(record,new Set(contactsArr));
        record.blocked = new Set(blockedArr);
        record.lastSeenAt = Date.now();
        record.sockets.add(ws);

        users.set(uid, record);
        if(accountStore instanceof DeviceOnlyAccountStore)accountStore.setOnline(uid,true);
        if(socketToUid.get(ws)!==uid||!reelConnectedAt.has(ws))reelConnectedAt.set(ws,Date.now());
        socketToUid.set(ws, uid);
        for(const socket of record.sockets)groupCalls.enforcePrivacy(socket,uid);
        if (deviceId) socketToDeviceId.set(ws, deviceId);
        else socketToDeviceId.delete(ws);

        safeSend(ws, { type: 'auth:ready', uid, deviceId, ...(pushSessions.has(ws)&&callPush?{pushPublicKey:callPush.publicKey,pushSession:pushSessions.get(ws),androidReceiver:deviceOnly}:{}) });
        callPush?.sync(uid,record.contacts,record.blocked);
        directCalls.attach(ws,uid,caller=>record.contacts.has(caller)&&!isBlockedEitherWay(uid,caller));
        groupCalls.attach(ws,uid);
        syncContactPresence(ws,record);
        broadcastPresenceToContacts(uid);
        return;
      }

      // E2EE Room Link Mode (works for direct 2-tab / cross-device encrypted call rooms)
      if (type === 'room:join') {
        const roomId = typeof msg.roomId === 'string' && ID_REGEX.test(msg.roomId) ? msg.roomId : '';
        const peerId = typeof msg.peerId === 'string' && ID_REGEX.test(msg.peerId) ? msg.peerId : '';
        if (!roomId || !peerId) return;

        // Direct rooms intentionally support guests, so room IDs act as invite
        // secrets. Bound room creation and membership to prevent unbounded memory
        // growth and peer-ID takeover within an active room.
        const MAX_ACTIVE_ROOMS = 1000;
        const MAX_ROOM_PEERS = 2;
        let room = rooms.get(roomId);
        if (!room) {
          if (rooms.size >= MAX_ACTIVE_ROOMS) {
            safeSend(ws, { type: 'room:error', reason: 'Server is at room capacity.' });
            return;
          }
          room = new Map();
          rooms.set(roomId, room);
        }
        const existingPeer = room.get(peerId);
        if (existingPeer && existingPeer.ws !== ws) {
          safeSend(ws, { type: 'room:error', reason: 'This peer is already connected to the room.' });
          return;
        }
        if (!existingPeer && room.size >= MAX_ROOM_PEERS) {
          safeSend(ws, { type: 'room:error', reason: 'This room already has two participants.' });
          return;
        }
        const previousRoom = socketToRoom.get(ws);
        if (previousRoom && (previousRoom.roomId !== roomId || previousRoom.peerId !== peerId)) {
          const oldRoom = rooms.get(previousRoom.roomId);
          if (oldRoom) {
            oldRoom.delete(previousRoom.peerId);
            for (const other of oldRoom.values()) {
              safeSend(other.ws, { type: 'room:peer_left', roomId: previousRoom.roomId, peerId: previousRoom.peerId });
            }
            if (oldRoom.size === 0) rooms.delete(previousRoom.roomId);
          }
          socketToRoom.delete(ws);
        }

        const peer: RoomPeer = {
          peerId,
          displayName: typeof msg.displayName === 'string' ? msg.displayName.slice(0, 64) : 'Guest Peer',
          ecdhKeyPub: typeof msg.ecdhKeyPub === 'string' ? msg.ecdhKeyPub.slice(0, 512) : '',
          identityKeyPub: typeof msg.identityKeyPub === 'string' ? msg.identityKeyPub.slice(0, 512) : '',
          keyFingerprint: typeof msg.keyFingerprint === 'string' ? msg.keyFingerprint.slice(0, 128) : '',
          ws,
        };

        const existingPeers = Array.from(room.values()).map((p) => ({
          peerId: p.peerId,
          displayName: p.displayName,
          ecdhKeyPub: p.ecdhKeyPub,
          identityKeyPub: p.identityKeyPub,
          keyFingerprint: p.keyFingerprint,
        }));

        room.set(peerId, peer);
        socketToRoom.set(ws, { roomId, peerId });

        safeSend(ws, { type: 'room:peers', roomId, peers: existingPeers });
        for (const other of room.values()) {
          if (other.peerId !== peerId) {
            safeSend(other.ws, {
              type: 'room:peer_joined',
              roomId,
              peer: {
                peerId: peer.peerId,
                displayName: peer.displayName,
                ecdhKeyPub: peer.ecdhKeyPub,
                identityKeyPub: peer.identityKeyPub,
                keyFingerprint: peer.keyFingerprint,
              },
            });
          }
        }
        return;
      }

      if (type === 'room:signal') {
        const ctx = socketToRoom.get(ws);
        if (!ctx) return;
        const room = rooms.get(ctx.roomId);
        if (!room) return;
        const targetPeerId = typeof msg.targetPeerId === 'string' ? msg.targetPeerId : '';
        const target = room.get(targetPeerId);
        if (!target) return;
        safeSend(target.ws, {
          type: 'room:signal',
          roomId: ctx.roomId,
          fromPeerId: ctx.peerId,
          signal: msg.signal,
        });
        return;
      }

      if (type === 'room:leave') {
        const ctx = socketToRoom.get(ws);
        if (!ctx) return;
        const room = rooms.get(ctx.roomId);
        if (room) {
          room.delete(ctx.peerId);
          for (const other of room.values()) {
            safeSend(other.ws, { type: 'room:peer_left', roomId: ctx.roomId, peerId: ctx.peerId });
          }
          if (room.size === 0) rooms.delete(ctx.roomId);
        }
        socketToRoom.delete(ws);
        return;
      }

      // Authenticated User Events
      if (firebaseToken.startsWith('paksap_account.') && !accountStore?.verify(firebaseToken)) {
        safeSend(ws,{type:'account:revoked'});ws.close(4003,'Account session expired'); return;
      }
      const senderUid = socketToUid.get(ws);
      if (!senderUid) return;
      const sender = users.get(senderUid);
      if (!sender) return;

      if(type==='reel:announce'||type==='reel:discover'||type==='reel:check'||type==='reel:stop'){
        const token=socketToOwnedToken.get(ws);if(!token||!accountStore?.verify(token))return;
        if(type==='reel:stop'){reelWatchers.delete(ws);return;}
        if(type==='reel:announce'){
          const audience=String(msg.audience||''),keep=new Set<string>();
          if(['everyone','contacts'].includes(audience)&&Array.isArray(msg.items))for(const item of msg.items.slice(0,100)){
            if(!item||!Number.isSafeInteger(item.revision)||item.revision<=0||item.revision>Date.now()+300000||!isStatusCategory(item.category)||!validReelDuration(item.duration)||typeof item.caption!=='string'||item.caption.length>300)continue;
            const key=reelKey(senderUid,item.revision);keep.add(key);let sources=reels.get(key);if(!sources){sources=new Map();reels.set(key,sources);}
            sources.set(ws,{uid:senderUid,socket:ws,revision:item.revision,audience,category:item.category,caption:item.caption,duration:item.duration,at:Date.now()});
          }
          revokeReel(senderUid,ws,keep);return;
        }
        if(type==='reel:check'){
          const ids=Array.isArray(msg.ids)?[...new Set(msg.ids.filter((x):x is string=>typeof x==='string'&&/^pk_[a-f0-9]{32}:[0-9]{1,16}$/.test(x)))].slice(0,150):[];
          const available=ids.filter(key=>!!eligibleReel(senderUid,key));
          reelWatchers.set(ws,new Set(available));safeSend(ws,{type:'reel:checked',ids,available});return;
        }
        const offset=Number.isSafeInteger(msg.offset)&&Number(msg.offset)>=0?Math.min(1000000,Number(msg.offset)):0;
        const query=typeof msg.query==='string'?msg.query.slice(0,100):'', category=isStatusCategory(msg.category)?msg.category:'';
        const matches=[];for(const [key] of reels){
          const reel=eligibleReel(senderUid,key);if(!reel)continue;
          const profile=accountStore.profiles.own(reel.uid);if(!profile||!reelSearchMatches({...reel,displayName:profile.displayName},query,category))continue;
          matches.push({uid:reel.uid,displayName:profile.displayName,revision:reel.revision,category:reel.category,caption:reel.caption,duration:reel.duration,identityKeyPub:profile.identityKeyPub,ecdhKeyPub:profile.ecdhKeyPub,keyFingerprint:profile.keyFingerprint});
        }
        matches.sort((a,b)=>b.revision-a.revision);const authors=matches.slice(offset,offset+30),watched=reelWatchers.get(ws)||new Set<string>();
        for(const r of authors)if(watched.size<150)watched.add(reelKey(r.uid,r.revision));
        reelWatchers.set(ws,watched);safeSend(ws,{type:'reel:discovery',authors,offset,query,category,nextOffset:offset+authors.length<matches.length?offset+authors.length:null});return;
      }
      if(type==='status:announce'||type==='status:discover'){
        const token=socketToOwnedToken.get(ws);if(!token||!accountStore?.verify(token))return;
        if(type==='status:announce'){
          if(msg.enabled===true&&Number.isSafeInteger(msg.revision)&&Number(msg.revision)>0&&Number(msg.revision)<=Date.now()+300000)publicUpdates.set(senderUid,Number(msg.revision));
          else publicUpdates.delete(senderUid);
        }else{
          // A bounded online index, paged rather than broadcasting to every user.
          const offset=Number.isSafeInteger(msg.offset)&&Number(msg.offset)>=0?Math.min(1000000,Number(msg.offset)):0;
          const authors=[];let cursor=0;
          for(const [uid,revision] of publicUpdates){
            if(cursor++<offset)continue;
            if(uid===senderUid||isBlockedEitherWay(senderUid,uid)||![...(users.get(uid)?.sockets||[])].some(s=>socketToOwnedToken.has(s)&&s.readyState===WebSocket.OPEN))continue;
            const profile=accountStore.profiles.own(uid);
            if(profile)authors.push({uid,displayName:profile.displayName,revision,identityKeyPub:profile.identityKeyPub,ecdhKeyPub:profile.ecdhKeyPub,keyFingerprint:profile.keyFingerprint});
            if(authors.length>=30)break;
          }
          safeSend(ws,{type:'status:discovery',authors,nextOffset:cursor<publicUpdates.size?cursor:null,offset});
        }
        return;
      }

      if(type==='push:subscribe'||type==='push:android'||type==='push:unsubscribe'||type==='push:preferences'){
        const id=pushSessions.get(ws);
        if(!id||!callPush){safeSend(ws,{type:'push:status',enabled:false});return;}
        if(type==='push:unsubscribe'){callPush.unregister(senderUid,id);safeSend(ws,{type:'push:status',enabled:false});return;}
        if(type==='push:preferences'){callPush.preferences(senderUid,id,msg.muted);return;}
        if(type==='push:android'&&deviceOnly){
          const ticket=callPush.registerAndroid(senderUid,id,sender.contacts,sender.blocked,msg.muted);
          safeSend(ws,{type:'push:status',enabled:!!ticket,ticket});return;
        }
        const enabled=callPush.subscribe(senderUid,id,msg.subscription,sender.contacts,sender.blocked,msg.muted);
        safeSend(ws,{type:'push:status',enabled});return;
      }

      if (type === 'block:sync') {
        const blockedArr = Array.isArray(msg.blocked)
          ? msg.blocked.filter((b): b is string => typeof b === 'string' && ID_REGEX.test(b))
          : [];
        sender.blocked = new Set(blockedArr);
        callPush?.sync(senderUid,sender.contacts,sender.blocked);
        for(const socket of sender.sockets)groupCalls.enforcePrivacy(socket,senderUid);
        broadcastPresenceToContacts(senderUid);
        return;
      }

      if (type === 'contacts:sync') {
        const contactsArr = Array.isArray(msg.contacts)
          ? msg.contacts.filter((c): c is string => typeof c === 'string' && ID_REGEX.test(c))
          : [];
        replaceContactSubscriptions(sender,new Set(contactsArr));
        callPush?.sync(senderUid,sender.contacts,sender.blocked);
        syncContactPresence(ws,sender);
        broadcastPresenceToContacts(senderUid);
        return;
      }

      if (type === 'privacy:sync') {
        const p = (msg.privacy && typeof msg.privacy === 'object' ? msg.privacy : {}) as Partial<PrivacySettings>;
        sender.privacy = {
          privacyLastSeen:
            p.privacyLastSeen === 'contacts' || p.privacyLastSeen === 'nobody' ? p.privacyLastSeen : 'everyone',
          privacyPhoto: p.privacyPhoto === 'contacts' || p.privacyPhoto === 'nobody' ? p.privacyPhoto : 'everyone',
          privacyAbout: p.privacyAbout === 'contacts' || p.privacyAbout === 'nobody' ? p.privacyAbout : 'everyone',
          privacyCalls:
            p.privacyCalls === 'contacts' || p.privacyCalls === 'silence_unknown' ? p.privacyCalls : 'everyone',
          readReceipts: typeof p.readReceipts === 'boolean' ? p.readReceipts : true,
        };
        broadcastPresenceToContacts(senderUid);
        return;
      }

      if(type==='presence:ping'){safeSend(ws,{type:'presence:pong'});return;}
      if (type === 'presence:query') {
        const targetUid = typeof msg.targetUid === 'string' && ID_REGEX.test(msg.targetUid) ? msg.targetUid : '';
        if (!targetUid) return;
        sendPresence(ws,senderUid,targetUid);
        return;
      }

      // Authenticated group-call membership and scoped peer signaling.
      if(type==='group:join'){
        if(typeof msg.roomId==='string'&&MANAGED_ROOM_ID.test(msg.roomId)){
          const adminUid=msg.roomId.slice(37);
          const adminKey=accountStore?.profiles.own(adminUid)?.identityKeyPub||users.get(adminUid)?.identityKeyPub;
          if(typeof msg.ticket!=='string'||msg.ticket.length>256||!adminKey||
             !await verifyCallPayload(groupTicketPayload(msg.roomId,adminUid,senderUid),msg.ticket,adminKey)){
            safeSend(ws,{type:'group:error',reason:'A valid membership invitation is required. Ask the group admin to sync your membership.'});return;
          }
        }
        groupCalls.join(ws,senderUid,sender.displayName,msg.roomId);return;
      }
      if(type==='group:ring'){
        groupCalls.ring(ws,senderUid,msg.roomId,msg.targets,sendToUser,(uid,callId)=>{callPush?.wake(senderUid,uid,callId);});return;
      }
      if(type==='group:ring-sync'){groupCalls.attach(ws,senderUid);return;}
      if(type==='group:ring-reply'){groupCalls.reply(senderUid,msg.roomId,msg.ringId,msg.response);return;}
      if(type==='group:leave'){groupCalls.leave(ws);return;}
      if(type==='group:signal'){groupCalls.signal(ws,senderUid,msg.roomId,msg.targetUid,msg.signal);return;}

      const targetUid = typeof msg.targetUid === 'string' && ID_REGEX.test(msg.targetUid) ? msg.targetUid : '';
      if (!targetUid) return;

      // WhatsApp Blocking Gate: drop all signaling, messages, typing, receipts, calls silently if blocked
      if (isBlockedEitherWay(senderUid, targetUid)) {
        return;
      }

      if(type==='chat:queued-message'){
        // Generic wake-up for an encrypted message held on the sender's device.
        // The push store enforces recipient opt-in, known contacts, mutes and rate limits.
        callPush?.wake(senderUid,targetUid,'','message');return;
      }
      if(type==='chat:queued-file'){
        if(![...(users.get(targetUid)?.sockets||[])].some(socket=>socket.readyState===WebSocket.OPEN))callPush?.wake(senderUid,targetUid,'','file');
        return;
      }
      if (type === 'typing:send') {
        sendToUser(targetUid, {
          type: 'typing:update',
          fromUid: senderUid,
          isTyping: Boolean(msg.isTyping),
        });
        return;
      }

      // Online-only encrypted text, voice and attachment relay. No mailbox, database writes or
      // plaintext accepted. Sender keeps its local outbox until a peer receipt.
      if(type==='chat:live-envelope'||type==='chat:background-copy'){
        const e=msg.envelope as Record<string,unknown>|undefined;
        if(deviceOnly&&e?.msgType!=='status_update'&&e?.msgType!=='social_update'&&(!e||!canRelayDeviceMessage(e)))return;
        if(!e||typeof e!=='object'||e.senderUid!==senderUid||e.recipientUid!==targetUid||
            !canRelayEnvelope(e)||e.status!=='sent'||typeof e.id!=='string'||!ID_REGEX.test(e.id)||
            !['iv','ephemeralPub','signature'].every(k=>typeof e[k]==='string'&&(e[k] as string).length>0&&(e[k] as string).length<=512)||
            !Number.isSafeInteger(e.ratchetCounter)||!Number.isFinite(e.createdAtMs)||!Number.isFinite(e.expiresAtMs)||
            (e.retention!==undefined&&!(e.retention==='seen'&&e.expiresAtMs===0)&&!(e.retention==='timer'&&Number(e.expiresAtMs)>0))||
            (Number(e.expiresAtMs)>0&&Number(e.expiresAtMs)<=Date.now())) return;
        if((e.msgType==='social_update'||e.msgType==='status_update') && (Number(e.expiresAtMs)-Number(e.createdAtMs)!==120000||Number(e.createdAtMs)>Date.now()+30000||e.retention!==undefined))return;
        if(e.msgType==='status_update'&&(!socketToOwnedToken.has(ws)||!accountStore?.profiles.own(targetUid)))return;
        const envelope=Object.fromEntries(['id','senderUid','recipientUid','msgType','status','ciphertext','iv','ephemeralPub','signature','ratchetCounter','createdAtMs','expiresAtMs','retention'].map(k=>[k,e[k]]));
        if(callPush&&e.msgType==='text'){
          // Exclude each live device individually. A stale open socket must
          // not suppress fallback forever if the sender is still retrying.
          const active=new Set<string>();
          if(!msg.retry)for(const socket of users.get(targetUid)?.sockets||[]){
            const sid=pushSessions.get(socket);
            if(sid&&socket.readyState===WebSocket.OPEN&&socket.bufferedAmount<LIVE_SOCKET_BUFFER_BYTES)active.add(sid);
          }
          callPush.deliverText(senderUid,targetUid,envelope,active);
        }
        if(type==='chat:background-copy')return;
        if(sendToUser(targetUid,{type:'chat:live-envelope',fromUid:senderUid,envelope})){
          safeSend(ws,{type:'chat:live-forwarded',targetUid,messageId:e.id});
        }
        return;
      }
      if(type==='chat:live-file'){
        if(deviceOnly)return;
        const p=msg.packet as Record<string,unknown>|undefined;
        if(!p||!isLiveFilePacket(p,senderUid,targetUid))return;
        const fields=p.kind==='paksap:file-ack:v1'?['kind','fileId','index']:['kind','conversationId','senderUid','recipientUid','fileId','index','chunkCount','data'];
        sendToUser(targetUid,{type:'chat:live-file',fromUid:senderUid,packet:Object.fromEntries(fields.map(k=>[k,p[k]]))});
        return;
      }
      if(type==='chat:voice-recall'){
        const p=msg.packet;
        if(!isVoiceRecallPacket(p)||p.senderUid!==senderUid||p.recipientUid!==targetUid)return;
        const {kind,senderUid:from,recipientUid,messageId,originalSignature,outcome,signature}=p;
        sendToUser(targetUid,{type:'chat:voice-recall',fromUid:senderUid,packet:{kind,senderUid:from,recipientUid,messageId,originalSignature,outcome,signature}});
        return;
      }
      if(type==='chat:live-receipt'){
        if(typeof msg.messageId!=='string'||!ID_REGEX.test(msg.messageId)||!['delivered','read'].includes(String(msg.status)))return;
        sendToUser(targetUid,{type:'chat:live-receipt',fromUid:senderUid,messageId:msg.messageId,status:msg.status});
        return;
      }

      // Ephemeral WebRTC signalling only: SDP/ICE is relayed in memory to
      // currently connected sockets and is never written to Firestore or disk.
      // The recipient must be online; there is deliberately no offline queue.
      if (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice' || type === 'rtc:hangup') {
        const target = users.get(targetUid);
        const online = Boolean(target && [...target.sockets].some(sock => sock.readyState === WebSocket.OPEN));
        if (!online) {
          safeSend(ws, { type: 'rtc:unavailable', targetUid, reason: 'offline' });
          return;
        }

        const sessionId = typeof msg.sessionId === 'string' && /^[A-Za-z0-9_-]{12,80}$/.test(msg.sessionId)
          ? msg.sessionId : '';
        if (!sessionId) {
          safeSend(ws, { type: 'rtc:error', targetUid, reason: 'invalid-session' });
          return;
        }

        if (type === 'rtc:offer' || type === 'rtc:answer') {
          const sdp = typeof msg.sdp === 'string' ? msg.sdp : '';
          if (!sdp || sdp.length > 48_000) {
            safeSend(ws, { type: 'rtc:error', targetUid, sessionId, reason: 'invalid-sdp' });
            return;
          }
          const delivered = sendToUser(targetUid, {
            type,
            fromUid: senderUid,
            sessionId,
            sdp,
          });
          if (!delivered) safeSend(ws, { type: 'rtc:unavailable', targetUid, sessionId, reason: 'offline' });
          return;
        }

        if (type === 'rtc:ice') {
          const candidate = msg.candidate;
          if (!candidate || typeof candidate !== 'object' ||
              JSON.stringify(candidate).length > 4_000) {
            safeSend(ws, { type: 'rtc:error', targetUid, sessionId, reason: 'invalid-candidate' });
            return;
          }
          const delivered = sendToUser(targetUid, {
            type: 'rtc:ice',
            fromUid: senderUid,
            sessionId,
            candidate,
          });
          if (!delivered) safeSend(ws, { type: 'rtc:unavailable', targetUid, sessionId, reason: 'offline' });
          return;
        }

        sendToUser(targetUid, { type: 'rtc:hangup', fromUid: senderUid, sessionId });
        return;
      }

      if (type === 'call:offer') {
        const target = users.get(targetUid);
        if(typeof msg.callId!=='string'||!ID_REGEX.test(msg.callId)||typeof msg.ephemeralCallPub!=='string'||msg.ephemeralCallPub.length>512||
          typeof msg.signature!=='string'||msg.signature.length>512){
          safeSend(ws,{type:'call:unavailable',fromUid:targetUid,callId:msg.callId});return;
        }
        if (target && target.privacy.privacyCalls === 'silence_unknown' && !target.contacts.has(senderUid)) {
          sendToUser(targetUid, {
            type: 'call:silenced_unknown',
            fromUid: senderUid,
            fromName: sender.displayName,
            mediaType: msg.mediaType === 'video' ? 'video' : 'audio',
          });
          return;
        }
        if (target && target.privacy.privacyCalls === 'contacts' && !target.contacts.has(senderUid)) {
          safeSend(ws,{type:'call:unavailable',fromUid:targetUid,callId:msg.callId});return;
        }
        const sdp=msg.sdp as {type?:unknown;sdp?:unknown}|undefined;
        if(!sdp||sdp.type!=='offer'||typeof sdp.sdp!=='string'||!sdp.sdp||sdp.sdp.length>60_000)return;
        const wake=Boolean(callPush&&await verifyCallPayload(msg.callId+':'+msg.ephemeralCallPub,msg.signature,sender.identityKeyPub)&&callPush.wake(senderUid,targetUid,msg.callId));
        const routed=directCalls.offer(ws,senderUid,targetUid,[...(target?.sockets||[])].filter(sock=>sock.readyState===WebSocket.OPEN&&sock.bufferedAmount<LIVE_SOCKET_BUFFER_BYTES), {
          type: 'call:incoming',
          callId: msg.callId,
          fromUid: senderUid,
          fromName: sender.displayName,
          fromCode: sender.paksapCode,
          mediaType: msg.mediaType === 'video' ? 'video' : 'audio',
          sdp: msg.sdp,
          ephemeralCallPub: msg.ephemeralCallPub,
          signature: msg.signature,
          identityKeyPub: sender.identityKeyPub,
          ...(typeof msg.rejoinOf==='string'&&ID_REGEX.test(msg.rejoinOf)?{rejoinOf:msg.rejoinOf}:{}),
        },wake,msg.resumeKey);
        if(!routed)safeSend(ws,{type:'call:unavailable',fromUid:targetUid,callId:msg.callId});
        return;
      }

      if (
        type === 'call:resume' || type === 'call:restart_offer' || type === 'call:restart_answer' || type === 'call:restart_request' ||
        type === 'call:answer' ||
        type === 'call:ice' ||
        type === 'call:hangup' ||
        type === 'call:decline' ||
        type === 'call:busy' ||
        type === 'call:media_state' ||
        type === 'call:upgrade_video'
      ) {
        directCalls.route(ws,senderUid,targetUid,msg);
      }
    };
    ws.on('message', (raw) => {
      const size=rawSignalBytes(raw);
      if (queued >= 64 || queuedBytes + size > 3 * 1024 * 1024) { ws.close(1008, 'Too many pending requests'); return; }
      queued++; queuedBytes += size;
      queue = queue.then(() => handleMessage(raw,size)).catch(() => {
        ws.close(1011, 'Request failed');
      }).finally(() => { queued--; queuedBytes -= size; });
    });

    // Revalidate idle sockets as well as active ones. An expired linked session
    // must not continue to receive signalling indefinitely.
    const stopHeartbeat = watchSignalHeartbeat(ws,heartbeatSchedule);
    let checking = false;
    const stopRevalidation = revalidationSchedule.subscribe(async () => {
      if (checking || ws.readyState !== WebSocket.OPEN) return;
      checking = true;
      const pcToken = socketToPcToken.get(ws);
      const token = firebaseToken;
      // Async storage/token checks must not close a replacement registration.
      const stillCurrent = () => ws.readyState === WebSocket.OPEN &&
        socketToPcToken.get(ws) === pcToken && firebaseToken === token;
      try {
        if (pcToken) {
          const session = await pairingEngine.verifyPcSessionToken(pcToken);
          if (stillCurrent() && !session) {
            safeSend(ws, { type: 'session:revoked', reason: 'Linked session invalid' });
            ws.close(4001, 'Session invalid');
          }
        } else if (token.startsWith('paksap_account.') && !accountStore?.verify(token)) {
          safeSend(ws,{type:'account:revoked'});ws.close(4003,'Account session expired');
        } else if (token && Date.now() - lastAuthCheck >= 60_000) {
          const user = await pairingEngine.verifyPrimaryToken(token);
          if (!stillCurrent()) return;
          if (user.uid !== socketToUid.get(ws)) {
            ws.close(4003, 'Authentication required');
          }
          lastAuthCheck = Date.now();
        }
      } catch { if (stillCurrent()) ws.close(4003, 'Authentication required'); }
      finally { checking = false; }
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', (code) => {
      deviceTransfers.leave(ws);directCalls.disconnect(ws,code===4003||code===4001);
      groupCalls.leave(ws);
      stopRevalidation();stopHeartbeat();reelWatchers.delete(ws);reelConnectedAt.delete(ws);socketToOwnedToken.delete(ws);
      socketToPcToken.delete(ws);
      socketToPcValidatedAt.delete(ws);
      const uid = socketToUid.get(ws);
      if (uid) {
        revokeReel(uid,ws);socketToUid.delete(ws);
        socketToDeviceId.delete(ws);
        socketToPcToken.delete(ws);
        socketToPcValidatedAt.delete(ws);
        const rec = users.get(uid);
        if (rec) {
          rec.sockets.delete(ws);
          if(rec.sockets.size===0)removeOfflineUser(rec);else broadcastPresenceToContacts(uid);
        }
      }
      for (const pid of socketToPairings.get(ws) ?? []) {
        const set = pairingSockets.get(pid);
        if (!set) continue;
        set.delete(ws);
        if (set.size === 0) pairingSockets.delete(pid);
      }
      socketToPairings.delete(ws);
      const roomCtx = socketToRoom.get(ws);
      if (roomCtx) {
        socketToRoom.delete(ws);
        const room = rooms.get(roomCtx.roomId);
        if (room) {
          room.delete(roomCtx.peerId);
          for (const other of room.values()) {
            safeSend(other.ws, { type: 'room:peer_left', roomId: roomCtx.roomId, peerId: roomCtx.peerId });
          }
          if (room.size === 0) rooms.delete(roomCtx.roomId);
        }
      }
    });
  });

  const callExpiry=setInterval(()=>directCalls.expire(),1000);callExpiry.unref();
  server.on('close',()=>clearInterval(callExpiry));
  return { app, server, wss, pairingEngine, accountStore };
}

async function startServer() {
  if(process.env.NODE_ENV!=='production'){
    process.env.PAKSAP_COUNTER_DB ||= path.resolve('.paksap-data/id-counter.sqlite');
  }
  if(!process.env.PAKSAP_ID_ISSUER_SECRET)throw Error('Configure PAKSAP_ID_ISSUER_SECRET before starting; keep this deployment secret stable.');
  const { app, server } = await createPaksapApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath, { dotfiles: 'deny', index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Paksap E2EE server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  startServer().catch((err) => {
    console.error('Failed to start Paksap server:', err);
    process.exit(1);
  });
}
