import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {toggleFloatingVideo,backgroundNativeCall,startOngoingCall,stopOngoingCall} from '../src/services/ongoingCall';
test('floating video tries modern browser PiP, falls back to legacy Safari presentation mode or in-app preview',async()=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'document');
 try{
  Object.defineProperty(globalThis,'document',{configurable:true,value:{pictureInPictureEnabled:true}});
  let selected='';
  assert.equal(await toggleFloatingVideo({requestPictureInPicture:async()=>{selected='standard'}} as any),'browser');assert.equal(selected,'standard');
  assert.equal(await toggleFloatingVideo({requestPictureInPicture:async()=>{throw Error('unavailable')},webkitSupportsPresentationMode:()=>true,webkitSetPresentationMode:(mode:string)=>{selected=mode}} as any),'browser');assert.equal(selected,'picture-in-picture');
  assert.equal(await toggleFloatingVideo({} as any),'in-app');
 }finally{if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
});
test('native foreground call bridge is scoped to a call, supports background and explicit stop',()=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'window'),events:unknown[][]=[];
 try{Object.defineProperty(globalThis,'window',{configurable:true,value:{PaksapOngoingCall:{start:(...args:unknown[])=>events.push(args),stop:(id:string)=>events.push(['stop',id]),background:()=>events.push(['background']),supported:()=>true,pictureInPicture:()=>{}}}});
 startOngoingCall('call_1',true,true,true);assert(backgroundNativeCall());stopOngoingCall('call_1');
 assert.deepEqual(events,[['call_1',true,true,true],['background'],['stop','call_1']]);
 }finally{if(previous)Object.defineProperty(globalThis,'window',previous);else Reflect.deleteProperty(globalThis,'window');}
});
test('Android ongoing call service declares required types and releases its wake lock',()=>{
 const manifest=readFileSync(new URL('../android/app/src/main/AndroidManifest.xml',import.meta.url),'utf8');
 const native=readFileSync(new URL('../android/app/src/main/java/com/paksap/app/OngoingCallService.java',import.meta.url),'utf8');
 assert.match(manifest,/android:supportsPictureInPicture="true"/);
 assert.match(manifest,/android:foregroundServiceType="mediaPlayback\|microphone\|camera"/);
 assert.match(native,/startForeground\(/);assert.match(native,/wake.release\(\)/);assert.match(native,/End call/);
});

import {guardCallTab,watchCallPlayback} from '../src/services/ongoingCall';
test('resume retries blocked playback, coalesces wakes and releases close warning on hangup',async()=>{
  const win=new EventTarget(),doc=Object.assign(new EventTarget(),{visibilityState:'hidden'});
  const originals=['window','document'].map(k=>Object.getOwnPropertyDescriptor(globalThis,k));
  try{
    Object.defineProperty(globalThis,'window',{configurable:true,value:win});
    Object.defineProperty(globalThis,'document',{configurable:true,value:doc});
    let attempts=0;
    const el={paused:true,muted:true,srcObject:{},play:async()=>{attempts++;if(attempts===1)throw Error('Gesture required');}};
    const release=guardCallTab(),stop=watchCallPlayback(()=>[el as unknown as HTMLMediaElement,null]);
    const closing=()=>{const e=new Event('beforeunload',{cancelable:true});Object.defineProperty(e,'returnValue',{value:'',writable:true});return win.dispatchEvent(e);};
    assert.equal(closing(),false);
    doc.dispatchEvent(new Event('visibilitychange'));assert.equal(attempts,0);
    doc.dispatchEvent(new Event('resume'));win.dispatchEvent(new Event('focus'));assert.equal(attempts,1);
    await new Promise(resolve=>setImmediate(resolve));
    win.dispatchEvent(new Event('pointerdown'));assert.equal(attempts,2);assert.equal(el.muted,true);
    await new Promise(resolve=>setImmediate(resolve));
    el.paused=false;win.dispatchEvent(new Event('online'));assert.equal(attempts,2);
    el.paused=true;stop();release();win.dispatchEvent(new Event('pageshow'));
    assert.equal(attempts,2);assert.equal(closing(),true);
  }finally{
    ['window','document'].forEach((key,i)=>{const d=originals[i];if(d)Object.defineProperty(globalThis,key,d);else Reflect.deleteProperty(globalThis,key);});
  }
});
