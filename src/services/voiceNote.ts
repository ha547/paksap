import {fileDownloadStream,isValidFileManifest,type PaksapFileManifest} from './paksapFileTransfer';
import {getDeterministicConvId} from './paksapPrivacy';

export type VoiceMeta={durationMs:number;waveform:number[]};
export type Recording=VoiceMeta & {blob:Blob};
export type VoiceFile=PaksapFileManifest & {voiceNote:VoiceMeta};
export type VoiceClip=VoiceMeta & {src?:string;file?:VoiceFile};
const INLINE='PAKSAP_VOICE_V1:';
const FILE='PAKSAP_FILE_V1:';
// This is a transport switch, never a recording or sending limit.
export const INLINE_VOICE_BYTES=250000;
const audioType=(v:unknown):v is string=>typeof v==='string'&&/^audio\/[\w.+-]+(?:;\s*codecs=["']?[\w.+-]+["']?)?$/i.test(v);
const validMeta=(v:VoiceMeta)=>!!v&&Number.isSafeInteger(v.durationMs)&&v.durationMs>0&&
  Array.isArray(v.waveform)&&v.waveform.length<=64&&v.waveform.every(n=>Number.isInteger(n)&&n>=0&&n<=100);

export function voiceFile(text:string,sender:string,recipient:string):VoiceFile|null{
  if(!text.startsWith(FILE)||!text.includes('"voiceNote":'))return null;
  try{
    const m:VoiceFile=JSON.parse(text.slice(FILE.length));
    if(isValidFileManifest(m)&&audioType(m.mimeType)&&validMeta(m.voiceNote)&&
       m.storagePath===`conversations/${getDeterministicConvId(sender,recipient)}/files/${sender}/${recipient}/${m.fileId}`)return m;
  }catch{/* Invalid descriptors are never used to open local audio. */}
  return null;
}
export function readVoice(text:string,sender:string,recipient:string):VoiceClip|null{
  if(text.startsWith(FILE)){
    const file=voiceFile(text,sender,recipient);
    if(file)return {file,durationMs:file.voiceNote.durationMs,waveform:file.voiceNote.waveform};
  }
  if(!text.startsWith(INLINE))return null;
  try{
    const v=JSON.parse(text.slice(INLINE.length));
    if(audioType(v.mimeType)&&typeof v.data==='string'&&/^[A-Za-z0-9+/=_-]+$/.test(v.data)){
      return {src:`data:${v.mimeType};base64,${v.data}`,durationMs:validMeta(v)?v.durationMs:0,waveform:validMeta(v)?v.waveform:[]};
    }
  }catch{/* Legacy recordings can omit timing and waveform metadata. */}
  return null;
}

export async function prepareVoice({blob,durationMs,waveform}:Recording){
  const voiceNote={durationMs,waveform};
  if(!blob.size||!validMeta(voiceNote)||!audioType(blob.type))throw Error('No playable audio was captured.');
  if(blob.size>INLINE_VOICE_BYTES){
    const ext=blob.type.includes('mp4')?'m4a':blob.type.includes('ogg')?'ogg':'webm';
    return {file:new File([blob],`Voice note ${Date.now()}.${ext}`,{type:blob.type}),voiceNote};
  }
  const data=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=()=>reject(Error('Could not prepare the voice note.'));
    reader.readAsDataURL(blob);
  });
  return {payload:INLINE+JSON.stringify({mimeType:blob.type,data,...voiceNote})};
}

// Feed decrypted chunks to the browser's Blob store on demand. Avoid building
// a second copy as a base64 string or loading an entire recording into JS.
export async function openVoiceFile(file:VoiceFile,signal:AbortSignal){
  const stream=fileDownloadStream(file).pipeThrough(new TransformStream(),{signal});
  const blob=await new Response(stream,{headers:{'Content-Type':file.mimeType}}).blob();
  if(signal.aborted||blob.size!==file.size)throw Error('Recording unavailable.');
  return blob;
}

export function voiceTime(seconds:number){
  const s=Math.max(0,Math.floor(Number.isFinite(seconds)?seconds:0));
  return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
}
export function voiceGesture(dx:number,dy:number){
  if(dx<=-64&&dx<=dy)return 'cancel';
  if(dy<=-58)return 'lock';
  return 'hold';
}

// Compact the envelope periodically so even an hours-long recording only
// keeps a small, fixed number of level samples for the waveform.
export function voicePeaks(){
  let levels:number[]=[],pending=0,peak=0,step=1;
  const recent:number[]=[];
  return {
    push(n:number){
      const level=Math.min(100,Math.max(0,Math.round(n)));
      recent.push(level);if(recent.length>44)recent.shift();
      peak=Math.max(peak,level);
      if(++pending<step)return;
      levels.push(peak);pending=peak=0;
      if(levels.length===512){
        levels=levels.filter((_,i)=>i%2===0).map((v,i)=>Math.max(v,levels[2*i+1]));
        step*=2;
      }
    },
    live:()=>[...new Array(44-recent.length).fill(0),...recent] as number[],
    finish(){
      const samples=pending?[...levels,peak]:levels;
      if(!samples.length)return [];
      const scale=100/Math.max(10,...samples);
      return Array.from({length:44},(_,i)=>{
        const start=Math.floor(i*samples.length/44),end=Math.max(start+1,Math.floor((i+1)*samples.length/44));
        return Math.round(scale*Math.max(...samples.slice(start,end)));
      });
    }
  };
}
