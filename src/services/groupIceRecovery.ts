import {callIceNeedsRecovery} from './signalingRecovery';
import type {GroupSignal} from './groupCallProtocol';

// Only the initial offerer renegotiates a pair. Existing media, camera state,
// and the other participants' connections are left in place.
export function groupIceRecovery(
  pc: RTCPeerConnection,
  current: () => boolean,
  send: (packet: GroupSignal) => void,
  now: () => number = Date.now,
) {
  let nextAttempt = 0;
  let working = false;
  const interrupted = () => callIceNeedsRecovery(pc.connectionState, pc.iceConnectionState);
  return async (): Promise<boolean> => {
    if (working || !current() || !interrupted() || !pc.remoteDescription ||
        pc.signalingState !== 'stable' || now() < nextAttempt) return false;
    working = true;
    nextAttempt = now() + 12_000;
    try {
      const offer = await pc.createOffer({iceRestart: true});
      if (!current() || !interrupted() || pc.signalingState !== 'stable') return false;
      await pc.setLocalDescription(offer);
      if (!current()) return false;
      const sdp = pc.localDescription?.sdp;
      if (!sdp) throw Error('Missing group restart offer.');
      send({kind: 'offer', sdp: {type: 'offer', sdp}});
      return true;
    } catch {
      // A send can fail while the socket is closing. Discard our unsent
      // description so a later wake can negotiate again.
      if (current() && pc.localDescription?.type==='offer' && String(pc.signalingState)==='have-local-offer') {
        await pc.setLocalDescription({type: 'rollback'}).catch(()=>{});
      }
      return false;
    } finally {
      working = false;
    }
  };
}
