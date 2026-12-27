import {createRandomQuality} from './random-quality.js?v=1';
// Explicitly consenting adult beta connection. Media goes directly between peers
// using DTLS-SRTP; the application server sees only bounded SDP/ICE signaling.
const abortAfter=ms=>typeof AbortSignal.timeout==='function'?AbortSignal.timeout(ms):undefined;
export async function betaRequest(path,body={},token=''){
 const res=await fetch('/api/random/'+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),cache:'no-store',signal:abortAfter(8000)});
 if(!res.ok){const err=Error('Request failed ('+res.status+')');err.status=res.status;try{err.blocked=(await res.json()).blocked===true;}catch{}throw err;}
 return res.status===204?null:res.json();
}
export function createBetaCall({stream,room,initiator,signal,onRemote,onState,adaptive=undefined,onQuality=undefined,Peer=globalThis.RTCPeerConnection}){
 const pc=new Peer({iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}]});
 const quality=adaptive?createRandomQuality(pc,adaptive,onQuality):undefined;
 let closed=false,waiting=[],queue=Promise.resolve(),outgoing=Promise.resolve(),failedTimer,connectionTimer;
 const notify=s=>{if(['connected','failed','closed'].includes(s))clearTimeout(connectionTimer);if(!closed)onState(s);};
 connectionTimer=setTimeout(()=>notify('failed'),30000);connectionTimer.unref?.();
 const send=s=>{outgoing=outgoing.then(()=>closed?undefined:signal(room,s));outgoing.catch(()=>notify('failed'));return outgoing;};
 for(const track of stream.getTracks())pc.addTrack(track,stream);
 quality?.open(initiator);
 pc.ontrack=e=>{if(!closed)onRemote(e.streams[0]||new MediaStream([e.track]));};
 pc.onicecandidate=e=>{if(e.candidate)void send({type:'ice',candidate:e.candidate.candidate,sdpMid:e.candidate.sdpMid,sdpMLineIndex:e.candidate.sdpMLineIndex}).catch(()=>notify('failed'));};
 pc.onconnectionstatechange=()=>{
  clearTimeout(failedTimer);
  if(pc.connectionState==='connected')quality?.start();
  if(pc.connectionState==='disconnected'){notify('reconnecting');failedTimer=setTimeout(()=>notify('failed'),7000);}
  else if(['failed','closed','connected','connecting'].includes(pc.connectionState))notify(pc.connectionState);
 };
 async function receive(s){
  if(closed)return;
  if(s.type==='ice'){const c={candidate:s.candidate,sdpMid:s.sdpMid,sdpMLineIndex:s.sdpMLineIndex};if(!pc.remoteDescription){if(waiting.length<24)waiting.push(c);}else await pc.addIceCandidate(c);return;}
  if((s.type==='offer'&&initiator)||(s.type==='answer'&&!initiator)||!['offer','answer'].includes(s.type))throw Error('Unexpected negotiation');
  await pc.setRemoteDescription({type:s.type,sdp:s.sdp});
  for(const c of waiting)await pc.addIceCandidate(c);waiting=[];
  if(s.type==='offer'){await pc.setLocalDescription(await pc.createAnswer());await send({type:'answer',sdp:pc.localDescription.sdp});}
 }
 return {
  async start(){if(!initiator||closed)return;await pc.setLocalDescription(await pc.createOffer());await send({type:'offer',sdp:pc.localDescription.sdp});},
  receive(s){queue=queue.then(()=>receive(s));queue.catch(()=>notify('failed'));return queue;},
  close(){if(closed)return;closed=true;quality?.close();waiting=[];clearTimeout(failedTimer);clearTimeout(connectionTimer);pc.close();},
 };
}
