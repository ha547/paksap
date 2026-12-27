import {testLocalPeer} from './random-peer.js?v=3';
import {createMediaGate} from './random-safety.js?v=3';
import {betaRequest,createBetaCall} from './random-beta.js?v=4';

const el=id=>document.getElementById(id);
const status=message=>{el('status').textContent=message;};
const testStatus=message=>{el('test-status').textContent=message;};
const gate=createMediaGate(); // Reviewed models have not yet been installed.
let stream,ctx,raf,runId=0;
const media=el('local');
function stopTest(message='Test ended. Camera and microphone are off.'){
  runId++;cancelAnimationFrame(raf);stream?.getTracks().forEach(t=>t.stop());stream=undefined;
  if(ctx){void ctx.close().catch(()=>{});ctx=undefined;}
  media.pause();media.srcObject=null;media.hidden=true;el('local-status').hidden=false;
  el('mic-level').value=0;el('test-device').disabled=false;el('test-stop').disabled=true;
  testStatus(message);
}
async function runTest(){
  if(el('test-device').disabled)return;
  const id=++runId;el('test-device').disabled=true;el('test-stop').disabled=false;testStatus('Waiting for camera and microphone permission…');
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera access is unavailable in this browser.');
    const acquired=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480},frameRate:{ideal:24,max:30}},audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(id!==runId){acquired.getTracks().forEach(t=>t.stop());return;}
    stream=acquired;media.srcObject=stream;media.hidden=false;el('local-status').hidden=true;
    const settings=stream.getVideoTracks()[0]?.getSettings()||{};
    const quality=settings.width&&settings.height?settings.width+' × '+settings.height:'camera ready';
    const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
    if(Audio){
      ctx=new Audio();await ctx.resume();if(id!==runId)return;
      const analyser=ctx.createAnalyser();analyser.fftSize=512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const values=new Float32Array(analyser.fftSize);
      const tick=()=>{if(id!==runId)return;analyser.getFloatTimeDomainData(values);let sum=0;for(const sample of values)sum+=sample*sample;el('mic-level').value=Math.min(1,Math.sqrt(sum/values.length)*5);raf=requestAnimationFrame(tick);};tick();
    }
    for(const track of stream.getTracks())track.addEventListener('ended',()=>{if(id===runId)stopTest('A media permission ended. Please restart the test.');},{once:true});
    testStatus('Camera '+quality+' · microphone '+(Audio?'ready':'meter unavailable')+' · checking local direct link…');
    try{const ms=await testLocalPeer();if(id===runId)testStatus('Camera '+quality+' · microphone '+(Audio?'ready':'meter unavailable')+' · direct loopback passed ('+ms+' ms setup). No media uploaded.');}
    catch{if(id===runId)testStatus('Camera and microphone available. Direct loopback did not complete on this browser. No media uploaded.');}
  }catch(e){if(id===runId)stopTest(e?.name==='NotAllowedError'?'Camera or microphone permission was declined.':'Device test unavailable. Check camera and microphone permissions.');}
}
el('test-device').onclick=runTest;el('test-stop').onclick=()=>stopTest();

let betaEnabled=false,token='',room='',call,callStream,callTimer,callGeneration=0,starting=false,matched=false;
const remote=el('remote');
const eligible=()=>betaEnabled&&el('adult').checked&&el('consent').checked&&el('beta-consent').checked&&el('beta-code').value.trim().length>=20;
function controls(){
 el('start').disabled=!eligible()||!!token||starting;
 el('next').disabled=!token||starting;el('stop').disabled=!token&&!starting;el('report').disabled=!token||!matched;
 for(const id of ['mute','camera-off'])el(id).hidden=!callStream;
 el('test-device').disabled=!!callStream||!!token||starting||!!stream;
 for(const id of ['gender','preference'])el(id).disabled=!!token||starting;
}
function clearRemote(message='No match connected'){
 remote.pause();remote.srcObject=null;remote.hidden=true;el('remote-status').hidden=false;el('remote-status').textContent=message;el('play-remote').hidden=true;
}
function clearCall(){
 call?.close();call=undefined;room='';matched=false;clearRemote();
}
async function leave(action='leave',message='Call ended. Camera and microphone are off.'){
 const old=token;token='';starting=false;callGeneration++;clearTimeout(callTimer);clearCall();
 callStream?.getTracks().forEach(t=>t.stop());callStream=undefined;
 media.pause();media.srcObject=null;media.hidden=true;el('local-status').hidden=false;controls();
 if(old)try{await betaRequest(action,{},old);if(action==='report')message='Report submitted. The call ended.';}catch{if(action==='report')message='Call ended. Report could not be confirmed.';}
 status(message);
}
async function poll(g){
 if(g!==callGeneration||!token)return;
 try{
  const result=await betaRequest('poll',{},token);
  if(g!==callGeneration)return;
  if(!result.matched){if(call)clearCall();matched=false;status('Looking for an invited participant…');}
  else{
    matched=true;
    if(room!==result.room||!call){
      clearCall();matched=true;room=result.room;const currentRoom=room;
      call=createBetaCall({stream:callStream,room,initiator:result.initiator===true,
        signal:(room,signal)=>betaRequest('signal',{room,signal},token),
        onRemote:incoming=>{if(g!==callGeneration||room!==currentRoom)return;remote.srcObject=incoming;remote.hidden=false;el('remote-status').hidden=true;remote.play().catch(()=>{el('play-remote').hidden=false;});},
        onState:s=>{if(g!==callGeneration||room!==currentRoom)return;if(s==='connected')status('Connected · private direct video call');else if(s==='failed')void leave('leave','Direct call could not connect. Try another network or participant.');else if(s==='reconnecting')status('Reconnecting…');else status('Connecting directly…');}
      });
      status('Connecting directly…');
      // Avoid waiting for peer negotiation before continuing polling.
      void call.start().catch(()=>{if(g===callGeneration)void leave('leave','Unable to establish direct connection.');});
    }
    for(const signal of result.signals||[]){if(g!==callGeneration||room!==result.room)return;await call.receive(signal);}
  }
  controls();if(g===callGeneration)callTimer=setTimeout(()=>poll(g),matched?1200:850);
 }catch{if(g===callGeneration)void leave('leave','Connection lost. Try finding a match again.');}
}
async function start(){
 if(!eligible()||token||starting)return;
 if(stream)stopTest();starting=true;controls();const g=++callGeneration;status('Allow camera and microphone to join the private beta…');
 try{
  const acquired=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:24,max:30}},audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
  if(g!==callGeneration){acquired.getTracks().forEach(t=>t.stop());return;}
  callStream=acquired;media.srcObject=acquired;media.hidden=false;el('local-status').hidden=true;
  for(const track of acquired.getTracks())track.addEventListener('ended',()=>{if(g===callGeneration)void leave('leave','Camera or microphone permission ended.');},{once:true});
  const result=await betaRequest('start',{adult:true,consent:true,unmoderatedConsent:true,beta:true,betaCode:el('beta-code').value.trim(),gender:el('gender').value,preference:el('preference').value});
  if(g!==callGeneration){void betaRequest('leave',{},result.token).catch(()=>{});return;}
  token=result.token;starting=false;el('mute').textContent='Mute';el('camera-off').textContent='Camera off';controls();void poll(g);
 }catch(e){if(g===callGeneration)void leave('leave',e?.status===403?'Invitation code was not accepted.':e?.status===429?'Too many attempts. Try again in one minute.':'Unable to join. Check camera and microphone access or try again.');}
}
el('start').onclick=start;el('next').onclick=async()=>{await leave();void start();};el('stop').onclick=()=>leave();el('report').onclick=()=>leave('report');
el('mute').onclick=()=>{const t=callStream?.getAudioTracks()[0];if(t){t.enabled=!t.enabled;el('mute').textContent=t.enabled?'Mute':'Unmute';}};
el('camera-off').onclick=()=>{const t=callStream?.getVideoTracks()[0];if(t){t.enabled=!t.enabled;el('camera-off').textContent=t.enabled?'Camera off':'Camera on';}};
el('play-remote').onclick=()=>remote.play().then(()=>{el('play-remote').hidden=true;}).catch(()=>{});
for(const id of ['adult','consent','beta-consent','beta-code'])el(id).addEventListener(id==='beta-code'?'input':'change',()=>{if((token||starting)&&!eligible())void leave();controls();});
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(token||starting)void leave();else if(stream)stopTest();}});
window.addEventListener('pagehide',()=>{if(token){fetch('/api/random/leave',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:'{}',keepalive:true}).catch(()=>{});}call?.close();callStream?.getTracks().forEach(t=>t.stop());if(stream)stopTest();});
fetch('/api/random/status',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(v=>{
 betaEnabled=v.betaEnabled===true;el('beta-panel').hidden=!betaEnabled;controls();
 status(betaEnabled?'Private beta is open. Enter your invitation code and accept the safety terms. Public stranger matching remains closed.':'Public matching is paused while visual and speech safety checks are validated. Test your device below.');
}).catch(()=>status('Matching service unavailable. You can still test your device privately.'));
