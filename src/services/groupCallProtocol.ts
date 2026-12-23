// No fixed per-room participant count. The server budgets aggregate mesh
// connections to protect availability; practical media capacity is device-dependent.
export const GROUP_CALL_CONNECTION_BUDGET=4096;
export const GROUP_RING_BATCH_SIZE=256;
export const GROUP_ROOM_ID=/^(?:grp_[a-f0-9]{32}|gpm_[a-f0-9]{32}_[a-zA-Z0-9_-]{1,128})$/;
export type GroupPeer={uid:string;name:string};
export type GroupSignal={kind:'offer'|'answer';sdp:RTCSessionDescriptionInit}|{kind:'ice';candidate:RTCIceCandidateInit};
export function validGroupSignal(v:unknown):v is GroupSignal{
  if(!v||typeof v!=='object')return false;
  const p=v as Record<string,unknown>;
  if(p.kind==='offer'||p.kind==='answer'){
    const s=p.sdp as Record<string,unknown>|undefined;
    return !!s&&s.type===p.kind&&typeof s.sdp==='string'&&s.sdp.length>0&&s.sdp.length<=48_000;
  }
  const c=p.candidate as Record<string,unknown>|undefined;
  return p.kind==='ice'&&!!c&&typeof c.candidate==='string'&&c.candidate.length<=2048&&
    (c.sdpMid==null||typeof c.sdpMid==='string'&&c.sdpMid.length<=128)&&
    (c.sdpMLineIndex==null||Number.isInteger(c.sdpMLineIndex)&&Number(c.sdpMLineIndex)>=0&&Number(c.sdpMLineIndex)<=32)&&
    (c.usernameFragment==null||typeof c.usernameFragment==='string'&&c.usernameFragment.length<=256);
}
export function parseGroupInvite(value:string):string|null{
  const input=value.trim();
  const match=input.match(/(?:^|[#?&]group=)(grp_[a-f0-9]{32})(?:$|&)/);
  return match&&GROUP_ROOM_ID.test(match[1])?match[1]:null;
}

export const GROUP_RING_TTL=45_000;
export const GROUP_RING_ID=/^call_[a-f0-9-]{36}$/i;
export type GroupRing={type:'group:ring';roomId:string;ringId:string;fromUid:string;expiresAt:number};
export function validGroupRing(v:unknown,now=Date.now()):v is GroupRing{
  if(!v||typeof v!=='object')return false;const r=v as GroupRing;
  return r.type==='group:ring'&&typeof r.roomId==='string'&&GROUP_ROOM_ID.test(r.roomId)&&
    typeof r.ringId==='string'&&GROUP_RING_ID.test(r.ringId)&&typeof r.fromUid==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(r.fromUid)&&
    Number.isSafeInteger(r.expiresAt)&&r.expiresAt>now&&r.expiresAt<=now+GROUP_RING_TTL+5000;
}
