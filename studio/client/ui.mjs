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
  $('prompt').placeholder=search?'Find a Python function that merges overlapping calendar bookings…':'Describe your software, its name, collections, fields and features…';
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
  p=data;$('badge').textContent=data.enabled?(data.model?.status==='preparing'?'Model preparing':'On device'):'Paused';
  $('badge').classList.toggle('online',data.enabled);
  const neural=data.model?.neural;
  $('neuralStatus').textContent=neural?.status==='ready'?'Neural model ready · '+neural.parameters.toLocaleString()+' parameters · '+neural.training.steps.toLocaleString()+' training updates. Held-out next-byte accuracy: '+(neural.training.byteAccuracy*100).toFixed(1)+'% (not program correctness).':neural?.status==='training'?'Training the neural model on approved corpus entries'+(neural.progress?' · '+neural.progress.steps.toLocaleString()+' updates completed.':'.'):'Neural model '+(neural?.status==='preparing'?'preparing.':'not available.')+ ' The standard compiler and example search remain separate.';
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
      if(!approve(size)){status('Choose the available OPLEAI model.');return;}
      unlocked=size;
    }
    const revision=policy.revision;
    const load=(id,signal)=>fetch('/api/opleai/library/'+encodeURIComponent(id)+'?revision='+revision,{signal,cache:'no-store',credentials:'omit'});
    const progress=s=>{if(seq===epoch)status(s);};
    const job={prompt:text,mode:size,lang,history};
    let response,good=[];
    if(mode==='generate'){
      response=await engine.generate(job,progress);
      if(seq!==epoch)return;
    }
    if(mode==='search'||response?.type==='needExamples'){
      if(!catalog){
        const r=await load('catalog',AbortSignal.timeout(12000));
        if(!r.ok)throw Error('The collection is unavailable. Try again.');
        const next=await r.json();if(seq!==epoch)return;catalog=next;
      }
      const blocks=catalog.filter(b=>!p.blockedLanguages.includes(b.lang));
      const query=mode==='generate'&&history.length?history[0].content+' '+text:text;
      const found=await engine.search({catalog:blocks,text:query,lang,limit:mode==='search'?8:7},progress,load);
      if(seq!==epoch)return;
      good=found.rows.filter(r=>!inspect(r[7],r[1],p,true)&&!inspect(r[6],r[1],p)).slice(0,12);
      if(mode==='generate'){
        response=await engine.generate({...job,references:good},progress);
        if(seq!==epoch)return;
      }
    }
    // A fresh check is required before showing any generated content.
    await refresh(true);
    if(seq!==epoch||!p.enabled||p.revision!==revision)return;
    if(response?.type==='project'){
      const project=response.project;
      if(!p.generation||!project?.files?.length||project.files.some(f=>inspect(f.content,f.language,p,true))||inspect(project.summary,'HTML + CSS + JavaScript',p,true))throw Error(refused);
      history=[{role:'user',content:project.request},{role:'assistant',content:project.summary}];scope=lang;
      $('prior').textContent=text;$('prior').hidden=false;$('prompt').value='';
      $('prompt').placeholder='Ask to rename the project, change its theme, or define new collections and fields…';
      out.project(project);status('Full project assembled locally in '+(project.buildMs<1000?project.buildMs+' ms':(project.buildMs/1000).toFixed(1)+' s')+'. Download the ZIP to get every file.');
    }else if(response?.type==='example'){
      const matches=response.rows.filter(r=>!inspect(r[7],r[1],p,true)&&!inspect(r[6],r[1],p));
      if(!p.generation||!matches.length)throw Error(refused);
      out.examples(matches);status('Relevant existing corpus example, not newly generated code. Check that it meets your requirements.');
    }else if(response){
      const inferred=language(response.text.split('\n').slice(0,3).join(' '),'');
      if(!p.generation||inspect(response.text,inferred||lang,p,true)||inspect(response.text,lang,p,true))throw Error(refused);
      const request=history.length&&/^(?:then|also|now also|add another step|after that)\b/i.test(text)?history[0].content+' then '+text:text;
      history=[{role:'user',content:request},{role:'assistant',content:response.text}];scope=lang;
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
$('model').onchange();choose('generate');refresh();

