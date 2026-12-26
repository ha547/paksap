import {apiFetch} from '../services/mobileTransport';
import {ComfortControl} from './ComfortControls';
import React,{useState,useRef,useEffect} from 'react';
import {CheckCircle2,Eye,EyeOff,KeyRound,XCircle} from './PaksapIcons';
import {accountFieldErrors,generateAccountPassphrase,type AccountFields} from '../services/accountForm';

type Props={onSubmit:(input:{username:string;password:string;displayName?:string;legacyMigration?:boolean;guest?:boolean},register:boolean)=>Promise<boolean>;busy?:boolean};
export function AccountForm({onSubmit,busy}:Props){
  const [register,setRegister]=useState(false);
  const [fields,setFields]=useState<AccountFields>({username:'',displayName:'',password:'',confirmPassword:''});
  const [touched,setTouched]=useState<Partial<Record<keyof AccountFields,boolean>>>({});
  const [submitted,setSubmitted]=useState(false),[show,setShow]=useState(false),[suggested,setSuggested]=useState(false);
  const [submitError,setSubmitError]=useState('');
  const submitting=useRef(false);
  const [pending,setPending]=useState(false),[migrationAvailable,setMigrationAvailable]=useState(false),[migrate,setMigrate]=useState(false);
  useEffect(()=>{const c=new AbortController();void apiFetch('/api/account/capability',{cache:'no-store',signal:c.signal}).then(r=>r.json()).then(cap=>{if(cap.legacyMigration===true)setMigrationAvailable(true);}).catch(()=>{});return()=>c.abort();},[]);
  const ref=useRef<HTMLFormElement|null>(null);
  const errors=accountFieldErrors(fields,register);
  const visible=(key:keyof AccountFields)=>Boolean((submitted||touched[key])&&errors[key]);
  const update=(key:keyof AccountFields,value:string)=>{setFields(old=>({...old,[key]:value}));setSubmitError('');if(key==='password')setSuggested(false);};
  const switchMode=(value:boolean)=>{if(submitting.current||busy)return;setSubmitError('');setRegister(value);setMigrate(false);setTouched({});setSubmitted(false);setSuggested(false);setShow(false);setFields(old=>({...old,password:'',confirmPassword:''}));};
  const style=(key:keyof AccountFields)=>'mt-1 block w-full min-w-0 rounded-lg border bg-[#0B141A] p-3 text-base text-[#E9EDEF] focus:outline-none focus:ring-1 '+(visible(key)?'border-[#ff6f70] focus:ring-[#ff6f70]':'border-[#34505b] focus:ring-[#00A884]');
  const error=(key:keyof AccountFields)=>visible(key)&&<p id={'account-error-'+key} role="alert" className="flex gap-1.5 items-start text-xs text-[#ff8181] mt-1.5"><XCircle size={15} className="shrink-0 mt-px"/>{errors[key]}</p>;
  const attributes=(key:keyof AccountFields)=>({id:'account-'+key,'aria-invalid':visible(key),'aria-describedby':visible(key)?'account-error-'+key:undefined,onBlur:()=>setTouched(old=>({...old,[key]:true}))});
  // A ref acquires the submission lock synchronously, before React renders
  // disabled buttons. Sign-in, registration and guest share the same gate.
  const runSubmission=async(task:()=>Promise<boolean>)=>{
    if(submitting.current||busy)return;
    submitting.current=true;
    setPending(true);setSubmitError('');setShow(false);
    try{
      const ok=await task();
      if(ok)setFields(old=>({...old,password:'',confirmPassword:''}));
    }catch{
      setSubmitError('Unable to complete this request. Please try again.');
    }finally{
      submitting.current=false;setPending(false);
    }
  };
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();if(submitting.current||busy)return;
    setSubmitted(true);
    if(Object.keys(errors).length){requestAnimationFrame(()=>ref.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus());return;}
    const input={username:fields.username.trim().toLowerCase(),password:fields.password,...(register?{displayName:fields.displayName.trim()}:migrate?{legacyMigration:true}:{})};
    await runSubmission(()=>onSubmit(input,register));
  };
  const continueGuest=()=>runSubmission(()=>onSubmit({username:'',password:'',guest:true},true));
  const suggest=()=>{const password=generateAccountPassphrase();setFields(old=>({...old,password,confirmPassword:password}));setShow(true);setSuggested(true);setTouched(old=>({...old,password:true,confirmPassword:true}));};
  return <form ref={ref} noValidate id="paksap-account-form" onSubmit={submit} aria-busy={Boolean(busy||pending)} className="rounded-xl border border-[#2A3942] p-4 space-y-4 bg-[#111B21] w-full min-w-0 max-w-lg">
    <div className="ps-account-title"><h2>Welcome to PAKSAP</h2><ComfortControl compact/></div><div className="grid grid-cols-2 gap-1 bg-[#0B141A] rounded-lg p-1">
      <button type="button" disabled={busy||pending} aria-pressed={!register} onClick={()=>switchMode(false)} className={'rounded-md min-h-11 px-3 py-2 text-sm '+(!register?'bg-[#2A3942] text-[#E9EDEF] font-semibold':'text-[#8696A0]')}>Sign in</button>
      <button type="button" disabled={busy||pending} aria-pressed={register} onClick={()=>switchMode(true)} className={'rounded-md min-h-11 px-3 py-2 text-sm '+(register?'bg-[#2A3942] text-[#E9EDEF] font-semibold':'text-[#8696A0]')}>Create account</button>
    </div>
    {!register&&<p className="text-xs text-[#AEBAC1]">Sign in to the account saved on this device. On a new device, use QR sign-in or restore a backup.</p>}
    {register&&<label htmlFor="account-displayName" className="block text-sm text-[#AEBAC1]">Display name<input {...attributes('displayName')} required disabled={busy||pending} value={fields.displayName} onChange={e=>update('displayName',e.target.value)} autoComplete="name" placeholder="e.g. Amina Khan" className={style('displayName')}/>{error('displayName')}</label>}
    <div><label htmlFor="account-username" className="block text-sm text-[#AEBAC1]">Username</label><input {...attributes('username')} required disabled={busy||pending} value={fields.username} onChange={e=>update('username',e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="amina.khan" className={style('username')}/><p className="mt-1.5 text-xs text-[#AEBAC1]">Example: <span className="inline-block rounded bg-[#00A884]/15 px-1.5 py-0.5 font-mono font-semibold text-[#59e1c4]">amina.khan</span> or <span className="inline-block rounded bg-[#00A884]/15 px-1.5 py-0.5 font-mono font-semibold text-[#59e1c4]">amina_23</span>. Use letters, numbers, dots, underscores or hyphens.</p>{error('username')}</div>
    <div><label htmlFor="account-password" className="block text-sm text-[#AEBAC1]">Passphrase</label><div className="relative"><input {...attributes('password')} required disabled={busy||pending} type={show?'text':'password'} value={fields.password} onChange={e=>update('password',e.target.value)} autoComplete={register?'new-password':'current-password'} className={style('password')+' pr-12'} placeholder={register?'At least 15 characters':'Your passphrase'}/><button type="button" className="absolute right-1 top-1.5 p-2.5 text-[#AEBAC1]" disabled={busy||pending} onClick={()=>setShow(!show)} aria-pressed={show} aria-label={show?'Hide passphrase':'Show passphrase'}>{show?<EyeOff size={18}/>:<Eye size={18}/>}</button></div>{error('password')}
    {register&&<div className="mt-2 space-y-2"><p className="flex items-center gap-1.5 text-xs text-[#AEBAC1]">{!errors.password?<CheckCircle2 size={15} className="text-[#42dbc0]"/>:<KeyRound size={15}/>} {!errors.password?'Length requirement met.':'At least 15 characters; use a unique passphrase.'}</p><button type="button" disabled={busy||pending} onClick={suggest} className="text-sm font-semibold text-[#59e1c4] underline underline-offset-4">Suggest a strong passphrase</button>{suggested&&<p className="text-xs text-[#42dbc0]">A random 24-character passphrase is filled in. Save it in your password manager before signing up.</p>}</div>}</div>
    {register&&<label htmlFor="account-confirmPassword" className="block text-sm text-[#AEBAC1]">Confirm passphrase<input {...attributes('confirmPassword')} required disabled={busy||pending} type={show?'text':'password'} value={fields.confirmPassword} onChange={e=>update('confirmPassword',e.target.value)} autoComplete="new-password" className={style('confirmPassword')} placeholder="Repeat your passphrase"/>{error('confirmPassword')}</label>}
    {!register&&migrationAvailable&&<label className="flex items-start gap-2 text-sm text-[#AEBAC1] rounded-lg border border-[#34505b] p-3"><input className="mt-1" type="checkbox" checked={migrate} disabled={busy||pending} onChange={e=>setMigrate(e.target.checked)}/><span><strong>Move my old PAKSAP account to device-only storage</strong><span className="block text-xs mt-1">Use your original device and credentials. Your old passphrase is verified once against the read-only legacy database; your ID, keys and local history then stay on this device.</span></span></label>}
    {register&&<p className="text-xs text-[#AEBAC1]">Your name, username and passphrase stay on this device. Your PAKSAP number is permanent. Save an encrypted backup or transfer directly from an online device to restore it on a new device; there is no server password reset.</p>}
    {submitError&&<p role="alert" className="text-sm text-[var(--ps-danger)]">{submitError}</p>}
    <button type="submit" disabled={busy||pending} className="w-full px-4 py-3 rounded-lg bg-[#00A884] text-[#0B141A] font-semibold text-sm disabled:opacity-50">{busy||pending?'Connecting…':register?'Create PAKSAP account':migrate?'Migrate existing account':'Sign in to PAKSAP'}</button>
    {!register&&<div className="border-t border-[#34505b] pt-3 space-y-2">
      <button type="button" id="paksap-continue-guest" disabled={busy||pending} onClick={()=>void continueGuest()} className="w-full min-h-12 px-4 py-3 rounded-lg border border-[var(--ps-line)] bg-[var(--ps-control)] text-[var(--ps-text)] font-semibold text-sm hover:border-[var(--ps-accent-line)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ps-accent)] disabled:opacity-50">Continue as guest</button>
      <p className="text-xs text-[#AEBAC1]">Get your own PAKSAP number automatically, without a username or passphrase. Your guest identity stays on this device and is reused when you return. Anyone who can access this device can reopen it. Save an encrypted backup to keep your number and history.</p>
    </div>}
  </form>;
}
