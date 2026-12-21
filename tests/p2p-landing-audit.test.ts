import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('homepage uses a locally hosted, compact and noninteractive group photo background',()=>{
  const auth=read('src/components/AuthGate.tsx'),css=read('src/index.css'),html=read('index.html');
  const path='src/assets/images/paksap-friends-laughing.webp';
  const image=readFileSync(new URL('../'+path,import.meta.url));
  assert.equal(image.subarray(0,4).toString(),'RIFF');
  assert.equal(image.subarray(8,12).toString(),'WEBP');
  assert.ok(image.length<200_000);
  assert.ok(auth.includes('src="/'+path+'"'));
  assert.match(auth,/const publicLanding=!installed&&!accountUser&&!recoveryOwnerId/);
  assert.match(auth,/paksap-public-hero-photo" aria-hidden="true"/);
  assert.match(auth,/width=\{1200\} height=\{800\}/);
  assert.match(css,/\.paksap-public-hero-photo\{[^}]*position:absolute[^}]*pointer-events:none/);
  assert.match(css,/\.paksap-public-hero-actions\{[^}]*background:var\(--ps-surface\)/);
  assert.match(css,/@media\(max-width:1023px\)/);
  assert.ok(html.includes('https://paksap.com/'+path));
  assert.match(read('scripts/build-offline-shell.mjs'),/'src\/assets'/);
});
test('account actions share a synchronous lock and use safe error feedback',()=>{
  const account=read('src/components/AccountForm.tsx');
  assert.match(account,/if\(submitting\.current\|\|busy\)return;\s*submitting\.current=true/);
  assert.match(account,/finally\{\s*submitting\.current=false;setPending\(false\)/);
  assert.match(account,/const continueGuest=\(\)=>runSubmission/);
  assert.match(account,/setShow\(false\)/);
  assert.match(account,/submitError&&<p role="alert"/);
  assert.doesNotMatch(account,/setSubmitError\(error\.message/);
});
test('QR requests have bounded deadlines, cancellation, and stale-response checks',()=>{
  const auth=read('src/components/AuthGate.tsx');
  assert.match(auth,/createRequest\.current\?\.abort\(\)/);
  assert.match(auth,/pollRequest\.current\?\.abort\(\)/);
  assert.match(auth,/window\.setTimeout\(\(\)=>controller\.abort\(\),15000\)/);
  assert.match(auth,/window\.setTimeout\(\(\)=>controller\.abort\(\),10000\)/);
  assert.match(auth,/return stopPairing;/);
  assert.match(auth,/pairingSessionRef\.current !== sess/);
  assert.match(auth,/stopPairing\(\);setQrStatus\('expired'\)/);
  assert.match(auth,/catch\{return;\}\s*pairingWsRef\.current = ws/);
});
test('real-browser fixture covers current privacy view instead of unrequested split video',()=>{
  const fixture=read('tests/browser-device-outbox.html'),script=read('scripts/verify-browser.mjs');
  assert.match(fixture,/Default remote-only privacy layout failed/);
  assert.match(fixture,/Hiding self interrupted the remote call/);
  assert.match(fixture,/Self preview cannot move safely within the viewport/);
  assert.doesNotMatch(fixture,/Default remote focus failed|Show both videos in split view/);
  assert.match(script,/accountFormRaceTest\(\)/);
  assert.match(script,/Small-screen background or sign-in layout/);
});
