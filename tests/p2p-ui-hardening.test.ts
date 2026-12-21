import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearPinAttempts, equalPinHash, failedPinAttempt, parsePinAttempts, readPinAttempts, savePinAttempts } from '../src/services/appLockAttempts.ts';
import { checkForNativeUpdate, installNativeReleaseChecks, nativeUpdateOffer, retainAvailableUpdate } from '../src/services/appUpdates.ts';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
test('local lock throttles repeated attempts with a bounded, increasing delay', () => {
  const now = 1000;
  let state = { failures: 0, retryAt: 0 };
  for (let i = 0; i < 2; i++) state = failedPinAttempt(state, now);
  assert.equal(state.retryAt, now);
  state = failedPinAttempt(state, now);
  assert.equal(state.retryAt, now + 1000);
  state = failedPinAttempt(state, now);
  assert.equal(state.retryAt, now + 2000);
  for (let i = 0; i < 100; i++) state = failedPinAttempt(state, now);
  assert.deepEqual(state, { failures: 32, retryAt: now + 300_000 });
  assert.deepEqual(parsePinAttempts('invalid'), { failures: 0, retryAt: 0 });
  assert.deepEqual(parsePinAttempts('{"failures":-1,"retryAt":500}'), { failures: 0, retryAt: 0 });
  assert.equal(parsePinAttempts(JSON.stringify({ failures: 99, retryAt: now + 999999 }), now).retryAt, now + 300_000);
});
test('retries remain isolated by account and clear on correct PIN', () => {
  // Exercise the in-memory fallback even in environments without localStorage.
  const state = { failures: 3, retryAt: Date.now() + 1000 };
  savePinAttempts('test-alice', state);
  assert.deepEqual(readPinAttempts('test-alice'), state);
  assert.deepEqual(readPinAttempts('test-bob'), { failures: 0, retryAt: 0 });
  clearPinAttempts('test-alice');
  assert.deepEqual(readPinAttempts('test-alice'), { failures: 0, retryAt: 0 });
  assert.equal(equalPinHash('ab123', 'ab123'), true);
  assert.equal(equalPinHash('ab123', 'ab124'), false);
  assert.equal(equalPinHash('ab123', 'a'), false);
  assert.equal(equalPinHash('', ''), false);
});
test('PIN verification cannot unlock a replaced account or double-submit in one render', () => {
  const lock = read('src/components/AppLockScreen.tsx');
  assert.match(lock, /key=\{JSON\.stringify\(\[props\.uid, props\.expectedHash\]\)\}/);
  assert.match(lock, /if \(busy\.current \|\| !pin\.trim\(\)\) return/);
  assert.match(lock, /if \(!active\.current\) return/);
  assert.match(lock, /clearPinAttempts\(uid\);\s*onUnlock\(\)/);
  assert.match(lock, /catch \{/);
});
test('attachment changes remount, release decrypted URLs, and recover from render failures', () => {
  const viewer = read('src/components/AttachmentViewer.tsx');
  assert.match(viewer, /key=\{JSON\.stringify\(\[props\.sender,props\.recipient,props\.descriptor\]\)\}/);
  assert.match(viewer, /cancelled=true;if\(url\)URL\.revokeObjectURL\(url\)/);
  assert.equal(viewer.match(/onError=\{mediaError\}/g)?.length, 3);
  assert.match(viewer, /document\.removeEventListener\('focusin',keepFocus\)/);
  assert.match(viewer, /setAttempt\(n=>n\+1\)/);
});
test('error boundary recovers without exposing raw exception or clearing local records', () => {
  const boundary = read('src/components/ErrorBoundary.tsx');
  assert.doesNotMatch(boundary, /error\.message|JSON\.parse|localStorage\.clear|indexedDB\.deleteDatabase/);
  assert.match(boundary, /this\.setState\(\{ hasError: false \}\)/);
});
test('previously verified native update survives transient and stale release checks', () => {
  assert.equal(retainAvailableUpdate(20, null, 10), 20);
  assert.equal(retainAvailableUpdate(20, 15, 10), 20);
  assert.equal(retainAvailableUpdate(20, 21, 10), 21);
  assert.equal(retainAvailableUpdate(20, null, 20), null);
  assert.match(read('src/services/appUpdates.ts'), /retainAvailableUpdate\(nativeOffer,offer,installed\)/);
});

test('native release checks retain an established offer through offline and stale responses', async (t) => {
  const priorNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const priorDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const restore = (name: string, desc: PropertyDescriptor | undefined) => {
    if (desc) Object.defineProperty(globalThis, name, desc);
    else Reflect.deleteProperty(globalThis, name);
  };
  let version: number | null = 20;
  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'PAKSAPAndroid/5 PAKSAPNative/10', onLine: true } });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { setInterval: () => 0 }) });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: Object.assign(new EventTarget(), { visibilityState: 'visible' }) });
    t.mock.method(globalThis, 'fetch', async () => version === null
      ? new Response('', { status: 503 })
      : Response.json({ packageName: 'com.paksap.messenger', versionCode: version, sha256: 'a'.repeat(64) }));
    installNativeReleaseChecks();
    assert.equal(await checkForNativeUpdate(), true);
    assert.equal(nativeUpdateOffer(), 20);
    version = null;
    assert.equal(await checkForNativeUpdate(), false);
    assert.equal(nativeUpdateOffer(), 20);
    version = 10;
    assert.equal(await checkForNativeUpdate(), true);
    assert.equal(nativeUpdateOffer(), 20);
    version = 21;
    assert.equal(await checkForNativeUpdate(), true);
    assert.equal(nativeUpdateOffer(), 21);
  } finally {
    restore('navigator', priorNavigator);
    restore('window', priorWindow);
    restore('document', priorDocument);
  }
});
