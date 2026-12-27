import {useState} from 'react';
import {monogramDetails} from './MonogramAvatar';

/** Display only the already-authorized contact photo; a failed image never
 * triggers another fetch or reveals an image hidden by privacy settings. */
export function MessageAvatar({name,photo}:{name:string;photo?:string}){
 const [failed,setFailed]=useState('');
 const {letter,colors}=monogramDetails(name);
 return <span className="ps-message-avatar" aria-hidden="true" style={{backgroundColor:colors[0]}}>
  {photo&&failed!==photo?<img src={photo} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={()=>setFailed(photo)}/>:<span>{letter}</span>}
 </span>;
}
