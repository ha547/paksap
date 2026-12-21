import assert from 'node:assert/strict';
import {test} from 'node:test';
import {clampPreview,isPreviewDrag} from '../src/services/floatingPreview';
import {requestAutomaticVideo,registerAutomaticVideo} from '../src/services/ongoingCall';

test('preview is constrained after rotation, on a keyboard-sized viewport, and when dragged outside bounds',()=>{
  assert.deepEqual(clampPreview({left:330,top:700},{left:0,top:0,width:360,height:740},{width:120,height:160}),{left:232,top:572});
  assert.deepEqual(clampPreview({left:-100,top:-100},{left:20,top:40,width:280,height:400},{width:95,height:120}),{left:28,top:48});
  assert.deepEqual(clampPreview({left:140,top:300},{left:0,top:0,width:280,height:320},{width:120,height:160}),{left:140,top:152});
  assert.equal(isPreviewDrag(3,3),false);assert.equal(isPreviewDrag(9,0),true);
});

test('automatic PiP is idempotent and respects denied permissions and an existing external video',async()=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document');
  try{
    let entries=0,exits=0;
    const doc={pictureInPictureEnabled:true,pictureInPictureElement:null as unknown,exitPictureInPicture:async()=>{exits++;doc.pictureInPictureElement=null;}};
    Object.defineProperty(globalThis,'document',{configurable:true,value:doc});
    const video={requestPictureInPicture:async()=>{entries++;doc.pictureInPictureElement=video;}} as unknown as HTMLVideoElement;
    assert.equal(await requestAutomaticVideo(video),'browser');
    assert.equal(await requestAutomaticVideo(video),'browser');
    assert.equal(entries,1);assert.equal(exits,0);
    assert.equal(await requestAutomaticVideo({requestPictureInPicture:async()=>{entries++;}} as unknown as HTMLVideoElement),'in-app');
    assert.equal(entries,1);
    doc.pictureInPictureElement=null;
    assert.equal(await requestAutomaticVideo({requestPictureInPicture:async()=>{throw Error('permission denied');}} as unknown as HTMLVideoElement),'in-app');
  }finally{if(prior)Object.defineProperty(globalThis,'document',prior);else Reflect.deleteProperty(globalThis,'document');}
});

test('automatic PiP enters on visibility loss and cleans up on call end without leaving listeners',async()=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document');
  try{
    const bus=new EventTarget();let entries=0,exits=0;
    const doc=Object.assign(bus,{visibilityState:'visible',pictureInPictureEnabled:true,pictureInPictureElement:null as unknown,exitPictureInPicture:async()=>{exits++;doc.pictureInPictureElement=null;}});
    Object.defineProperty(globalThis,'document',{configurable:true,value:doc});
    const video={readyState:2,requestPictureInPicture:async()=>{entries++;doc.pictureInPictureElement=video;}} as unknown as HTMLVideoElement;
    const dispose=registerAutomaticVideo(()=>video);
    doc.dispatchEvent(new Event('visibilitychange'));assert.equal(entries,0);
    doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));doc.dispatchEvent(new Event('visibilitychange'));
    await new Promise(resolve=>setTimeout(resolve,0));assert.equal(entries,1);
    dispose();await new Promise(resolve=>setTimeout(resolve,0));assert.equal(exits,1);
    doc.dispatchEvent(new Event('visibilitychange'));assert.equal(entries,1);
  }finally{if(prior)Object.defineProperty(globalThis,'document',prior);else Reflect.deleteProperty(globalThis,'document');}
});

test('native hosts own automatic PiP; hidden browser view does not reenter native host',()=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'window');
  try{
    let calls=0;
    Object.defineProperty(globalThis,'window',{configurable:true,value:{PaksapOngoingCall:{supported:()=>true,pictureInPicture:()=>{calls++;}}}});
    const dispose=registerAutomaticVideo(()=>({readyState:2} as HTMLVideoElement));dispose();
    assert.equal(calls,0);
  }finally{if(prior)Object.defineProperty(globalThis,'window',prior);else Reflect.deleteProperty(globalThis,'window');}
});
