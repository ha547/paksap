import {useEffect, useRef, useState} from 'react';
import {
  ArrowRight, ArrowUpRight, CheckCheck, ChevronDown, Download, Heart,
  LockKeyhole, Menu, Mic, Monitor, PhoneOff, ShieldCheck, Video, X,
} from 'lucide-react';
import {useAppBackLayer} from '../hooks/useAppBackLayer';
import {AppDownloads} from './AppDownloads';
import {DomainRecovery} from './DomainRecovery';
import {HelpSupport} from './HelpSupport';
import '../landing.css';

const sections = [
  ['features', 'Features'], ['privacy', 'Privacy'], ['blog', 'Blog'],
  ['apps', 'Apps'], ['help', 'Help Center'], ['business', 'For Business'],
] as const;

type LoginProps = {onLogin: () => void};

function Brand(){
  return <a className="site-brand" href="#top" aria-label="Paksap home">
    <img src="/paksap-icon-192.png" alt="" width={44} height={44}/>Paksap
  </a>;
}

function Install({compact = false}: {compact?: boolean}){
  return <a className="site-cta" id={compact?"paksap-downloads-link":undefined} href="/downloads.html" data-paksap-install>
    {compact ? 'Install' : 'Install Paksap'} <Download size={19} aria-hidden/>
  </a>;
}

export function PublicHeader({onLogin}: LoginProps){
  const [open,setOpen]=useState(false);
  const menu=useRef<HTMLButtonElement>(null);
  useAppBackLayer(open,25,()=>{setOpen(false);menu.current?.focus();return true;});
  useEffect(()=>{
    if(!open)return;
    const close=(event:Event)=>{
      if(event.target instanceof Element && !event.target.closest('.site-header'))setOpen(false);
    };
    document.addEventListener('pointerdown',close);
    document.addEventListener('focusin',close);
    return ()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('focusin',close);};
  },[open]);

  return <header className="site-header" onClick={event=>{
    if((event.target as Element).closest('a,button:not(.site-menu)'))setOpen(false);
  }}>
    <div className="site-bar">
      <Brand/>
      <nav id="site-nav" aria-label="Main" data-open={open}>
        {sections.map(([id,label])=><a key={id} href={'#'+id}>{label}</a>)}
      </nav>
      <div className="site-controls">
        <button className="site-login" type="button" onClick={onLogin}>Log in</button>
        <Install compact/>
        <button className="site-menu" ref={menu} aria-label={open?'Close menu':'Open menu'} type="button"
          aria-controls="site-nav" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?<X/>:<Menu/>}</button>
      </div>
    </div>
  </header>;
}

function VoiceNote(){
  const levels=[7,12,18,10,8,15,24,31,19,9,18,26,17,9,5,10,18,27,21,8,13,24,17,9,6,14,20,12,6];
  return <div className="site-note">
    <span className="site-mic"><Mic size={18}/></span>
    <span className="site-wave">{levels.map((level,i)=><i key={i} style={{height:level+'%'}}/>)}</span>
    <span>0:12</span>
  </div>;
}

function CityHero({onLogin}: LoginProps){
  return <section className="site-city" aria-labelledby="site-headline">
    <div className="site-city-art" aria-hidden="true">
      <img src="/src/assets/images/paksap-city.webp" alt="" width={1881} height={836} fetchPriority="high"/>
      <div className="site-cloud site-sent">I’m here! <span>10:24 <CheckCheck size={16}/></span></div>
      <div className="site-cloud site-reply">
        <span className="site-moment site-son"/> Look up! <span>10:25</span>
        <span className="site-heart"><Heart size={23} fill="currentColor"/></span>
      </div>
      <VoiceNote/>
    </div>
    <div className="site-lead">
      <h1 id="site-headline">Keep your<br/>people <em>close.<svg aria-hidden viewBox="0 0 230 21" preserveAspectRatio="none">
        <path d="M3 16C67 1 174 -1 226 11C174 7 65 13 7 20Z" fill="currentColor"/>
      </svg></em></h1>
      <p>Private messaging, voice notes, group chats and video calls for the everyday moments you want to share.</p>
      <div className="site-actions"><Install/><button type="button" className="site-open" onClick={onLogin}>Open web app <ArrowUpRight size={19}/></button></div>
      <a className="site-assurance" href="#privacy"><LockKeyhole size={16}/> End-to-end encrypted messages</a>
    </div>
  </section>;
}

function Greetings(){
  return <section id="features" className="site-hello">
    <div aria-hidden="true" className="site-greetings">
      <span lang="ur" dir="rtl">سلام!<i className="site-moment site-son"/></span>
      <span lang="fr">Bonjour !</span>
    </div>
    <h2>From a quick <em>hello</em> to a<br/> two-hour catch-up.</h2>
    <div aria-hidden="true" className="site-greetings">
      <span lang="es">¡Hola!<img src="/src/assets/images/avatar_contact_sara_1797318817441.jpg" alt="" loading="lazy"/></span>
      <span lang="ar" dir="rtl">مرحبًا</span>
    </div>
  </section>;
}

function Calls({onLogin}: LoginProps){
  return <section className="site-split site-calls" id="calls">
    <div className="site-call-photo site-moment site-family" role="img" aria-label="A mother and daughter laughing together on a video call">
      <span className="site-call-time"><LockKeyhole size={13}/> 07:24</span>
      <span className="site-moment site-son"/>
      <div className="site-call-tools" aria-hidden="true"><Mic/><Video/><PhoneOff/></div>
    </div>
    <div className="site-copy">
      <span className="site-eyebrow">Voice &amp; video calls</span>
      <h2>Hear the laugh.<br/>See the smile.</h2>
      <p>Call home from the other side of town or the other side of the world. Switch to a floating call window on supported devices and keep chatting while you make plans.</p>
      <button className="site-link" onClick={onLogin}>Open Paksap <ArrowRight/></button>
    </div>
  </section>;
}

const reactions=[['❤️','heart'],['😂','laugh'],['👏','clap'],['🔥','fire'],['👍','thumbs up']];
function GroupPreview(){
  const [reaction,setReaction]=useState('❤️');
  return <section className="site-group" id="groups">
    <div className="site-copy">
      <span className="site-eyebrow">Group chats</span>
      <h2>Count me in.</h2>
      <p>Pick a time, share a location or press and hold a message to react. Try a reaction below.</p>
    </div>
    <div className="site-chat">
      <div><span className="site-moment site-son"/>Weekend crew</div>
      <div className="site-message">Sunrise hike on Saturday?<span aria-live="polite">{reaction}</span></div>
      <div className="site-reactions" role="group" aria-label="Try a reaction on the example message">
        {reactions.map(([emoji,name])=><button type="button" key={emoji} aria-pressed={reaction===emoji}
          aria-label={'React with '+name} onClick={()=>setReaction(reaction===emoji?'':emoji)}>{emoji}</button>)}
      </div>
    </div>
  </section>;
}

function StatusPreview(){
  return <section className="site-status site-moment site-lake" id="status">
    <div className="site-status-track" aria-hidden="true"><i/><i/><i/></div>
    <div className="site-copy">
      <span className="site-eyebrow">Status</span>
      <h2>Wish you were here.</h2>
      <p>Share the view with your chosen audience. Pick who gets to see your updates.</p>
    </div>
  </section>;
}

function Privacy(){
  return <section className="site-split site-privacy" id="privacy">
    <div className="site-copy" id="crypto">
      <span className="site-eyebrow">Privacy</span>
      <h2>What you say<br/>stays <em>between you.</em></h2>
      <p>Personal messages are end-to-end encrypted. Your chat history and private keys live on your device. You choose when to link another device or make an encrypted backup.</p>
      <a className="site-link" href="#backup-guide" onClick={()=>{const guide=document.getElementById('backup-guide');if(guide instanceof HTMLDetailsElement)guide.open=true;}}>Read the backup guide <ArrowRight/></a>
    </div>
    <div className="site-orbit" aria-hidden="true">
      <div className="site-shield"><ShieldCheck strokeWidth={1.35}/></div>
      <span className="site-moment site-son"/><img src="/src/assets/images/avatar_contact_sara_1797318817441.jpg" loading="lazy" alt=""/>
      <span><LockKeyhole size={15}/> End-to-end encrypted</span>
    </div>
  </section>;
}

function Business(){
  return <section className="site-split site-business" id="business">
    <div className="site-moment site-florist" role="img" aria-label="A florist putting together a bouquet in her shop">
      <div className="site-cloud">Can I pick these up at five?</div>
      <div className="site-cloud">Of course! <CheckCheck size={17}/></div>
    </div>
    <div className="site-copy">
      <span className="site-eyebrow">For business</span>
      <h2>From the shop<br/>to the chat.</h2>
      <p>Set up a business profile, share a promotion in your city and answer questions from customers in a private conversation.</p>
      <details><summary className="site-link">Set up a profile <ChevronDown/></summary>
        <p>Log in and open Settings. Under Account use, choose Business. Fill in your details, select who can see your promotion and save your profile.</p>
      </details>
    </div>
  </section>;
}

function Founder(){
  return <section className="site-split" id="founder" aria-labelledby="founder-name" style={{background:'var(--soft)'}}>
    <div className="site-copy">
      <h2 id="founder-name">Hamid Ali</h2>
      <p>Founder &amp; Owner of Paksap</p>
    </div>
    <div className="flex justify-center px-6 py-6">
      <img src="/hamid-ali-founder.webp" alt="Hamid Ali, founder and owner of Paksap" width={1152} height={1536} loading="lazy" decoding="async" className="block w-full max-w-[280px] h-auto rounded-2xl"/>
    </div>
  </section>;
}

export function PublicStories({onLogin,signedOutApp=false}: LoginProps & {signedOutApp?:boolean}){
  return <div className="site-stories">
    {!signedOutApp&&<CityHero onLogin={onLogin}/>}
    <Greetings/>
    <Calls onLogin={onLogin}/>
    <div className="site-pair"><GroupPreview/><StatusPreview/></div>
    <Privacy/>
    <Business/>
    <Founder/>
  </div>;
}

const articles=[
  ['Before you switch phones', 'Make an encrypted backup on your original device. Store the file and its passphrase separately. On your new phone, choose Transfer account or restore backup and check your chats before removing anything from the old phone.'],
  ['A second screen for your chats', 'On the computer you want to use, open Paksap, choose Log in, then Sign in with QR code. Scan the code from your primary device. Check the device name before you approve it. Only scan a code on a screen you control.'],
  ['A smaller circle for your Status', 'Before sharing a photo, check the audience in your Status privacy settings. Use a selected group of people for moments like a family reunion. Remember that someone who can see your update can also save a copy.'],
];

function DevicePreview(){
  return <div className="site-device" aria-hidden="true">
    <div>
      <span className="site-device-list"><img src="/paksap-icon-192.png" alt="" loading="lazy"/><i/><i/><i/></span>
      <span className="site-device-msg"><i/><i/><i/></span>
    </div>
    <span className="site-device-phone site-moment site-son"/>
  </div>;
}

export function PublicResources({showRecovery=true}:{showRecovery?:boolean}){
  return <div className="site-resources">
    <section className="site-apps" id="apps">
      <div className="site-copy">
        <span className="site-eyebrow">Apps</span>
        <h2>More room<br/>to talk.</h2>
        <p>Bring Paksap to your phone, tablet or desktop. Use the web app in a browser or install it on your device.</p>
        <a className="site-link" href="/downloads.html#windows"><Monitor/> Get Paksap for Windows <ArrowRight/></a>
        <small>Your provider may charge for data.</small>
        <DevicePreview/>
      </div>
      <AppDownloads/>
    </section>
    <section className="site-journal" aria-labelledby="service-guides-heading">
      <div className="site-copy"><h2 id="service-guides-heading">Explore PAKSAP</h2><p>Practical guides to messaging, calling and staying connected.</p><a className="site-link" href="/guides.html">All guides <ArrowRight/></a></div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {[
          ['private-messaging','Private messaging'],['video-calls','Video and voice calls'],['group-chat','Group chats and calls'],['voice-notes','Voice messages'],
          ['privacy','Privacy and security'],['business','Business messaging'],['random-video-chat-safety','Random video chat safety (18+)'],['help','Help and troubleshooting'],
        ].map(([slug,label])=><a key={slug} href={'/guides/'+slug+'.html'} className="flex items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 font-semibold text-[var(--ink)] hover:border-blue-500">{label}<ArrowRight size={16} aria-hidden/></a>)}
      </div>
    </section>
    <section className="site-journal" id="blog">
      <div className="site-copy"><span className="site-eyebrow">Paksap blog</span><h2>Quick reads</h2></div>
      <div>{articles.map(([title,body],i)=><details key={title} id={i===0?"backup-guide":undefined}>
        <summary>{title}<ChevronDown/></summary><p>{body}</p>
      </details>)}</div>
    </section>
    <section id="help" className="site-help">
      <div className="site-copy"><h2>Help Center</h2><p>Need a hand with an account or installation?</p></div>
      <div><HelpSupport/>{showRecovery&&<DomainRecovery/>}</div>
    </section>
  </div>;
}

export function PublicFooter({onLogin,onRestore}:LoginProps & {onRestore?:()=>void}){
  return <footer className="site-footer">
    <div>
      <div><Brand/><Install/></div>
      <nav aria-label="Explore"><h3>Explore</h3>{sections.slice(0,3).map(([id,label])=><a key={id} href={'#'+id}>{label}</a>)}<a href="#business">For Business</a><a href="#founder">Founder</a></nav>
      <nav aria-label="Use Paksap"><h3>Use Paksap</h3><button onClick={onLogin}>Log in</button><a href="#apps">Apps</a><a href="#calls">Calls</a><a href="#groups">Groups</a><a href="/random.html">Random video chat</a><a href="/guides.html">Service guides</a></nav>
      <nav aria-label="Support"><h3>Support</h3><a href="#help">Help Center</a><a href="/downloads.html">Installation help</a>{onRestore&&<button id="paksap-restore-backup" onClick={onRestore}>Restore backup</button>}<a href="mailto:infopaksap@gmail.com">Contact us</a></nav>
    </div>
    <div className="site-colophon"><span>© {new Date().getFullYear()} Paksap</span><a href="#top">Back to top ↑</a></div>
  </footer>;
}

// A shareable view that never opens a chat workspace or checks for an account.
export function Welcome(){
  const onLogin=()=>location.assign('/#login');
  useEffect(()=>{
    const id=location.hash.slice(1);
    if(!id)return;
    const target=document.getElementById(id);
    if(target instanceof HTMLDetailsElement)target.open=true;
    target?.scrollIntoView();
  },[]);
  return <div className="site-home" id="top">
    <PublicHeader onLogin={onLogin}/>
    <main><PublicStories onLogin={onLogin}/><PublicResources showRecovery={false}/></main>
    <PublicFooter onLogin={onLogin}/>
  </div>;
}
