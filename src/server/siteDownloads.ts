import type {Express,Request} from 'express';
import {createHash,createPublicKey,verify,randomUUID} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,rename,rm,stat,readFile,writeFile} from 'node:fs/promises';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';

const names=['paksap-android.apk','paksap-android-preview.apk','paksap-windows.zip','paksap-setup.exe','paksap-mobile.apk'] as const;
const validName=(s:string)=>names.includes(s as typeof names[number]);
const maxBytes=160*1024*1024;
const audience='paksap-production-download-publisher';
const issuer='https://token.actions.githubusercontent.com';
const repo='ha547/paksap';
const repoId='1505353460';
const packages={
  'paksap-windows.zip':'com.paksap.desktop',
  'paksap-setup.exe':'com.paksap.desktop',
  'paksap-android.apk':'com.paksap.messenger',
  'paksap-mobile.apk':'com.paksap.mobile',
} as const;
type FileName=keyof typeof packages;
type Key={kid:string;kty:string;n:string;e:string;alg?:string};
let keys:Key[]=[];let keyExpiry=0;
export async function authorizePublisher(token:string,now=Date.now(),request=fetch){
  try{
    if(token.length>16000)return false;
    const parts=token.split('.');if(parts.length!==3||parts.some(p=>! /^[A-Za-z0-9_-]+$/.test(p)))return false;
    const h=JSON.parse(Buffer.from(parts[0],'base64url').toString()),p=JSON.parse(Buffer.from(parts[1],'base64url').toString());
    if(h.alg!=='RS256'||typeof h.kid!=='string'||p.iss!==issuer||p.aud!==audience||p.repository!==repo||String(p.repository_id)!==repoId||p.ref!=='refs/heads/main'||p.workflow_ref!==repo+'/.github/workflows/ci.yml@refs/heads/main'||!['push','workflow_dispatch'].includes(p.event_name)||!Number.isFinite(p.exp)||!Number.isFinite(p.nbf)||p.exp*1000<=now||p.nbf*1000>now+30000)return false;
    if(now>=keyExpiry||!keys.some(k=>k.kid===h.kid)){
      const reply=await request(issuer+'/.well-known/jwks',{signal:AbortSignal.timeout(5000)});
      if(!reply.ok)return false;
      const data=await reply.json();keys=Array.isArray(data.keys)?data.keys:[];keyExpiry=now+3600000;
    }
    const jwk=keys.find(k=>k.kid===h.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256'));if(!jwk)return false;
    return verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),createPublicKey({key:{kty:'RSA',n:jwk.n,e:jwk.e},format:'jwk'}),Buffer.from(parts[2],'base64url'));
  }catch{return false;}
}
async function storeVerified(dir:string,name:string,source:Readable,expected:string,length:number){
  if(!validName(name)||! /^[a-f0-9]{64}$/.test(expected)||!Number.isSafeInteger(length)||length<=0||length>maxBytes)throw Error('Invalid package properties.');
  await mkdir(dir,{recursive:true,mode:0o700});
  const file=path.join(dir,name),temp=path.join(dir,'.'+randomUUID()+'.part');
  let size=0;const hash=createHash('sha256');
  try{
    await pipeline(source,new Transform({transform(chunk,_enc,callback){size+=chunk.length;if(size>length||size>maxBytes)return callback(Error('Package too large.'));hash.update(chunk);callback(null,chunk);}}),createWriteStream(temp,{flags:'wx',mode:0o600}));
    if(size!==length||hash.digest('hex')!==expected)throw Error('Package verification failed.');
    await rename(temp,file);
    await writeFile(file+'.sha256',expected+'  '+name+'\n',{mode:0o600});
  }finally{await rm(temp,{force:true}).catch(()=>{});}
}

/** App Store distribution is enabled only after the owner has released the
 * signed iOS build. No unsigned archive or simulator file is installable. */
export function iosStoreRelease(url=process.env.PAKSAP_IOS_APP_STORE_URL,build=process.env.PAKSAP_IOS_RELEASE_BUILD){
  const versionCode=Number(build);
  if(!url||!Number.isSafeInteger(versionCode)||versionCode<1||versionCode>2100000000)return null;
  try{
    const value=new URL(url);
    if(value.origin!=='https://apps.apple.com'||value.username||value.password||value.hash||value.search||!/^\/(?:[a-z]{2}\/)?app\/(?:[a-zA-Z0-9-]+\/)?id[0-9]+$/.test(value.pathname))return null;
    return {packageName:'com.paksap.app',versionCode,storeUrl:value.href};
  }catch{return null;}
}
// One frozen, independently installable preview. Never treat its disposable
// signer as the production update signer or overwrite an installed app.
const androidPreviewSha='6dce82e6308e0e81c9f2aa19b1a4888755cdb0c9824f6990950824f2b174319e';
export function installIndependentAndroidPreview(app:Express,root=path.resolve(process.cwd(),'mobile-releases')){
  const file=path.join(root,'PAKSAP-Android-Preview.apk');
  let verified:{key:string;valid:Promise<boolean>}|undefined;
  app.get('/downloads/android-independent-preview',async(_req,res)=>{
    try{
      const info=await stat(file);
      if(!info.isFile()||info.size!==5073368)throw Error('Preview unavailable');
      const key=[info.ino,info.mtimeMs,info.ctimeMs,info.size].join('/');
      if(verified?.key!==key)verified={key,valid:(async()=>{
        const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);
        return hash.digest('hex')===androidPreviewSha;
      })().catch(()=>false)};
      if(!await verified.valid)throw Error('Preview integrity check failed');
      res.setHeader('Cache-Control','public, max-age=300');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.type('application/vnd.android.package-archive');
      res.download(file,'PAKSAP-Android-Preview.apk',error=>{if(error&&!res.headersSent)res.sendStatus(404);});
    }catch{if(!res.headersSent)res.status(404).send('The independent Android preview is unavailable.');}
  });
}
export function installSiteDownloads(app:Express,volume=process.env.RAILWAY_VOLUME_MOUNT_PATH){
  installIndependentAndroidPreview(app);
  app.get('/api/downloads/ios-release',(_req,res)=>{
    res.set('Cache-Control','no-store');
    const ios=iosStoreRelease();
    return ios?res.json(ios):res.status(404).json({available:false});
  });
  if(!volume){
    app.get('/api/downloads/catalog',(_req,res)=>res.json({android:null,windows:null,ios:iosStoreRelease()}));
    return;
  }
  const dir=path.resolve(volume,'website-downloads');
  const inFlight=new Set<string>();
  // Legacy packages are preserved for recovery. Never download or publish a
  // substitute if they are absent. Cache one integrity check per file identity.
  const verified=new Map<string,{key:string,ok:Promise<boolean>}>();
  async function release(name:FileName){
    if(inFlight.has(name))return null;
    const full=path.join(dir,name);
    try{
      const [json,line,info]=await Promise.all([readFile(full+'.version.json','utf8'),readFile(full+'.sha256','utf8'),stat(full)]);
      const metadata=JSON.parse(json),digest=line.split(' ')[0],versionCode=metadata.versionCode;
      const packageName=metadata.packageName??packages[name];
      if(packageName!==packages[name]&&!(name==='paksap-android.apk'&&packageName==='com.paksap.app'))return null;
      if(!info.isFile()||info.size<=0||info.size>maxBytes||metadata.size!==info.size||metadata.sha256!==digest||
        !/^[a-f0-9]{64}$/.test(digest)||!Number.isSafeInteger(versionCode)||versionCode<1||versionCode>2100000000)return null;
      const key=[info.ino,info.ctimeMs,info.mtimeMs,info.size,digest].join('/');
      let entry=verified.get(name);
      if(entry?.key!==key){
        const ok=(async()=>{
          const hash=createHash('sha256');
          for await(const chunk of createReadStream(full))hash.update(chunk);
          return hash.digest('hex')===digest;
        })().catch(()=>false);
        entry={key,ok};verified.set(name,entry);
      }
      if(!await entry.ok||inFlight.has(name))return null;
      const mirror=metadata.mirror===true&&versionCode>=100000;
      return {file:name,packageName,versionCode,sha256:digest,size:info.size,mirror};
    }catch{return null;}
  }
  app.get('/api/downloads/catalog',async(_req,res)=>{
    const [mobile,setup]=await Promise.all([release('paksap-mobile.apk'),release('paksap-setup.exe')]);
    const windows=setup??await release('paksap-windows.zip');
    res.set('Cache-Control','public, max-age=60').json({android:mobile,windows,ios:iosStoreRelease()});
  });
  app.get('/downloads/files/:file',async(req,res)=>{
    const file=req.params.file;
    if(file==='SHA256SUMS.txt'){
      const lines=await Promise.all(names.map(async n=>readFile(path.join(dir,n+'.sha256'),'utf8').catch(()=>'')));
      res.type('text/plain').attachment(file).send(lines.join(''));return;
    }
    if(!validName(file)){res.sendStatus(404);return;}
    if(file==='paksap-mobile.apk'||file==='paksap-setup.exe'||req.query.build!==undefined){
      if(file==='paksap-android-preview.apk'){res.sendStatus(404);return;}
      const current=await release(file as FileName);
      if(!current||req.query.build!==undefined&&req.query.build!==String(current.versionCode)){res.status(404).send('Refresh the installation page to get the current release.');return;}
      // GitHub serves the package bytes. The verified local copy is a fallback.
      if(current.mirror&&req.query.local!=='1'){
        res.redirect(302,'https://github.com/'+repo+'/releases/download/install-'+current.versionCode+'/'+file);
        return;
      }
    }
    const full=path.join(dir,file);
    try{const info=await stat(full);if(!info.isFile())throw Error();}catch{res.status(503).type('text/plain').send('This installation package is being prepared. Please try again shortly, or install the web app.');return;}
    res.setHeader('Cache-Control','public, max-age=60');
    res.download(full,file,error=>{if(error&&!res.headersSent)res.sendStatus(404);});
  });
  app.get('/api/downloads/availability',async(_req,res)=>{
    const available=await Promise.all(names.map(async n=>{try{const info=await stat(path.join(dir,n));return [n,info.isFile()&&info.size>0] as const;}catch{return [n,false] as const;}}));
    res.json(Object.fromEntries(available));
  });
  // Advertise only a permanent, CI-verified release, never the disposable
  // preview or a legacy download of unknown version. No tracking or auth.
  const releaseNames={'android-release':'paksap-android.apk','mobile-release':'paksap-mobile.apk','windows-release':'paksap-windows.zip'} as const;
  app.get('/api/downloads/:platform(android-release|mobile-release|windows-release)',async(req,res)=>{
    res.set('Cache-Control','no-store');
    const current=await release(releaseNames[req.params.platform as keyof typeof releaseNames]);
    if(!current){res.status(404).json({available:false});return;}
    const {packageName,versionCode,sha256}=current;
    res.json({packageName,versionCode,sha256});
  });
  app.put('/api/downloads/publish/:file',async(req:Request,res)=>{
    const file=req.params.file,token=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]||'';
    if(!validName(file)){res.sendStatus(404);return;}
    if(!await authorizePublisher(token)){res.sendStatus(403);return;}
    if(inFlight.has(file)){res.sendStatus(409);return;}
    const sha=req.header('x-package-sha256')||'',length=Number(req.header('content-length'));
    const versionHeader=req.header('x-package-version-code');
    const version=Number(versionHeader);
    const packageName=req.header('x-package-name');
    if(file==='paksap-android-preview.apk'){res.sendStatus(404);return;}
    if(file==='paksap-mobile.apk'?packageName!=='com.paksap.mobile':
       file==='paksap-android.apk'?!['com.paksap.app','com.paksap.messenger'].includes(packageName??''):packageName!==undefined){res.sendStatus(400);return;}
    if(!Number.isSafeInteger(version)||version<=0||version>2100000000){res.sendStatus(400);return;}
    const metaFile=path.join(dir,file+'.version.json');
    inFlight.add(file);
    try{
      const old=await readFile(metaFile,'utf8').then(JSON.parse).catch(()=>null);
      // Do not permit older releases or unknown-version uploads to overwrite
      // an advertised stable update. Idempotent retry of the same SHA is OK.
      if(old&&((old.packageName&&old.packageName!==packageName)||!versionHeader||version<old.versionCode||(version===old.versionCode&&sha!==old.sha256))){res.sendStatus(409);return;}
      await storeVerified(dir,file,req,sha,length);
      {
        const temporary=metaFile+'.'+randomUUID();
        try{await writeFile(temporary,JSON.stringify({versionCode:version,sha256:sha,size:length,mirror:req.header('x-release-mirror')==='github',...(packageName?{packageName}:{})}),{mode:0o600});await rename(temporary,metaFile);}
        finally{await rm(temporary,{force:true}).catch(()=>{});}
      }
      res.status(200).json({stored:file,sha256:sha});
    }
    catch{if(!res.headersSent)res.status(400).json({error:'Package validation failed.'});}
    finally{inFlight.delete(file);}
  });
}
