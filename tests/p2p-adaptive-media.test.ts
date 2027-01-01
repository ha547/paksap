import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MEDIA_TIERS,deviceMediaPolicy,cameraCaptureProfile,tierConstraints,captureAdaptiveMedia,newMediaAdaptation,advanceMediaAdaptation,mediaObservation,applyMediaTier,groupMediaTier,shouldRetuneCapture,inspectMediaInterval} from '../src/services/adaptiveMedia.js';
const strong=deviceMediaPolicy({deviceMemory:8,hardwareConcurrency:12});
const weak=deviceMediaPolicy({deviceMemory:1,hardwareConcurrency:2});
test('device hints choose bounded capture; unknown devices start conservatively',()=>{
 assert.equal(weak.startTier,0);assert.equal(weak.maxTier,2);assert.equal(strong.startTier,4);assert.equal(strong.maxTier,5);
 assert.equal(deviceMediaPolicy({}).startTier,3);
 assert.equal(deviceMediaPolicy({deviceMemory:8,hardwareConcurrency:8,connection:{saveData:true}}).maxTier,2);
 assert.equal(deviceMediaPolicy({deviceMemory:8,hardwareConcurrency:8,connection:{saveData:true}}).receiveTier,2);
 assert.deepEqual(tierConstraints(1).width,{ideal:480,max:480});
 assert.deepEqual(tierConstraints(1,null,true).height,{ideal:480,max:480});
 assert.equal(groupMediaTier(strong,5),1);assert.equal(groupMediaTier(weak,2),0);
});
test('old capture constraints fall back to real microphone; no fake silent audio',async()=>{
 const attempts:any[]=[];const live={};
 const device={getUserMedia:async(c:any)=>{attempts.push(c);if(c.video||c.audio!==true)throw Object.assign(Error('constraint'),{name:'OverconstrainedError'});return live;}};
 assert.equal(await captureAdaptiveMedia(device,true,weak),live);
 assert.equal(attempts.length,6);assert.equal(attempts[0].video.width.max,320);
 assert.deepEqual(attempts[5],{audio:true,video:false});
 await assert.rejects(captureAdaptiveMedia({getUserMedia:async()=>{throw Object.assign(Error('denied'),{name:'NotAllowedError'});}},false,weak),/denied/);
});
test('severe congestion drops promptly, CPU strain reduces tier, recovery is gradual',()=>{
 let state=newMediaAdaptation(strong);
 state=advanceMediaAdaptation(state,{availableKbps:220,measured:true},strong,null,1000);
 assert.equal(state.tier,0);
 for(let i=1;i<=4;i++)state=advanceMediaAdaptation(state,{availableKbps:10000,measured:true},strong,null,1000+i*2500);
 assert.equal(state.tier,0);
 state=advanceMediaAdaptation(state,{availableKbps:10000,measured:true},strong,null,14000);assert.equal(state.tier,1);
 state=advanceMediaAdaptation(state,{cpuLimited:true,availableKbps:10000},strong,null,16500);
 state=advanceMediaAdaptation(state,{cpuLimited:true,availableKbps:10000},strong,null,19000);assert.equal(state.tier,0);
 let s=newMediaAdaptation(strong);
 s=advanceMediaAdaptation(s,{audioLoss:15,availableKbps:10000},strong,null,1000);assert.ok(s.tier<4);
});
test('receiver requests lower video; sender obeys; missing stats never imply upgrade',()=>{
 let s=newMediaAdaptation(weak);
 for(let i=0;i<2;i++)s=advanceMediaAdaptation(s,{decodeOverloaded:true},weak,null,1000+i*2500);
 assert.equal(s.receiveTier,1);
 for(let i=0;i<7;i++)s=advanceMediaAdaptation(s,{decodingMeasured:true},weak,null,8000+i*2500);
 assert.equal(s.receiveTier,1);
 s=advanceMediaAdaptation(s,{decodingMeasured:true},weak,null,26000);assert.equal(s.receiveTier,2);
 let t=newMediaAdaptation(strong);
 t=advanceMediaAdaptation(t,{availableKbps:10000,measured:true},strong,1,1000);assert.equal(t.tier,1);
 for(let i=0;i<20;i++)t=advanceMediaAdaptation(t,{},strong,1,50000+i*2500);
 assert.equal(t.tier,1);
});
test('real stats identify encode/decoder overload instead of penalizing propagation alone',()=>{
 const reports=(timestamp:number,n:number)=>[
 {id:'p',type:'candidate-pair',timestamp,state:'succeeded',nominated:true,availableOutgoingBitrate:8000000,currentRoundTripTime:.45},
 {id:'o',type:'outbound-rtp',kind:'video',timestamp,framesEncoded:40*n,totalEncodeTime:.9*n,bytesSent:200000*n},
 {id:'i',type:'inbound-rtp',kind:'video',timestamp,framesDecoded:30*n,totalDecodeTime:.8*n,framesDropped:10*n,packetsReceived:100*n,packetsLost:0}];
 const first=mediaObservation(reports(1000,0));
 const next=mediaObservation(reports(2000,1),first.history).observation;
 assert.equal(next.encodeOverloaded,true);assert.equal(next.decodeOverloaded,true);
 assert.equal(next.outgoingVideoKbps,1600);assert.equal(next.rttMs,450);
 const s=advanceMediaAdaptation(newMediaAdaptation(strong),{rttMs:450,availableKbps:10000,measured:true},strong);
 assert.equal(s.tier,4);
});
test('sender caps camera and gives audio priority; screen share leaves camera settings alone',async()=>{
 let params:any, audio:any;const constraints:any[]=[];
 const track={kind:'video',getSettings:()=>({width:1920,height:1080}),applyConstraints:async(c:any)=>{constraints.push(c);}};
 const make=(t:any,apply:(p:any)=>void)=>({track:t,getParameters:()=>({encodings:[{}]}),setParameters:async(p:any)=>apply(p)});
 const sender=make(track,p=>params=p);const pc={getSenders:()=>[sender,make({kind:'audio'},p=>audio=p)]};
 await applyMediaTier(pc,1);
 assert.equal(params.encodings[0].maxBitrate,MEDIA_TIERS[1].bitrate);assert.equal(params.encodings[0].scaleResolutionDownBy,4);assert.equal(params.degradationPreference,'maintain-framerate');assert.equal(params.encodings[0].maxFramerate,30);assert.equal(params.encodings[0].minBitrate,undefined);
 assert.equal(audio.encodings[0].priority,'high');assert.equal(constraints.length,1);
 await applyMediaTier(pc,0,{screenSharing:true});
 assert.equal(params.encodings[0].scaleResolutionDownBy,1);assert.equal(params.degradationPreference,'maintain-resolution');assert.equal(constraints.length,1);
});
test('old browser optional sender controls fall back and overlapping requests serialize',async()=>{
 let reads=0,applied:any,active=false,overlap=false;
 const sender={track:{kind:'video',getSettings:()=>{throw Error('old browser');}},getParameters:()=>({transactionId:String(++reads),encodings:[{}]}),setParameters:async(p:any)=>{
 if(active)overlap=true;active=true;await new Promise(r=>setTimeout(r,2));active=false;
 if(p.degradationPreference||p.encodings[0].maxFramerate)throw Error('unsupported');applied=p;}};
 const pc={getSenders:()=>[sender]};
 await Promise.all([applyMediaTier(pc,4),applyMediaTier(pc,1)]);
 assert.equal(overlap,false);assert.equal(applied.encodings[0].maxBitrate,390000);assert.equal(applied.encodings[0].minBitrate,undefined);assert.equal(reads,10);
});
test('independent and integrated call modes use the same adaptive controller',()=>{
 const js=readFileSync('src/services/adaptiveMedia.js','utf8').split('export {')[0].trim();
 const html=readFileSync('public/device-p2p.html','utf8');assert.equal(html.split('// ADAPTIVE_MEDIA_START\n')[1].split('\n// ADAPTIVE_MEDIA_END')[0].trim(),js);
 const engine=readFileSync('src/hooks/usePaksapEngine.ts','utf8');assert.ok((engine.match(/await acquireCallMedia\(/g)||[]).length>=3);assert.ok(!engine.includes('HD_CAMERA'));
 assert.ok(engine.includes("peerCallControlRef.current?.send({type:'call:media-budget'"));
});

test('old device rejecting optional microphone or camera bounds retains video using basic capture',async()=>{
 const calls:any[]=[];let applied:any;
 const track={kind:'video',getSettings:()=>({width:1280,height:720}),applyConstraints:async(c:any)=>{applied=c;}};
 const stream={getVideoTracks:()=>[track]};
 const devices={getUserMedia:async(c:any)=>{calls.push(c);if(c.audio!==true||c.video!==true)throw Object.assign(Error('legacy engine'),{name:'TypeError'});return stream;}};
 assert.equal(await captureAdaptiveMedia(devices,true,weak),stream);
 assert.equal(calls.length,4);assert.deepEqual(calls[3],{audio:true,video:true});
 assert.deepEqual(applied.width,{ideal:320,max:320});
});
test('permission denial is not retried with weaker video constraints',async()=>{
 const calls:any[]=[];const live={};
 const devices={getUserMedia:async(c:any)=>{calls.push(c);if(c.video)throw Object.assign(Error('denied'),{name:'NotAllowedError'});return live;}};
 assert.equal(await captureAdaptiveMedia(devices,true,weak),live);
 assert.equal(calls.length,2);assert.equal(calls[1].video,false);
});
test('complete frames arriving without decoded frames indicate a stalled receiver',()=>{
 const rows=(timestamp:number,n:number)=>[{id:'i',type:'inbound-rtp',kind:'video',timestamp,framesReceived:8*n,framesDecoded:0,framesDropped:0,packetsReceived:50*n,packetsLost:0}];
 const first=mediaObservation(rows(1000,0));
 const next=mediaObservation(rows(3500,1),first.history).observation;
 assert.equal(next.decodingMeasured,true);assert.equal(next.decodeOverloaded,true);
 let s=newMediaAdaptation(weak);
 s=advanceMediaAdaptation(s,next,weak,null,3500);s=advanceMediaAdaptation(s,next,weak,null,6000);
 assert.equal(s.receiveTier,1);
});
test('local browser media test verifies both audio-only and sustained video packet flow',()=>{
 const html=readFileSync('public/device-p2p.html','utf8');
 assert.ok(html.includes("await localMediaPhase('audio')"));assert.ok(html.includes("await localMediaPhase('video')"));
 assert.ok(html.includes("inspectMediaInterval(baseline.media[i],q,elapsed"));assert.ok(html.includes("passedIntervals>=2"));
});

test('fast-motion encoder pressure lowers resolution promptly but static scenes do not trigger false drops',()=>{
 const start=newMediaAdaptation(strong);
 const highMotion={sourceFps:30,encodedFps:8,bandwidthLimited:true,availableKbps:10000,measured:true};
 const next=advanceMediaAdaptation(start,highMotion,strong,null,2000);
 assert.equal(next.tier,3);
 assert.equal(advanceMediaAdaptation(start,{...highMotion,bandwidthLimited:false},strong,null,2000).tier,4);
 assert.equal(shouldRetuneCapture(4,3,highMotion),false,'keep physical camera running for transient network pressure');
 assert.equal(shouldRetuneCapture(4,3,{cpuLimited:true}),true,'lower physical camera workload when CPU constrained');
 assert.equal(shouldRetuneCapture(3,4,{}),true,'higher capture allowed after sustained recovery');
 assert.ok(MEDIA_TIERS.every(t=>t.fps===30));assert.deepEqual(tierConstraints(weak.startTier).frameRate,{ideal:30,max:30});
});
test('WebRTC frame cadence is measured against the relevant capture source',()=>{
 const rows=(timestamp:number,n:number)=>[
  {id:'src',type:'media-source',kind:'video',timestamp,framesPerSecond:30},
  {id:'out',type:'outbound-rtp',kind:'video',timestamp,mediaSourceId:'src',framesEncoded:10*n,bytesSent:200000*n,qualityLimitationReason:'bandwidth'}
 ];
 const first=mediaObservation(rows(1000,0));const second=mediaObservation(rows(3000,1),first.history).observation;
 assert.equal(second.sourceFps,30);assert.equal(second.encodedFps,5);
});
test('when optional network priority is rejected, retain motion-first frame policy and scale',async()=>{
 let params:any,tries=0;const track={kind:'video',getSettings:()=>({width:1280,height:720})};
 const sender={track,getParameters:()=>({encodings:[{}]}),setParameters:async(p:any)=>{tries++;if(p.encodings[0].networkPriority)throw Error('unsupported network priority');params=p;}};
 await applyMediaTier({getSenders:()=>[sender]},1,{capture:false});
 assert.equal(tries,2);assert.equal(params.degradationPreference,'maintain-framerate');assert.equal(params.encodings[0].scaleResolutionDownBy,1280/480);assert.equal(params.encodings[0].maxFramerate,30);
});

test('audio concealment on a struggling receiver reduces both its local video and peer receive caps',()=>{
 const first=newMediaAdaptation(strong);
 const rows=(timestamp:number,n:number)=>[
  {id:'a',type:'inbound-rtp',kind:'audio',timestamp,packetsReceived:100*n,packetsLost:0,concealedSamples:12000*n,totalSamplesReceived:96000*n},
  {id:'v',type:'inbound-rtp',kind:'video',timestamp,packetsReceived:300*n,packetsLost:0,framesReceived:20*n,framesDecoded:20*n,framesDropped:0}
 ];
 const p=mediaObservation(rows(1000,0)),o=mediaObservation(rows(3000,1),p.history).observation;
 assert.equal(o.audioLoss,0);assert.equal(o.audioConcealedPercent,12.5);assert.equal(o.inboundVideoActive,true);
 const next=advanceMediaAdaptation(first,{...o,availableKbps:10000},strong,null,3000);
 assert.ok(next.tier<first.tier);assert.equal(next.receiveTier,first.receiveTier-1);
 const audioOnly=advanceMediaAdaptation(first,{...o,inboundVideoActive:false},strong,null,3000);
 assert.equal(audioOnly.receiveTier,first.receiveTier);
});
test('extreme-motion test rejects stalled frames, audio concealment, packet loss, or absent audio',()=>{
 const before={direct:true,audio:1000,audioPackets:100,audioLost:0,concealed:0,audioSamples:96000,audioClockRate:48000,signalRms:.02,energy:1,video:1000,frames:20,freezes:0};
 const good={...before,audio:2000,audioPackets:200,audioSamples:192000,concealed:1000,energy:2,video:9000,frames:80};
 const checked=inspectMediaInterval(before,good,2000,true);
 assert.equal(checked.ok,true);assert.equal(checked.strict,true);assert.equal(checked.fps,30);
 assert.equal(inspectMediaInterval(before,{...good,audioPackets:134},2000,true).ok,true);
 for(const bad of [{frames:30},{frames:68},{freezes:1},{audioSamples:110000},{concealed:12000},{audioLost:20},{signalRms:0},{direct:false}])assert.equal(inspectMediaInterval(before,{...good,...bad},2000,true).ok,false);
 assert.equal(inspectMediaInterval({...before,freezes:null},{...good,freezes:null},2000,true).strict,false);
});

test('30 FPS is a preferred camera target even on a 1 GB device, not a hard hardware requirement',()=>{
 const policy=deviceMediaPolicy({deviceMemory:1,hardwareConcurrency:2});
 assert.deepEqual(tierConstraints(policy.startTier).frameRate,{ideal:30,max:30});
 assert.equal(tierConstraints(policy.startTier).width.max,320);
 assert.ok(MEDIA_TIERS.every(profile=>profile.fps===30));
 const saving=deviceMediaPolicy({deviceMemory:8,hardwareConcurrency:8,connection:{saveData:true}});
 assert.equal(saving.startTier,0);assert.equal(saving.receiveTier,2);
});

test('speech priority survives browsers rejecting network priority',async()=>{
 const track={kind:'audio',contentHint:'',readyState:'live'};
 const attempts:any[]=[];
 const sender={track,getParameters:()=>({encodings:[{}]}),setParameters:async(params:any)=>{
  attempts.push(params.encodings[0]);
  if(params.encodings[0].networkPriority)throw new Error('unsupported');
 }};
 const pc={getSenders:()=>[sender]};
 await applyMediaTier(pc,3);
 await applyMediaTier(pc,2);
 assert.equal(track.contentHint,'speech');
 assert.deepEqual(attempts,[{priority:'high',networkPriority:'high'},{priority:'high'}]);
});

test('8 → 0 → 8 kbps holds the session in speech mode and restores motion after capacity returns',()=>{
 let state=newMediaAdaptation(strong);
 for(const [i,kbps] of [8,0,8,16,35,62].entries()){
  state=advanceMediaAdaptation(state,{availableKbps:kbps,measured:true},strong,null,i*1500);
  assert.equal(state.mode,'speech');assert.equal(state.tier,0);
 }
 state=advanceMediaAdaptation(state,{availableKbps:110,measured:true},strong,null,9000);
 assert.equal(state.mode,'narrow');
 state=advanceMediaAdaptation(state,{availableKbps:650,measured:true},strong,null,10500);
 assert.equal(state.mode,'narrow','ignore a single spike');
 state=advanceMediaAdaptation(state,{availableKbps:700,measured:true},strong,null,12000);
 assert.equal(state.mode,'normal');assert.equal(state.tier,0);
 for(let i=1;i<=9;i++)state=advanceMediaAdaptation(state,{availableKbps:6000,measured:true},strong,1,12000+1500*i);
 assert.equal(state.tier,1,'gradual recovery still respects the other device');
});
test('senders probe after a stale estimate, never infer congestion from quiet scenes, and skip probes while disconnected',()=>{
 const start=newMediaAdaptation(strong);
 assert.equal(advanceMediaAdaptation(start,{outgoingVideoKbps:0},strong).mode,'normal');
 const pause=advanceMediaAdaptation(start,{availableKbps:0},strong,null,2000);
 assert.equal(advanceMediaAdaptation(pause,{disconnected:true},strong,null,20000).mode,'speech');
 const probe=advanceMediaAdaptation(pause,{},strong,null,20000);
 assert.equal(probe.mode,'narrow');
 assert.equal(advanceMediaAdaptation(probe,{},strong,null,36000).mode,'normal');
});
test('a speech-only estimate recovers with small frames only after sustained clean audio',()=>{
 let s=newMediaAdaptation(strong),time=0;
 const sample=(availableKbps:number,audioLoss=0,audioConcealedPercent=0)=>{
  s=advanceMediaAdaptation(s,{availableKbps,audioLoss,audioConcealedPercent,measured:true},strong,null,time+=1500);
  return s.mode;
 };
 for(const kbps of [1,2,8,16,8,16,1,2,8,16,16])assert.equal(sample(kbps),'speech');
 for(const loss of [0,0,8,0,0])assert.equal(sample(34,loss),'speech');
 assert.equal(sample(35),'sparse');
 assert.equal(sample(66),'sparse');
 assert.equal(sample(60,0,8),'speech');
 assert.equal(sample(125),'narrow');
 assert.equal(sample(50),'sparse');
 assert.equal(sample(80),'sparse');
 assert.equal(sample(80),'narrow');
 assert.equal(sample(70),'narrow');
 assert.equal(sample(16),'speech');
});

test('temporary speech budget leaves camera and mic controls alone and restores sender limits',async()=>{
 const make=(kind:string,original:any)=>{
  let saved={encodings:[original]};
  return {track:{kind,enabled:false,readyState:'live',getSettings:()=>({width:720,height:1280})},
   getParameters:()=>structuredClone(saved),setParameters:async(p:any)=>{saved=p}};
 };
 const video=make('video',{active:true}),audio=make('audio',{active:true,maxBitrate:48000});
 const pc={getSenders:()=>[audio,video]};
 await applyMediaTier(pc,0,{mode:'speech'});
 assert.equal(video.getParameters().encodings[0].active,false);
 assert.equal(audio.getParameters().encodings[0].active,true);
 assert.equal(audio.getParameters().encodings[0].maxBitrate,10000);
 await applyMediaTier(pc,0,{mode:'sparse'});
 assert.equal(video.getParameters().encodings[0].active,true);
 assert.equal(video.getParameters().encodings[0].maxFramerate,2);
 assert.equal(video.getParameters().encodings[0].maxBitrate,8000);
 assert.equal((video.getParameters() as any).degradationPreference,'maintain-resolution');
 assert.equal(audio.getParameters().encodings[0].maxBitrate,10000);
 await applyMediaTier(pc,0,{mode:'sparse',manualHeight:0});
 assert.equal(video.getParameters().encodings[0].active,false);
 await applyMediaTier(pc,0,{mode:'narrow'});
 assert.equal(video.getParameters().encodings[0].active,true);
 assert.equal(video.getParameters().encodings[0].maxBitrate,32000);
 assert.equal(video.getParameters().encodings[0].maxFramerate,6);
 assert.equal(video.getParameters().encodings[0].scaleResolutionDownBy,8);
 await applyMediaTier(pc,0,{mode:'low'});
 assert.equal(video.getParameters().encodings[0].maxFramerate,30);
 assert.equal(audio.getParameters().encodings[0].maxBitrate,48000);
 await applyMediaTier(pc,4);
 assert.equal(video.getParameters().encodings[0].maxBitrate,2200000);
 assert.equal(video.getParameters().encodings[0].scaleResolutionDownBy,1);
 assert.equal(audio.track.enabled,false);assert.equal(video.track.enabled,false);
});
test('handheld browser camera follows orientation while desktops keep their webcam profile',()=>{
 const phone={innerWidth:390,innerHeight:844},landscape={innerWidth:844,innerHeight:390,screen:{orientation:{type:'landscape-secondary'}}};
 const android={userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Mobile',mediaDevices:{getSupportedConstraints:()=>({resizeMode:true})}};
 const ios={userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'};
 const ipad={userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)',platform:'MacIntel',maxTouchPoints:5};
 const windows={userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',platform:'Win32',maxTouchPoints:10};
 const mac={userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)',platform:'MacIntel',maxTouchPoints:0};
 for(const nav of [android,ios,ipad,{userAgentData:{mobile:false,platform:'Android'}}]){
  const vertical=cameraCaptureProfile(nav,phone),horizontal=cameraCaptureProfile(nav,landscape);
  assert.equal(vertical.handheld,true);assert.equal(vertical.portrait,true);assert.equal(horizontal.portrait,false);
  const front=tierConstraints(2,undefined,undefined,true,vertical),back=tierConstraints(2,'environment',undefined,true,horizontal);
  assert.deepEqual(front.width,{ideal:360,max:360});assert.deepEqual(front.height,{ideal:640,max:640});assert.deepEqual(front.facingMode,{ideal:'user'});
  assert.deepEqual(back.width,{ideal:640,max:640});assert.deepEqual(back.height,{ideal:360,max:360});assert.deepEqual(back.facingMode,{ideal:'environment'});
 }
 for(const nav of [windows,mac,{}]){
  const desktop=cameraCaptureProfile(nav,phone),webcam=tierConstraints(2,undefined,undefined,true,desktop);
  assert.equal(desktop.handheld,false);assert.equal(desktop.portrait,false);assert.deepEqual(webcam.width,{ideal:640,max:640});assert.deepEqual(webcam.height,{ideal:360,max:360});assert.equal('facingMode' in webcam,false);
 }
 assert.deepEqual(tierConstraints(2,undefined,undefined,true,cameraCaptureProfile(android,phone)).resizeMode,{ideal:'none'});
 assert.equal('resizeMode' in tierConstraints(2,undefined,undefined,true,cameraCaptureProfile(ios,phone)),false);
 assert.equal(cameraCaptureProfile(ios,{...phone,screen:{orientation:{type:'landscape-primary'}}}).portrait,false);
});
test('handheld capture keeps portrait and front-camera preferences on a bounded-capture retry',async()=>{
 const profile=cameraCaptureProfile({userAgent:'Android'},{innerWidth:390,innerHeight:844});
 const attempts:any[]=[];const stream={getVideoTracks:()=>[]};
 const devices={getUserMedia:async(c:any)=>{attempts.push(c);if(attempts.length===1)throw Object.assign(Error('bounded camera'),{name:'OverconstrainedError'});return stream;}};
 assert.equal(await captureAdaptiveMedia(devices,true,weak,profile),stream);
 assert.equal(attempts.length,2);assert.deepEqual(attempts[0].video.width,{ideal:180,max:180});assert.deepEqual(attempts[0].video.height,{ideal:320,max:320});
 assert.deepEqual(attempts[1].video.width,{ideal:180});assert.deepEqual(attempts[1].video.height,{ideal:320});assert.deepEqual(attempts[1].video.facingMode,{ideal:'user'});
});
