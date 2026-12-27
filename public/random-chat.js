'use strict';
// No camera or microphone is requested while on-device safety models and
// age assurance are unavailable. Never silently fall back to a media relay.
const el=id=>document.getElementById(id);
const status=message=>{el('status').textContent=message;};
const start=el('start');
for(const id of ['start','next','stop','report'])el(id).disabled=true;
fetch('/api/random/status',{cache:'no-store'}).then(r=>{
  if(!r.ok)throw Error('Status unavailable');
  return r.json();
}).then(()=>{
  // A server capability alone cannot enable capture; the reviewed on-device
  // visual and speech classifiers and client-side enforcement are not shipped yet.
  status('Random matching is not open yet. On-device camera and speech safety checks must be validated before launch.');
}).catch(()=>status('Safety status unavailable. Matching is disabled.'));
