import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {apiUrl,bundledIos,iosApiFetch,signalingUrl} from '../src/services/mobileTransport';
import {iosStoreRelease} from '../src/server/siteDownloads';
import {availableIosUpdate,iosReleaseCode,usesBundledShellOnly} from '../src/services/appUpdates';
import type {HttpOptions} from '@capacitor/core';

test('native iOS local UI only routes the explicit API and signaling protocol to the official domain',()=>{
  const local={protocol:'capacitor:',hostname:'localhost',host:'localhost'};
  assert.equal(bundledIos(local,'ios'),true);
  assert.equal(bundledIos(local,'web'),false);
  assert.equal(signalingUrl(local,'ios'),'wss://paksap.com/ws');
  assert.equal(signalingUrl({protocol:'http:',hostname:'localhost',host:'localhost:3000'},'web'),'ws://localhost:3000/ws');
  assert.equal(apiUrl('/api/account/session'),'https://paksap.com/api/account/session');
  for(const input of ['//evil.test/api/secret','https://paksap.com/api/account','/api/../secret','/api/../../evil','/api/secret#fragment','/api/\\evil'])assert.throws(()=>apiUrl(input));
});
test('native HTTPS bridge preserves bearer authorization and response status without forwarding browser cookies or redirects',async()=>{
  let captured:HttpOptions|undefined;
  const response=await iosApiFetch('/api/account/session',{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json',Cookie:'not forwarded',Origin:'https://other.test'},body:'{}'},async options=>{
    captured=options;return {status:401,url:options.url,headers:{'content-type':'application/json','set-cookie':'private'},data:{error:'expired'}};
  });
  assert.equal(captured?.url,'https://paksap.com/api/account/session');
  assert.equal(captured?.headers?.authorization,'Bearer test');
  assert.equal(captured?.headers?.cookie,undefined);
  assert.equal(captured?.headers?.origin,undefined);
  assert.equal(captured?.disableRedirects,true);
  assert.equal(captured?.data,'{}');
  assert.equal(response.status,401);
  assert.equal(response.headers.get('set-cookie'),null);
  assert.deepEqual(await response.json(),{error:'expired'});
  const abort=new AbortController();abort.abort();
  await assert.rejects(iosApiFetch('/api/account/session',{signal:abort.signal},async()=>{throw Error('must not run')}),{name:'AbortError'});
});
test('only a configured Apple App Store listing and newer build are offered for native iOS updates',()=>{
  const listing='https://apps.apple.com/us/app/paksap/id1234567890';
  const release=iosStoreRelease(listing,'100123');
  assert.deepEqual(release,{packageName:'com.paksap.app',versionCode:100123,storeUrl:listing});
  assert.equal(iosStoreRelease('https://apps.apple.com.evil.test/app/id1234','100123'),null);
  assert.equal(iosStoreRelease(listing,'0'),null);
  assert.equal(iosStoreRelease('https://testflight.apple.com/join/123','100123'),null);
  assert.equal(iosReleaseCode('PAKSAPiOS/2 PAKSAPiOSBuild/100121'),100121);
  assert.equal(availableIosUpdate(100121,release),100123);
  assert.equal(availableIosUpdate(100123,release),null);
  assert.equal(usesBundledShellOnly('PAKSAPiOS/2','capacitor://localhost'),true);
});
test('iOS packaging forbids remote server URL, retains local-only native call bridge and verifies app files',()=>{
  const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
  assert.match(read('scripts/ios-call-window.mjs'),/config\.server=\{hostname:'localhost',iosScheme:'capacitor',cleartext:false\}/);
  assert.doesNotMatch(read('scripts/ios-call-window.mjs'),/url:'https:\/\/paksap\.com'/);
  assert.match(read('scripts/PaksapCallController.swift'),/url\.scheme == "capacitor"/);
  const workflow=read('.github/workflows/ci.yml');
  assert.match(workflow,/generic\/platform=iOS' -configuration Release/);
  assert.match(workflow,/A remote website is not an installed application/);
  assert.match(workflow,/Sign and export the iOS App Store release when configured/);
  assert.match(read('scripts/sign-ios-release.sh'),/codesign --verify --deep --strict/);
});
