import {useState} from 'react';
import {ArrowRight, CheckCheck, Download, Lock, Mic, QrCode, ShieldCheck, Smartphone, Video} from './PaksapIcons';
import {Menu, X, MessageCircle, Users, Store, MapPin, Plus, Check} from 'lucide-react';
import './publicWelcome.css';

const links=[['Features','features'],['Privacy','privacy'],['Apps','apps'],['For business','business'],['Help','help']];
export function PublicHeader(){
  const [expanded,open]=useState(false);
  return <header className="ps-public-header" id="top" onKeyDown={e=>{if(e.key==='Escape')open(false);}}>
    <div className="ps-wrap">
      <a className="ps-brand" href="#top"><img src="/paksap-icon-192.png" alt="" width="43" height="43"/>Paksap</a>
      <nav aria-label="Explore Paksap" id="ps-links" data-open={expanded} onClick={()=>open(false)}>
        {links.map(([label,id])=><a key={id} href={'#'+id}>{label}</a>)}
      </nav>
      <a className="ps-login" href="#start">Sign in <ArrowRight size={16}/></a>
      <a className="ps-cta" id="paksap-downloads-link" href="/downloads.html">Download<Download size={17}/></a>
      <button type="button" className="ps-toggle" aria-controls="ps-links" aria-expanded={expanded}
        onClick={()=>open(!expanded)} aria-label={expanded?'Close navigation':'Open navigation'}>{expanded?<X/>:<Menu/>}</button>
    </div>
  </header>;
}

const stories=[
  {label:'Messaging',icon:MessageCircle,title:'A quick note or a whole story.',body:'Send a text, record a voice note or share a file. Turn your own photo or drawing into a reaction.',name:'Sara',sample:'Did you get the tickets?',reply:'Front row! 🎉'},
  {label:'Calls',icon:Video,title:'See the smile behind the message.',body:'Switch from voice to video, share your screen or bring friends together in a group call.',name:'Family',sample:'Can you show us the view?',reply:'One sec, I’ll flip the camera.'},
  {label:'Groups',icon:Users,title:'Get everyone on the same page.',body:'Make plans in a group chat, share a photo with the whole group or start a poll to settle the details.',name:'Sunday crew',sample:'Where should we meet?',reply:'The café by the park ☕'},
  {label:'Updates',icon:Smartphone,title:'Share a moment on your terms.',body:'Choose who can see your updates. Browse short videos and share your own with the people you choose.',name:'Amir',sample:'Just shared the sunrise 🌅',reply:'That light is beautiful!'},
];
export function PublicStories(){
  const [index,select]=useState(0);
  const item=stories[index];
  return <section id="features" className="ps-stories">
    <div className="ps-wrap">
      <div className="ps-switches" role="group" aria-label="Preview a feature">
        {stories.map(({label,icon:Icon},i)=><button key={label} aria-pressed={i===index} onClick={()=>select(i)}><Icon size={19}/>{label}</button>)}
      </div>
      <div className="ps-story" aria-live="polite">
        <div><h2>{item.title}</h2><p>{item.body}</p><a href="#start">Get started <ArrowRight size={19}/></a></div>
        <div className="ps-demo" key={item.name} aria-label={'Example chat with '+item.name}>
          <div className="ps-demo-top"><span>{item.name[0]}</span><strong>{item.name}</strong><Lock size={15}/><Video size={20}/></div>
          <p>{item.sample}</p>
          {index===0&&<div className="ps-wave"><Mic size={16}/>{[5,11,6,15,22,13,6,18,14,9,4,12,20,9,15,12,6,10,17,21,8,12,6].map((v,i)=><i key={i} style={{height:v}}/>)} 0:08</div>}
          {index===1&&<div className="ps-wave"><Video size={18}/> Video call · 12 min</div>}
          {index===2&&<div className="ps-wave"><Check size={17}/> Sunday at 11 · 4 votes</div>}
          {index===3&&<div className="ps-wave"><Users size={17}/> Shared with contacts</div>}
          <p>{item.reply} <CheckCheck size={17}/></p>
        </div>
      </div>
    </div>
  </section>;
}
export function AccountIntro({restore,permissions}:{restore:()=>void;permissions:()=>void}){
  return <div className="ps-account-intro">
    <h2>Open Paksap</h2>
    <p>Use your account here, create a new one or continue as a guest with your own Paksap number.</p>
    <div className="ps-account-links">
      <button onClick={()=>document.getElementById('paksap-qr-login')?.click()}><QrCode/>Link with a QR code</button>
      <button onClick={restore} id="paksap-restore-backup"><Download/>Restore backup</button>
      <button id="ps-permissions" onClick={permissions}><ShieldCheck/>Set up device permissions</button>
    </div>
  </div>;
}
export function PublicGuide(){
  return <div className="ps-guide">
    <section id="privacy"><ShieldCheck size={32}/><h2>Privacy starts on your device.</h2>
      <p>Personal chats are end-to-end encrypted. Compare safety codes with your contacts and choose who can call you. Save an encrypted backup before changing phones.</p>
      <details><summary>What happens when I close Paksap?<Plus/></summary><p>Allow notifications on each device. Supported browsers can receive short encrypted texts from contacts while closed. Larger messages and files may need both devices online. Alerts hide the message preview.</p></details>
      <details><summary>How can I receive texts on Android or Windows?<Plus/></summary><p>Go to Settings, then Notifications and choose Enable. On Android, keep the ongoing notification active. On Windows, close the window to keep Paksap in the system tray. Choosing Quit ends the connection.</p></details>
      <details><summary>How do I set up my iPhone?<Plus/></summary><p>Open Paksap in Safari, tap Share, then Add to Home Screen. Open the new icon, sign in or continue as a guest, and allow notifications. Web Push requires iOS or iPadOS 16.4 or later.</p></details>
    </section>
    <section id="business"><Store size={32}/><h2>Make your business easy to find.</h2>
      <p>Set up a business profile, describe your services and choose a category. Pick the city and audience for your listing in Promotions.</p>
      <div className="ps-shop"><span><Store/></span><div><strong>Sunday Bakery</strong><small><MapPin size={14}/> Lahore · Food &amp; drinks</small></div><span>Example</span></div>
      <a href="#start">Set up a profile <ArrowRight size={18}/></a>
    </section>
  </div>;
}
