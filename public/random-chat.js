import {testLocalPeer} from './random-peer.js?v=3';
import {createMediaGate} from './random-safety.js?v=3';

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
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopTest();});
window.addEventListener('pagehide',()=>stopTest());
for(const id of ['start','next','stop','report'])el(id).disabled=true;
fetch('/api/random/status',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(v=>{
  if(!v.enabled||!gate.available)status('Public matching is paused while visual and speech safety checks are validated. Test your device below.');
}).catch(()=>status('Matching service unavailable. You can still test your device privately.'));
