import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {releaseReloadReady,nativeReleaseCode,availableNativeUpdate} from '../src/services/appUpdates.ts';
import {signalingStalled,authenticatedSocket} from '../src/services/signalingRecovery.ts';
const read=(name:string)=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('new web release waits for connectivity, foreground, idle time and safe workspace',()=>{
  assert.equal(releaseReloadReady(false,true,6000,true),false);
  assert.equal(releaseReloadReady(true,false,6000,true),false);
  assert.equal(releaseReloadReady(true,true,4999,true),false);
  assert.equal(releaseReloadReady(true,true,6000,false),false);
  assert.equal(releaseReloadReady(true,true,5000,true),true);
  const update=read('src/services/appUpdates.ts'),main=read('src/main.tsx'),app=read('src/App.tsx');
  assert.match(update,/registration\.update\(\)/);
  assert.match(update,/controllerchange/);
  assert.match(update,/wakeEvents=\['online'/);
  assert.match(main,/installAutomaticWebUpdates\(registration\)/);
  assert.match(app,/!engine\.activeCall&&!groupCallActive/);
  assert.match(app,/Object\.values\(draftsRef\.current\)/);
  assert.match(app,/Object\.values\(preparingTexts\)/);
  assert.match(read('public/sw.js'),/Incomplete offline shell/);
});
test('signed stable Android update metadata must be newer, known and valid; previews are excluded',()=>{
  const r={packageName:'com.paksap.messenger',versionCode:100021,sha256:'a'.repeat(64)};
  assert.equal(nativeReleaseCode('Chrome PAKSAPAndroid/5 PAKSAPNative/100020'),100020);
  assert.equal(nativeReleaseCode('Chrome PAKSAPAndroid/5'),null);
  assert.equal(availableNativeUpdate(null,r),null);
  assert.equal(availableNativeUpdate(100021,r),null);
  assert.equal(availableNativeUpdate(100022,r),null);
  assert.equal(availableNativeUpdate(100020,{...r,packageName:'com.paksap.messenger.preview'}),null);
  assert.equal(availableNativeUpdate(100020,{...r,sha256:'invalid'}),null);
  assert.equal(availableNativeUpdate(100020,r),100021);
  assert.match(read('.github/workflows/ci.yml'),/X-Package-Version-Code: \$version/);
  assert.match(read('src/server/siteDownloads.ts'),/version<old.versionCode/);
  assert.match(read('android/app/src/main/java/com/paksap/app/MainActivity.java'),/openOfficialUpdate/);
});
test('stalled CONNECTING and unauthenticated OPEN sockets have independent deadlines',()=>{
  const base={now:0,readyState:0,createdAt:0,openedAt:null,lastSignalAt:0,authenticated:false,expectsAuthentication:true};
  assert.equal(signalingStalled({...base,now:14999}),false);
  assert.equal(signalingStalled({...base,now:15000}),true);
  assert.equal(signalingStalled({...base,readyState:1,openedAt:5000,now:24999,lastSignalAt:24999}),false);
  assert.equal(signalingStalled({...base,readyState:1,openedAt:5000,now:25000,lastSignalAt:25000}),true);
  assert.equal(signalingStalled({...base,readyState:1,openedAt:5000,now:60000,expectsAuthentication:false}),false);
  assert.equal(signalingStalled({...base,readyState:1,authenticated:true,lastSignalAt:10000,now:55000}),true);
  const current={readyState:1},stale={readyState:1};
  assert.equal(authenticatedSocket(current,stale),null);
  assert.equal(authenticatedSocket(current,current),current);
  current.readyState=2;
  assert.equal(authenticatedSocket(current,current),null);
});
test('outbox permits established peer paths without signaling and rereads only the current encrypted record',()=>{
  const hook=read('src/hooks/usePaksapEngine.ts'),history=read('src/services/localEncryptedHistory.ts');
  assert.match(hook,/\(!getSocket\(\)&&!transport\.isConnected\(peer\)\)/);
  assert.match(hook,/if \(getSocket\(\)&&!transport\.isConnected\(peer\)\)/);
  assert.match(hook,/const current = await readLocalMessage<PaksapLocalMessage>\(row.id,owner\)/);
  assert.match(history,/if\(!row\|\|row.ownerId!==ownerId\)return undefined/);
  assert.match(hook,/const releaseUpdate=holdAppUpdate\(\)/);
});
