// Direct WebRTC data transport. No media tracks, TURN, or application-server relay.
// The caller must put the independent on-device safety gate in front of every
// outbound and inbound media packet. Diagnostic traffic contains no media.
export function createDirectPeer({initiator,sendSignal,onPacket=()=>{},onState=()=>{},iceServers=[],Peer=globalThis.RTCPeerConnection}){
  if(typeof Peer!=='function')throw Error('Direct connections are unavailable on this browser.');
  const pc=new Peer({iceServers});
  let channel,closed=false,ice=[],operations=Promise.resolve(),outgoing=Promise.resolve();
  const fail=()=>{if(!closed)onState('failed');};
  const signal=(value)=>{outgoing=outgoing.then(()=>closed?undefined:sendSignal(value));outgoing.catch(fail);return outgoing;};
  const bind=(dc)=>{
    if(closed||channel||dc.label!=='paksap-screened-v1'){dc.close();return;}
    channel=dc;dc.binaryType='arraybuffer';
    dc.onopen=()=>onState('connected');
    dc.onclose=()=>{if(!closed)onState('disconnected');};
    dc.onerror=fail;
    dc.onmessage=e=>{if(!closed)onPacket(e.data);};
  };
  const accept=async(value)=>{
    if(closed)return;
    if(value.type==='ice'){
      const candidate={candidate:value.candidate,sdpMid:value.sdpMid,sdpMLineIndex:value.sdpMLineIndex};
      if(!pc.remoteDescription){if(ice.length<24)ice.push(candidate);return;}
      await pc.addIceCandidate(candidate);return;
    }
    if((value.type==='offer'&&initiator)||(value.type==='answer'&&!initiator)||!['offer','answer'].includes(value.type))throw Error('Unexpected negotiation message');
    if(!value.sdp||/(?:^|\r?\n)m=(?:audio|video) /i.test(value.sdp))throw Error('Raw media tracks are not permitted');
    await pc.setRemoteDescription({type:value.type,sdp:value.sdp});
    for(const c of ice)await pc.addIceCandidate(c);ice=[];
    if(value.type==='offer'){await pc.setLocalDescription(await pc.createAnswer());await signal({type:'answer',sdp:pc.localDescription.sdp});}
  };
  pc.onicecandidate=e=>{if(e.candidate)void signal({type:'ice',candidate:e.candidate.candidate,sdpMid:e.candidate.sdpMid,sdpMLineIndex:e.candidate.sdpMLineIndex}).catch(fail);};
  pc.ondatachannel=e=>bind(e.channel);
  pc.onconnectionstatechange=()=>{if(!closed&&['failed','disconnected','closed'].includes(pc.connectionState))onState(pc.connectionState);};
  if(initiator)bind(pc.createDataChannel('paksap-screened-v1',{ordered:true}));
  return {
    async start(){if(!initiator||closed)return;await pc.setLocalDescription(await pc.createOffer());await signal({type:'offer',sdp:pc.localDescription.sdp});},
    acceptSignal(value){operations=operations.then(()=>accept(value));operations.catch(fail);return operations;},
    send(data){if(closed||channel?.readyState!=='open'||channel.bufferedAmount>256*1024)return false;if(typeof data!=='string'&&!(data instanceof ArrayBuffer))return false;if((typeof data==='string'?new TextEncoder().encode(data).length:data.byteLength)>48*1024)return false;channel.send(data);return true;},
    close(){if(closed)return;closed=true;ice=[];channel?.close();pc.close();},
  };
}

// On-device round-trip diagnostic: two endpoints inside the same page, no STUN,
// no matchmaking server, no microphone/camera bytes, no outside peer.
export async function testLocalPeer({timeout=7000,Peer=globalThis.RTCPeerConnection}={}){
  let a,b,timer,resolve,reject;const done=new Promise((yes,no)=>{resolve=yes;reject=no;});const started=performance.now();
  const marker='PAKSAP-local-test-'+crypto.randomUUID();
  try{
    a=createDirectPeer({initiator:true,Peer,sendSignal:s=>b.acceptSignal(s),onState:s=>{if(s==='connected')a.send(marker);if(s==='failed')reject(Error('Local peer failed'));},onPacket:data=>{if(data===marker)resolve(Math.round(performance.now()-started));}});
    b=createDirectPeer({initiator:false,Peer,sendSignal:s=>a.acceptSignal(s),onState:s=>{if(s==='failed')reject(Error('Local peer failed'));},onPacket:data=>{if(data===marker)b.send(marker);}});
    timer=setTimeout(()=>reject(Error('Local connection timed out')),timeout);
    // Start and await the echo concurrently so timeout also covers negotiation.
    void a.start().catch(reject);
    return await done;
  }finally{clearTimeout(timer);a?.close();b?.close();}
}
