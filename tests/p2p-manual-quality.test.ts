import test from 'node:test';
import assert from 'node:assert/strict';
import {VIDEO_QUALITY_OPTIONS,normalizeVideoQuality,resolveManualVideoHeight,applyMediaTier,deviceMediaPolicy,getVideoQualityPreference,setVideoQualityPreference} from '../src/services/adaptiveMedia.js';
const strong=deviceMediaPolicy({hardwareConcurrency:16,deviceMemory:16});
test('manual mode includes Auto, 0p and actual selectable profiles through 16K',()=>{
 assert.equal(VIDEO_QUALITY_OPTIONS[0].height,0);
 assert.equal(VIDEO_QUALITY_OPTIONS.at(-1)?.height,8640);
 assert.equal(VIDEO_QUALITY_OPTIONS.at(-1)?.width,15360);
 assert.equal(normalizeVideoQuality('nonsense'),'auto');
 setVideoQualityPreference('2160');assert.equal(getVideoQualityPreference(),'2160');setVideoQualityPreference('auto');
});
test('manual target honors bandwidth, peer limits, device strain and group capacity',()=>{
 assert.equal(resolveManualVideoHeight('8640',5,{availableKbps:300000},5,1,strong),8640);
 assert.equal(resolveManualVideoHeight('8640',5,{availableKbps:8000},5,1,strong),1080);
 assert.equal(resolveManualVideoHeight('8640',5,{availableKbps:300000},2,1,strong),360);
 assert.equal(resolveManualVideoHeight('8640',5,{availableKbps:300000,cpuLimited:true},5,1,strong),1080);
 assert.equal(resolveManualVideoHeight('8640',5,{availableKbps:300000},5,5,strong),360);
 assert.equal(resolveManualVideoHeight('144',5,{availableKbps:300000},5,1,strong),144);
 assert.equal(resolveManualVideoHeight('0',5,{availableKbps:300000},5,1,strong),0);
 assert.equal(resolveManualVideoHeight('auto',5,{},null,1,strong),null);
});
test('16K request respects actual camera hardware; 0p pauses video and return to auto resumes',async()=>{
 let params:any={encodings:[{active:true}]},capture:any;
 const track={kind:'video',getSettings:()=>({width:1920,height:1080}),getCapabilities:()=>({width:{max:1920},height:{max:1080}}),applyConstraints:async(c:any)=>{capture=c;},enabled:true};
 const sender={track,getParameters:()=>structuredClone(params),setParameters:async(p:any)=>{params=p;}};
 const pc={getSenders:()=>[sender]};
 await applyMediaTier(pc,5,{manualHeight:8640});
 assert.equal(capture.width.max,1920);assert.equal(capture.height.max,1080);
 assert.equal(params.encodings[0].maxBitrate,4000000);
 assert.equal(params.encodings[0].scaleResolutionDownBy,1);
 await applyMediaTier(pc,5,{manualHeight:144});
 assert.equal(params.encodings[0].maxBitrate,104000);assert.ok(params.encodings[0].scaleResolutionDownBy>1);
 await applyMediaTier(pc,5,{manualHeight:0});assert.equal(params.encodings[0].active,false);
 await applyMediaTier(pc,5);assert.equal(params.encodings[0].active,true);assert.equal(track.enabled,true);
 await applyMediaTier(pc,5,{manualHeight:0,screenSharing:true});assert.equal(params.encodings[0].active,true);
});
test('old encoders rejecting video pause suppress the track and never re-enable a disabled camera automatically',async()=>{
 const track={kind:'video',enabled:true,getSettings:()=>({width:640,height:360})};
 const sender={track,getParameters:()=>({encodings:[{}]}),setParameters:async(p:any)=>{if(p.encodings[0].active===false)throw Error('unsupported');}};
 const pc={getSenders:()=>[sender]};
 await applyMediaTier(pc,2,{manualHeight:0});assert.equal(track.enabled,false);
 await applyMediaTier(pc,2);assert.equal(track.enabled,false);
});
