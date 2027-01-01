/** Pure device-side WebRTC adaptation. No network requests, telemetry, or relay. */
const MEDIA_TIERS=Object.freeze([
 {width:320,height:180,fps:30,bitrate:240000},
 {width:480,height:270,fps:30,bitrate:390000},
 {width:640,height:360,fps:30,bitrate:625000},
 {width:960,height:540,fps:30,bitrate:1050000},
 {width:1280,height:720,fps:30,bitrate:2200000},
 {width:1920,height:1080,fps:30,bitrate:4000000}
].map(tier=>Object.freeze(tier)));
// Manual quality is a requested ceiling, not a promise to upscale a camera.
const VIDEO_QUALITY_OPTIONS=Object.freeze([
 {height:0,label:'0p · Audio only',bitrate:0},{height:90,label:'90p',bitrate:32000},
 {height:144,label:'144p',bitrate:104000},{height:180,label:'180p',bitrate:240000},
 {height:240,label:'240p',bitrate:350000},{height:360,label:'360p',bitrate:625000},
 {height:480,label:'480p',bitrate:950000},{height:540,label:'540p',bitrate:1050000},
 {height:720,label:'720p · HD',bitrate:2200000},{height:1080,label:'1080p · Full HD',bitrate:4000000},
 {height:1440,label:'1440p · 2K',bitrate:7500000},{height:2160,label:'2160p · 4K',bitrate:16000000},
 {height:2880,label:'2880p · 5K',bitrate:26000000},{height:4320,label:'4320p · 8K',bitrate:50000000},
 {height:6480,label:'6480p · 12K',bitrate:90000000},{height:8640,label:'8640p · 16K',bitrate:150000000}
].map(q=>Object.freeze({...q,width:Math.round(q.height*16/9),fps:q.height<=90?12:30})));
const VIDEO_QUALITY_EVENT='paksap-video-quality';
const VIDEO_QUALITY_KEY='paksap.video-quality.v1';
function normalizeVideoQuality(value){return value==='auto'||!VIDEO_QUALITY_OPTIONS.some(q=>String(q.height)===String(value))?'auto':String(value);}
let videoQualityPreference='auto';
function getVideoQualityPreference(){try{return normalizeVideoQuality(globalThis.localStorage?.getItem(VIDEO_QUALITY_KEY)??videoQualityPreference);}catch{return videoQualityPreference;}}
function setVideoQualityPreference(value){videoQualityPreference=normalizeVideoQuality(value);try{globalThis.localStorage?.setItem(VIDEO_QUALITY_KEY,videoQualityPreference);}catch{}try{globalThis.dispatchEvent?.(new Event(VIDEO_QUALITY_EVENT));}catch{}}
function manualVideoProfile(height){return VIDEO_QUALITY_OPTIONS.find(q=>q.height===height&&height>0);}
/** @param {number|null} [peerLimit] */
function resolveManualVideoHeight(value,autoTier,observation={},peerLimit=null,peerCount=1,policy=deviceMediaPolicy()){
 const selection=normalizeVideoQuality(value);
 if(selection==='auto')return null;
 const requested=Number(selection);if(requested===0)return 0;
 let ceiling=requested;
 const autoHeight=MEDIA_TIERS[clampTier(autoTier)].height;
 // Never force large encodes on a strained device or on a receiver asking for smaller frames.
 if(policy.constrained||policy.dataSaver||observation.cpuLimited||observation.encodeOverloaded||observation.audioLoss>=5||observation.audioConcealedPercent>=4)ceiling=Math.min(ceiling,autoHeight);
 if(peerLimit!==null&&peerLimit<MEDIA_TIERS.length-1)ceiling=Math.min(ceiling,MEDIA_TIERS[clampTier(peerLimit)].height);
 if(peerCount>1)ceiling=Math.min(ceiling,peerCount>=5?360:peerCount>=3?720:1080);
 const capacity=finite(observation.availableKbps);
 if(capacity===null)ceiling=Math.min(ceiling,1080);
 else{
  const budget=Math.max(0,(capacity-90)*.78*1000/Math.max(1,peerCount));
  const supported=VIDEO_QUALITY_OPTIONS.filter(q=>q.height>0&&q.bitrate<=budget).at(-1);
  ceiling=Math.min(ceiling,supported?.height??90);
 }
 if(observation.bandwidthLimited||observation.outboundLoss>=5)ceiling=Math.min(ceiling,autoHeight);
 return VIDEO_QUALITY_OPTIONS.filter(q=>q.height>0&&q.height<=ceiling).at(-1)?.height??90;
}
const clampTier=(n)=>Number.isInteger(n)?Math.max(0,Math.min(MEDIA_TIERS.length-1,n)):2;
const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
function deviceMediaPolicy(nav=typeof navigator==='undefined'?{}:navigator){
 const memory=finite(nav.deviceMemory),cores=finite(nav.hardwareConcurrency);
 const constrained=(memory!==null&&memory<=2)||(cores!==null&&cores<=2);
 const modest=(memory!==null&&memory<=4)||(cores!==null&&cores<=4);
 const powerful=memory!==null&&memory>=8&&cores!==null&&cores>=8;
 // Absent browser hints are not evidence that the device is powerful.
 const maxTier=constrained?2:modest?3:powerful?5:4;
 const connection=nav.connection||nav.mozConnection||nav.webkitConnection;
 const dataSaver=connection?.saveData===true||['slow-2g','2g'].includes(connection?.effectiveType);
 const slow=connection?.effectiveType==='3g';
 // Use fewer pixels instead of intentionally capping low-end cameras below 30 FPS.
 const startTier=Math.min(maxTier,dataSaver||constrained?0:slow?1:powerful?4:modest?2:3);
 const cap=dataSaver?Math.min(2,maxTier):maxTier;
 return {maxTier:cap,startTier:Math.min(startTier,cap),receiveTier:cap,constrained,dataSaver};
}
/** Detect the actual handheld platform, independent of window width or installation. */
function cameraCaptureProfile(nav=typeof navigator==='undefined'?{}:navigator,display=typeof window==='undefined'?{}:window){
 const ua=nav.userAgent||'',data=nav.userAgentData;
 const handheld=Boolean(data?.mobile||/Android|iPhone|iPad|iPod|PAKSAPAndroid\//i.test(ua)||/^(Android|iOS)$/i.test(data?.platform||'')||(nav.platform==='MacIntel'&&(nav.maxTouchPoints||0)>1));
 const orientation=display.screen?.orientation?.type||'';
 const width=display.innerWidth||display.screen?.width,height=display.innerHeight||display.screen?.height;
 const portrait=handheld&&(orientation.startsWith('portrait')||(!orientation.startsWith('landscape')&&(!width||!height||height>=width)));
 // Prefer the camera's uncropped sensor output when the browser supports it.
 const uncropped=nav.mediaDevices?.getSupportedConstraints?.()?.resizeMode===true;
 return {handheld,portrait,uncropped};
}
/** @param {string|null} [facing] @param {boolean} [portrait] */
function tierConstraints(tier,facing=undefined,portrait=undefined,bounded=true,profile=cameraCaptureProfile()){
 const p=MEDIA_TIERS[clampTier(tier)],usePortrait=portrait??profile.portrait,w=usePortrait?p.height:p.width,h=usePortrait?p.width:p.height;
 const preferredFacing=facing===undefined?(profile.handheld?'user':null):facing;
 return {width:bounded?{ideal:w,max:w}:{ideal:w},height:bounded?{ideal:h,max:h}:{ideal:h},frameRate:{ideal:p.fps,max:p.fps},...(preferredFacing?{facingMode:{ideal:preferredFacing}}:{}),...(profile.uncropped?{resizeMode:{ideal:'none'}}:{})};
}
const AUDIO_CAPTURE={echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:{ideal:1}};
const unsupportedCapture=error=>['OverconstrainedError','ConstraintNotSatisfiedError','TypeError'].includes(error?.name);
async function captureAdaptiveMedia(devices,video,policy=deviceMediaPolicy(),profile=cameraCaptureProfile()){
 const audioOnly=async()=>{try{return await devices.getUserMedia({audio:AUDIO_CAPTURE,video:false});}catch(error){if(!unsupportedCapture(error))throw error;return devices.getUserMedia({audio:true,video:false});}};
 if(!video)return audioOnly();
 try{return await devices.getUserMedia({audio:AUDIO_CAPTURE,video:tierConstraints(policy.startTier,undefined,undefined,true,profile)});}catch(error){
  // Older browsers sometimes reject optional microphone constraints or video
  // bounds, even though both devices work. Preserve video where supported.
  if(unsupportedCapture(error)){
   const soft=tierConstraints(policy.startTier,undefined,undefined,false,profile);
   for(const constraints of [{audio:AUDIO_CAPTURE,video:soft},{audio:true,video:soft},{audio:true,video:true}]){
    try{
     const stream=await devices.getUserMedia(constraints);
     for(const track of stream.getVideoTracks?.()||[])await adaptCapture(track,policy.startTier);
     return stream;
    }catch(retryError){if(!unsupportedCapture(retryError))break;}
   }
  }
  // Never fake an audio track or bypass a permission denial.
  return audioOnly();
 }
}
// Below the smallest negotiated tier, limit the sender without changing the
// peer's 0..5 budget protocol or stopping/reopening a device's camera.
const LOW_RATE_VIDEO={
 low:{width:256,height:144,fps:30,bitrate:104000},
 narrow:{width:160,height:90,fps:6,bitrate:32000},
 // 1 KB/s is a video payload target. Speech and packet headers are extra.
 sparse:{width:160,height:90,fps:2,bitrate:8000},
 speech:{width:160,height:90,fps:5,bitrate:16000}
};
function newMediaAdaptation(policy=deviceMediaPolicy()){
 return {tier:policy.startTier,receiveTier:policy.receiveTier,weak:0,good:0,decodeBad:0,decodeGood:0,lastChange:0,lastReceiveChange:0,
  mode:'normal',modeSince:0,recovery:0};
}
function adaptUplink(s,o,now){
 const kbps=finite(o.availableKbps);
 const change=mode=>{s.mode=mode;s.modeSince=now;s.recovery=0;};
 const voiceTrouble=o.audioLoss>=5||o.audioConcealedPercent>=4||o.disconnected===true;
 const clearVoice=finite(o.audioLoss)!==null&&o.audioLoss<2&&!voiceTrouble;
 // The candidate pair reports the budget for *all* streams. A small number
 // of bytes sent on a static scene is not evidence of a small budget.
 if(s.mode==='speech'){
  // With video paused the estimate may reflect audio alone. After clean
  // audio samples try a small video stream on the existing camera track.
  s.recovery=clearVoice&&kbps!==null&&kbps>=20?s.recovery+1:0;
  if(voiceTrouble)return;
  if(kbps!==null&&kbps>=90)change(kbps>=190?'low':'narrow');
  else if(s.recovery>=3||(kbps!==null&&kbps>=35&&now-s.modeSince>=12000))change('sparse');
  else if(kbps===null&&now-s.modeSince>=12000)change('narrow');
  return;
 }
 if(s.mode==='sparse'){
  if(voiceTrouble||kbps!==null&&kbps<20){change('speech');return;}
  // A capped encoder can stop raising the estimate around 80 kbps.
  // Step up at 75 and step back down below 60 to avoid oscillating.
  s.recovery=kbps!==null&&kbps>=75?s.recovery+1:0;
  if(s.recovery>=2)change(kbps>=190?'low':'narrow');
  else if(kbps===null&&now-s.modeSince>=12000)change('narrow');
  return;
 }
 if(kbps===null){
  // A new route can stop reporting a capacity estimate. Relinquish temporary
  // caps after a grace period and leave the basic tier to WebRTC.
  if(s.mode!=='normal'&&now-s.modeSince>=15000&&o.disconnected!==true)change('normal');
  s.recovery=0;return;
 }
 if(kbps<90){
  if(voiceTrouble||kbps<35||(kbps<60&&!clearVoice))change('speech');
  else if(s.mode==='narrow'&&kbps>=60)s.recovery=0;
  else change('sparse');
  return;
 }
 if(kbps<155&&s.mode!=='narrow'){change('narrow');return;}
 if(kbps<350&&s.mode==='normal'){change('low');return;}
 if(s.mode==='normal')return;
 const clear=kbps>=(s.mode==='narrow'?190:400)&&!(o.audioLoss>=5)&&!(o.outboundLoss>=5);
 s.recovery=clear?s.recovery+1:0;
 if(s.recovery>=2)change(kbps>=400?'normal':'low');
}
function mediaBudgetTier(availableKbps){
 if(finite(availableKbps)===null)return null;
 // Leave space for speech, control packets and congestion-control headroom.
 const videoBudget=Math.max(0,(availableKbps-90)*0.78*1000);
 let tier=0;for(let n=1;n<MEDIA_TIERS.length;n++)if(MEDIA_TIERS[n].bitrate<=videoBudget)tier=n;
 return tier;
}
/** @param {number|null} [peerLimit] */
function advanceMediaAdaptation(previous,observation,policy=deviceMediaPolicy(),peerLimit=null,now=Date.now(),timing={}){
 const o=observation||{},max=Math.min(clampTier(policy.maxTier),peerLimit===null?5:clampTier(peerLimit));
 const s={...previous,tier:Math.min(clampTier(previous.tier),max),receiveTier:Math.min(clampTier(previous.receiveTier),clampTier(policy.receiveTier))};
 adaptUplink(s,o,now);
 const network=mediaBudgetTier(o.availableKbps);
 const audioConcealed=finite(o.audioConcealedPercent);
 const audioBad=finite(o.audioLoss)!==null&&o.audioLoss>=5||audioConcealed!==null&&audioConcealed>=4;
 const inboundVoiceBad=o.inboundVideoActive===true&&(o.inboundAudioLoss>=5||audioConcealed!==null&&audioConcealed>=4);
 const inboundVoiceSevere=inboundVoiceBad&&(o.inboundAudioLoss>=12||audioConcealed!==null&&audioConcealed>=10);
 const packetBad=finite(o.outboundLoss)!==null&&o.outboundLoss>=5;
 // Compare actual encoded cadence with the source and current target only
 // when the browser reports resource pressure; static scenes need fewer frames.
 const expectedFps=finite(o.sourceFps)===null?null:Math.min(o.sourceFps,MEDIA_TIERS[s.tier].fps);
 const motionStarved=expectedFps!==null&&expectedFps>=12&&finite(o.encodedFps)!==null&&o.encodedFps<expectedFps*.85&&(o.cpuLimited===true||o.bandwidthLimited===true||o.encodeOverloaded===true);
 const overloaded=o.cpuLimited===true||o.encodeOverloaded===true;
 const bandwidth=o.bandwidthLimited===true&&(network===null||network<s.tier)||(network!==null&&network<s.tier)||packetBad||motionStarved;
 // RTT by itself is not a reason to ruin picture quality across oceans.
 const bad=overloaded||bandwidth||audioBad;
 const severe=motionStarved||audioBad&&(o.audioLoss>=12||audioConcealed!==null&&audioConcealed>=10)||network!==null&&network<=s.tier-2;
 const measured=o.measured===true;
 const nextTier=Math.min(max,s.tier+1);
 const enoughForNext=network!==null?network>=nextTier:finite(o.outgoingVideoKbps)!==null&&o.outgoingVideoKbps>=MEDIA_TIERS[s.tier].bitrate/1000*.65;
 s.weak=bad?s.weak+1:0;s.good=!bad&&measured&&enoughForNext?s.good+1:0;
 if(s.tier!==previous.tier){s.lastChange=now;s.good=0;}
 if(s.mode!=='normal'&&s.tier>0){
   s.tier=0;s.lastChange=now;s.weak=0;s.good=0;
 }else if(bad&&s.tier>0&&(severe||s.weak>=2)){
   const drop=overloaded?Math.max(0,s.tier-1):network===null?Math.max(0,s.tier-1):Math.min(s.tier-1,network);
   s.tier=Math.max(0,drop-(audioBad&&s.tier>2?1:0));s.lastChange=now;s.weak=0;s.good=0;
 }else if(s.mode==='normal'&&s.good>=(timing.goodSamples??5)&&s.tier<max&&now-s.lastChange>=(timing.upshiftMs??12000)){
   s.tier++;s.lastChange=now;s.good=0;s.weak=0;
 }
 // A low-end receiver asks its authenticated peer to lower the video stream.
 // Reduce quickly on decoding strain, increase only after sustained recovery.
 const inboundStrain=o.decodeOverloaded===true||inboundVoiceBad;
 s.decodeBad=inboundStrain?s.decodeBad+1:0;
 s.decodeGood=o.decodingMeasured===true&&!inboundStrain?s.decodeGood+1:0;
 if((s.decodeBad>=2||inboundVoiceSevere)&&s.receiveTier>0){s.receiveTier--;s.lastReceiveChange=now;s.decodeBad=0;s.decodeGood=0;}
 else if(s.decodeGood>=8&&s.receiveTier<policy.receiveTier&&now-s.lastReceiveChange>=20000){s.receiveTier++;s.lastReceiveChange=now;s.decodeGood=0;s.decodeBad=0;}
 return s;
}
// Avoid reconfiguring physical cameras during a short-lived network downgrade.
// Use sender scaling first; retune capture for sustained CPU trouble or upgrades.
function shouldRetuneCapture(previousTier,nextTier,o){return nextTier>previousTier||o?.cpuLimited===true||o?.encodeOverloaded===true;}
// Connectivity checks can momentarily mark the selected, active path
// in-progress. Don't lose its estimate or treat an unselected path as live.
function activeSelectedPair(transport,byId){
 const pair=byId.get(transport.selectedCandidatePairId);
 if(pair?.type!=='candidate-pair')return;
 if(pair.state==='succeeded'||(pair.state==='in-progress'&&pair.nominated===true&&
    transport.dtlsState==='connected'&&pair.bytesReceived>0&&pair.bytesSent>0))return pair;
}
function mediaObservation(iterable,previous=new Map()){
 const rows=[...iterable],byId=new Map(rows.map(r=>[r.id,r])),history=new Map();
 const o={availableKbps:null,rttMs:null,audioLoss:null,inboundAudioLoss:null,audioConcealedPercent:null,inboundVideoActive:false,outboundLoss:null,outgoingVideoKbps:null,sourceFps:null,encodedFps:null,cpuLimited:false,bandwidthLimited:false,encodeOverloaded:false,decodeOverloaded:false,decodingMeasured:false,measured:false};
 const pair=rows.filter(r=>r.type==='transport').map(r=>activeSelectedPair(r,byId)).find(Boolean)||rows.find(r=>r.type==='candidate-pair'&&r.nominated&&r.state==='succeeded');
 if(pair){const b=finite(pair.availableOutgoingBitrate),rtt=finite(pair.currentRoundTripTime);o.availableKbps=b===null?null:Math.round(b/1000);o.rttMs=rtt===null?null:Math.round(rtt*1000);o.measured=b!==null||rtt!==null;}
 let videoRate=0,videoRateKnown=false;
 for(const r of rows){
  const kind=r.kind||r.mediaType;
  if(!['outbound-rtp','inbound-rtp','remote-inbound-rtp'].includes(r.type)||!['audio','video'].includes(kind)||typeof r.id!=='string')continue;
  const fields={time:finite(r.timestamp),encoded:finite(r.framesEncoded),decoded:finite(r.framesDecoded),receivedFrames:finite(r.framesReceived),dropped:finite(r.framesDropped),encodeTime:finite(r.totalEncodeTime),decodeTime:finite(r.totalDecodeTime),sent:finite(r.bytesSent),received:finite(r.packetsReceived),lost:finite(r.packetsLost),freezes:finite(r.freezeCount),concealed:finite(r.concealedSamples),audioSamples:finite(r.totalSamplesReceived)};
  history.set(r.id,fields);const old=previous.get(r.id);
  const delta=k=>old&&fields[k]!==null&&old[k]!==null&&fields[k]>=old[k]?fields[k]-old[k]:null;
  const ms=delta('time');
  if(r.type==='outbound-rtp'&&kind==='video'){
   o.cpuLimited||=r.qualityLimitationReason==='cpu';o.bandwidthLimited||=r.qualityLimitationReason==='bandwidth';
   const frames=delta('encoded'),time=delta('encodeTime'),sent=delta('sent');
   const source=byId.get(r.mediaSourceId),sourceFps=finite(source?.framesPerSecond);
   if(ms>=1000&&frames!==null&&sourceFps!==null){o.sourceFps=sourceFps;o.encodedFps=frames*1000/ms;}
   if(ms>0&&sent!==null){videoRate+=sent*8/ms;videoRateKnown=true;o.measured=true;}
   if(ms>0&&frames>0&&time!==null){o.encodeOverloaded||=time*1000/ms>.78;}
  }
  if(r.type==='inbound-rtp'&&kind==='video'){
   const frames=delta('decoded'),dropped=delta('dropped'),time=delta('decodeTime');
   if(ms>0&&frames>0&&time!==null){o.decodingMeasured=true;o.decodeOverloaded||=time*1000/ms>.72;}
   // Frames dropped despite low packet loss can indicate rendering/decoder load.
   const rec=delta('received'),lost=delta('lost'),lowLoss=rec!==null&&lost!==null&&rec+lost>0&&lost/(rec+lost)<.02;
   if(frames!==null&&dropped!==null&&frames+dropped>0){o.decodingMeasured=true;o.decodeOverloaded||=lowLoss&&dropped/(frames+dropped)>.18;}
   const arrived=delta('receivedFrames');
   o.inboundVideoActive||=rec>0||arrived>0||frames>0;
   // A decoder that stalls completely may report zero decoded/dropped frames.
   // Count complete received frames instead of treating that as healthy.
   if(ms>=1500&&arrived!==null&&arrived>=3&&frames===0&&lowLoss){o.decodingMeasured=true;o.decodeOverloaded=true;}
   if(delta('freezes')>0&&lowLoss&&(frames>0||arrived>0))o.decodeOverloaded=true;
  }
  if((r.type==='inbound-rtp'&&kind==='audio')||r.type==='remote-inbound-rtp'){
   const received=delta('received'),lost=delta('lost'),fraction=finite(r.fractionLost);
   const loss=received!==null&&lost!==null&&received+lost>0?100*lost/(received+lost):fraction!==null&&fraction<=1?fraction*100:null;
   if(loss!==null){
    if(kind==='audio'){o.audioLoss=Math.max(o.audioLoss??0,loss);if(r.type==='inbound-rtp')o.inboundAudioLoss=Math.max(o.inboundAudioLoss??0,loss);}
    else if(r.type==='remote-inbound-rtp')o.outboundLoss=Math.max(o.outboundLoss??0,loss);
    o.measured=true;
   }
   if(kind==='audio'&&r.type==='inbound-rtp'){
    const concealed=delta('concealed'),samples=delta('audioSamples');
    if(concealed!==null&&samples>0){o.audioConcealedPercent=Math.max(o.audioConcealedPercent??0,Math.min(100,100*concealed/samples));o.measured=true;}
   }
  }
 }
 if(videoRateKnown)o.outgoingVideoKbps=Math.round(videoRate);
 return {observation:o,history};
}
/** A bounded synthetic media stress test uses actual interval counters.
 * Optional stats must never be reported as measured when absent. */
function inspectMediaInterval(before,after,elapsed,video=false){
 const delta=key=>finite(before[key])!==null&&finite(after[key])!==null&&after[key]>=before[key]?after[key]-before[key]:null;
 const seconds=elapsed/1000,packets=delta('audioPackets'),audio=delta('audio'),frames=delta('frames'),videoBytes=delta('video');
 const lost=delta('audioLost'),concealed=delta('concealed'),samples=delta('audioSamples'),energy=delta('energy'),freezes=delta('freezes');
 const concealment=concealed!==null&&samples>0?100*concealed/samples:null;
 const loss=lost!==null&&packets!==null&&packets+lost>0?100*lost/(packets+lost):null;
 const fps=frames===null||seconds<=0?null:frames/seconds;
 // RTP packetization intervals vary (e.g. 20-60 ms). Use decoded sample
 // throughput against the negotiated audio clock rather than a packet-rate
 // assumption. A muted sink is not proof of decoded audible signal.
 const clockRate=finite(after.audioClockRate),sampleRate=samples===null||seconds<=0?null:samples/seconds;
 const signal=finite(after.signalRms);
 const samplesFlow=sampleRate!==null&&clockRate>0?sampleRate>=clockRate*.8:packets>0&&seconds>0&&packets/seconds>=8;
 const signalFlow=signal!==null?signal>.0001:energy!==null&&energy>0;
 const strict=concealment!==null&&loss!==null&&sampleRate!==null&&clockRate>0&&signal!==null&&(!video||freezes!==null);
 const ok=seconds>=1.5&&after.direct&&audio>0&&samplesFlow&&signalFlow&&(loss===null||loss<=2)&&(concealment===null||concealment<=2)&&(!video||videoBytes>0&&fps!==null&&fps>=27&&(freezes===null||freezes===0));
 return {ok,strict,fps,concealment,loss,freezes,sampleRate,clockRate,signal,packetRate:seconds>0&&packets!==null?packets/seconds:null};
}
const mediaSenderWork=new WeakMap(),mediaTrackWork=new WeakMap(),mediaTrackTier=new WeakMap();
const audioConfigured=new WeakMap(),pausedVideo=new WeakSet(),resumePending=new WeakSet();
function needsMediaUpdate(pc,last,next){
 return next.mode!==last.mode||next.tier!==last.tier||pc.getSenders().some(sender=>resumePending.has(sender));
}
function serializeMedia(map,key,work){
 const previous=map.get(key)||Promise.resolve(),next=previous.catch(()=>{}).then(work);map.set(key,next);
 return next.finally(()=>{if(map.get(key)===next)map.delete(key);});
}
function trackSettings(track){try{return track.getSettings?.()||{};}catch{return {};}}
/** @param {number|null} [manualHeight] */
function adaptCapture(track,tier,manualHeight=null){
 if(typeof track?.applyConstraints!=='function')return Promise.resolve();
 return serializeMedia(mediaTrackWork,track,async()=>{
  const profile=manualVideoProfile(manualHeight),key=profile?'manual:'+manualHeight:tier;
  if(track.readyState==='ended'||mediaTrackTier.get(track)===key)return;
  const settings=trackSettings(track),portrait=finite(settings.width)!==null&&finite(settings.height)!==null&&settings.width<settings.height;
  const constraints=bounded=>{
   if(!profile)return tierConstraints(tier,null,portrait,bounded);
   let caps={};try{caps=track.getCapabilities?.()||{};}catch{}
   const w=Math.min(portrait?profile.height:profile.width,caps.width?.max||Infinity),h=Math.min(portrait?profile.width:profile.height,caps.height?.max||Infinity);
   return {width:bounded?{ideal:w,max:w}:{ideal:w},height:bounded?{ideal:h,max:h}:{ideal:h},frameRate:{ideal:profile.fps,max:profile.fps}};
  };
  try{await track.applyConstraints(constraints(true));mediaTrackTier.set(track,key);}
  catch{try{await track.applyConstraints(constraints(false));mediaTrackTier.set(track,key);}catch{/* Keep existing track; sender caps still apply. */}}
 });
}
/** @param {{screenSharing?:boolean,capture?:boolean,mode?:string,manualHeight?:number|null}} [options] */
async function applyMediaTier(pc,tier,{screenSharing=false,capture=true,mode='normal',manualHeight=/** @type {number|null} */(null)}={}){
 // Camera resolution selection never changes a screen-sharing sender.
 if(screenSharing)manualHeight=null;
 const t=clampTier(tier),p=LOW_RATE_VIDEO[mode]||manualVideoProfile(manualHeight)||MEDIA_TIERS[t],senders=pc.getSenders();
 await Promise.all(senders.map(sender=>serializeMedia(mediaSenderWork,sender,async()=>{
  const track=sender.track;if(!track||track.readyState==='ended')return;
  if(track.kind==='audio'){
   try{if('contentHint' in track)track.contentHint='speech';}catch{}
   const cap=mode==='speech'||mode==='sparse'?10000:mode==='narrow'?16000:null;
   const prior=audioConfigured.get(sender);
   if(prior?.cap===cap)return;
   // Some engines support bitrate priority but reject network priority.
   for(const style of ['network','priority','rate']){
    if(sender.track!==track)return;
    try{
     const params=sender.getParameters();
     if(!params.encodings?.length)return;
     const original=prior?.original??params.encodings.map(e=>e.maxBitrate);
     params.encodings.forEach((e,i)=>{
      if(style!=='rate')e.priority='high';
      if(style==='network')e.networkPriority='high';
      if(cap!==null)e.maxBitrate=Math.min(original[i]??cap,cap);
      else if(original[i]!==undefined)e.maxBitrate=original[i];
      else delete e.maxBitrate;
     });
     await sender.setParameters(params);audioConfigured.set(sender,{cap,original});break;
    }catch{/* Keep browser defaults if neither option is supported. */}
   }
   return;
  }
  if(track.kind!=='video')return;
  const preserveDetail=screenSharing||mode==='sparse'||mode==='narrow'||mode==='low';
  try{track.contentHint=screenSharing?'detail':preserveDetail?'':'motion';}catch{}
  if(capture&&!screenSharing&&mode==='normal'&&manualHeight!==0)await adaptCapture(track,t,manualHeight);
  if(sender.track!==track)return;
  const settings=trackSettings(track);
  // Bound actual encoder pixels even if capture constraints are ignored.
  const short=Math.min(settings.width||p.width,settings.height||p.height),long=Math.max(settings.width||p.width,settings.height||p.height);
  const scale=screenSharing?1:Math.min(16,Math.max(1,long/p.width,short/p.height));
  const fps=screenSharing?Math.min(p.fps,t<=1?8:15):p.fps;
  const actualHeight=Math.min(settings.width||1920,settings.height||1080);
  const actualProfile=VIDEO_QUALITY_OPTIONS.find(q=>q.height>=actualHeight&&q.height>0);
  const bitrate=manualHeight>0&&actualProfile?Math.min(p.bitrate,actualProfile.bitrate):p.bitrate;
  const pause=mode==='speech'||manualHeight===0;
  const styles=['full','motion','scaled','rate','bitrate'];
  if(pause||pausedVideo.has(sender))styles.push('active');
  if(pause&&manualHeight!==0)styles.push('limit');
  if(!pause&&pausedVideo.has(sender))resumePending.add(sender);
  for(const style of styles){
   if(sender.track!==track)return;
   try{
    const params=sender.getParameters();if(!params.encodings?.length){if(manualHeight===0)track.enabled=false;return;}
    for(const e of params.encodings){
     if(style==='limit'){e.maxBitrate=bitrate;continue;}
     if(pause||pausedVideo.has(sender))e.active=!pause;
     if(style==='active')continue;
     e.maxBitrate=bitrate;
     if(style!=='bitrate')e.maxFramerate=fps;
     if(['full','motion','scaled'].includes(style))e.scaleResolutionDownBy=scale;
     if(style==='full'){e.priority='low';e.networkPriority='low';}
    }
    if(style==='full'||style==='motion')params.degradationPreference=preserveDetail?'maintain-resolution':'maintain-framerate';
    await sender.setParameters(params);
    if(pause&&style!=='limit')pausedVideo.add(sender);else pausedVideo.delete(sender);
    resumePending.delete(sender);
    return;
   }catch{/* Retry with fresh parameters on older implementations. */}
  }
  // On a legacy browser refusing encoding.active, suppress camera frames.
  // Do not automatically enable a disabled track: only the user may enable camera.
  if(manualHeight===0)track.enabled=false;
 })));
}
function groupMediaTier(policy,peerCount){
 return Math.min(policy.startTier,peerCount>=5?1:peerCount>=2?2:3);
}
export {activeSelectedPair,VIDEO_QUALITY_OPTIONS,VIDEO_QUALITY_EVENT,normalizeVideoQuality,getVideoQualityPreference,setVideoQualityPreference,resolveManualVideoHeight,manualVideoProfile,MEDIA_TIERS,clampTier,deviceMediaPolicy,cameraCaptureProfile,tierConstraints,AUDIO_CAPTURE,captureAdaptiveMedia,newMediaAdaptation,advanceMediaAdaptation,mediaBudgetTier,mediaObservation,applyMediaTier,needsMediaUpdate,groupMediaTier,adaptCapture,shouldRetuneCapture,inspectMediaInterval};
