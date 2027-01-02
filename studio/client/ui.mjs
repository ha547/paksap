import {inspect,codingIntent} from './guard.mjs';
import {device,$,language,dropdown,bindOutput,sizes,approve} from './session.mjs';
const engine=device(),out=bindOutput($('output'));
let generating=false,mode='search',epoch=0,p=null,catalog=null,history=[],unlocked='',checking,scope='';
function status(s,error=false){$('progress').textContent=s;$('progress').classList.toggle('warn',error);}
function busy(b){
  generating=b;
  for(const id of ['send','find','lang','prompt','model'])$(id).disabled=b;
  $('write').disabled=b||!p?.generation;
  $('send').hidden=b;$('stop').hidden=!b;
  $('stage').classList.toggle('is-busy',b);
}
function cancel(message=''){
  ++epoch;engine.shutdown();busy(false);
  status(message);
}
function reset(){
  cancel();history=[];scope='';out.clear();$('prior').hidden=true;$('prompt').value='';
  $('stage').classList.remove('responded');$('ideas').hidden=false;
}
function choose(m){
  if(mode!==m){
    const draft=$('prompt').value;
    reset();$('prompt').value=draft;
  }
  mode=m;const search=m==='search';
  $('find').setAttribute('aria-pressed',String(search));$('write').setAttribute('aria-pressed',String(!search));
  $('modelOptions').hidden=search;
  $('prompt').placeholder=search?'Find a Python function that merges overlapping calendar bookings…':'Write a Python function that groups messages by sender…';
  $('send').firstChild.nodeValue=search?'Search ':'Generate ';
  $('helper').textContent=search?'Search by feature, algorithm or language':'Your prompt stays on this device';
}
function update(data) {
  const changed=p&&p.revision!==data.revision;
  if(changed||!data.enabled||(!data.generation&&mode==='generate')){
    reset();catalog=null;unlocked='';
    if(!data.generation)choose('search');
  }
  if(!p||changed||p.enabled!==data.enabled)dropdown($('lang'),data.blockedLanguages);
  p=data;$('badge').textContent=data.enabled?'On device':'Paused';
  $('badge').classList.toggle('online',data.enabled);
  $('workspace').hidden=!data.enabled;$('unavailable').hidden=data.enabled;
  $('pauseText').textContent=data.enabled?'':data.message||'New requests are unavailable. Check back shortly.';
  $('write').disabled=generating||!data.generation;$('notice').textContent=data.notice;
  $('restriction').textContent=(data.generation?'':'Local generation is disabled. ')+(data.blockedLanguages.length?'Unavailable languages: '+data.blockedLanguages.join(', '):'');
  if(changed&&data.enabled)status('The usage policy changed. Start a new request.');
}
async function refresh(force=false){
  if(checking){
    const prev=checking;
    await prev;
    if(!force)return p;
  }
  const req=(async()=>{
    try{
      const r=await fetch('/api/opleai/state',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8500)});
      if(!r.ok)throw Error();
      const next=await r.json();
      if(typeof next.enabled!=='boolean'||!Array.isArray(next.blockedLanguages))throw Error();
      update(next);
    }catch{
      update({revision:-1,enabled:false,generation:false,notice:'The policy is unavailable.',message:'Unable to check the current policy. Reconnect and try again.',blockedLanguages:[],categories:[],phrases:[]});
    }
    return p;
  })();
  checking=req;try{return await req;}finally{if(checking===req)checking=null;}
}
const refused='This request or result is restricted. Try an authorized coding task that follows the use policy.';
async function submit(){
  if(generating||!p?.enabled)return;
  const text=$('prompt').value.trim();
  if(!text){status('Enter a coding question first.',true);$('prompt').focus();return;}
  const lang=language(text,$('lang').value)||(mode==='generate'?scope:'');
  const prior=history.map(m=>m.content).join('\n');
  const seq=++epoch;
  busy(true);out.clear();$('ideas').hidden=true;status('Checking the current policy…');
  try{
    const policy=await refresh(true);
    if(seq!==epoch||!policy.enabled)return;
    if(inspect(text,lang,p)||inspect(prior,lang,p)||inspect(prior+'\n'+text,lang,p))throw Error(refused);
    if(mode==='generate'&&!p.generation)throw Error('Local generation is paused.');
    if(!codingIntent(text)&&!history.length&&mode==='generate')throw Error('Describe a programming task or name the language you want to use.');
    const size=$('model').value;
    if(mode==='generate'&&unlocked!==size){
      if(!approve(size)){status('Download cancelled. You can still search examples.');return;}
      unlocked=size;
    }
    const revision=policy.revision;
    const load=(id,signal)=>fetch('/api/opleai/library/'+encodeURIComponent(id)+'?revision='+revision,{signal,cache:'no-store',credentials:'omit'});
    if(!catalog){
      const r=await load('catalog',AbortSignal.timeout(12000));
      if(!r.ok)throw Error('The collection is unavailable. Try again.');
      const next=await r.json();if(seq!==epoch)return;catalog=next;
    }
    const blocks=catalog.filter(b=>!p.blockedLanguages.includes(b.lang));
    const progress=s=>{if(seq===epoch)status(s);};
    const found=await engine.search({catalog:blocks,text,lang,limit:mode==='search'?8:3},progress,load);
    if(seq!==epoch)return;
    const good=found.rows.filter(r=>!inspect(r[7],r[1],p,true)&&!inspect(r[6],r[1],p)).slice(0,5);
    let response;
    if(mode==='generate'){
      const ref=good.find(r=>!lang||lang===r[1]);
      const relevant=ref&&text.toLowerCase().split(/\W+/).some(w=>w.length>4&&ref[5].toLowerCase().includes(w));
      response=await engine.generate({prompt:text,mode:size,lang,history,reference:relevant?ref[7]:''},progress);
      if(seq!==epoch)return;
    }
    // A fresh check is required before showing any generated content.
    await refresh(true);
    if(seq!==epoch||!p.enabled||p.revision!==revision)return;
    if(response){
      const inferred=language(response.text.split('\n').slice(0,3).join(' '),'');
      if(!p.generation||inspect(response.text,inferred||lang,p,true)||inspect(response.text,lang,p,true))throw Error(refused);
      history=[{role:'user',content:text},{role:'assistant',content:response.text}];scope=lang;
      $('prior').textContent=text;$('prior').hidden=false;$('prompt').value='';
      $('prompt').placeholder='Ask for a change to the previous answer…';
      out.generated(response);status('');
    }else if(good.length){
      out.examples(good);status('Closest matches from the tested collection. Choose a number to compare examples.');
    }else{
      status(p.generation?'No close match. Change the search terms or try Local AI.':'No close match. Try another programming term.',true);return;
    }
    $('stage').classList.add('responded');
    if(innerWidth<720)$('output').scrollIntoView({behavior:'smooth',block:'start'});
  }catch(e){
    if(seq===epoch)status(e.message||'Please try again.',true);
  }finally{if(seq===epoch)busy(false);}
}
$('send').onclick=submit;
$('prompt').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&(e.ctrlKey||e.metaKey||innerWidth>=720)){e.preventDefault();submit();}};
$('stop').onclick=()=>cancel('Stopped. No generation is running.');
$('new').onclick=()=>{reset();choose(mode);$('prompt').focus();};
$('find').onclick=()=>choose('search');$('write').onclick=()=>choose('generate');
$('retry').onclick=()=>refresh(true);
$('openRules').onclick=()=>$('rules').showModal();$('openSources').onclick=()=>$('sources').showModal();
$('model').onchange=()=>{$('size').textContent=sizes[$('model').value];};
for(const btn of document.querySelectorAll('[data-sample]'))btn.onclick=()=>{$('prompt').value=btn.dataset.sample;$('lang').value='';if(mode==='search')submit();else $('prompt').focus();};
window.addEventListener('pagehide',()=>{reset();$('workspace').hidden=true;});
window.addEventListener('pageshow',()=>refresh());
window.addEventListener('offline',()=>refresh(true));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(true);});
setInterval(()=>{if(!document.hidden||generating)refresh();},15000);
$('model').onchange();choose('search');refresh();
