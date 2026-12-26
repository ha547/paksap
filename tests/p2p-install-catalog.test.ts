import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync,readFileSync} from 'node:fs';
import {once} from 'node:events';
import {runInNewContext} from 'node:vm';
import express from 'express';
import {installSiteDownloads} from '../src/server/siteDownloads';
import {availableNativeUpdate,nativePackageName,usesBundledShellOnly,OFFICIAL_ORIGIN} from '../src/services/appUpdates';

const contents=Buffer.from('test package bytes'),sha256=createHash('sha256').update(contents).digest('hex');
const mobile={file:'paksap-mobile.apk',packageName:'com.paksap.mobile',sha256,size:contents.length,versionCode:100125,mirror:true};
const desktop={...mobile,file:'paksap-setup.exe',packageName:'com.paksap.desktop'};

test('mobile and legacy editions cannot cross-update, and only the new edition can sync official web assets',()=>{
  const ua='Android PAKSAPAndroid/5 PAKSAPNative/100124 PAKSAPNativePackage/com.paksap.mobile';
  assert.equal(usesBundledShellOnly(ua,OFFICIAL_ORIGIN),false);
  assert.equal(usesBundledShellOnly(ua,'https://other.invalid'),true);
  assert.equal(usesBundledShellOnly(ua.replace('.mobile','.app'),OFFICIAL_ORIGIN),true);
  assert.equal(usesBundledShellOnly('Android PAKSAPAndroid/5',OFFICIAL_ORIGIN),true);
  assert.equal(availableNativeUpdate(100124,mobile,nativePackageName(ua)),100125);
  assert.equal(availableNativeUpdate(100124,mobile),null);
  assert.equal(availableNativeUpdate(100125,mobile,nativePackageName(ua)),null);
});

test('website requires matching bytes, identity and version before linking public packages',async()=>{
  const volume=mkdtempSync(join(tmpdir(),'ps-catalog-')), dir=join(volume,'website-downloads');
  mkdirSync(dir);
  const put=(meta:typeof mobile)=>{
    const full=join(dir,meta.file);
    writeFileSync(full,contents);
    writeFileSync(full+'.sha256',sha256+'  '+meta.file+'\n');
    writeFileSync(full+'.version.json',JSON.stringify(meta));
  };
  const app=express();installSiteDownloads(app,volume);
  const server=app.listen(0,'127.0.0.1');
  try{
    await once(server,'listening');
    const host='http://127.0.0.1:'+(server.address() as {port:number}).port;
    const catalog=async()=>await (await fetch(host+'/api/downloads/catalog')).json();
    put({...mobile,packageName:'com.paksap.messenger.preview'});
    assert.deepEqual(await catalog(),{android:null,windows:null,ios:null});
    put(mobile);put(desktop);
    assert.deepEqual(await catalog(),{android:mobile,windows:desktop,ios:null});
    const link=host+'/downloads/files/paksap-mobile.apk?build=100125';
    const redirect=await fetch(link,{redirect:'manual'});
    assert.equal(redirect.headers.get('location'),'https://github.com/ha547/paksap/releases/download/install-100125/paksap-mobile.apk');
    assert.equal((await fetch(link+'0',{redirect:'manual'})).status,404);
    assert.equal(await (await fetch(link+'&local=1')).text(),contents.toString());
    writeFileSync(join(dir,mobile.file),Buffer.alloc(contents.length,1));
    assert.equal((await catalog()).android,null);
    assert.equal((await fetch(link,{redirect:'manual'})).status,404);
    assert.equal((await fetch(host+'/api/downloads/publish/paksap-setup.exe',{method:'PUT',body:'fake'})).status,403);
  }finally{server.close();server.closeAllConnections();rmSync(volume,{recursive:true,force:true});}
});

test('download center matches the device and rejects untrusted catalog entries',async()=>{
  const script=readFileSync(new URL('../public/install-app.js',import.meta.url),'utf8');
  for(const [userAgent,maxTouchPoints,expected] of [
    ['Android',5,'paksap-mobile.apk'],['Windows NT 10.0',0,'paksap-setup.exe'],
    ['Macintosh Safari',0,'Dock'],['Macintosh Safari',5,'Home Screen'],['iPhone',5,'Home Screen'],
    ['CrOS',0,'web app'],['Linux',0,'web app']
  ] as const){
    class Node{
      href='';hidden=true;textContent='';classList={toggle(){}};
      append(){}setAttribute(){}removeAttribute(){this.href='';}
    }
    const nodes=new Map<string,Node>(),get=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Node());return nodes.get(id)!;};
    let online=async()=>{};
    const handlers:Record<string,(event:any)=>void>={};
    const window={matchMedia:()=>({matches:false}),addEventListener:(event:string,cb:typeof online)=>{if(event==='online')online=cb;}};
    const document={getElementById:get,createElement:()=>new Node(),createTextNode:()=>new Node(),documentElement:{dataset:{},toggleAttribute(){}},addEventListener:(name:string,cb:(e:any)=>void)=>{handlers[name]=cb;}};
    let valid=true;
    const fetch=async()=>({ok:true,json:async()=>valid?{android:mobile,windows:desktop}:{android:{...mobile,file:'https://other.invalid/a.apk'},windows:{...desktop,sha256:'x'}}});
    runInNewContext(script,{window,document,fetch,AbortSignal,navigator:{userAgent,maxTouchPoints},localStorage:{getItem:()=>null},location:{protocol:'https:'}});
    await online();
    assert.equal(get('install-web-app').hidden,false,'Browser install must remain available on every platform');
    const primary=get('native-install');
    if(expected.includes('.')){assert.equal(primary.href,'/downloads/files/'+expected+'?build=100125');assert.equal(primary.hidden,false);}
    else{assert.equal(primary.hidden,true);assert.ok(get('install-web-app').textContent.includes(expected));}
    valid=false;await online();
    for(const id of ['native-install','download-windows','download-android']){
      assert.equal(get(id).hidden,true);assert.equal(get(id).href,'');
    }
  }
});

test('download center provides mobile home-screen installation and accurately describes future stores',()=>{
  const page=readFileSync(new URL('../public/downloads.html',import.meta.url),'utf8');
  assert.match(page,/Install web app on Android/);
  assert.match(page,/Install web app on iPhone or iPad/);
  assert.match(page,/Google Play Store version — coming later/);
  assert.match(page,/App Store version — coming later/);
  assert.match(page,/href="\/downloads\/android-independent-preview"/);
});
