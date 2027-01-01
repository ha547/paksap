import { directCallCandidates, directRemoteDescription, initialIceStalled, isRelayCandidate } from './signalingRecovery';

export type DirectRoomSignal = { kind:string; sdp?:RTCSessionDescriptionInit; candidate?:RTCIceCandidateInit; round?:number };

// A room has exactly two members. Only the second arrival makes offers,
// even when the original pair later reconnects in a different order.
export function directRoomSession(
  pc:RTCPeerConnection, offerer:boolean, current:()=>boolean, send:(signal:DirectRoomSignal)=>void,
) {
  let busy=false, round=0, lastRetry=-Infinity;
  const early:RTCIceCandidateInit[]=[];
  const batch=directCallCandidates(pc,candidate=>{
    if(current())send({kind:'ice',candidate,round});
  });

  async function publish(sdp:RTCSessionDescriptionInit) {
    if(!current())return;
    if(round>1){
      const generation=round;
      return batch.restart(sdp,()=>current()&&round===generation,description=>send({kind:sdp.type,sdp:description,round}));
    }
    batch.pause();
    await pc.setLocalDescription(sdp);
    if(!current())return;
    send({kind:sdp.type,sdp:pc.localDescription??sdp,round});
    batch.announce();
  }
  // Keep the original media sections when the first offer or answer was
  // lost. Rolling back before the first answer can replace their media IDs.
  function repeatSetup() {
    const local=pc.localDescription;
    if(!current()||!local||!initialIceStalled(pc)||round!==1)return false;
    if(offerer&&(pc.remoteDescription||pc.signalingState!=='have-local-offer'))return false;
    if(!offerer&&pc.signalingState!=='stable')return false;
    send({kind:local.type,sdp:local,round});
    return true;
  }
  async function offer(restart:boolean) {
    if(!offerer||busy||!current())return;
    busy=true;
    try{
      if(pc.signalingState==='have-local-offer'&&restart)await pc.setLocalDescription({type:'rollback'});
      if(!current()||pc.signalingState!=='stable')return;
      early.length=0;
      round++;
      await publish(await pc.createOffer({iceRestart:restart}));
    }finally{busy=false;}
  }
  async function recover() {
    if(!current()||busy||!initialIceStalled(pc)||Date.now()-lastRetry<3000)return;
    lastRetry=Date.now();
    if(offerer){if(!repeatSetup())await offer(true);}
    else send({kind:'restart_request'});
  }
  async function receive(signal:DirectRoomSignal) {
    if(!current())return;
    const {kind,sdp,candidate}=signal;
    if(kind==='restart_request'){
      if(offerer)await recover();
      return;
    }
    if(kind==='ice'){
      if(!candidate||typeof candidate.candidate!=='string'||candidate.candidate.length>4000||
         isRelayCandidate(candidate.candidate)||signal.round!==undefined&&signal.round!==round)return;
      if(!pc.remoteDescription||pc.signalingState==='have-local-offer'){
        if(early.length<128)early.push(candidate);
      }else await pc.addIceCandidate(candidate).catch(()=>{});
      return;
    }
    if(!sdp||sdp.type!==kind||typeof sdp.sdp!=='string'||!sdp.sdp||sdp.sdp.length>60000)return;
    if(kind==='offer'&&!offerer){
      if(signal.round===round&&round===1){repeatSetup();return;}
      if(signal.round!==undefined&&(!Number.isSafeInteger(signal.round)||signal.round<=round))return;
      round=signal.round??round+1;
    }else if(kind!=='answer'||!offerer||pc.signalingState!=='have-local-offer'||
      signal.round!==undefined&&signal.round!==round)return;
    await pc.setRemoteDescription(directRemoteDescription(sdp));
    for(const ice of early.splice(0)){
      if(!current())return;
      await pc.addIceCandidate(ice).catch(()=>{});
    }
    if(kind==='offer'&&current())await publish(await pc.createAnswer());
  }
  return {batch,start:()=>offer(false),recover,receive,repeatSetup};
}
