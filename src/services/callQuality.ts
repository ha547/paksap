// Camera capture and WebRTC transport statistics. All samples stay on-device.
import {applyMediaTier,deviceMediaPolicy,tierConstraints,captureAdaptiveMedia,clampTier} from './adaptiveMedia.js';
export {VIDEO_QUALITY_EVENT,getVideoQualityPreference,resolveManualVideoHeight,deviceMediaPolicy,tierConstraints,captureAdaptiveMedia,newMediaAdaptation,advanceMediaAdaptation,mediaObservation,needsMediaUpdate,groupMediaTier,MEDIA_TIERS,shouldRetuneCapture} from './adaptiveMedia.js';
export const adaptiveCameraConstraints=()=>tierConstraints(deviceMediaPolicy().startTier) as MediaTrackConstraints;
export const acquireCallMedia=(video:boolean)=>captureAdaptiveMedia(navigator.mediaDevices,video);
export const HD_CAMERA: MediaTrackConstraints = {
  width: { ideal: 1920 }, height: { ideal: 1080 },
  frameRate: { ideal: 30, max: 30 }, facingMode: { ideal: 'user' },
};

export type CallStats = {
  rttMs: number | null; bitrateKbps: number | null; resolution: string | null;
  receiveKbps: number | null; availableKbps: number | null; lossPercent: number | null;
  remoteResolution: string | null;
  mediaRoute: 'direct' | 'relay' | 'unknown';
  audioPacketsReceived: number | null;
  videoFramesDecoded: number | null;
  prioritizingAudio?: boolean;
  quality: 'measuring' | 'good' | 'weak';
};
export const EMPTY_CALL_STATS: CallStats = {
  rttMs: null, bitrateKbps: null, resolution: null, receiveKbps: null, availableKbps: null,
  lossPercent: null, remoteResolution: null, quality: 'measuring',
  mediaRoute: 'unknown', audioPacketsReceived: null, videoFramesDecoded: null,
};

// Keep the current tier across camera changes and upgrades. All operations
// share the sender serializer in adaptiveMedia; old WebViews retain native
// congestion control if optional encoder controls are unsupported.
const mediaTierByPc=new WeakMap<RTCPeerConnection,{tier:number;mode:string;manualHeight?:number|null}>();
export async function configureAdaptiveMediaQuality(pc:RTCPeerConnection,tier:number,screenSharing=false,capture=true,mode='normal',manualHeight:number|null=null):Promise<void>{
  const bounded=Math.min(deviceMediaPolicy().maxTier,clampTier(tier));
  mediaTierByPc.set(pc,{tier:bounded,mode,manualHeight});await applyMediaTier(pc,bounded,{screenSharing,capture,mode,manualHeight});
}
export async function configureVideoQuality(pc:RTCPeerConnection,preferResolution=true,screenSharing=false):Promise<void>{
  const previous=mediaTierByPc.get(pc)??{tier:deviceMediaPolicy().startTier,mode:'normal'};
  await configureAdaptiveMediaQuality(pc,preferResolution?previous.tier:Math.min(previous.tier,1),screenSharing,true,previous.mode,previous.manualHeight??null);
}

type Sample = { bytes: number; received: number; lost: number; time: number };
export type CallStatsHistory = Map<string, Sample>;
type Stat = { id: string; type: string; timestamp: number; [key: string]: unknown };
const numeric = (value: unknown): number | null => typeof value==='number' && Number.isFinite(value) ? value : null;
const dimensions = (r: Stat): string | null => {
  const w=numeric(r.frameWidth), h=numeric(r.frameHeight);
  return w && h && w>0 && h>0 ? `${w}×${h}` : null;
};

// Only an explicitly selected pair is evidence of the current media path.
// Check both ends of every transport. Do not expose addresses or candidate IDs.
function selectedRoute(transports:Stat[], byId:Map<string,Stat>):CallStats['mediaRoute'] {
  let complete=transports.length>0;
  for(const transport of transports){
    const pair=byId.get(String(transport.selectedCandidatePairId));
    if(pair?.type!=='candidate-pair'||pair.state!=='succeeded'){complete=false;continue;}
    for(const side of ['local','remote']){
      const candidate=byId.get(String(pair[side+'CandidateId']));
      if(candidate?.type!==side+'-candidate'){complete=false;continue;}
      const kind=candidate.candidateType;
      if(kind==='relay')return 'relay';
      if(kind!=='host'&&kind!=='srflx'&&kind!=='prflx')complete=false;
    }
  }
  return complete?'direct':'unknown';
}

export function summarizeCallStats(
  reports: Iterable<Stat>, previous: CallStatsHistory, connectionState: string,
  isVideo: boolean,
): { stats: CallStats; history: CallStatsHistory } {
  const rows=[...reports], byId=new Map(rows.map(r=>[r.id,r]));
  const next:CallStatsHistory=new Map();
  const result:CallStats={...EMPTY_CALL_STATS};
  const transports=rows.filter(r=>r.type==='transport');
  if(connectionState==='connected')result.mediaRoute=selectedRoute(transports,byId);
  // Retain the legacy nominated-pair fallback for quality estimates only.
  const selected=transports.map(r=>byId.get(String(r.selectedCandidatePairId))).find(r=>r?.type==='candidate-pair'&&r.state==='succeeded')
    || rows.find(r=>r.type==='candidate-pair'&&r.state==='succeeded'&&r.nominated===true);
  if(selected){
    const rtt=numeric(selected.currentRoundTripTime);
    const available=numeric(selected.availableOutgoingBitrate);
    result.rttMs=rtt!==null&&rtt>=0?Math.round(rtt*1000):null;
    result.availableKbps=available!==null&&available>=0?Math.round(available/1000):null;
  }
  let sent=0, recv=0, sentKnown=false, recvKnown=false, loss=0, received=0;
  for(const row of rows){
    const outgoing=row.type==='outbound-rtp', incoming=row.type==='inbound-rtp';
    if(!outgoing&&!incoming)continue;
    const kind=row.kind??row.mediaType;
    if(kind!=='audio'&&kind!=='video')continue;
    if(incoming){
      const count=numeric(kind==='audio'?row.packetsReceived:row.framesDecoded);
      if(count!==null&&count>=0){
        const field=kind==='audio'?'audioPacketsReceived':'videoFramesDecoded';
        result[field]=(result[field]??0)+count;
      }
    }
    const byteCount=numeric(outgoing?row.bytesSent:row.bytesReceived);
    if(byteCount===null||!Number.isFinite(row.timestamp))continue;
    const sample:Sample={bytes:byteCount,received:numeric(row.packetsReceived)??0,lost:numeric(row.packetsLost)??0,time:row.timestamp};
    next.set(row.id,sample);
    const old=previous.get(row.id);
    if(old&&sample.time>old.time&&sample.bytes>=old.bytes){
      // 8 * bytes / milliseconds is kilobits per second.
      const rate=(sample.bytes-old.bytes)*8/(sample.time-old.time);
      if(outgoing){sent+=rate;sentKnown=true;}else{
        recv+=rate;recvKnown=true;
        received+=Math.max(0,sample.received-old.received);
        loss+=Math.max(0,sample.lost-old.lost);
      }
    }
    if(kind==='video'){
      const resolution=dimensions(row);
      if(resolution){if(outgoing)result.resolution=resolution;else result.remoteResolution=resolution;}
    }
  }
  result.bitrateKbps=sentKnown?Math.round(sent):null;
  result.receiveKbps=recvKnown?Math.round(recv):null;
  result.lossPercent=received+loss>0?Math.round(loss/(received+loss)*1000)/10:null;
  const weak=connectionState==='disconnected'||connectionState==='failed'||connectionState==='closed'||
    (result.rttMs!==null&&result.rttMs>300)||(result.lossPercent!==null&&result.lossPercent>5)||
    (result.availableKbps!==null&&result.availableKbps<(isVideo?650:80));
  const measured=result.rttMs!==null||result.lossPercent!==null||result.availableKbps!==null;
  result.quality=weak?'weak':connectionState==='connected'&&measured?'good':'measuring';
  return {stats:result,history:next};
}
export function formatCallRate(kbps:number|null):string {
  return kbps===null?'—':kbps>=1000?`${(kbps/1000).toFixed(1)} Mbps`:`${kbps} kbps`;
}
