// Original generated app server. Uses only standard Node.js libraries.
// This string is delivered as source, never executed by OPLEAI.
export const serverCode=String.raw`import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile, rename, stat, open, unlink } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const config = JSON.parse(await readFile(new URL('./config.json', import.meta.url), 'utf8'));
const root = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DATA_DIR || join(root, 'data');
const mediaDir = join(dataDir, 'media');
const dbFile = join(dataDir, 'store.json');
await mkdir(mediaDir, { recursive: true });
const initial = { users: [], records: [], videos: [], follows: [], saved: [], orders: [] };
let db = initial;
try { db = { ...initial, ...JSON.parse(await readFile(dbFile, 'utf8')) }; }
catch (error) { if (error.code !== 'ENOENT') throw error; }
let queue = Promise.resolve();
const sessions = new Map();
const attemptsByAddress = new Map();
const derive = promisify(scrypt);
const id = () => randomBytes(16).toString('hex');
const digest = text => createHash('sha256').update(text).digest('hex');
const now = () => new Date().toISOString();
const maxVideo = Math.min(2 ** 32, Math.max(1 << 20, Number(process.env.MAX_VIDEO_BYTES) || 256 * 1024 * 1024));
const mime = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv' };

function problem(status, message) { const error = new Error(message); error.status = status; return error; }
function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function text(v, limit, required = false) {
  if (typeof v !== 'string') { if (!required && v == null) return ''; throw problem(400, 'Invalid text'); }
  const s = v.trim();
  if (s.length > limit || (required && !s)) throw problem(400, 'Check required fields and text lengths');
  return s;
}
async function body(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw problem(415, 'Use JSON');
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 65536) throw problem(413, 'Request is too large'); chunks.push(chunk); }
  try { const value = JSON.parse(Buffer.concat(chunks).toString()); if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(); return value; }
  catch { throw problem(400, 'Invalid JSON'); }
}
function mutate(fn) {
  const operation = queue.then(async () => {
    const next = structuredClone(db); const result = await fn(next);
    const temporary = dbFile + '.' + id() + '.tmp';
    await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
    await rename(temporary, dbFile); db = next; return result;
  });
  queue = operation.catch(() => {}); return operation;
}
function publicUser(user) { return user ? { id: user.id, name: user.name } : null; }
function who(req) {
  const key = digest(String(req.headers.authorization || '').replace(/^Bearer /, ''));
  const session = sessions.get(key);
  if (!session || session.expires <= Date.now()) { sessions.delete(key); return null; }
  return db.users.find(user => user.id === session.user) || null;
}
function requireUser(req) { const user = who(req); if (!user) throw problem(401, 'Sign in first'); return user; }
function requestLimit(req) {
  const key = req.socket.remoteAddress || 'local';
  const time = Date.now();
  if (attemptsByAddress.size > 5000) for (const [k, entry] of attemptsByAddress) if (entry.until <= time) attemptsByAddress.delete(k);
  if (!attemptsByAddress.has(key) && attemptsByAddress.size > 5000) throw problem(429, 'Try again later');
  const entry = attemptsByAddress.get(key) || { count: 0, until: time + 600000 };
  if (entry.until <= time) { entry.count = 0; entry.until = time + 600000; }
  if (++entry.count > 30) throw problem(429, 'Try again in ten minutes');
  attemptsByAddress.set(key, entry);
}
async function auth(req, res, path) {
  if (path === '/api/me' && req.method === 'GET') return send(res, 200, publicUser(who(req)));
  if (path === '/api/logout' && req.method === 'POST') {
    sessions.delete(digest(String(req.headers.authorization || '').replace(/^Bearer /, '')));
    return send(res, 200, { ok: true });
  }
  if (!['/api/register', '/api/login'].includes(path) || req.method !== 'POST') return false;
  requestLimit(req);
  const payload = await body(req);
  const name = text(payload.name, 40, true);
  const password = payload.password;
  if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(name) || typeof password !== 'string' || password.length < 8 || password.length > 128)
    throw problem(400, 'Use a 3–40 character username and an 8–128 character password.');
  const key = name.toLowerCase();
  let user;
  if (path === '/api/register') {
    const salt = randomBytes(16).toString('hex');
    const secret = (await derive(password, salt, 64)).toString('hex');
    user = await mutate(next => {
      if (next.users.some(u => u.key === key)) throw problem(409, 'Username unavailable');
      if (next.users.length >= 50000) throw problem(507, 'User storage is full');
      const result = { id: id(), key, name, salt, secret };
      next.users.push(result); return result;
    });
  } else {
    user = db.users.find(u => u.key === key);
    const actual = await derive(password, user?.salt || '00000000000000000000000000000000', 64);
    const expected = user ? Buffer.from(user.secret, 'hex') : Buffer.alloc(64);
    if (!user || !timingSafeEqual(actual, expected)) throw problem(401, 'Invalid sign-in');
  }
  const token = randomBytes(32).toString('hex');
  if (sessions.size >= 10000) for (const [k, v] of sessions) if (v.expires <= Date.now()) sessions.delete(k);
  if (sessions.size >= 10000) throw problem(503, 'Session limit reached');
  sessions.set(digest(token), { user: user.id, expires: Date.now() + 12 * 3600 * 1000 });
  return send(res, 200, { token, user: publicUser(user) });
}

function fieldValues(payload) {
  const result = {};
  for (const field of config.fields || []) {
    const value = payload[field.key];
    if (field.type === 'number') {
      const n = Number(value);
      if (!['number','string'].includes(typeof value) || String(value).trim() === '' || !Number.isFinite(n) || Math.abs(n) > 1e12 || (field.min !== undefined && n < field.min) || (field.integer && !Number.isInteger(n))) throw problem(400, 'Invalid ' + field.label);
      result[field.key] = n;
    } else if (field.type === 'choice') {
      if (!field.options.includes(value)) throw problem(400, 'Invalid ' + field.label);
      result[field.key] = value;
    } else {
      result[field.key] = text(value, field.type === 'long' ? 4000 : 180, !!field.required);
    }
  }
  return result;
}
// Schema-defined collections share the authentication and atomic storage layer.
function collectionValues(entity,payload,next,owner,recordId) {
  const values = {};
  for(const f of entity.fields) {
    if(f.formula)continue;
    const v = payload[f.key];
    if(v === undefined || v === null || v === '') {
      if(f.required) throw problem(400,'Required: '+f.label);
      values[f.key] = null; continue;
    }
    let value;
    if(f.type === 'number') {
      value = Number(v);
      if(!['number','string'].includes(typeof v) || !String(v).trim() || !Number.isFinite(value) || Math.abs(value)>1e12 || (f.integer&&!Number.isInteger(value))) throw problem(400,'Invalid '+f.label);
    } else if(f.type === 'boolean') {
      if(v===true||v==='true') value=true;
      else if(v===false||v==='false') value=false;
      else throw problem(400,'Invalid '+f.label);
    } else if(f.type === 'choice') {
      if(!f.options.includes(v))throw problem(400,'Invalid '+f.label);value=v;
    } else if(f.type === 'ref') {
      if(typeof v!=='string'||!next.records.some(r=>r.id===v&&r.entity===f.ref&&r.owner===owner))throw problem(400,'Choose an existing '+f.label);
      value=v;
    } else {
      value=text(v,f.type==='long'?4000:180,f.required);
      if(f.type==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))throw problem(400,'Invalid '+f.label);
      if(f.type==='date'&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value))throw problem(400,'Invalid '+f.label);
    }
    if(f.unique&&next.records.some(r=>r.owner===owner&&r.entity===entity.key&&r.id!==recordId&&String(r.values[f.key]).toLowerCase()===String(value).toLowerCase()))throw problem(409,'Already exists: '+f.label);
    values[f.key]=value;
  }
  if(entity.calculations){
    try{calculate(entity.calculations,values);}
    catch(e){throw problem(400,e.message);}
  }
  return values;
}
// All reporting and export is scoped to the signed-in user's own records.
async function workspace(req,res,path) {
  if(req.method!=='GET')return false;
  const user=requireUser(req);
  const owned=db.records.filter(r=>r.owner===user.id);
  if(path==='/api/workspace/export'){
    return send(res,200,{format:'opleai-workspace-v1',title:config.title,schema:config.entities,records:owned.map(({id,entity,values,created,updated})=>({id,entity,values,created,updated}))});
  }
  if(path==='/api/workspace/dashboard'){
    const groups=new Map(config.entities.map(e=>[e.key,{key:e.key,label:e.label,count:0,totals:Object.fromEntries(e.fields.filter(f=>f.type==='number').map(f=>[f.key,0])),statuses:Object.create(null)}]));
    for(const row of owned){
      const group=groups.get(row.entity);if(!group)continue;
      group.count++;
      for(const key of Object.keys(group.totals))group.totals[key]+=Number(row.values[key])||0;
      const entity=config.entities.find(e=>e.key===row.entity),field=entity.fields.find(f=>f.key==='status'&&f.type==='choice');
      const value=field?row.values[field.key]:null;
      if(field?.options.includes(value))group.statuses[value]=(Object.hasOwn(group.statuses,value)?group.statuses[value]:0)+1;
    }
    return send(res,200,{total:owned.length,collections:[...groups.values()]});
  }
  return false;
}
async function collections(req,res,path,url) {
  const user=requireUser(req);
  const key=url.searchParams.get('entity');
  const entity=config.entities.find(e=>e.key===key);
  if(!entity)throw problem(404,'Collection not found');
  const match=path.match(/^\/api\/records\/([a-f0-9]{32})$/);
  if(path==='/api/records'&&req.method==='GET') {
    const q=(url.searchParams.get('q')||'').toLowerCase().slice(0,180),filter=(url.searchParams.get('filter')||'').slice(0,100);
    const limit=Math.max(1,Math.min(300,Math.trunc(Number(url.searchParams.get('limit'))||100)));
    const offset=Math.max(0,Math.min(100000,Math.trunc(Number(url.searchParams.get('offset'))||0)));
    const all=db.records.filter(r=>r.entity===key&&r.owner===user.id);
    const scope=all.filter(r=>(!q||Object.values(r.values).some(v=>String(v??'').toLowerCase().includes(q)))&&(!filter||Object.values(r.values).includes(filter)));
    const totals=Object.fromEntries(entity.fields.filter(f=>f.type==='number').map(f=>[f.key,scope.reduce((sum,r)=>sum+(Number(r.values[f.key])||0),0)]));
    return send(res,200,{records:scope.reverse().slice(offset,offset+limit),total:scope.length,totals,offset,limit});
  }
  if(match&&req.method==='GET'){
    const record=db.records.find(r=>r.id===match[1]&&r.entity===key&&r.owner===user.id);
    if(!record)throw problem(404,'Record not found');return send(res,200,record);
  }
  if(path==='/api/records'&&req.method==='POST') {
    const payload=await body(req);
    const record=await mutate(next=>{
      if(next.records.length>=100000)throw problem(507,'Record storage is full');
      const values=collectionValues(entity,payload,next,user.id);
      const r={id:id(),entity:key,owner:user.id,author:user.name,values,created:now(),updated:now()};next.records.push(r);return r;
    });return send(res,201,record);
  }
  if(match&&['PUT','DELETE'].includes(req.method)) {
    const payload=req.method==='PUT'?await body(req):null;
    const result=await mutate(next=>{
      const index=next.records.findIndex(r=>r.id===match[1]&&r.entity===key&&r.owner===user.id);
      if(index<0)throw problem(404,'Record not found');
      if(req.method==='DELETE'){
        if(next.records.some(r=>r.owner===user.id&&r.id!==match[1]&&config.entities.find(e=>e.key===r.entity)?.fields.some(f=>f.type==='ref'&&f.ref===key&&r.values[f.key]===match[1])))throw problem(409,'This record is referenced by another record');
        next.records.splice(index,1);return {ok:true};
      }
      const values=collectionValues(entity,payload,next,user.id,match[1]);return Object.assign(next.records[index],{values,updated:now()});
    });return send(res,200,result);
  }
  return false;
}
async function records(req, res, path, url) {
  if(config.kind==='custom')return collections(req,res,path,url);
  const user = who(req);
  if (req.method === 'GET' && path === '/api/records') {
    const q = (url.searchParams.get('q') || '').toLowerCase().slice(0, 180);
    const filter = (url.searchParams.get('filter') || '').slice(0, 100);
    const privateOnly = !!config.privateRecords;
    const all = db.records.filter(r => (!privateOnly || r.owner === user?.id) && (!q || Object.values(r.values).some(v => String(v).toLowerCase().includes(q))) && (!filter || Object.values(r.values).includes(filter)));
    return send(res, 200, { records: all.slice(-300).reverse(), total: all.length });
  }
  const match = path.match(/^\/api\/records\/([a-f0-9]{32})$/);
  if (req.method === 'POST' && path === '/api/records') {
    const owner = requireUser(req); const values = fieldValues(await body(req));
    const record = await mutate(next => {
      if (next.records.length >= 100000) throw problem(507, 'Record storage is full');
      const r = { id: id(), owner: owner.id, author: owner.name, values, created: now(), updated: now() };
      next.records.push(r); return r;
    });
    return send(res, 201, record);
  }
  if (match && ['PUT','DELETE'].includes(req.method)) {
    const owner = requireUser(req), values = req.method === 'PUT' ? fieldValues(await body(req)) : null;
    const result = await mutate(next => {
      const index = next.records.findIndex(r => r.id === match[1]);
      if (index < 0) throw problem(404, 'Record not found');
      if (next.records[index].owner !== owner.id) throw problem(403, 'Only the author may change this record');
      if (req.method === 'DELETE') { next.records.splice(index, 1); return { ok: true }; }
      return Object.assign(next.records[index], { values, updated: now() });
    });
    return send(res, 200, result);
  }
  if (path === '/api/orders' && req.method === 'POST' && config.kind === 'store') {
    const owner = requireUser(req), data = await body(req);
    if (!Array.isArray(data.items) || !data.items.length || data.items.length > 50) throw problem(400, 'Cart is empty or invalid');
    const order = await mutate(next => {
      const quantities = new Map();
      for (const item of data.items) {
        if (typeof item?.id !== 'string' || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100) throw problem(400, 'Invalid quantity');
        quantities.set(item.id, (quantities.get(item.id) || 0) + item.quantity);
      }
      let total = 0; const items = [];
      for (const [key, quantity] of quantities) {
        const r = next.records.find(x => x.id === key);
        if (!r || !Number.isFinite(r.values.price) || r.values.price < 0 || !Number.isInteger(r.values.stock) || r.values.stock < quantity) throw problem(409, 'Item is unavailable');
        r.values.stock -= quantity;
        const price = r.values.price; total += price * quantity;
        items.push({ id: key, title: r.values.title, quantity, price });
      }
      const record = { id: id(), owner: owner.id, items, total: Math.round(total * 100) / 100, created: now(), status: 'Pending' };
      next.orders.push(record); return record;
    });
    return send(res, 201, order);
  }
  if (path === '/api/orders' && req.method === 'GET' && config.kind === 'store') {
    const owner = requireUser(req); return send(res, 200, db.orders.filter(o => o.owner === owner.id).slice(-100).reverse());
  }
  return false;
}
function videoPublic(v, user) {
  return { id: v.id, title: v.title, description: v.description, category: v.category, author: v.author, owner: v.owner, created: v.created,
    views: v.views, likes: v.likes.length, liked: v.likes.includes(user?.id), comments: v.comments.slice(-100),
    saved: db.saved.some(x => x.user === user?.id && x.video === v.id), following: db.follows.some(x => x.user === user?.id && x.channel === v.owner),
    media: '/media/' + v.id };
}
function headerText(req, key, length, required = false) {
  let decoded;
  try { decoded = decodeURIComponent(String(req.headers[key] || '')); } catch { throw problem(400, 'Invalid upload metadata'); }
  return text(decoded, length, required);
}
function contentMatches(sample, type) {
  if (type === 'video/mp4') return sample.length >= 12 && sample.subarray(4,8).toString() === 'ftyp';
  if (type === 'video/webm') return sample.length >= 4 && sample[0] === 0x1a && sample[1] === 0x45 && sample[2] === 0xdf && sample[3] === 0xa3;
  if (type === 'video/ogg') return sample.length >= 4 && sample.subarray(0,4).toString() === 'OggS';
  return false;
}
async function upload(req, user) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim();
  if (!Object.hasOwn(mime, type)) throw problem(415, 'Choose an MP4, WebM or Ogg video');
  const title = headerText(req, 'x-title', 140, true), description = headerText(req, 'x-description', 2000), category = headerText(req, 'x-category', 60) || 'General';
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxVideo) throw problem(413, 'Video exceeds the configured upload limit');
  if (db.videos.length >= 100000) throw problem(507, 'Video storage is full');
  const videoId = id(), filename = videoId + '.' + mime[type], file = join(mediaDir, filename), temporary = file + '.part';
  const handle = await open(temporary, 'wx', 0o600);
  let size = 0, sample = Buffer.alloc(0), complete = false;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxVideo) throw problem(413, 'Video exceeds the configured upload limit');
      if (sample.length < 16) sample = Buffer.concat([sample, chunk.subarray(0,16-sample.length)]);
      await handle.writeFile(chunk);
    }
    if (!contentMatches(sample,type)) throw problem(415, 'The file does not have the selected video format');
    complete = true;
  } finally { await handle.close(); if (!complete) await unlink(temporary).catch(() => {}); }
  await rename(temporary, file);
  try {
    return await mutate(next => {
      const v = { id: videoId, title, description, category, file: filename, type, size, owner: user.id, author: user.name, views: 0, likes: [], comments: [], created: now() };
      next.videos.push(v); return v;
    });
  } catch (error) { await unlink(file).catch(() => {}); throw error; }
}
async function media(req, res, videoId) {
  const v = db.videos.find(x => x.id === videoId);
  if (!v) throw problem(404, 'Video not found');
  const file = join(mediaDir, v.file), size = (await stat(file)).size;
  let start = 0, end = size - 1, status = 200;
  const h = req.headers.range;
  if (h) {
    const range = h.match(/^bytes=(\d*)-(\d*)$/);
    if (!range || (!range[1] && !range[2])) { res.writeHead(416, { 'Content-Range': 'bytes */' + size }); return res.end(); }
    if (!range[1]) { const suffix = Number(range[2]); start = Math.max(0, size - suffix); }
    else { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size }); return res.end();
    }
    status = 206;
  }
  const headers = { 'Content-Type': v.type, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'private, max-age=300' };
  if (status === 206) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(file, { start, end });
  stream.on('error', () => res.destroy()); res.on('close', () => stream.destroy()); stream.pipe(res);
}
async function videos(req, res, path, url) {
  const user = who(req);
  if (req.method === 'GET' && path === '/api/videos') {
    const q = (url.searchParams.get('q') || '').toLowerCase().slice(0, 180), filter = url.searchParams.get('filter') || 'all';
    let list = db.videos.filter(v => (!q || [v.title,v.description,v.category,v.author].some(s => s.toLowerCase().includes(q))) &&
      (filter === 'all' || filter === 'popular' || filter === 'saved' && db.saved.some(x => x.user === user?.id && x.video === v.id) ||
      filter === 'following' && db.follows.some(x => x.user === user?.id && x.channel === v.owner) || filter === 'mine' && user?.id === v.owner));
    list = [...list].sort((a,b) => filter === 'popular' ? b.views-a.views || b.created.localeCompare(a.created) : b.created.localeCompare(a.created));
    const offset = Math.max(0, Math.min(list.length, Number(url.searchParams.get('offset')) || 0));
    return send(res, 200, { videos: list.slice(offset, offset + 60).map(v => videoPublic(v,user)), total: list.length });
  }
  if (req.method === 'POST' && path === '/api/videos') {
    const v = await upload(req, requireUser(req)); return send(res, 201, videoPublic(v,user));
  }
  const mediaMatch = path.match(/^\/media\/([a-f0-9]{32})$/);
  if (mediaMatch && ['GET','HEAD'].includes(req.method)) { await media(req,res,mediaMatch[1]); return true; }
  const match = path.match(/^\/api\/videos\/([a-f0-9]{32})(?:\/(view|like|comment|save|follow))?$/);
  if (!match) return false;
  const videoId = match[1], action = match[2];
  if (req.method === 'GET' && !action) {
    const v = db.videos.find(x => x.id === videoId); if (!v) throw problem(404, 'Video not found');
    return send(res, 200, videoPublic(v,user));
  }
  if (req.method === 'DELETE' && !action) {
    const owner = requireUser(req);
    const file = await mutate(next => {
      const index = next.videos.findIndex(v => v.id === videoId);
      if (index < 0) throw problem(404, 'Video not found');
      if (next.videos[index].owner !== owner.id) throw problem(403, 'Only the uploader may remove this video');
      const [v] = next.videos.splice(index,1);
      next.saved = next.saved.filter(x => x.video !== videoId); return v.file;
    });
    await unlink(join(mediaDir,file)).catch(() => {}); return send(res,200,{ok:true});
  }
  if (req.method !== 'POST' || !action) return false;
  if (action !== 'view') requireUser(req);
  const comment = action === 'comment' ? text((await body(req)).message, 1000, true) : '';
  const v = await mutate(next => {
    const item = next.videos.find(x => x.id === videoId); if (!item) throw problem(404, 'Video not found');
    if (action === 'view') item.views += 1;
    if (action === 'like') item.likes = item.likes.includes(user.id) ? item.likes.filter(x => x !== user.id) : [...item.likes,user.id];
    if (action === 'comment') {
      if (item.comments.length >= 10000) throw problem(507, 'Comment limit reached');
      item.comments.push({ id: id(), author: user.name, owner: user.id, message: comment, created: now() });
    }
    if (action === 'save') {
      const exists = next.saved.some(x => x.user === user.id && x.video === videoId);
      next.saved = exists ? next.saved.filter(x => x.user !== user.id || x.video !== videoId) : [...next.saved,{user:user.id,video:videoId}];
    }
    if (action === 'follow') {
      const exists = next.follows.some(x => x.user === user.id && x.channel === item.owner);
      next.follows = exists ? next.follows.filter(x => x.user !== user.id || x.channel !== item.owner) : [...next.follows,{user:user.id,channel:item.owner}];
    }
    return item;
  });
  return send(res, 200, videoPublic(v,user));
}
const staticFiles = { '/': ['index.html','text/html; charset=utf-8'], '/app.js': ['app.js','text/javascript; charset=utf-8'], '/styles.css': ['styles.css','text/css; charset=utf-8'], '/config.json': ['config.json','application/json; charset=utf-8'] };
export const server = createServer(async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'");
  try {
    const url = new URL(req.url,'http://localhost:8080'), path = url.pathname;
    if (!['GET','HEAD'].includes(req.method)) {
      if (req.headers.origin) {
        let host; try { host = new URL(req.headers.origin).host; } catch { throw problem(403,'Invalid origin'); }
        if (host !== req.headers.host) throw problem(403,'Only same-origin changes are allowed');
      }
      if (req.headers['sec-fetch-site'] === 'cross-site') throw problem(403,'Only same-origin changes are allowed');
    }
    if (Object.hasOwn(staticFiles,path) && ['GET','HEAD'].includes(req.method)) {
      const [file,type] = staticFiles[path]; const bytes = await readFile(join(root,file));
      res.writeHead(200,{'Content-Type':type,'Content-Length':bytes.length}); return res.end(req.method === 'HEAD' ? undefined : bytes);
    }
    if (path === '/api/health') return send(res,200,{ok:true,project:config.kind});
    if (path === '/api/me' || ['/api/register','/api/login','/api/logout'].includes(path)) { await auth(req,res,path); if (res.headersSent) return; }
    if (config.kind === 'video' && (path.startsWith('/api/videos') || path.startsWith('/media/'))) {
      const result = await videos(req,res,path,url); if (result !== false || res.headersSent) return;
    }
    if (config.kind === 'custom' && (path === '/api/workspace/dashboard' || path === '/api/workspace/export')) {
      await workspace(req,res,path); if(res.headersSent)return;
    }
    if (config.kind !== 'video' && (path.startsWith('/api/records') || path === '/api/orders')) {
      const result = await records(req,res,path,url); if (result !== false || res.headersSent) return;
    }
    return send(res,404,{error:'Not found'});
  } catch (error) {
    if (res.headersSent) return res.destroy();
    return send(res,Number.isInteger(error.status) ? error.status : 500,{error:error.status ? error.message : 'Request could not be completed'});
  }
});
server.requestTimeout = 15 * 60 * 1000;
server.headersTimeout = 30000;
export const ready = new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(Number(process.env.PORT || 8080),process.env.HOST || '127.0.0.1',() => { console.log('Ready at http://localhost:' + server.address().port); resolve(server.address().port); });
});
`;
