import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import express from 'express';
import {installSiteDownloads} from '../src/server/siteDownloads';
import {availableDesktopUpdate,availableNativeUpdate,nativePackageName,desktopReleaseCode,retainAvailableUpdate,OFFICIAL_ORIGIN} from '../src/services/appUpdates';

test('desktop release metadata is platform scoped, newer, and sticky across an outage',()=>{
  const release={packageName:'com.paksap.desktop',versionCode:163,sha256:'a'.repeat(64)};
  assert.equal(OFFICIAL_ORIGIN,'https://paksap.com');
  assert.equal(desktopReleaseCode('Mozilla PAKSAPDesktop/1'),1);
  assert.equal(desktopReleaseCode('Mozilla PAKSAPDesktop/163'),163);
  assert.equal(desktopReleaseCode('Mozilla'),null);
  assert.equal(availableDesktopUpdate(1,release),163);
  assert.equal(availableDesktopUpdate(163,release),null);
  assert.equal(availableDesktopUpdate(1,{...release,packageName:'com.paksap.messenger'}),null);
  assert.equal(availableDesktopUpdate(1,{...release,sha256:'bad'}),null);
  assert.equal(retainAvailableUpdate(163,null,1),163);
  assert.equal(retainAvailableUpdate(163,162,1),163);
  assert.equal(retainAvailableUpdate(163,164,1),164);
  assert.equal(retainAvailableUpdate(163,null,163),null);
  const legacy={packageName:'com.paksap.app',versionCode:100163,sha256:'a'.repeat(64)};
  assert.equal(nativePackageName('Mozilla PAKSAPNative/1 PAKSAPNativePackage/com.paksap.app'),'com.paksap.app');
  assert.equal(availableNativeUpdate(1,legacy,'com.paksap.app'),100163);
  assert.equal(availableNativeUpdate(1,legacy),null);
});

test('official release API advertises only verified available platform packages',async()=>{
  const volume=mkdtempSync(join(tmpdir(),'paksap-download-'));
  const dir=join(volume,'website-downloads');mkdirSync(dir);
  const bytes=Buffer.from('verified package fixture'),sha256=createHash('sha256').update(bytes).digest('hex');
  for(const name of ['paksap-android.apk','paksap-android-preview.apk','paksap-windows.zip']){
    writeFileSync(join(dir,name),bytes);
    writeFileSync(join(dir,name+'.sha256'),sha256+'  '+name+'\n');
  }
  const metadata=join(dir,'paksap-windows.zip.version.json');
  writeFileSync(metadata,JSON.stringify({versionCode:163,sha256,size:bytes.length}));
  const app=express();installSiteDownloads(app,volume);
  const server=app.listen(0,'127.0.0.1');
  try{
    await new Promise<void>(resolve=>server.once('listening',resolve));
    const port=(server.address() as {port:number}).port;
    const get=(platform:string)=>fetch('http://127.0.0.1:'+port+'/api/downloads/'+platform+'-release');
    const windows=await get('windows');
    assert.equal(windows.status,200);assert.equal(windows.headers.get('cache-control'),'no-store');
    assert.deepEqual(await windows.json(),{packageName:'com.paksap.desktop',versionCode:163,sha256});
    assert.equal((await get('android')).status,404);
    writeFileSync(join(dir,'paksap-android.apk.version.json'),JSON.stringify({versionCode:100163,sha256,size:bytes.length}));
    assert.deepEqual(await (await get('android')).json(),{packageName:'com.paksap.messenger',versionCode:100163,sha256});
    writeFileSync(join(dir,'paksap-android.apk.version.json'),JSON.stringify({versionCode:100164,sha256,size:bytes.length,packageName:'com.paksap.app'}));
    assert.deepEqual(await (await get('android')).json(),{packageName:'com.paksap.app',versionCode:100164,sha256});
    writeFileSync(metadata,JSON.stringify({versionCode:164,sha256:'b'.repeat(64),size:bytes.length}));
    assert.equal((await get('windows')).status,404);
  }finally{server.close();server.closeAllConnections();rmSync(volume,{recursive:true,force:true});}
});

test('new native builds and release publishing use the official domain',()=>{
  const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
  assert.match(read('android/app/src/main/java/com/paksap/app/MainActivity.java'),/HOST = "paksap\.com"/);
  assert.match(read('windows/Paksap.Desktop/MainWindow.xaml.cs'),/OfficialOrigin = "https:\/\/paksap\.com"/);
  assert.match(read('.github/workflows/ci.yml'),/endpoint="https:\/\/paksap\.com\/api\/downloads\/publish"/);
  assert.doesNotMatch(read('.github/workflows/ci.yml'),/railway\.app/);
});
