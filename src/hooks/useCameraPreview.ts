import {useState} from 'react';
import {cameraFacingOf,type CameraFacing} from '../services/cameraSwitch';

const key='paksap-mirror-self-v1';
function readPreference(){
  try{return localStorage.getItem(key)!=='off';}catch{return true;}
}

/** The front lens sees the person from across the screen. Apply one local
 * reflection so moving the right hand moves the preview to the right.
 * The browser already rotates camera frames. Never rotate them a second time
 * or mutate a track shared with an encoder. */
export function useCameraPreview(stream:MediaStream|null,facing:CameraFacing,composite:boolean){
  const [enabled,setEnabled]=useState(readPreference);
  const track=stream?.getVideoTracks()[0];
  const available=!!track&&!composite&&(cameraFacingOf(track)??facing)==='user';
  const mirrored=available&&enabled;
  const toggle=()=>{
    if(!available)return;
    setEnabled(!enabled);
    try{localStorage.setItem(key,enabled?'off':'on');}catch{/* In-memory preference still works. */}
  };
  return {available,mirrored,toggle,className:mirrored?'-scale-x-100':''};
}
