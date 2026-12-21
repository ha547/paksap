import {useState} from 'react';
import {Clapperboard} from 'lucide-react';
import {LIVE_SHORTS_URL,hasNativeShorts,openNativeShorts,type NativeShortsHost} from '../services/liveShorts';

// Native clients open an isolated browser. On the web use a top-level tab:
// the full public Shorts feed is not an embeddable player.
export function PublicReelsLink({allowed,navigation=false}:{allowed:boolean;navigation?:boolean}){
  const [error,setError]=useState('');
  const host=window as unknown as NativeShortsHost;
  const className=navigation?'paksap-reels-nav':'ps-social-primary';
  const content=<><span className={navigation?'paksap-nav-glyph':undefined} aria-hidden="true"><Clapperboard size={22}/></span><span>Reels</span></>;
  const navProps=navigation?{'data-nav':'public-reels','aria-label':'Reels'}:{};
  if(!allowed)return <button type="button" {...navProps} className={className} disabled title="Reels require internet and Everyone in Reel viewing privacy">{content}</button>;
  if(hasNativeShorts(host))return <><button type="button" {...navProps} className={className} onClick={()=>{
    setError(openNativeShorts(host)?'':'Reels could not open inside Paksap. Please try again.');
  }}>{content}</button>{error&&<p className="paksap-reels-launch-error ps-reel-error" role="alert">{error}<button type="button" aria-label="Dismiss Reels error" onClick={()=>setError('')}>×</button></p>}</>;
  return <a {...navProps} className={className} href={LIVE_SHORTS_URL} target="_blank" rel="noopener noreferrer" title="Open Reels in a new browser tab; close the tab to return to Paksap">{content}</a>;
}
