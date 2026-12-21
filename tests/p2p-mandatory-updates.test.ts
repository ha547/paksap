import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseReloadReady,availableNativeUpdate} from '../src/services/appUpdates.ts';

test('automatic update never overrides document or workspace safety',()=>{
  assert.equal(releaseReloadReady(true,true,5000,true),true);
  assert.equal(releaseReloadReady(true,true,4999,true),false);
  assert.equal(releaseReloadReady(true,true,600000,false),false);
  assert.equal(releaseReloadReady(false,true,600000,true),false);
  assert.equal(releaseReloadReady(true,false,600000,true),false);
});
test('native release must be newer and match the installed package',()=>{
  const release={packageName:'com.paksap.messenger',versionCode:20,sha256:'a'.repeat(64)};
  assert.equal(availableNativeUpdate(19,release),20);
  assert.equal(availableNativeUpdate(20,release),null);
  assert.equal(availableNativeUpdate(21,release),null);
  assert.equal(availableNativeUpdate(19,{...release,packageName:'com.paksap.messenger.preview'}),null);
});
