/** Local-only connection watchdog. Transport activity is not proof that an
 * unauthenticated WebSocket can route messages. Use independent deadlines. */
export const SIGNAL_CONNECT_TIMEOUT_MS = 15000;
export const SIGNAL_AUTH_TIMEOUT_MS = 20000;
export const SIGNAL_IDLE_TIMEOUT_MS = 45000;

export function signalingStalled(input:{
  now:number; readyState:number; createdAt:number; openedAt:number|null;
  lastSignalAt:number; authenticated:boolean; expectsAuthentication:boolean;
}):boolean {
  if(input.readyState===0)return input.now-input.createdAt>=SIGNAL_CONNECT_TIMEOUT_MS;
  if(input.readyState!==1)return false;
  if(!input.authenticated)return input.expectsAuthentication&&input.openedAt!==null&&input.now-input.openedAt>=SIGNAL_AUTH_TIMEOUT_MS;
  return input.now-input.lastSignalAt>=SIGNAL_IDLE_TIMEOUT_MS;
}

/** Only the current authenticated open socket may carry signaling or relays. */
export function authenticatedSocket<T extends {readyState:number}>(socket:T|null,registered:T|null):T|null {
  return socket&&socket===registered&&socket.readyState===1?socket:null;
}

// Best effort while the OS allows the app to execute. Visibility is not a
// prerequisite for an authenticated device to remain reachable.
export const SIGNAL_PING_INTERVAL_MS = 15000;
export function shouldPingSignaling(online:boolean,readyState:number,authenticated:boolean,now:number,lastPingAt:number):boolean {
  return online&&readyState===1&&authenticated&&now-lastPingAt>=SIGNAL_PING_INTERVAL_MS;
}
export function callIceNeedsRecovery(connectionState:string,iceConnectionState:string):boolean {
  return connectionState==='failed'||connectionState==='disconnected'||iceConnectionState==='failed'||iceConnectionState==='disconnected';
}

// A data channel can still report "open" while ICE cannot deliver its
// packets. Send recovery SDP and candidates via the existing authenticated
// signaling socket when the path being repaired is unusable.
export function preferCallSocket(type:unknown,pc:Pick<RTCPeerConnection,'connectionState'|'iceConnectionState'>):boolean {
  return type==='call:restart_request'||type==='call:restart_offer'||type==='call:restart_answer'||
    (type==='call:ice'&&!callMediaConnected(pc.connectionState,pc.iceConnectionState));
}

// An answered call may recover before its first media connection succeeds.
// Ringing/calling sessions cannot renegotiate: the recipient has not accepted.
export function callCanRecover(status:string|undefined):boolean {
  return status==='connecting'||status==='connected';
}

// Old WebViews may expose ICE state but not the aggregate connectionState.
// On newer engines never declare the call connected before DTLS completes.
export function callMediaConnected(connectionState:string|undefined,iceConnectionState:string):boolean {
  if(iceConnectionState==='failed'||iceConnectionState==='disconnected'||iceConnectionState==='closed')return false;
  return connectionState===undefined
    ? iceConnectionState==='connected'||iceConnectionState==='completed'
    : connectionState==='connected';
}

// Audio/video must only negotiate direct host/STUN-discovered candidates.
// Reject TURN URLs even if an ICE response contains mixed STUN/TURN entries.
export function directMediaIceServers(servers:readonly RTCIceServer[],fallback:readonly RTCIceServer[]=[]):RTCIceServer[] {
  const filter=(list:readonly RTCIceServer[])=>list.flatMap(server=>{
    const urls=(typeof server?.urls==='string'?[server.urls]:Array.isArray(server?.urls)?server.urls:[])
      .filter((url):url is string=>typeof url==='string'&&/^stuns?:[^\s]+$/i.test(url));
    return urls.length?[{urls}]:[];
  });
  const selected=filter(servers);
  return selected.length?selected:filter(fallback);
}


// Send the SDP with any candidates already gathered, even if subsequent
// trickle ICE messages are interrupted by mobile network/socket switching.
// A strict deadline keeps ringing responsive when a STUN endpoint is slow.
export function waitForCallIceGathering(pc:Pick<RTCPeerConnection,'iceGatheringState'|'addEventListener'|'removeEventListener'>,maxWaitMs=1200):Promise<void> {
  if(pc.iceGatheringState==='complete')return Promise.resolve();
  return new Promise(resolve=>{
    let timer:ReturnType<typeof setTimeout>;
    const finish=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',check);resolve();};
    const check=()=>{if(pc.iceGatheringState==='complete')finish();};
    timer=setTimeout(finish,maxWaitMs);
    pc.addEventListener('icegatheringstatechange',check);
    check();
  });
}

// A peer can stay in "new" or "checking" forever when its first candidates
// disappear during a network switch. No failure event is guaranteed.
type CallPath = Pick<RTCPeerConnection, 'connectionState'|'iceConnectionState'>;
export function initialIceStalled(pc:CallPath):boolean {
  if (pc.connectionState==='closed'||pc.iceConnectionState==='closed') return false;
  if (callMediaConnected(pc.connectionState,pc.iceConnectionState)) return false;
  // Give DTLS time to finish on a working candidate pair.
  return callIceNeedsRecovery(pc.connectionState,pc.iceConnectionState)||
    (pc.iceConnectionState!=='connected'&&pc.iceConnectionState!=='completed');
}

// Keep one deadline across all restarts. The caller creates the offer and
// the recipient requests it, so either end can run this with an older peer.
export function watchInitialCall(
  pc:CallPath, current:()=>boolean, retry:(attempt:number)=>void, fail:()=>void
):()=>void {
  const timers=[6000,15000,29000].map((delay,index)=>setTimeout(()=>{
    if(current()&&initialIceStalled(pc))retry(index+1);
  },delay));
  timers.push(setTimeout(()=>{
    if(current()&&!callMediaConnected(pc.connectionState,pc.iceConnectionState))fail();
  },45000));
  return ()=>timers.forEach(timer=>clearTimeout(timer));
}
