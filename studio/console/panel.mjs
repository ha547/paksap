import {languages,categories,inspect,fixedCheck} from '/opleai/assets/guard.mjs';
import {device,$,language,dropdown,bindOutput,sizes,approve} from '/opleai/assets/session.mjs';
const engine=device(),out=bindOutput($('output'));
let policy,until=0,catalog,mode='search',active=false,request=0,consent='',lastAnswer=[];
let editing=false,version=0;
function message(s,bad=false,id='status'){
  $(id).textContent=s;$(id).classList.toggle('warn',bad);
}
function lock(){
  ++request;engine.shutdown();document.body.replaceChildren();location.reload();
}
async function call(op,params={},signal){
  const r=await fetch(location.pathname,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Workspace':'1'},body:JSON.stringify({op,csrf:boot.csrf,...params}),signal:signal||AbortSignal.timeout(15000)});
  if(r.status===403){lock();throw Error('Session expired.');}
  if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||'Request failed. Try again.');
  if(op==='part')return r;
  return r.json();
}
function options(parent,items){
  for(const [key,name] of Object.entries(items)){
    const item=document.createElement('label'),input=document.createElement('input');
    item.className='choice';input.type='checkbox';input.value=key;
    item.append(input,document.createTextNode(name));$(parent).append(item);
  }
}
options('categories',categories);
options('languages',Object.fromEntries(languages.map(x=>[x,x==='HTML + CSS + JavaScript'?'HTML / CSS / JS':x])));
dropdown($('testLang'));dropdown($('lang'));
const selected=id=>[...$(id).querySelectorAll('input:checked')].map(e=>e.value);
function draft(){
  return {revision:policy.revision,enabled:$('enabled').checked,generation:$('generation').checked,
    notice:$('notice').value,phrases:$('phrases').value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean),
    categories:selected('categories'),blockedLanguages:selected('languages')};
}
function preview(){
  if(!policy)return;
  const v=$('sample').value,lang=language(v,$('testLang').value);
  const show=p=>!p.enabled?'Public service paused':!v.trim()?'Enter text to test':inspect(v,lang,p,$('answer').checked)||(!p.generation?'Examples only':'Allowed by these rules');
  $('published').textContent=show(policy);$('draft').textContent=show(draft());
}
function display(data){
  policy=data.policy;until=data.until;
  $('badge').textContent=policy.enabled?'Public on':'Paused';
  $('badge').classList.toggle('online',policy.enabled);
  $('version').textContent='Revision '+policy.revision+(policy.updated?' · Updated '+new Date(policy.updated).toLocaleString():' · Default rules');
  $('until').textContent='Session ends at '+new Date(until).toLocaleTimeString();
  $('enabled').checked=policy.enabled;$('generation').checked=policy.generation;
  $('notice').value=policy.notice;$('phrases').value=policy.phrases.join('\n');
  for(const name of ['categories','languages'])for(const input of $(name).querySelectorAll('input')){
    input.checked=(name==='categories'?policy.categories:policy.blockedLanguages).includes(input.value);
  }
  preview();
}
async function update(op){
  if(editing&&op!=='stop')return;
  const id=++version;
  editing=true;$('save').disabled=$('reload').disabled=true;
  message(op==='read'?'Checking access…':op==='stop'?'Stopping public access…':'Saving…');
  try{
    const data=await call(op,op==='save'?{policy:draft()}:{});
    if(version!==id)return;
    display(data);
    if(op==='stop'){stop();message('Public access is paused. Saved rules are preserved.');}
    else message(op==='save'?'Policy saved and applied.':'');
  }catch(e){if(version===id)message(e.message,true);}
  finally{if(version===id){editing=false;$('save').disabled=!policy;$('reload').disabled=false;}}
}
$('rules').addEventListener('input',preview);
$('save').onclick=()=>update('save');
$('reload').onclick=()=>update('read');
$('halt').onclick=()=>update('stop');
$('leave').onclick=async()=>{
  stop();try{await call('logout');lock();}catch{message('Unable to sign out. Reconnect and try again.',true);}
};
async function open(search){
  $('rules').hidden=search;$('library').hidden=!search;
  $('settings').setAttribute('aria-pressed',String(!search));$('research').setAttribute('aria-pressed',String(search));
  if(search&&!catalog)try{
    catalog=await call('catalog');
    $('count').textContent=catalog.reduce((n,s)=>n+s.n,0).toLocaleString('en-US')+' records';
  }catch(e){message(e.message,true);}
}
$('settings').onclick=()=>open(false);$('research').onclick=()=>open(true);
const report=(s,bad=false)=>message(s,bad,'progress');
function busy(b){
  active=b;$('go').hidden=b;$('cancel').hidden=!b;
  for(const name of ['find','write','model','lang','all','question','lookup','tryRule','draftRule','testOutput'])$(name).disabled=b;
}
function stop(){
  ++request;engine.shutdown();busy(false);report('');
}
function select(m){
  if(mode!==m){stop();out.clear();lastAnswer=[];}mode=m;const ai=mode==='generate';
  $('find').setAttribute('aria-pressed',String(!ai));$('write').setAttribute('aria-pressed',String(ai));
  $('go').textContent=ai?'Generate':'Search';$('scan').hidden=$('scope').hidden=ai;$('modelOptions').hidden=!ai;
  $('lookup').hidden=!ai;
  $('lang').options[0].textContent=ai?'Auto language':'All languages';
  $('hint').textContent=ai?'New code uses baseline checks.':'On-device ranking · Public rules do not filter search';
}
select('search');
$('lookup').onclick=()=>{select('search');execute();};
async function review(asOutput,addPhrase=false){
  const value=(asOutput?out.selected():$('question').value).trim();
  if(!value)return report('Enter search terms or select a result first.',true);
  if(!policy||editing)return report('Wait for the policy to finish loading or saving.',true);
  if(addPhrase){
    const phrases=draft().phrases;
    if(value.length>80||/[\x00-\x1f]/.test(value))return report('Choose one phrase of up to 80 characters to add to the draft.',true);
    if(!phrases.includes(value)){
      if(phrases.length>=100)return report('The draft already has 100 phrases.',true);
      $('phrases').value=[...phrases,value].join('\n');
    }
  }
  $('testLang').value=$('lang').value;
  $('sample').value=value;
  $('answer').checked=asOutput;
  await open(false);preview();
  if(addPhrase)message('Review this draft. Only Save & apply changes the public policy.');
  $(addPhrase?'phrases':'sample').focus();
}
$('tryRule').onclick=()=>review(false);
$('draftRule').onclick=()=>review(false,true);
$('testOutput').onclick=()=>review(true);
$('find').onclick=()=>select('search');$('write').onclick=()=>select('generate');
$('model').onchange=()=>{$('size').textContent=sizes[$('model').value];};$('model').onchange();
$('cancel').onclick=()=>{stop();report('Stopped.');};
async function execute(){
  const text=$('question').value.trim();
  if(active||!text)return report('Enter a coding request.',true);
  const seq=++request,ai=mode==='generate',size=$('model').value;
  const all=!ai&&($('all').checked||/^[\w-]+-[\w-]*\d[\w-]*$/.test(text));
  const lang=ai?language(text,$('lang').value):$('lang').value;
  const progress=s=>{if(request===seq)report(s);};
  busy(true);out.clear();
  try{
    await call('read');if(seq!==request)return;
    if(ai){
      const reason=fixedCheck([...lastAnswer.map(m=>m.content),text].join('\n'));
      if(reason){
        lastAnswer=[];
        return report('No new code generated. '+reason+'. Choose “Test request in policy” to compare your rules or “Search this request” to review existing records.',true);
      }
      if(consent!==size&&!approve(size))return report('Select the available model.');
      consent=size;
      const job={prompt:text,lang,history:lastAnswer,mode:size};
      let response=await engine.generate(job,progress);
      if(seq!==request)return;
      if(response.type==='needExamples'){
        if(!catalog)catalog=await call('catalog');
        const screened=catalog.filter(x=>x.scope==='starter'||x.scope==='verified');
        const found=await engine.search({catalog:screened,lang,text,limit:8},progress,(id,signal)=>call('part',{id},signal));
        if(seq!==request)return;
        response=await engine.generate({...job,references:found.rows},progress);
      }
      if(seq!==request)return;
      await call('read');if(seq!==request)return;
      if(response.type==='project'){
        const project=response.project;
        if(!project?.files?.length||project.files.some(f=>fixedCheck(f.content,true))||fixedCheck(project.summary,true))throw Error('Project was withheld by the baseline safety check.');
        out.project(project);lastAnswer=[{role:'user',content:project.request.slice(0,5000)},{role:'assistant',content:project.summary}];
        $('question').value='';report('Full project generated locally. Download the ZIP.');return;
      }
      if(response.type==='example'){
        out.examples(response.rows);report('Retrieved a relevant Core example. It was not newly composed.');return;
      }
      if(fixedCheck(response.text,true))throw Error('Generated code was withheld by the baseline safety check.');
      out.generated(response);
      const combined=lastAnswer.length&&/^(?:then|also|now also|add another step|after that)\b/i.test(text)?lastAnswer[0].content+' then '+text:text;
      lastAnswer=[{role:'user',content:combined},{role:'assistant',content:response.text}];
      $('question').value='';report('Generated locally. The previous exchange is included in your next request.');
    }else{
      if(!catalog)catalog=await call('catalog');
      if(seq!==request)return;
      const found=await engine.search({catalog,lang,text,all,owner:true,limit:15},progress,(id,signal)=>call('part',{id},signal));
      if(seq!==request)return;
      await call('read');if(seq!==request)return;
      out.examples(found.rows);
      const method=found.ranked?'Atlas ranking':'Keyword ranking';
      report(!found.rows.length?(all?'No matching records found.':'No matches in the closest collections. Try searching every collection.'):(all?'Full scan complete. ':'Closest collections searched. ')+method+' · '+found.rows.length+' results.');
    }
  }catch(e){if(seq===request)report(e.message,true);}
  finally{if(seq===request)busy(false);}
}
$('go').onclick=execute;
$('question').onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();execute();}};
setInterval(()=>{if(until&&Date.now()>=until)lock();},3000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&until&&Date.now()>=until)lock();});
window.addEventListener('pagehide',()=>{stop();document.body.replaceChildren();});
window.addEventListener('pageshow',e=>{if(e.persisted)lock();});
update('read');

