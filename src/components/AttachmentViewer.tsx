import {useAppBackLayer} from '../hooks/useAppBackLayer';
import React,{useEffect,useState,useRef} from 'react';
import {X,Download} from './PaksapIcons';
import {loadAttachmentPreview,type PreviewKind} from '../services/attachmentPreview';
interface Props{descriptor:string;sender:string;recipient:string;name:string;onClose:()=>void;onDownload:()=>void;}

export function AttachmentViewer(props:Props){
  // Remount if the attachment identity changes, before rendering any private
  // preview from a previous conversation or changed file descriptor.
  return <AttachmentPreview key={JSON.stringify([props.sender,props.recipient,props.descriptor])} {...props}/>;
}

function AttachmentPreview({descriptor,sender,recipient,name,onClose,onDownload}:Props){
  const [result,setResult]=useState<{kind:PreviewKind;url:string;text:string}|null>(null);
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const closeRef=useRef<HTMLButtonElement>(null);
  const dialogRef=useRef<HTMLElement>(null);
  useAppBackLayer(true,105,()=>{onClose();return true;});
  useEffect(()=>{
    const prior=document.activeElement as HTMLElement|null;
    closeRef.current?.focus({preventScroll:true});
    const keepFocus=(e:FocusEvent)=>{
      if(document.querySelector('.paksap-call-overlay,[data-group-call-active="true"]'))return;
      if(e.target instanceof Node&&!dialogRef.current?.contains(e.target))closeRef.current?.focus({preventScroll:true});
    };
    document.addEventListener('focusin',keepFocus);
    return()=>{
      document.removeEventListener('focusin',keepFocus);
      if(prior?.isConnected&&!document.querySelector('.paksap-call-overlay,[data-group-call-active="true"]'))prior.focus({preventScroll:true});
    };
  },[]);
  useEffect(()=>{
    let cancelled=false,url='';
    loadAttachmentPreview(descriptor,sender,recipient).then(async r=>{
      if(cancelled)return;
      const text=r.kind==='text'?await r.blob.text():'';
      if(cancelled)return;
      if(r.kind!=='text')url=URL.createObjectURL(r.blob);
      setResult({kind:r.kind,url,text});
    }).catch(()=>{if(!cancelled)setError('This attachment could not be opened. Try again when the file has fully arrived, or save it to your device.');});
    return()=>{cancelled=true;if(url)URL.revokeObjectURL(url);};
  },[descriptor,sender,recipient,attempt]);
  const mediaError=()=>{
    if(result?.url)URL.revokeObjectURL(result.url);
    setResult(null);
    setError('Your device could not play or display this attachment. You can save it instead.');
  };
  const retry=()=>{
    setResult(null);setError('');setAttempt(n=>n+1);closeRef.current?.focus({preventScroll:true});
  };
  return <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/80 p-3" onClick={onClose}>
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-label="Attachment viewer" onClick={e=>e.stopPropagation()} className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--ps-line)] bg-[var(--ps-surface)] text-[var(--ps-text)]">
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--ps-line)] px-3 py-2"><h2 className="min-w-0 flex-1 truncate font-semibold">{name}</h2><button type="button" onClick={onDownload} className="flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm hover:bg-[var(--ps-control)] focus-visible:outline-2 focus-visible:outline-[var(--ps-accent)]"><Download size={18} aria-hidden="true"/> Save</button><button ref={closeRef} type="button" aria-label="Close attachment viewer" onClick={onClose} className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-[var(--ps-control)] focus-visible:outline-2 focus-visible:outline-[var(--ps-accent)]"><X/></button></header>
      <div className="min-h-0 overflow-auto overscroll-contain p-3 sm:p-6" aria-busy={!result&&!error}>
        {error?<div className="space-y-3"><p role="alert" className="text-sm text-[var(--ps-muted)]">{error}</p><button type="button" onClick={retry} className="min-h-11 rounded-lg border border-[var(--ps-line)] px-3 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ps-accent)]">Try again</button></div>:!result?<p role="status" className="text-sm text-[var(--ps-muted)]">Verifying and decrypting attachment…</p>:
        result.kind==='image'?<img src={result.url} alt={name} onError={mediaError} className="mx-auto max-h-[73dvh] max-w-full object-contain"/>:
        result.kind==='video'?<video src={result.url} controls playsInline onError={mediaError} className="max-h-[73dvh] w-full"/>:
        result.kind==='audio'?<audio src={result.url} controls onError={mediaError} className="w-full"/>:
        <pre className="select-text whitespace-pre-wrap break-words text-sm">{result.text}</pre>}
      </div>
    </section>
  </div>
}
