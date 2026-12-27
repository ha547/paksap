// All quality observations, encoding settings and receive budgets remain on
// the two consenting endpoints. No quality telemetry or media reaches the API.
export const RANDOM_QUALITY_TIMING=Object.freeze({goodSamples:3,upshiftMs:4000});
const LABEL='paksap-random-media-v1';
/** @param {(quality:{mode:string,target:number,incoming:number|null})=>void} [onQuality] */
export function createRandomQuality(pc,adaptive,onQuality=()=>{},clock=Date.now){
 let state=adaptive.newMediaAdaptation(),history=new Map(),channel,closed=false,busy=false,initialized=false,lastSent=-1,lastSentAt=0,peerLimit=null,timer;
 const sendBudget=()=>{
  if(channel?.readyState!=='open'||channel.bufferedAmount>256)return;
  if(lastSent!==state.receiveTier||clock()-lastSentAt>=15000){
   try{channel.send(JSON.stringify({kind:'media-budget',tier:state.receiveTier}));lastSent=state.receiveTier;lastSentAt=clock();}catch{}
  }
 };
 function attach(c){
  if(!c||c.label!==LABEL||closed||channel){c?.close();return;}
  channel=c;c.onopen=sendBudget;c.onmessage=e=>{
   if(typeof e.data!=='string'||e.data.length>80)return;
   try{const msg=JSON.parse(e.data);if(msg.kind==='media-budget'&&Number.isInteger(msg.tier)&&msg.tier>=0&&msg.tier<adaptive.MEDIA_TIERS.length)peerLimit=msg.tier;}catch{}
  };
 }
 async function sample(){
  if(closed||busy||pc.connectionState!=='connected')return;
  busy=true;
  try{
   const policy=adaptive.deviceMediaPolicy();
   if(!initialized){await adaptive.applyMediaTier(pc,state.tier,{capture:true,mode:state.mode});initialized=true;}
   if(closed)return;
   const reports=await pc.getStats();if(closed)return;
   const rows=[...reports.values()],observed=adaptive.mediaObservation(rows,history);history=observed.history;
   const previous=state;
   state=adaptive.advanceMediaAdaptation(previous,observed.observation,policy,peerLimit,clock(),RANDOM_QUALITY_TIMING);
   if(adaptive.needsMediaUpdate(pc,previous,state)){
    await adaptive.applyMediaTier(pc,state.tier,{mode:state.mode,capture:adaptive.shouldRetuneCapture(previous.tier,state.tier,observed.observation)});
   }
   if(closed)return;
   sendBudget();
   const incoming=rows.find(r=>r.type==='inbound-rtp'&&(r.kind||r.mediaType)==='video'&&r.frameWidth>0&&r.frameHeight>0);
   onQuality({mode:state.mode,target:state.mode==='low'?144:state.mode==='narrow'?90:adaptive.MEDIA_TIERS[state.tier].height,incoming:incoming?Math.min(incoming.frameWidth,incoming.frameHeight):null});
  }catch{/* Older browsers keep built-in WebRTC congestion control. */}
  finally{busy=false;}
 }
 return {
  attach,open(initiator){
   if(initiator&&typeof pc.createDataChannel==='function'){try{attach(pc.createDataChannel(LABEL,{ordered:true}));}catch{}}
   else pc.ondatachannel=e=>attach(e.channel);
  },
  start(){if(closed||timer)return;void sample();timer=setInterval(sample,1000);timer.unref?.();},
  sample,
  close(){closed=true;clearInterval(timer);if(channel){channel.onmessage=null;channel.onopen=null;channel.close();}channel=undefined;pc.ondatachannel=null;},
 };
}
