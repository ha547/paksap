import {test} from 'node:test';
import assert from 'node:assert/strict';
import {coverCrop,distinctCameraInputs,replaceCameraFeed} from '../src/services/dualCamera';
const track=(id:string,deviceId:string,facingMode:string)=>({id,kind:'video',label:facingMode,readyState:'live',getSettings:()=>({deviceId,facingMode})}) as unknown as MediaStreamTrack;
test('dual capture accepts different physical lenses and rejects duplicated or wrong-facing video',()=>{
  const front=track('one','front','user'),rear=track('two','rear','environment');
  assert.equal(distinctCameraInputs(front,rear,'user'),true);
  assert.equal(distinctCameraInputs(rear,front,'environment'),true);
  assert.equal(distinctCameraInputs(front,track('two','front','environment'),'user'),false);
  assert.equal(distinctCameraInputs(front,track('two','rear','user'),'user'),false);
  assert.equal(distinctCameraInputs(front,front,'user'),false);
});
test('dual-camera crops retain aspect ratio and fill each half without distortion',()=>{
  const landscape=coverCrop(1920,1080,720,640);
  assert.ok(Math.abs(landscape.w/landscape.h-720/640)<1e-8);
  assert.equal(landscape.h,1080);assert.ok(landscape.x>0);
  const portrait=coverCrop(1080,1920,720,640);
  assert.equal(portrait.w,1080);assert.ok(portrait.y>0);
});
test('video sender replacement rolls back every changed sender on failure and handles disappearing call',async()=>{
  const original=track('one','front','user'),composite=track('mix','canvas','');
  let a:MediaStreamTrack|null=original,b:MediaStreamTrack|null=original;
  const s1={get track(){return a;},replaceTrack:async(t:MediaStreamTrack|null)=>{a=t;}};
  const s2={get track(){return b;},replaceTrack:async(t:MediaStreamTrack|null)=>{if(t===composite)throw Error('failed');b=t;}};
  await assert.rejects(replaceCameraFeed(()=>[s1,s2],composite,original,()=>true),/failed/);
  assert.equal(a,original);assert.equal(b,original);
  await assert.rejects(replaceCameraFeed(()=>[s1],composite,original,()=>false),/cancelled/);
  assert.equal(a,original);
  await replaceCameraFeed(()=>[s1],composite,original,()=>true);assert.equal(a,composite);
});
