import {useEffect,useState} from 'react';
import {VIDEO_QUALITY_OPTIONS,VIDEO_QUALITY_EVENT,getVideoQualityPreference,setVideoQualityPreference} from '../services/adaptiveMedia.js';
export function VideoQualitySelect({disabled=false}:{disabled?:boolean}){
 const [quality,setQuality]=useState(getVideoQualityPreference);
 useEffect(()=>{const sync=()=>setQuality(getVideoQualityPreference());window.addEventListener(VIDEO_QUALITY_EVENT,sync);window.addEventListener('storage',sync);return()=>{window.removeEventListener(VIDEO_QUALITY_EVENT,sync);window.removeEventListener('storage',sync);};},[]);
 return <label className="flex items-center gap-2 rounded-xl bg-[var(--ps-control)] px-3 py-1.5 text-xs text-[var(--ps-text)] font-medium">
  Video quality <select aria-label="Video quality" className="min-h-9 w-auto max-w-[158px] bg-[var(--ps-surface)] text-[var(--ps-text)] rounded-lg px-2 border border-[var(--ps-line)] disabled:opacity-50" disabled={disabled} value={quality} onChange={event=>{setVideoQualityPreference(event.target.value);setQuality(event.target.value);}}>
   <option value="auto">Auto (recommended)</option>{VIDEO_QUALITY_OPTIONS.map(q=><option key={q.height} value={q.height}>{q.label}</option>)}
  </select>
 </label>;
}
