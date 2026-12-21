import React,{useEffect,useRef,useState} from 'react';
import type {OwnedUser} from '../services/ownedAccountClient';

const NONCE=/^[A-Za-z0-9_-]{43}$/;
const CALLBACK='https://chatgpt.com/connector_platform_oauth_redirect';
type Intent={kind:'link';request:string}|{kind:'manage'}|null;
function readIntent():Intent {
  const query=new URLSearchParams(location.hash.slice(1));
  const request=query.get('chatgpt_link')||'';
  return NONCE.test(request)?{kind:'link',request}:query.get('chatgpt_manage')==='1'?{kind:'manage'}:null;
}
function clearIntent(){
  const query=new URLSearchParams(location.hash.slice(1));query.delete('chatgpt_link');query.delete('chatgpt_manage');
  history.replaceState(history.state,'',location.pathname+location.search+(query.size?'#'+query.toString():''));
}
/** This panel uses the existing device-unlocked account; it never requests an
 * account password, an identity key, or a backup. Only the limited OAuth grant
 * is returned to ChatGPT, using the exact registered OAuth redirect.
 */
export function ChatgptConnectionPanel({user,name}:{user?:OwnedUser;name:string}){
  const [intent,setIntent]=useState<Intent>(readIntent);
  const [status,setStatus]=useState<'loading'|'ready'|'error'|'done'>('loading');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const alive=useRef(true);
  const version=useRef(0);
  useEffect(()=>{alive.current=true;const read=()=>setIntent(readIntent());window.addEventListener('hashchange',read);return()=>{alive.current=false;version.current++;window.removeEventListener('hashchange',read);};},[]);
  const request=intent?.kind==='link'?intent.request:'';
  useEffect(()=>{
    const controller=new AbortController();version.current++;setBusy(false);setError('');
    if(!intent)return ()=>controller.abort();
    if(intent.kind==='manage'){setStatus('ready');return ()=>controller.abort();}
    setStatus('loading');
    fetch('/oauth/paksap/device-request?request='+encodeURIComponent(request),{signal:controller.signal,cache:'no-store'})
      .then(async response=>{if(!response.ok)throw Error('Connection request expired or is unavailable.');return response.json();})
      .then(data=>{if(!controller.signal.aborted){if(data.pending===true)setStatus('ready');else{setStatus('error');setError('This connection request has expired. Start again from ChatGPT.');}}})
      .catch(()=>{if(!controller.signal.aborted){setStatus('error');setError('Unable to verify the request. Check your connection and start again from ChatGPT.');}});
    return ()=>controller.abort();
  },[intent?.kind,request,user?.uid]);
  const close=()=>{version.current++;clearIntent();setIntent(null);};
  const decide=async(action:'allow'|'deny'|'revoke')=>{
    if(!user||!intent||busy||status!=='ready')return;
    setBusy(true);setError('');const current=version.current;
    try{
      const token=await user.getIdToken();
      if(!alive.current||current!==version.current)return;
      const response=await fetch('/oauth/paksap/'+(action==='revoke'?'device-revoke':'device-decision'),{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:JSON.stringify({request,action}),cache:'no-store',
      });
      if(!response.ok)throw Error('The request could not be completed. Sign in or reconnect and start again.');
      const result=await response.json();
      if(!alive.current||current!==version.current)return;
      if(action==='revoke'){if(result.revoked!==true)throw Error('Revocation was not confirmed.');setStatus('done');return;}
      const redirect=new URL(String(result.redirectUrl));
      if(redirect.origin+redirect.pathname!==CALLBACK||redirect.username||redirect.password||redirect.hash)throw Error('Invalid authorization redirect.');
      clearIntent();location.assign(redirect.toString());
    }catch(e){
      if(alive.current&&current===version.current)setError(e instanceof Error?e.message:'Unable to complete the connection.');
    }finally{if(alive.current&&current===version.current)setBusy(false);}
  };
  if(!intent)return null;
  return <div className="fixed inset-0 z-[145] flex items-center justify-center bg-black/70 p-4">
    <section role="dialog" aria-modal="true" aria-labelledby="paksap-chatgpt-title" className="w-full max-w-md max-h-[85dvh] overflow-auto rounded-2xl bg-[var(--ps-canvas)] text-[var(--ps-text)] border border-[var(--ps-border)] p-6 shadow-xl">
      <h2 id="paksap-chatgpt-title" className="text-xl font-semibold">{intent.kind==='manage'?'Manage ChatGPT access':'Connect Paksap to ChatGPT'}</h2>
      {!user?<p className="mt-3">Open this request in your original signed-in Paksap device, not a guest or linked-device session.</p>:<p className="mt-3">Signed in as <strong>{name}</strong>.</p>}
      {status==='loading'&&<p role="status" className="mt-3">Checking the connection request…</p>}
      {intent.kind==='link'&&status==='ready'&&<><p className="mt-3">Allow ChatGPT read-only access to:</p><ul className="list-disc pl-5 mt-2 space-y-1"><li>Your own profile name, Paksap code and derived account identifier</li><li>Contact-code format checks (not directory searches)</li><li>Your own device's online availability</li></ul><p className="mt-3 text-sm">Your messages, contacts, files, location and private keys remain on your device. Access is temporary and ends when the session expires or is revoked.</p></>}
      {intent.kind==='manage'&&status==='ready'&&<p className="mt-3">Revoke all ChatGPT connections for this Paksap account. Your chats and existing device sessions are unaffected.</p>}
      {status==='done'&&<p role="status" className="mt-3">ChatGPT access has been revoked.</p>}
      {error&&<p role="alert" className="mt-3 rounded-lg bg-[var(--ps-danger-surface)] text-[var(--ps-danger)] p-3 text-sm">{error}</p>}
      <div className="mt-5 flex flex-wrap gap-2">
        {user&&status==='ready'&&intent.kind==='link'&&<><button type="button" disabled={busy} onClick={()=>void decide('allow')} className="min-h-11 px-4 rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-50">Allow read-only access</button><button type="button" disabled={busy} onClick={()=>void decide('deny')} className="min-h-11 px-4 rounded-lg border border-blue-500">Decline</button></>}
        {user&&status==='ready'&&intent.kind==='manage'&&<button type="button" disabled={busy} onClick={()=>void decide('revoke')} className="min-h-11 px-4 rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-50">Revoke ChatGPT access</button>}
        <button type="button" disabled={busy} className="min-h-11 px-4 rounded-lg border border-[var(--ps-border)]" onClick={close}>Close</button>
      </div>
    </section>
  </div>;
}
