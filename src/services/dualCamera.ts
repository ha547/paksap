import {cameraFacingOf,oppositeFacing,type CameraFacing} from './cameraSwitch';
import {deviceMediaPolicy} from './adaptiveMedia.js';

export type DualCameraSession={track:MediaStreamTrack;primary:MediaStreamTrack;secondary:MediaStreamTrack;facing:CameraFacing;close:()=>void};
export const DUAL_CAMERA_WIDTH=640,DUAL_CAMERA_HEIGHT=1136,DUAL_CAMERA_FPS=30;
type MediaDevicesLike=Pick<MediaDevices,'getUserMedia'|'enumerateDevices'>;
type Sender=Pick<RTCRtpSender,'track'|'replaceTrack'>;

/** Only accept two different physical inputs, not two copies of one lens. */
export function distinctCameraInputs(primary:MediaStreamTrack,secondary:MediaStreamTrack,facing:CameraFacing){
  const a=primary.getSettings().deviceId,b=secondary.getSettings().deviceId,actual=cameraFacingOf(secondary);
  return primary!==secondary&&primary.id!==secondary.id&&(!a||!b||a!==b)&&(!actual||actual===oppositeFacing(facing))&&
    (!!actual||!!(a&&b&&a!==b))&&primary.readyState==='live'&&secondary.readyState==='live';
}

export function coverCrop(sw:number,sh:number,dw:number,dh:number){
  const scale=Math.max(dw/sw,dh/sh),w=dw/scale,h=dh/scale;
  return {x:(sw-w)/2,y:(sh-h)/2,w,h};
}
const stopped=()=>new Error('The camera operation was cancelled.');

async function waitForFrame(video:HTMLVideoElement,track:MediaStreamTrack,current:()=>boolean){
  const until=Date.now()+5500;
  while(Date.now()<until){
    if(!current())throw stopped();
    if(track.readyState!=='live')throw Error('One camera stopped when the other opened.');
    if(!track.muted&&video.readyState>=2&&video.videoWidth>0&&video.videoHeight>0&&video.currentTime>0)return;
    await new Promise(r=>setTimeout(r,80));
  }
  throw Error('The device cannot produce video from both cameras at once.');
}

/** Compose a single ordinary WebRTC video track. No server, recording or audio. */
export async function composeCameraTracks(primary:MediaStreamTrack,secondary:MediaStreamTrack,facing:CameraFacing,current:()=>boolean,onUnavailable:()=>void):Promise<DualCameraSession>{
  const canvas=document.createElement('canvas');
  const policy=deviceMediaPolicy(),fps=DUAL_CAMERA_FPS;
  // Keep 30 FPS targets by reducing composite pixel count on weaker devices.
  canvas.width=policy.constrained?240:policy.maxTier<=3?320:DUAL_CAMERA_WIDTH;canvas.height=policy.constrained?426:policy.maxTier<=3?568:DUAL_CAMERA_HEIGHT;
  const ctx=canvas.getContext('2d',{alpha:false});
  if(!ctx||typeof canvas.captureStream!=='function')throw Error('Dual camera is not supported by this browser.');
  const makeVideo=(track:MediaStreamTrack)=>{
    const v=document.createElement('video');v.muted=true;v.autoplay=true;v.playsInline=true;v.srcObject=new MediaStream([track]);void v.play().catch(()=>{});return v;
  };
  const front=makeVideo(facing==='user'?primary:secondary),back=makeVideo(facing==='user'?secondary:primary);
  let output:MediaStreamTrack|undefined,timer:number|undefined,closed=false,missingSince=0,frontTime=-1,backTime=-1,lastFront=Date.now(),lastBack=Date.now();
  const close=()=>{if(closed)return;closed=true;if(timer!==undefined)clearInterval(timer);output?.stop();secondary.stop();for(const v of [front,back]){v.pause();v.srcObject=null;}};
  try{
    await Promise.all([waitForFrame(front,facing==='user'?primary:secondary,current),waitForFrame(back,facing==='user'?secondary:primary,current)]);
    if(!current())throw stopped();
    const render=()=>{
      if(closed)return;
      if(!current()){close();return;}
      if([primary,secondary].some(t=>t.readyState!=='live'||t.muted)){
        if(!missingSince)missingSince=Date.now();
        if(Date.now()-missingSince>1800){clearInterval(timer);onUnavailable();}return;
      }
      missingSince=0;
      // Track states alone do not catch devices that freeze the first lens
      // without firing ended/mute. Verify both live video clocks advance.
      const now=Date.now();
      if(front.currentTime!==frontTime){frontTime=front.currentTime;lastFront=now;}
      if(back.currentTime!==backTime){backTime=back.currentTime;lastBack=now;}
      if(document.visibilityState!=='visible'){lastFront=now;lastBack=now;}
      else if(now-lastFront>3500||now-lastBack>3500){clearInterval(timer);onUnavailable();return;}
      try{
        const draw=(v:HTMLVideoElement,y:number,label:string)=>{
          const h=canvas.height/2,crop=coverCrop(v.videoWidth,v.videoHeight,canvas.width,h);
          ctx.drawImage(v,crop.x,crop.y,crop.w,crop.h,0,y,canvas.width,h);
          ctx.font='600 24px sans-serif';ctx.fillStyle='rgba(0,0,0,.55)';ctx.fillRect(15,y+h-51,ctx.measureText(label).width+28,36);ctx.fillStyle='#fff';ctx.fillText(label,28,y+h-25);
        };
        draw(front,0,'Front');draw(back,canvas.height/2,'Rear');
      }catch{clearInterval(timer);onUnavailable();}
    };
    render();output=canvas.captureStream(fps).getVideoTracks()[0];
    if(!output||output.readyState!=='live')throw Error('Dual camera video could not be created.');
    output.contentHint='motion';timer=window.setInterval(render,1000/fps);
    return {track:output,primary,secondary,facing,close};
  }catch(error){close();throw error;}
}

/** Never release the primary just to open the secondary. Some Android devices
 * cannot run both physical lenses simultaneously; fail without changing audio. */
export async function openDualCamera(primary:MediaStreamTrack,facing:CameraFacing,current:()=>boolean,onUnavailable:()=>void,devices:MediaDevicesLike=navigator.mediaDevices):Promise<DualCameraSession>{
  if(!primary.enabled||primary.readyState!=='live')throw Error('Turn on your camera first.');
  const target=oppositeFacing(facing),id=primary.getSettings().deviceId;
  let secondary:MediaStreamTrack|undefined;
  const policy=deviceMediaPolicy(),quality=policy.constrained?{width:{ideal:320},height:{ideal:180},frameRate:{ideal:30,max:30}}:policy.maxTier<=3?{width:{ideal:480},height:{ideal:270},frameRate:{ideal:30,max:30}}:{width:{ideal:640},height:{ideal:360},frameRate:{ideal:30,max:30}};
  try{
    let stream:MediaStream;
    try{stream=await devices.getUserMedia({audio:false,video:{...quality,facingMode:{exact:target}}});}
    catch(error){
      if(!current())throw stopped();
      const name=(error as {name?:string})?.name;
      if(name==='NotAllowedError'||name==='NotReadableError'||name==='AbortError')throw error;
      const cameras=await devices.enumerateDevices().catch(()=>[]);
      const match=cameras.find(d=>d.kind==='videoinput'&&d.deviceId!==id&&(target==='user'?/front|selfie|facetime/i:/back|rear|environment/i).test(d.label));
      if(!match)throw error;
      stream=await devices.getUserMedia({audio:false,video:{...quality,deviceId:{exact:match.deviceId}}});
    }
    secondary=stream.getVideoTracks()[0];stream.getTracks().filter(t=>t!==secondary).forEach(t=>t.stop());
    if(!current())throw stopped();
    if(!secondary||!distinctCameraInputs(primary,secondary,facing))throw Error('This device did not open two different cameras.');
    return await composeCameraTracks(primary,secondary,facing,current,onUnavailable);
  }catch(error){secondary?.stop();throw error;}
}

/** Swap the existing encrypted video sender(s), not the negotiated connection.
 * If a peer rejects the change, revert every affected sender. */
export async function replaceCameraFeed(senders:()=>Sender[],next:MediaStreamTrack|null,prior:MediaStreamTrack|null,current:()=>boolean){
  const changed=new Set<Sender>();
  try{
    for(let round=0;round<2;round++)for(const sender of senders()){
      if(changed.has(sender))continue;
      if(!current())throw stopped();
      changed.add(sender);
      if(sender.track!==next)await sender.replaceTrack(next);
    }
    if(!current())throw stopped();
  }catch(error){
    if(current())await Promise.allSettled([...changed].map(sender=>sender.replaceTrack(prior)));
    throw error;
  }
}
