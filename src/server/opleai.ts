import type {Express,Request,Response} from 'express';
import express from 'express';
import {createDecipheriv, createHmac, createHash, randomBytes, timingSafeEqual, scrypt} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync, renameSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {brotliCompress,brotliDecompressSync,constants} from 'node:zlib';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {promisify} from 'node:util';
import {categories,languages,inspect} from '../../studio/client/guard.mjs';
import {makeTrainer,validModel} from '../../studio/client/atlas-model.mjs';
import {makeSequenceTrainer,validSequence} from '../../studio/client/atlas-sequence.mjs';

type RuleSet={revision:number,enabled:boolean,generation:boolean,notice:string,phrases:string[],categories:string[],blockedLanguages:string[],updated:string};
type Shelf={id:string,scope:string,lang:string,n:number,terms:string,file:string,offset:number,length:number};
type Config={data:string,route:string,pepper:string,salt:string,proof:string,verifier:string};
const compress=promisify(brotliCompress);
const hash=(msg:string)=>createHash('sha256').update(msg).digest('hex');
const mac=(secret:string,msg:string)=>createHmac('sha256',secret).update(msg).digest('hex');
const same=(a:string,b:string)=>!!a&&!!b&&a.length===b.length&&/^[a-f0-9]+$/.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const fresh=()=>randomBytes(32).toString('hex');
const defaults:RuleSet={revision:1,enabled:true,generation:true,notice:'Use this tool for authorized coding. Review every answer before running it. Never enter secrets or personal data.',phrases:[],categories:[],blockedLanguages:[],updated:''};
function policy(input:any):RuleSet {
  const array=(v:any,values?:string[])=>{
    if(!Array.isArray(v)||v.length>100||!v.every(x=>typeof x==='string'&&x.trim().length>=1&&x.length<=80&&!/[\x00-\x1F]/.test(x)&&(!values||values.includes(x))))throw Error();
    return Array.from(new Set<string>(v.map(s=>s.trim())));
  };
  if(typeof input.enabled!=='boolean'||typeof input.generation!=='boolean'||typeof input.notice!=='string'||input.notice.length>500||!Number.isSafeInteger(input.revision)||input.revision<1)throw Error();
  return {revision:input.revision,enabled:input.enabled,generation:input.generation,notice:input.notice.trim(),phrases:array(input.phrases),categories:array(input.categories,Object.keys(categories)),blockedLanguages:array(input.blockedLanguages,languages),updated:typeof input.updated==='string'?input.updated:''};
}
function headers(res:Response,privateArea=false){
  res.set({'Cache-Control':'private, no-store, max-age=0','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()'});
  if(privateArea)res.set('X-Robots-Tag','noindex, nofollow, noarchive, nosnippet');
}
function protect(res:Response,nonce=''){
  // All scripts, workers and model assets are served by this origin. No external inference.
  res.set('Content-Security-Policy',"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; script-src 'self'"+(nonce?" 'nonce-"+nonce+"'":"")+"; worker-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; font-src 'self'");
}
const verifyCode=(pass:string,salt:string)=>new Promise<string>((resolve,reject)=>scrypt(pass,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024},(err,buf)=>err?reject(err):resolve(buf.toString('hex'))));

export function installOpleai(app:Express, options:{config?:string,root?:string,folder?:string,localTesting?:boolean}={}) {
  const root=options.root??resolve('studio');
  const folder=options.folder??join(process.env.RAILWAY_VOLUME_MOUNT_PATH||resolve('.paksap-data'),'opleai');
  const file=join(folder,'policy.json');
  const local=!!options.localTesting;
  const cookieName=local?'studio_session':'__Host-op-session';
  const trustName=local?'studio_device':'__Host-op-device';
  const tokenOptions={sameSite:'strict' as const,secure:!local,httpOnly:true,path:'/'};
  let cfg:Config|undefined,all:Shelf[]=[],current={...defaults};
  try {
    const parsed=JSON.parse(options.config??process.env.OPLEAI_CONFIG??'{}');
    if(['route','pepper','proof','salt','verifier','data'].every(k=>typeof parsed[k]==='string'&&/^[a-f0-9]{64}$/.test(parsed[k]))){
      cfg=parsed;
      all=JSON.parse(readFileSync(join(root,'catalog.json'),'utf8'));
      if(!all.length||all.some(x=>!/^s\d{3}\.bin$/.test(x.file)||!/^p\d{3}$/.test(x.id)))throw Error();
      mkdirSync(folder,{recursive:true,mode:0o700});
      if(existsSync(file))current=policy(JSON.parse(readFileSync(file,'utf8')));
    }
  }catch{
    current={...defaults,enabled:false,generation:false,notice:'The service is temporarily unavailable.'};
  }
  const byId=new Map(all.map(row=>[row.id,row]));
  const publicList=all.filter(r=>r.scope==='starter'||r.scope==='verified');
  const publicIds=new Set(publicList.map(r=>r.id));
  const descriptor=(rows:Shelf[])=>rows.map(({id,scope,lang,n,terms})=>({id,scope,lang,n,terms}));
  const saved=new Map<string,Promise<Buffer>>();
  const auth=new Map<string,{csrf:string,until:number}>();
  const attempts=new Map<string,number[]>();
  const sessions=()=>{const now=Date.now();for(const [k,s] of auth)if(s.until<=now)auth.delete(k);};
  function rateLimited(key:string,max:number){
    const after=Date.now()-600000;
    if(attempts.size>2000)for(const [id,list] of attempts)if(list.at(-1)!<after)attempts.delete(id);
    if(!attempts.has(key)&&attempts.size>2048)return true;
    const hits=(attempts.get(key)||[]).filter(t=>t>=after);
    if(hits.length>=max)return true;
    hits.push(Date.now());attempts.set(key,hits);return false;
  }
  function cookies(req:Request,name:string){
    const pair=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='));
    return pair?.slice(name.length+1)||'';
  }
  function approvedDevice(req:Request){
    const [time,token]=cookies(req,trustName).split('.');
    return cfg&&/^\d{13}$/.test(time)&&Number(time)>Date.now()&&same(token,mac(cfg.pepper,'remember:'+time+':'+cfg.proof+cfg.verifier));
  }
  function consolePage(res:Response,name:'login'|'panel',vars:any){
    const nonce=fresh();
    protect(res,nonce);
    const page=readFileSync(join(root,'console',name+'.html'),'utf8');
    const script=readFileSync(join(root,'console',name+'.mjs'),'utf8');
    res.type('html').send(page.replace('@@NONCE@@',nonce).replace('@@BOOT@@',()=>JSON.stringify(vars).replace(/</g,'\\u003c')).replace('@@SOURCE@@',()=>script));
  }
  function canGenerate(req:Request){
    const session=auth.get(hash(cookies(req,cookieName)));
    return !!cfg&&((current.enabled&&current.generation)||(session&&session.until>Date.now()));
  }
  async function decrypt(shelf:Shelf){
    const fd=await open(join(root,'shelves',shelf.file),'r');
    const bytes=Buffer.alloc(shelf.length);
    try{
      let done=0;
      while(done<bytes.length){
        const {bytesRead}=await fd.read(bytes,done,bytes.length-done,shelf.offset+done);
        if(!bytesRead)throw Error('Incomplete data');
        done+=bytesRead;
      }
    }finally{await fd.close();}
    const decipher=createDecipheriv('aes-256-gcm',Buffer.from(cfg!.data,'hex'),bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(shelf.id));decipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]);
  }
  // Train the original model from the authorized, baseline-screened Core corpus.
  // This work is one-time per process and is never driven by or given user prompts.
  // Yield between small batches so other PAKSAP features remain responsive.
  let atlasModel:(ReturnType<ReturnType<typeof makeTrainer>['finish']>&{sequence:ReturnType<ReturnType<typeof makeSequenceTrainer>['finish']>})|undefined;
  let atlasStatus=cfg?'preparing':'unavailable';
  async function trainAtlas(){
    try{
      if(!cfg||!publicList.length){atlasStatus='unavailable';return;}
      const trainer=makeTrainer(),sequence=makeSequenceTrainer();
      for(const shelf of publicList){
        const rows=JSON.parse(brotliDecompressSync(await decrypt(shelf)).toString('utf8'));
        for(let i=0;i<rows.length;i++){
          if(i%64===0)await yieldTurn();
          const row=rows[i];
          if(row[9]==='Core'&&!inspect(row[6],row[1],defaults)&&!inspect(row[7],row[1],defaults,true)){trainer.observe(row);sequence.observe(row);}
        }
      }
      const trained={...trainer.finish(),sequence:sequence.finish()};
      if(!validModel(trained)||!validSequence(trained.sequence))throw Error('No eligible training records');
      atlasModel=trained;atlasStatus='ready';
      console.info('OPLEAI Atlas model ready',JSON.stringify({ranking:trained.training,sequence:trained.sequence.training}));
    }catch{
      atlasStatus='unavailable';
      console.warn('OPLEAI Atlas training unavailable');
    }
  }
  if(cfg)void trainAtlas();
  async function screened(shelf:Shelf,rules:RuleSet){
    const rows=JSON.parse(brotliDecompressSync(await decrypt(shelf)).toString('utf8'));
    const good=[];
    // Keep calls and messaging responsive during the first request after a policy edit.
    for(let i=0;i<rows.length;i++){
      if(i%48===0){await yieldTurn();if(current!==rules)throw Error('Policy changed');}
      const r=rows[i];
      if(r[9]==='Core'&&!inspect(r[6],r[1],rules)&&!inspect(r[7],r[1],rules,true)){
        // Omit original debugging input and conversation history.
        good.push(r.slice(0,12));
      }
    }
    return compress(JSON.stringify(good),{params:{[constants.BROTLI_PARAM_QUALITY]:3}});
  }
  async function part(res:Response,id:string,owner=false){
    const shelf=byId.get(id);
    if(!shelf||!cfg||(!owner&&!publicIds.has(id)))return res.sendStatus(404);
    const rules=current;
    if(!owner&&(!rules.enabled||rules.blockedLanguages.includes(shelf.lang)))return res.sendStatus(403);
    let data:Buffer;
    if(owner)data=await decrypt(shelf);
    else{
      const pending=saved.get(id)??screened(shelf,rules);
      saved.set(id,pending);
      try{data=await pending;}
      catch(e){if(saved.get(id)===pending)saved.delete(id);throw e;}
      if(rules!==current)return res.sendStatus(409);
    }
    res.type('application/json').set('Vary','Accept-Encoding');
    if(res.req.acceptsEncodings('br'))return res.set('Content-Encoding','br').send(data);
    return res.send(brotliDecompressSync(data));
  }
  const publicAvailable=()=>!!cfg&&all.length>0&&current.enabled;
  app.get(['/opleai','/opleai/'],(req,res)=>{
    headers(res);protect(res);
    if(req.path!=='/opleai')return res.redirect(308,'/opleai');
    res.sendFile(join(root,'client','index.html'));
  });
  app.get('/opleai/assets/:name',(req,res)=>{
    const name=req.params.name;
    if(!['style.css','ui.mjs','guard.mjs','search.mjs','model.mjs','session.mjs','icon.svg','atlas-model.mjs','atlas-sequence.mjs','composer.mjs','portable-compiler.mjs','expression-compiler.mjs','atlas-weights.json','project-builder.mjs','schema-compiler.mjs','project-runtime.mjs','project-ui.mjs','project-zip.mjs'].includes(name))return res.sendStatus(404);
    headers(res);
    if(['model.mjs','atlas-weights.json','atlas-model.mjs','atlas-sequence.mjs','composer.mjs','portable-compiler.mjs','expression-compiler.mjs','project-builder.mjs','schema-compiler.mjs','project-runtime.mjs','project-ui.mjs'].includes(name)&&!canGenerate(req))return res.sendStatus(503);
    if(name==='atlas-weights.json'){
      if(!atlasModel)return res.sendStatus(503);
      return res.json(atlasModel);
    }
    if(name==='model.mjs')res.set('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'");
    if(name.endsWith('.mjs'))res.type('application/javascript');
    res.sendFile(join(root,'client',name));
  });
  app.get('/opleai/notices/:name',(req,res)=>{
    if(!['sources.txt','NextCoder-MIT.txt','OpenCodeInstruct-CC-BY-4.0.txt','Gretel-Apache-2.0.txt'].includes(req.params.name))return res.sendStatus(404);
    res.type('text/plain').sendFile(join(root,'notices',req.params.name));
  });
  app.get('/api/opleai/state',(_req,res)=>{
    headers(res);
    res.json({...current,enabled:publicAvailable(),generation:publicAvailable()&&current.generation,model:{version:"atlas-2",status:atlasStatus,training:atlasModel?.training,sequenceTraining:atlasModel?.sequence.training}});
  });
  app.get('/api/opleai/library/:id',(req,res)=>{
    headers(res);
    if(!publicAvailable())return res.sendStatus(503);
    if(String(current.revision)!==req.query.revision)return res.sendStatus(409);
    if(req.params.id==='catalog')return res.json(descriptor(publicList.filter(b=>!current.blockedLanguages.includes(b.lang))));
    void part(res,req.params.id).catch(()=>{if(!res.headersSent)res.sendStatus(503);});
  });
  const parse=express.json({limit:'16kb',strict:true});
  // The private endpoint is matched by a deployment-specific verifier. No literal route or public discovery link.
  app.use((req,res,next)=>{
    if(!cfg||!/^\/[A-Za-z0-9_-]{2,64}$/.test(req.path)||!same(mac(cfg.pepper,req.path),cfg.route))return next();
    headers(res,true);
    res.set('Cross-Origin-Opener-Policy','same-origin');
    if(!local&&(!req.secure||req.hostname.toLowerCase()!=='paksap.com'))return res.sendStatus(404);
    if(req.originalUrl!==req.path)return res.sendStatus(404);
    sessions();
    const sid=hash(cookies(req,cookieName));
    const session=auth.get(sid);
    if(req.method==='GET'){
      if(session)consolePage(res,'panel',{csrf:session.csrf});
      else consolePage(res,'login',{trusted:!!approvedDevice(req)});
      return;
    }
    if(req.method!=='POST'||req.headers.origin!==(local?'http://'+req.get('host'):'https://paksap.com')||req.get('X-Workspace')!=='1'||!req.is('application/json'))return res.sendStatus(403);
    parse(req,res,(error)=>{
      if(error||!req.body||Array.isArray(req.body))return res.sendStatus(400);
      void command().catch(()=>{if(!res.headersSent)res.status(503).json({error:'Request failed. No further changes applied.'});});
    });
    async function command(){
      const b=req.body;
      if(!cfg)return res.sendStatus(404);
      if(b.op==='unlock'){
        const ip=req.ip||req.socket.remoteAddress||'unknown';
        if(rateLimited(ip,7)||rateLimited('*',32))return res.status(429).json({error:'Too many attempts. Try again in ten minutes.'});
        const code=typeof b.code==='string'&&b.code.length<=128?b.code:'';
        const validKey=approvedDevice(req)||same(hash(typeof b.key==='string'?b.key.trim():''),cfg.proof);
        if(!validKey||!same(await verifyCode(code,cfg.salt),cfg.verifier))return res.status(401).json({error:'Access denied. Check your code and key.'});
        const token=fresh(),lifetime=30*60*1000;
        auth.delete(sid);auth.set(hash(token),{csrf:fresh(),until:Date.now()+lifetime});
        res.cookie(cookieName,token,{...tokenOptions,maxAge:lifetime});
        if(b.remember===true){
          const ttl=7*86400000,time=String(Date.now()+ttl);
          res.cookie(trustName,time+'.'+mac(cfg.pepper,'remember:'+time+':'+cfg.proof+cfg.verifier),{...tokenOptions,maxAge:ttl});
        }
        return res.json({ok:true});
      }
      if(!session||typeof b.csrf!=='string'||!same(b.csrf,session.csrf))return res.status(403).json({error:'Sign in again.'});
      if(b.op==='logout'){
        auth.delete(sid);res.clearCookie(cookieName,tokenOptions);res.clearCookie(trustName,tokenOptions);
        return res.json({ok:true});
      }
      if(b.op==='read')return res.json({policy:current,until:session.until});
      if(b.op==='catalog')return res.json(descriptor(all));
      if(b.op==='part')return part(res,b.id,true);
      if(b.op!=='save'&&b.op!=='stop')return res.sendStatus(400);
      if(b.op!=='stop'&&b.policy?.revision!==current.revision)return res.status(409).json({error:'Another session updated this policy. Reload and try again.'});
      let change:RuleSet;
      try{change=policy(b.op==='stop'?{...current,enabled:false}:b.policy);}
      catch{return res.status(400).json({error:'Check the rule lengths, languages and policy options.'});}
      change.revision=current.revision+1;
      change.updated=new Date().toISOString();
      const tmp=file+'.'+fresh()+'.tmp';
      writeFileSync(tmp,JSON.stringify(change),{mode:0o600,flag:'wx',flush:true});
      renameSync(tmp,file);current=change;saved.clear();
      return res.json({policy:current,until:session.until});
    }
  });
}

