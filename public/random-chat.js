'use strict';
const el = id => document.getElementById(id);
let enabled = false, token = '', camera, timer, remoteExpiry, generation = 0, matched = false, starting = false;
const status = message => { el('status').textContent = message; };
function controls() {
  el('start').disabled = !enabled || !!token || starting || !el('adult').checked || !el('consent').checked;
  el('next').disabled = !token || starting;
  el('stop').disabled = !token && !starting;
  el('report').disabled = !token || !matched;
}
async function request(path, body, auth = token) {
  const r = await fetch('/api/random/' + path, {method:'POST', headers:{'Content-Type':'application/json', ...(auth ? {Authorization:'Bearer '+auth} : {})}, body:JSON.stringify(body||{}), cache:'no-store', signal:AbortSignal.timeout(7000)});
  if (!r.ok) throw Error('Request failed ('+r.status+')');
  return r.status === 204 ? null : r.json();
}
function hideRemote(message) { clearTimeout(remoteExpiry); el('remote').hidden=true; el('remote').removeAttribute('src'); el('remote-status').hidden=false; el('remote-status').textContent=message; }
function clearCamera() { camera?.getTracks().forEach(t=>t.stop()); camera=undefined; el('local').srcObject=null; el('local').hidden=true; el('local-status').hidden=false; }
async function end(action='leave') {
  generation++; clearTimeout(timer); const old=token; token=''; matched=false; starting=false; clearCamera(); hideRemote('No match connected'); controls();
  if(old) try { await request(action, {}, old); } catch {}
  status(action==='report'?'Report submitted if the connection was available. Session ended.':'Session ended.');
}
async function loop(g) {
  if(g!==generation || !token) return;
  try {
    const result=await request('poll');
    if(g!==generation) return;
    matched=result.matched; controls();
    if(result.frame && !result.peerPaused && /^data:image\/jpeg;base64,/.test(result.frame)) { el('remote').src=result.frame; el('remote').hidden=false; el('remote-status').hidden=true; clearTimeout(remoteExpiry); remoteExpiry=setTimeout(()=>hideRemote('Waiting for approved camera frames'),4000); }
    else hideRemote(matched?'Waiting for approved camera frames':'Looking for a match…');
    status(matched?(result.paused?'Camera sharing paused until safety checks pass.':'Connected · screened camera preview'):'Looking for a match…');
    if(matched && camera && el('local').videoWidth) {
      const v=el('local'), c=document.createElement('canvas'); c.width=Math.min(320,v.videoWidth); c.height=Math.max(1,Math.round(c.width*v.videoHeight/v.videoWidth));
      c.getContext('2d').drawImage(v,0,0,c.width,c.height);
      const result=await request('frame',{image:c.toDataURL('image/jpeg',.55)});
      if(g!==generation)return;
      if(result.paused)status('Camera sharing paused until safety checks pass.');
    }
    if(g===generation)timer=setTimeout(()=>loop(g),1100);
  } catch { if(g===generation){await end();status('Connection lost. Start again when ready.');} }
}
async function start() {
  if(el('start').disabled) return;
  starting=true; controls(); const g=++generation; status('Requesting camera permission…');
  try {
    const stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:320},height:{ideal:240}},audio:false});
    if(g!==generation){stream.getTracks().forEach(t=>t.stop());return;}
    camera=stream; el('local').srcObject=camera; el('local').hidden=false; el('local-status').hidden=true;
    const result=await request('start',{adult:el('adult').checked,consent:el('consent').checked});
    if(g!==generation){request('leave',{},result.token).catch(()=>{});return;}
    token=result.token; starting=false; controls(); loop(g);
  } catch {if(g===generation){await end();status('Unable to start. Check camera permission and try again.');}}
}
el('start').onclick=start; el('stop').onclick=()=>end(); el('next').onclick=async()=>{await end();start();};el('report').onclick=()=>end('report');
for(const id of ['adult','consent'])el(id).onchange=()=>{controls();if((token||starting)&&(!el('adult').checked||!el('consent').checked))void end();};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&(token||starting))void end();});
window.addEventListener('pagehide',()=>{clearCamera(); if(token)fetch('/api/random/leave',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:'{}',keepalive:true}).catch(()=>{});});
fetch('/api/random/status',{cache:'no-store'}).then(r=>r.json()).then(v=>{enabled=v.enabled===true;status(enabled?'Confirm the safety rules to start.':'Random video chat is not open yet. Safety screening must be activated before matching.');controls();}).catch(()=>status('Safety service unavailable. Matching is disabled.'));
