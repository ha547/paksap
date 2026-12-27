import { Router } from 'express';
import { createRandomReportStore, RandomReportStore, REPORT_THRESHOLD } from './randomReports.ts';
import { randomBytes, randomInt, createHash, timingSafeEqual } from 'node:crypto';

export type Gender = 'man' | 'woman' | 'other' | 'undisclosed';
export type Preference = 'priority' | 'man' | 'woman' | 'any';
type MatchProfile = { gender: Gender; preference: Preference };
type Signal = { type: 'offer' | 'answer'; sdp: string } | { type: 'ice'; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };
type Session = MatchProfile & { beta: boolean; browserId?: string; restricted?: boolean; descriptionSent: boolean; token: string; ip: string; peer?: string; room?: string; initiator?: boolean; seen: number; queuedAt: number; signals: Signal[]; signalCount: number; };
const TTL = 15_000;
const FALLBACK_MS = 10_000;
const MAX_SESSIONS = 100;
const MAX_SIGNALS = 24;
const MAX_SIGNAL_BYTES = 16_384;
const MAX_BETA_SESSIONS = 40;
const GENDERS = ['man','woman','other','undisclosed'] as const;
const PREFERENCES = ['priority','man','woman','any'] as const;
const opposite = (a: Gender, b: Gender) => (a === 'man' && b === 'woman') || (a === 'woman' && b === 'man');
const accepts = (a: MatchProfile, b: MatchProfile) => a.preference === 'any' || a.preference === 'priority' || a.preference === b.gender;
export function matchRank(a: MatchProfile, b: MatchProfile, elapsedA: number, elapsedB: number): number {
  if (!accepts(a,b) || !accepts(b,a)) return -1;
  if (opposite(a.gender,b.gender)) return 2;
  if ((a.preference === 'priority' && elapsedA < FALLBACK_MS) || (b.preference === 'priority' && elapsedB < FALLBACK_MS)) return -1;
  return 1;
}
function parseSignal(value: unknown, beta = false): Signal | undefined {
  if (!value || typeof value !== 'object') return;
  const s = value as Record<string,unknown>;
  if ((s.type === 'offer' || s.type === 'answer') && typeof s.sdp === 'string' && s.sdp.length <= MAX_SIGNAL_BYTES && s.sdp.startsWith('v=0') && (beta || !/(?:^|\r?\n)m=(?:video|audio) /i.test(s.sdp))) return { type:s.type, sdp:s.sdp };
  if (s.type === 'ice' && typeof s.candidate === 'string' && s.candidate.length <= 1024 && s.candidate.startsWith('candidate:') && (s.sdpMid === null || typeof s.sdpMid === 'string' && s.sdpMid.length <= 64) && (s.sdpMLineIndex === null || Number.isInteger(s.sdpMLineIndex) && Number(s.sdpMLineIndex)>=0 && Number(s.sdpMLineIndex)<=16)) return { type:'ice', candidate:s.candidate, sdpMid:s.sdpMid as string|null, sdpMLineIndex:s.sdpMLineIndex as number|null };
}
// Fully moderated mode remains gated by validated device safety. The separately
// approved public adult beta requires explicit acknowledgment of its limitations.
export function createRandomChatRouter(deviceSafetyReady = false, now = Date.now, betaCode = process.env.PAKSAP_RANDOM_BETA_CODE || '', publicBeta = process.env.PAKSAP_RANDOM_PUBLIC_BETA === '1', reports?: RandomReportStore) {
  // Code-free beta is separately controlled; the private mode remains available as fallback.
  const invitationRequired=!publicBeta;
  const reportStore=publicBeta?(reports||createRandomReportStore()):undefined;
  const hasCode=betaCode.length>=20 && betaCode.length<=128;
  const betaEnabled=publicBeta||hasCode;
  const digest=(v:string)=>createHash('sha256').update(v).digest();
  const betaHash=hasCode?digest(betaCode):undefined;
  const validBeta=(v:unknown)=>typeof v==='string' && v.length<=128 && !!betaHash && timingSafeEqual(digest(v),betaHash);
  const router = Router();
  const sessions = new Map<string, Session>();
  const starts = new Map<string, { count: number; until: number }>();
  const blocked = new Map<string, number>();
  const reset = (s: Session) => { s.peer=undefined; s.room=undefined; s.initiator=undefined; s.signals=[]; s.signalCount=0; s.descriptionSent=false; s.queuedAt=now(); };
  const remove = (s: Session) => { const p=s.peer && sessions.get(s.peer); if(p) reset(p); reset(s); sessions.delete(s.token); };
  const prune = () => { const t=now(); for(const s of sessions.values()) if(t-s.seen>TTL) remove(s); for(const [ip,b] of starts) if(b.until<=t)starts.delete(ip); for(const [ip,till] of blocked) if(till<=t)blocked.delete(ip); };
  const match = (s: Session) => {
    if (s.peer||s.restricted) return;
    const t=now(); let best=-1; let choices: Session[]=[];
    for (const p of sessions.values()) {
      if(p===s || p.peer || p.restricted || p.beta!==s.beta || (!s.beta&&p.ip===s.ip) || blocked.has(p.ip))continue;
      if(reportStore&&s.browserId&&p.browserId&&reportStore.avoid(s.browserId,p.browserId))continue;
      const rank=matchRank(s,p,t-s.queuedAt,t-p.queuedAt);
      if(rank<0 || rank<best)continue;
      if(rank>best){best=rank;choices=[];} choices.push(p);
    }
    if(!choices.length)return;
    const p=choices[randomInt(choices.length)], room=randomBytes(16).toString('hex');
    s.peer=p.token;p.peer=s.token;s.room=p.room=room;s.initiator=true;p.initiator=false;
  };
  const cleanup=setInterval(prune,1000);cleanup.unref();
  router.use((req,res,next)=>{res.setHeader('Cache-Control','no-store');if(req.get('sec-fetch-site')==='cross-site'){res.sendStatus(403);return;}if(req.method==='POST'&&!req.is('application/json')){res.sendStatus(415);return;}prune();next();});
  router.get('/status',(_req,res)=>res.json({enabled:deviceSafetyReady,betaEnabled,invitationRequired,publicBetaEnabled:publicBeta,audio:betaEnabled,transport:'peer-to-peer',mediaRelay:false}));
  router.post('/start',(req,res)=>{
    const beta=req.body?.beta===true;
    if(beta?!betaEnabled:!deviceSafetyReady){res.status(503).json({error:'Requested mode is not ready.'});return;}
    if(req.body?.adult!==true||req.body?.consent!==true||(beta&&req.body?.unmoderatedConsent!==true)){res.sendStatus(400);return;}
    const gender=req.body?.gender??'undisclosed', preference=req.body?.preference??'priority';
    if(!GENDERS.includes(gender)||!PREFERENCES.includes(preference)){res.sendStatus(400);return;}
    const ip=req.ip||req.socket.remoteAddress||'unknown';
    const browserId=typeof req.body?.browserId==='string'&&/^[a-f0-9]{32}$/.test(req.body.browserId)?req.body.browserId:undefined;
    if(beta&&publicBeta&&!browserId){res.sendStatus(400);return;}
    if(browserId&&reportStore?.blocked(browserId)){res.status(403).json({blocked:true,error:'This random-chat ID has been blocked after five distinct reports.'});return;}
    if(blocked.has(ip)){res.sendStatus(403);return;}
    if(browserId&&[...sessions.values()].some(s=>s.browserId===browserId)){res.sendStatus(409);return;}
    if(sessions.size>=MAX_SESSIONS||(beta&&[...sessions.values()].filter(s=>s.beta).length>=MAX_BETA_SESSIONS)||(!starts.has(ip)&&starts.size>=500)){res.sendStatus(503);return;}
    if([...sessions.values()].filter(s=>s.ip===ip).length>=(beta?4:1)){res.sendStatus(409);return;}
    const bucket=starts.get(ip)||{count:0,until:now()+60_000};if(++bucket.count>6){res.sendStatus(429);return;}starts.set(ip,bucket);
    if(beta&&invitationRequired&&!validBeta(req.body?.betaCode)){res.sendStatus(403);return;}
    const s:Session={beta,browserId,descriptionSent:false,token:randomBytes(32).toString('hex'),ip,gender,preference,seen:now(),queuedAt:now(),signals:[],signalCount:0};
    sessions.set(s.token,s);match(s);res.json({token:s.token});
  });
  router.use((req,res,next)=>{const token=req.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];const s=token&&sessions.get(token);if(!s||s.ip!==(req.ip||req.socket.remoteAddress||'unknown')||blocked.has(s.ip)){res.sendStatus(401);return;}if(s.restricted){remove(s);res.status(403).json({blocked:true,error:'This random-chat ID has been blocked after five distinct reports.'});return;}s.seen=now();res.locals.session=s;next();});
  router.post('/poll',(_req,res)=>{const s:Session=res.locals.session;match(s);const signals=s.signals;s.signals=[];res.json({matched:Boolean(s.peer),room:s.room,initiator:s.initiator,signals});});
  router.post('/signal',(req,res)=>{
    const s:Session=res.locals.session; const p=s.peer&&sessions.get(s.peer);
    if(!p||req.body?.room!==s.room){res.sendStatus(409);return;}
    const signal=parseSignal(req.body?.signal,s.beta);
    if(!signal||Object.keys(req.body).some(k=>k!=='room'&&k!=='signal')){res.sendStatus(400);return;}
    if((signal.type==='offer'&&!s.initiator)||(signal.type==='answer'&&s.initiator)){res.sendStatus(400);return;}
    if(s.signalCount>=MAX_SIGNALS||p.signals.length>=MAX_SIGNALS){res.sendStatus(429);return;}
    if(signal.type!=='ice'){if(s.descriptionSent){res.sendStatus(409);return;}s.descriptionSent=true;}
    s.signalCount++;p.signals.push(signal);res.sendStatus(204);
  });
  // No camera, audio, image, transcript or media bytes are accepted by the service.
  router.post('/frame',(_req,res)=>res.sendStatus(410));
  router.post('/leave',(_req,res)=>{remove(res.locals.session);res.sendStatus(204);});
  router.post('/report',(req,res)=>{
    const s:Session=res.locals.session,p=s.peer&&sessions.get(s.peer);
    if(reportStore&&s.browserId){
      // Require the current call's room to prevent an old click reporting a new peer.
      if(!p||!p.browserId||req.body?.room!==s.room){remove(s);res.sendStatus(409);return;}
      let count:number;
      try{count=reportStore.report(s.browserId,p.browserId);}
      catch{remove(s);res.sendStatus(503);return;}
      remove(s); // Immediately disconnect and never rematch this pair of IDs.
      if(count>=REPORT_THRESHOLD){reset(p);p.restricted=true;p.seen=now();}
      res.sendStatus(204);return;
    }
    if(p){if((s.beta&&s.ip===p.ip)||(blocked.size>=1000&&!blocked.has(p.ip))){remove(p);}else{blocked.set(p.ip,now()+10*60_000);remove(p);}}remove(s);res.sendStatus(204);
  });
  return router;
}
