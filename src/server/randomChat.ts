import { Router } from 'express';
import { randomBytes, randomInt } from 'node:crypto';

type Screen = (jpeg: string) => Promise<boolean>;
type Session = { token: string; ip: string; peer?: string; seen: number; lastFrame: number; busy: boolean; clean: number; frame?: string; frameAt: number; paused: boolean };
const TTL = 15_000;
const FRAME_TTL = 4_000;
const MAX_SESSIONS = 100;
const JPEG = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;

export function configuredRandomScreen(env = process.env): Screen | undefined {
  if (env.PAKSAP_RANDOM_ENABLED !== '1' || !env.PAKSAP_RANDOM_MODERATION_URL || !env.PAKSAP_RANDOM_MODERATION_TOKEN) return;
  let url: URL;
  try { url = new URL(env.PAKSAP_RANDOM_MODERATION_URL); } catch { return; }
  if (url.protocol !== 'https:' || url.username || url.password) return;
  return async (jpeg) => {
    const response = await fetch(url, { method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.PAKSAP_RANDOM_MODERATION_TOKEN },
      body: JSON.stringify({ image: jpeg }), signal: AbortSignal.timeout(3500) });
    if (!response.ok) return false;
    const result = await response.json();
    return result?.allow === true;
  };
}

export function createRandomChatRouter(screen = configuredRandomScreen(), now = Date.now) {
  const router = Router();
  const sessions = new Map<string, Session>();
  const starts = new Map<string, { count: number; until: number }>();
  const blocked = new Map<string, number>();
  const unlink = (s: Session) => {
    const peer = s.peer && sessions.get(s.peer);
    if (peer) { peer.peer = undefined; peer.frame = undefined; peer.paused = true; peer.clean = 0; }
    s.peer = undefined; s.frame = undefined; s.clean = 0; s.paused = true;
  };
  const remove = (s: Session) => { unlink(s); sessions.delete(s.token); };
  const prune = () => {
    const t = now();
    for (const s of sessions.values()) {
      if (t - s.seen > TTL) remove(s);
      else if (s.frame && t - s.frameAt >= FRAME_TTL) { s.frame = undefined; s.paused = true; s.clean = 0; }
    }
    for (const [ip, b] of starts) if (b.until <= t) starts.delete(ip);
    for (const [ip, until] of blocked) if (until <= t) blocked.delete(ip);
  };
  // Expire cameras and abandoned sessions even when no new HTTP requests arrive.
  const cleanup = setInterval(prune, 1000); cleanup.unref();
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.get('sec-fetch-site') === 'cross-site') { res.sendStatus(403); return; }
    if (req.method === 'POST' && !req.is('application/json')) { res.sendStatus(415); return; }
    prune(); next();
  });
  router.get('/status', (_req, res) => res.json({ enabled: Boolean(screen), audio: false }));
  router.post('/start', (req, res) => {
    if (!screen) { res.status(503).json({ error: 'Safety screening is not configured.' }); return; }
    if (req.body?.adult !== true || req.body?.consent !== true) { res.sendStatus(400); return; }
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (blocked.has(ip)) { res.sendStatus(403); return; }
    if (sessions.size >= MAX_SESSIONS || starts.size >= 5000) { res.sendStatus(503); return; }
    const bucket = starts.get(ip) || { count: 0, until: now() + 60_000 };
    if (++bucket.count > 6) { res.sendStatus(429); return; }
    starts.set(ip, bucket);
    const s: Session = { token: randomBytes(32).toString('hex'), ip, seen: now(), clean: 0, lastFrame: 0, busy: false, frameAt: 0, paused: true };
    const candidates = [...sessions.values()].filter(p => !p.peer && p.ip !== ip && !blocked.has(p.ip));
    if (candidates.length) { const p = candidates[randomInt(candidates.length)]; s.peer = p.token; p.peer = s.token; }
    sessions.set(s.token, s);
    res.json({ token: s.token });
  });
  router.use((req, res, next) => {
    const token = req.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const s = token && sessions.get(token);
    if (!s || s.ip !== (req.ip || req.socket.remoteAddress || 'unknown') || blocked.has(s.ip)) { res.sendStatus(401); return; }
    s.seen = now(); res.locals.session = s; next();
  });
  router.post('/poll', (_req, res) => {
    const s: Session = res.locals.session;
    const p = s.peer && sessions.get(s.peer);
    res.json({ matched: Boolean(p), paused: s.paused, peerPaused: !p || p.paused, frame: p && !p.paused && now()-p.frameAt < FRAME_TTL ? p.frame : undefined });
  });
  router.post('/frame', async (req, res) => {
    const s: Session = res.locals.session;
    const peer = s.peer;
    if (!peer || !screen) { res.sendStatus(409); return; }
    if (s.busy || now() - s.lastFrame < 900) { res.sendStatus(429); return; }
    const jpeg = typeof req.body?.image === 'string' ? req.body.image : '';
    const match = jpeg.length <= 100_000 && JPEG.exec(jpeg);
    const bytes = match ? Buffer.from(match[1], 'base64') : Buffer.alloc(0);
    if (!match || bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) {
      s.frame = undefined; s.paused = true; s.clean = 0; res.sendStatus(400); return;
    }
    s.lastFrame = now(); s.busy = true;
    let allowed = false;
    try { allowed = await screen(jpeg); } catch { /* fail closed */ }
    s.busy = false;
    if (sessions.get(s.token) !== s || s.peer !== peer || !sessions.has(peer)) { res.sendStatus(409); return; }
    if (!allowed) { s.frame = undefined; s.paused = true; s.clean = 0; }
    else if (++s.clean >= 2) { s.frame = jpeg; s.frameAt = now(); s.paused = false; }
    res.json({ paused: s.paused });
  });
  router.post('/leave', (_req, res) => { remove(res.locals.session); res.sendStatus(204); });
  router.post('/report', (_req, res) => {
    const s: Session = res.locals.session;
    const peer = s.peer && sessions.get(s.peer);
    if (peer) {
      // Temporary session/IP quarantine, not a verified permanent identity ban. No retained camera images.
      blocked.set(peer.ip, now() + 10 * 60_000);
      for (const other of sessions.values()) if (other.ip === peer.ip) remove(other);
    }
    remove(s); res.sendStatus(204);
  });
  return router;
}
