// Original, responsive app UI. Uses text nodes for all user-supplied values.
export const styleCode=String.raw`:root{color-scheme:light;--ink:#17263c;--muted:#65748a;--line:#dce5ef;--paper:#f5f8fc;--surface:#fff;--accent:#245ac9;--accent-soft:#e9efff;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--ink);background:var(--paper)}
*{box-sizing:border-box}body{margin:0}button,input,textarea,select{font:inherit}button{cursor:pointer;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--ink);padding:10px 14px;min-height:40px}button:hover{border-color:var(--accent);color:var(--accent)}button.primary{background:var(--accent);color:#fff;border-color:var(--accent)}button[aria-pressed=true]{color:var(--accent);background:var(--accent-soft);border-color:#b4c8fb}button:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid #b5caff;outline-offset:2px}a{color:var(--accent)}header{display:flex;align-items:center;gap:18px;padding:18px clamp(16px,4vw,60px);border-bottom:1px solid var(--line);background:var(--surface);flex-wrap:wrap;position:sticky;top:0;z-index:2}.brand{display:flex;align-items:center;gap:10px;font-weight:750;letter-spacing:-.025em;font-size:20px}.brandmark{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#2b63d5,#8aacff);display:grid;place-items:center;color:white;transform:rotate(-7deg);font-size:18px}.head-search{flex:1;min-width:180px;max-width:680px;display:flex;gap:7px;margin:auto}.head-actions{display:flex;align-items:center;gap:9px}input,textarea,select{width:100%;padding:11px 12px;border:1px solid var(--line);background:#fff;border-radius:9px;color:var(--ink)}textarea{resize:vertical;min-height:100px}main{max-width:1500px;margin:0 auto;padding:26px clamp(16px,4vw,60px) 64px}.hero{padding:28px 0 18px;display:flex;align-items:end;justify-content:space-between;gap:16px}h1{font-size:clamp(29px,5vw,45px);letter-spacing:-.04em;margin:0 0 8px;line-height:1.08}h2{font-size:22px;letter-spacing:-.02em;margin:0 0 12px}h3{font-size:17px;margin:0;line-height:1.35}p{line-height:1.55;margin:7px 0}.muted,.meta{color:var(--muted);font-size:14px}.filters{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0 24px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,245px),1fr));gap:17px}.card{background:var(--surface);border:1px solid var(--line);border-radius:15px;overflow:hidden;min-width:0;box-shadow:0 3px 15px #263e6810}.card-body{padding:16px}.card p{overflow-wrap:anywhere}.card .thumb{border:0;display:flex;align-items:center;justify-content:center;width:100%;height:auto;aspect-ratio:16/10;border-radius:0;background:linear-gradient(140deg,#17345e,#396cdf 55%,#8eabf4);color:#fff;position:relative;overflow:hidden}.thumb::before{content:"";position:absolute;border:1px solid #ffffff44;border-radius:50%;width:65%;height:130%;transform:rotate(35deg)}.thumb span{position:relative;width:54px;height:54px;border-radius:50%;display:grid;place-items:center;background:#ffffffe0;color:#254fb6;font-size:22px}.thumb:hover{color:white}.actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:15px}.empty{grid-column:1/-1;min-height:170px;display:grid;place-items:center;text-align:center;background:white;border:1px dashed #bccbdd;border-radius:15px;padding:24px;color:var(--muted)}.notice{min-height:25px;font-size:14px;color:#354e83;margin:8px 0}.panel{background:white;border:1px solid var(--line);border-radius:17px;padding:20px;margin:18px 0}.player-grid{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(260px,1fr);gap:22px;align-items:start}.player{width:100%;max-height:66vh;background:#101827;border-radius:14px;display:block}.description{overflow-wrap:anywhere;white-space:pre-wrap}.comment{padding:14px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}.comment:last-child{border:0}.row{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap}.stack{display:grid;gap:12px}.field{display:grid;gap:5px;font-size:13px;color:var(--muted)}.field input,.field select,.field textarea{color:var(--ink)}dialog{width:min(94vw,540px);border:1px solid var(--line);border-radius:20px;padding:24px;box-shadow:0 30px 100px #0c1e4e4a;color:var(--ink)}dialog::backdrop{background:#10254280;backdrop-filter:blur(3px)}dialog h2{margin:0}.stat{padding:15px 18px;background:white;border:1px solid var(--line);border-radius:12px;min-width:140px}.stats{display:flex;gap:10px;flex-wrap:wrap;margin:8px 0 20px}.stat strong{font-size:25px;display:block}.line{border-bottom:1px solid var(--line);padding:10px 0}.pill{padding:3px 8px;border-radius:100px;background:var(--accent-soft);color:var(--accent);font-size:12px}.quiz-choices{display:grid;gap:10px;margin:16px 0}.quiz-choices button{text-align:left}.game-board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;max-width:430px;margin:15px 0}.game-board.three{grid-template-columns:repeat(3,minmax(0,1fr))}.game-board button{aspect-ratio:1;font-size:28px;font-weight:700;color:var(--accent);background:var(--accent-soft)}.danger{color:#a32240}.small{font-size:13px}.form-footer{display:flex;gap:10px;justify-content:end;margin-top:10px}[hidden]{display:none!important}@media(max-width:780px){header{padding:13px 16px;gap:10px}.head-search{min-width:0;order:3;flex-basis:100%;max-width:none}.hero{align-items:start;flex-direction:column;padding-top:12px}.player-grid{grid-template-columns:1fr}main{padding-top:18px}.head-actions{margin-left:auto}.grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,200px),1fr))}}@media(max-width:420px){.brand{font-size:17px}.head-actions button{padding:8px}.grid{grid-template-columns:1fr}.panel{padding:14px}}
`;
export const htmlCode=String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Workspace</title><link rel="stylesheet" href="/styles.css"><script type="module" src="/app.js"></script></head><body>
<header><div class="brand"><span class="brandmark" aria-hidden="true">◆</span><span id="brand">Workspace</span></div>
<form class="head-search" id="searchForm"><input id="search" type="search" placeholder="Search" aria-label="Search"><button type="submit">Search</button></form>
<div class="head-actions"><button id="account">Sign in</button><button class="primary" id="create">Create</button></div></header>
<main><div class="hero"><div><h1 id="heading"></h1><p id="subtitle" class="muted"></p></div><div id="heroActions" class="actions"></div></div>
<div id="notice" class="notice" role="status" aria-live="polite"></div><div id="filters" class="filters"></div><div id="stats" class="stats"></div>
<section id="detail" class="panel" hidden></section><section id="cards" class="grid" aria-label="Results"></section>
</main>
<dialog id="modal"><div class="row"><h2 id="modalTitle"></h2><button id="closeModal" aria-label="Close">Close</button></div><div id="modalBody"></div></dialog>
</body></html>`;
export const clientCode=String.raw`const config = await (await fetch('/config.json')).json();
const $ = id => document.getElementById(id);
const brand = $('brand'), heading = $('heading'), subtitle = $('subtitle'), cards = $('cards'), detail = $('detail'), filters = $('filters');
let token = '', user = null, filter = 'all', query = '', activeVideo = null, currentRecords = [], cart = new Map(), refreshTimer;
let currentEntity=config.entities?.[0]?.key, offset=0, generation=0, referenceNames=new Map();
const isCustom=config.kind==='custom';
function recordEndpoint(id='',entity=currentEntity){return '/api/records'+(id?'/'+id:'')+(isCustom?'?entity='+encodeURIComponent(entity):'');}
const modal = $('modal'), modalBody = $('modalBody');
document.title = config.title; brand.textContent = config.title;
heading.textContent = config.heading; subtitle.textContent = config.subtitle;
$('create').textContent = config.kind === 'video' ? 'Upload video' : config.kind === 'chat' ? 'New message' : 'Add ' + config.singular;
function el(tag, text, css) { const node = document.createElement(tag); if (text != null) node.textContent = text; if (css) node.className = css; return node; }
const button = (label, callback, css) => { const b = el('button',label,css); b.type = 'button'; b.onclick = callback; return b; };
const alert = (message, bad = false) => { $('notice').textContent = message; $('notice').style.color = bad ? '#a32240' : ''; };
async function api(path, method = 'GET', data, headers = {}) {
  const opts = { method, headers: { ...headers } };
  if (token) opts.headers.Authorization = 'Bearer ' + token;
  if (data !== undefined) {
    if (data instanceof Blob) opts.body = data;
    else { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(data); }
  }
  const response = await fetch(path,opts);
  const value = await response.json().catch(() => ({error:'Invalid response'}));
  if (!response.ok) { if (response.status === 401 && token) { token = ''; user = null; renderAccount(); } throw new Error(value.error || 'Request failed'); }
  return value;
}
function show(title) { $('modalTitle').textContent = title; modalBody.replaceChildren(); if (!modal.open) modal.showModal(); }
$('closeModal').onclick = () => modal.close();
function renderAccount() { $('account').textContent = user ? user.name : 'Sign in'; }
function field(label, name, type = 'text', value = '', options = []) {
  const wrap = el('label',label,'field'); let input;
  if (type === 'long') input = el('textarea');
  else if (type === 'choice') { input = el('select'); for (const value of options) { const o = el('option',value);o.value = value;input.append(o); } }
  else { input = el('input'); input.type = type; }
  input.name = name; input.setAttribute('aria-label',label); if(type !== 'file') input.value = value ?? '';
  if(type === 'number') input.step = 'any';
  wrap.append(input); return {wrap,input};
}
function authDialog() {
  show(user ? 'Account' : 'Access your workspace');
  if (user) {
    modalBody.append(el('p','Signed in as '+user.name),button('Sign out',async()=>{await api('/api/logout','POST').catch(()=>{});token='';user=null;modal.close();renderAccount();await load();},'primary'));return;
  }
  const form = el('form',null,'stack'), name = field('Username','name'), password = field('Password','password','password');
  name.input.autocomplete = 'username'; password.input.autocomplete = 'current-password';
  name.input.required = password.input.required = true; password.input.minLength = 8;
  const note = el('p','Use a username and at least eight password characters. Your sign-in stays in this tab.','muted');
  const actions = el('div',null,'actions'); const sign = el('button','Sign in','primary'); sign.type = 'submit';
  const register = button('Create account',()=>submit('register'));
  const status = el('p','','muted'); form.append(name.wrap,password.wrap,note,actions,status); actions.append(sign,register); modalBody.append(form);
  async function submit(mode) { if (!form.reportValidity()) return;sign.disabled = register.disabled = true;status.textContent = 'Working…';
    try {const result = await api('/api/'+mode,'POST',{name:name.input.value,password:password.input.value});token=result.token;user=result.user;renderAccount();modal.close();await load();}
    catch(error){status.textContent=error.message;}finally{sign.disabled=register.disabled=false;}
  }
  form.onsubmit=e=>{e.preventDefault();submit('login');};
}
$('account').onclick=authDialog;
$('searchForm').onsubmit=e=>{e.preventDefault();query=$('search').value.trim();offset=0;activeVideo=null;detail.hidden=true;load();};
function selectFilter(id) { filter=id;offset=0;activeVideo=null;detail.hidden=true;renderFilters();load(); }
function renderFilters() {
  filters.replaceChildren();
  if(isCustom){
    const navigation=el('div',null,'actions');navigation.setAttribute('aria-label','Collections');navigation.style.width='100%';
    for(const entity of config.entities){const b=button(entity.label,()=>switchEntity(entity));b.setAttribute('aria-pressed',String(entity.key===currentEntity));navigation.append(b);}
    filters.append(navigation);
  }
  const options=config.kind==='video'?[['all','Explore'],['popular','Popular'],['following','Following'],['saved','Saved'],['mine','My uploads']]:
    [['all','All '+config.plural],...((config.fields||[]).find(f=>f.type==='choice')?.options||[]).map(v=>[v,v])];
  for(const [id,label] of options){const b=button(label,()=>selectFilter(id)); b.setAttribute('aria-pressed',String(filter===id));filters.append(b);}
}
function noResults(text){cards.replaceChildren(el('div',text,'empty'));}
function stats(data) {
  $('stats').replaceChildren();
  if(config.kind==='video')return;
  if(config.kind==='chat')return;
  const metrics=[['Records',data.total??data.records.length]];
  for(const f of config.fields||[]) if(f.type==='number') metrics.push(['Total '+f.label,(data.totals?.[f.key]??data.records.reduce((n,r)=>n+(Number(r.values[f.key])||0),0)).toLocaleString(undefined,{maximumFractionDigits:2})]);
  for(const [label,value] of metrics.slice(0,4)){const box=el('div',null,'stat');box.append(el('strong',String(value)),el('span',label,'meta'));$('stats').append(box);}
}
function switchEntity(entity){
  currentEntity=entity.key;config.fields=entity.fields;config.singular=entity.singular;config.plural=entity.label.toLowerCase();
  heading.textContent=entity.label;$('create').textContent='Add '+entity.singular;filter='all';offset=0;query='';$('search').value='';renderFilters();load();
}
async function loadCustom(){
  const turn=++generation,selected=currentEntity;
  if(!user){currentRecords=[];referenceNames.clear();noResults('Sign in to see your private collections.');$('stats').replaceChildren();$('heroActions').replaceChildren();return;}
  try{
    const data=await api(recordEndpoint()+'&q='+encodeURIComponent(query)+'&filter='+encodeURIComponent(filter==='all'?'':filter)+'&offset='+offset+'&limit=100');
    const refFields=config.fields.filter(f=>f.type==='ref'), lookups=new Map();
    if(turn!==generation)return;
    const refs=new Map();
    for(const r of data.records)for(const f of refFields)if(r.values[f.key])refs.set(r.values[f.key],f.ref);
    await Promise.all([...refs].map(async ([key,entity])=>{try{const item=await api(recordEndpoint(key,entity));const schema=config.entities.find(e=>e.key===entity);lookups.set(key,String(item.values[schema.fields[0].key]??key));}catch{lookups.set(key,'Unavailable reference');}}));
    if(turn!==generation||selected!==currentEntity)return;
    referenceNames=lookups;currentRecords=data.records;renderRecords(data);stats(data);
    const actions=$('heroActions');actions.replaceChildren(button('Dashboard',dashboard),button('Export collection CSV',csv),button('Export all JSON',backup));
    if(data.total>data.limit){const previous=button('Previous',()=>{offset=Math.max(0,offset-data.limit);load();});previous.disabled=!offset;const next=button('Next',()=>{offset+=data.limit;load();});next.disabled=offset+data.limit>=data.total;actions.append(previous,el('span',(offset+1)+'–'+Math.min(offset+data.limit,data.total)+' of '+data.total,'meta'),next);}
    alert('');
  }catch(error){if(turn===generation)alert(error.message,true);}
}
function displayValue(field,value){if(value==null)return '';return field.type==='ref'?(referenceNames.get(value)||value):field.type==='boolean'?(value?'Yes':'No'):value;}
async function load() {
  if(isCustom)return loadCustom();
  try {
    if(config.kind==='video'){
      const data=await api('/api/videos?q='+encodeURIComponent(query)+'&filter='+encodeURIComponent(filter));renderVideos(data);
    }else {
      const data=await api('/api/records?q='+encodeURIComponent(query)+'&filter='+encodeURIComponent(filter==='all'?'':filter));
      currentRecords=data.records;renderRecords(data);stats(data);
    }
    alert('');
  } catch(error){alert(error.message,true);}
}
function requireSigned(){if(user)return true;authDialog();return false;}
function renderVideos(data){
  cards.replaceChildren();
  if(!data.videos.length){noResults(filter==='all'?'No videos yet. Sign in and upload the first one.':'No videos in this collection.');return;}
  for(const video of data.videos){
    const article=el('article',null,'card'), thumb=button('',()=>openVideo(video.id),'thumb');thumb.setAttribute('aria-label','Play '+video.title);thumb.append(el('span','▶'));
    const content=el('div',null,'card-body');const title=el('h3',video.title); const cat=el('span',video.category,'pill');
    content.append(cat,title,el('p',video.author+' · '+video.views.toLocaleString()+' views','meta'),el('p',video.description.slice(0,120),'muted'));
    article.append(thumb,content);cards.append(article);
  }
}
async function openVideo(id){
  try{
    const video=await api('/api/videos/'+id+'/view','POST');activeVideo=id;renderPlayer(video);
    detail.scrollIntoView({behavior:'smooth',block:'start'});
  }catch(error){alert(error.message,true);}
}
function renderPlayer(v,preserve=false){
  const old=detail.querySelector('video'), position=preserve&&old?old.currentTime:0, paused=old?.paused??true;
  detail.hidden=false;detail.replaceChildren();
  const group=el('div',null,'player-grid'), left=el('div'), right=el('div'), player=el('video',null,'player');
  player.controls=true;player.playsInline=true;player.preload='metadata';player.src=v.media;
  if(position)player.addEventListener('loadedmetadata',()=>{player.currentTime=Math.min(position,player.duration||position);if(!paused)player.play().catch(()=>{});},{once:true});
  left.append(player,el('h2',v.title),el('p',v.author+' · '+v.views.toLocaleString()+' views · '+v.likes+' likes','meta'),el('p',v.description,'description'));
  const actions=el('div',null,'actions');
  for(const [label,action] of [[v.liked?'Unlike':'Like','like'],[v.saved?'Remove saved':'Save','save'],[v.following?'Unfollow':'Follow channel','follow']]){
    actions.append(button(label,async()=>{if(!requireSigned())return;try{const next=await api('/api/videos/'+v.id+'/'+action,'POST');renderPlayer(next,true);await load();}catch(error){alert(error.message,true);}}));
  }
  if(user?.id===v.owner)actions.append(button('Remove video',async()=>{if(!confirm('Remove this video from this workspace?'))return;try{await api('/api/videos/'+v.id,'DELETE');activeVideo=null;detail.hidden=true;await load();}catch(error){alert(error.message,true);}},'danger'));
  left.append(actions);const row=el('div',null,'row');row.append(el('h2','Discussion'),button('Close player',()=>{player.pause();detail.replaceChildren();detail.hidden=true;activeVideo=null;}));right.append(row);
  const form=el('form',null,'stack'), input=el('textarea');input.placeholder='Add a comment';input.maxLength=1000;input.required=true;const submit=el('button','Post comment','primary');submit.type='submit';form.append(input,submit);right.append(form);
  form.onsubmit=async e=>{e.preventDefault();if(!requireSigned())return;try{const next=await api('/api/videos/'+v.id+'/comment','POST',{message:input.value});renderPlayer(next,true);await load();}catch(error){alert(error.message,true);}};
  for(const c of [...v.comments].reverse()){const item=el('div',null,'comment');item.append(el('strong',c.author),el('p',c.message),el('span',new Date(c.created).toLocaleString(),'meta'));right.append(item);}
  group.append(left,right);detail.append(group);
}
function uploadDialog(){
  if(!requireSigned())return;show('Publish a video');
  const form=el('form',null,'stack'), title=field('Title','title'), description=field('Description','description','long'), category=field('Category','category'), file=field('Choose video','file','file');
  title.input.required=true;title.input.maxLength=140;description.input.maxLength=2000;category.input.maxLength=60;file.input.required=true;file.input.accept='video/mp4,video/webm,video/ogg';
  const status=el('p','MP4, WebM and Ogg supported. Uploads remain in this server’s storage.','muted');const submit=el('button','Publish','primary');submit.type='submit';form.append(title.wrap,description.wrap,category.wrap,file.wrap,status,submit);modalBody.append(form);
  form.onsubmit=async e=>{e.preventDefault();const video=file.input.files[0];if(!video)return;submit.disabled=true;status.textContent='Uploading…';
    try{let type=video.type;if(!type){const ext=video.name.split('.').at(-1).toLowerCase();type=({mp4:'video/mp4',webm:'video/webm',ogv:'video/ogg'})[ext]||'';}
      await api('/api/videos','POST',video,{'Content-Type':type,'X-Title':encodeURIComponent(title.input.value),'X-Description':encodeURIComponent(description.input.value),'X-Category':encodeURIComponent(category.input.value)});
      modal.close();filter='all';query='';$('search').value='';renderFilters();await load();alert('Video published.');
    }catch(error){status.textContent=error.message;}finally{submit.disabled=false;}
  };
}
function renderRecords(data){
  cards.replaceChildren();
  if(!data.records.length){noResults(config.privateRecords&&!user?'Sign in to see your records.':'No '+config.plural+' yet.');return;}
  for(const r of data.records){
    const node=el('article',null,'card'), content=el('div',null,'card-body'), first=config.fields[0];
    content.append(el('h3',String(displayValue(first,r.values[first.key])??config.singular)),el('p',r.author+' · '+new Date(r.created).toLocaleString(),'meta'));
    for(const field of config.fields.slice(1)){const v=r.values[field.key];if(v!==''&&v!=null){const p=el('p',null);p.append(el('strong',field.label+': '),document.createTextNode(String(displayValue(field,v))));content.append(p);}}
    const actions=el('div',null,'actions');
    if(config.kind==='store')actions.append(button('Add to cart',()=>{const amount=cart.get(r.id)||0;if(amount>=r.values.stock){alert('No more in stock.',true);return;}cart.set(r.id,amount+1);renderCart();alert('Added to cart.');},'primary'));
    if(user?.id===r.owner){actions.append(button('Edit',()=>recordDialog(r)),button('Remove',async()=>{if(!confirm('Remove this record?'))return;try{await api(recordEndpoint(r.id),'DELETE');await load();}catch(error){alert(error.message,true);}},'danger'));}
    content.append(actions);node.append(content);cards.append(node);
  }
}
function recordDialog(record=null){
  if(isCustom)return customDialog(record);
  if(!requireSigned())return;show((record?'Edit ':'Add ')+config.singular);
  const form=el('form',null,'stack'), fields=[];
  for(const f of config.fields){const item=field(f.label,f.key,f.type,record?.values[f.key]??(f.type==='choice'?f.options[0]:''),f.options);item.input.required=!!f.required||f.type==='number';if(f.min!==undefined)item.input.min=f.min;if(f.integer)item.input.step='1';fields.push([f.key,item.input]);form.append(item.wrap);}
  const status=el('p','','muted'), submit=el('button',record?'Save changes':'Create','primary');submit.type='submit';form.append(status,submit);modalBody.append(form);
  form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;try{const values=Object.fromEntries(fields.map(([k,v])=>[k,v.value]));await api('/api/records'+(record?'/'+record.id:''),record?'PUT':'POST',values);modal.close();await load();}catch(error){status.textContent=error.message;}finally{submit.disabled=false;}};
}
async function customDialog(record=null){
  if(!requireSigned())return;
  const entity=config.entities.find(e=>e.key===currentEntity);
  show((record?'Edit ':'Add ')+entity.singular);
  const status=el('p','Loading fields…','muted');modalBody.append(status);
  try{
    const form=el('form',null,'stack'), inputs=[];
    for(const f of entity.fields){
      if(f.formula)continue;
      const existing=record?.values[f.key]??'';
      let item;
      if(f.type==='ref'||f.type==='boolean'||f.type==='choice'){
        item=field(f.label,f.key,'choice','',[]);const select=item.input;
        if(!f.required||f.type==='ref'||f.type==='boolean'){const blank=el('option',f.required?'Choose…':'None');blank.value='';select.append(blank);}
        if(f.type==='ref'){
          const target=config.entities.find(e=>e.key===f.ref);
          const list=await api(recordEndpoint('',f.ref)+'&limit=300');
          for(const r of list.records){const option=el('option',String(r.values[target.fields[0].key]??r.id));option.value=r.id;select.append(option);}
          if(existing&&!list.records.some(r=>r.id===existing)){const r=await api(recordEndpoint(existing,f.ref));const option=el('option',String(r.values[target.fields[0].key]??r.id));option.value=r.id;select.append(option);}
          if(list.total>300)item.wrap.append(el('span','Showing 300 most recent records.','meta'));
          if(!list.total)item.wrap.append(el('span','Create a '+target.singular+' first.','meta'));
        }else{
          for(const value of f.type==='boolean'?['true','false']:f.options){const option=el('option',f.type==='boolean'?(value==='true'?'Yes':'No'):value);option.value=value;select.append(option);}
        }
        select.value=String(existing??'');
      }else{
        item=field(f.label,f.key,f.type,existing);
        if(f.integer)item.input.step='1';
      }
      item.input.required=!!f.required;inputs.push([f.key,item.input]);form.append(item.wrap);
    }
    if(entity.calculations)showResults(form,entity,inputs);
    if(currentEntity!==entity.key||!modal.open)return;
    const submit=el('button',record?'Save changes':'Create','primary');submit.type='submit';status.textContent='';form.append(status,submit);modalBody.replaceChildren(form);
    form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;try{
      const values=Object.fromEntries(inputs.map(([key,input])=>[key,input.value]));
      await api(recordEndpoint(record?.id||'',entity.key),record?'PUT':'POST',values);modal.close();offset=0;await load();
    }catch(error){status.textContent=error.message;}finally{submit.disabled=false;}};
  }catch(error){status.textContent=error.message;}
}
function saveText(name,content,type){
  const link=el('a');link.href=URL.createObjectURL(new Blob([content],{type}));link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
async function dashboard(){
  if(!requireSigned())return;show('Workspace dashboard');
  modalBody.append(el('p','Loading collection totals…','muted'));
  try{
    const data=await api('/api/workspace/dashboard');
    if(!modal.open)return;
    modalBody.replaceChildren(el('p',data.total+' records across '+data.collections.length+' collections','muted'));
    for(const c of data.collections){
      const entity=config.entities.find(e=>e.key===c.key),panel=el('section',null,'panel');
      panel.append(el('h3',c.label+' · '+c.count+' records'));
      for(const f of entity.fields.filter(f=>f.type==='number'))panel.append(el('p','Total '+f.label+': '+Number(c.totals[f.key]||0).toLocaleString(undefined,{maximumFractionDigits:2})));
      for(const [name,count] of Object.entries(c.statuses))panel.append(el('p',name+': '+count));
      panel.append(button('Open '+c.label,()=>{modal.close();switchEntity(entity);}));
      modalBody.append(panel);
    }
  }catch(error){modalBody.replaceChildren(el('p',error.message));}
}
async function backup(){
  if(!requireSigned())return;
  try{const data=await api('/api/workspace/export');saveText('workspace-data.json',JSON.stringify(data,null,2),'application/json');alert('Your complete workspace data was exported.');}catch(error){alert(error.message,true);}
}
async function csv(){
  const sanitize=v=>{let s=String(v??'');if(/^\s*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  const entity=currentEntity,fields=config.fields.slice();let rows=currentRecords,lookup=referenceNames;
  try{
    if(isCustom){
      const data=await api('/api/workspace/export');
      rows=data.records.filter(r=>r.entity===entity);lookup=new Map(data.records.map(r=>[r.id,r.values[data.schema.find(e=>e.key===r.entity)?.fields[0]?.key]??r.id]));
    }
    const value=(f,v)=>f.type==='ref'?(lookup.get(v)||v):f.type==='boolean'&&v!=null?(v?'Yes':'No'):v;
    const text=[fields.map(f=>sanitize(f.label)).join(','),...rows.map(r=>fields.map(f=>sanitize(value(f,r.values[f.key]))).join(','))].join('\n');
    saveText((isCustom?entity:'records')+'.csv',text,'text/csv;charset=utf-8');
    alert('Exported '+rows.length+' records.');
  }catch(error){alert(error.message,true);}
}
function renderCart(){
  const hero=$('heroActions');hero.replaceChildren(button('Cart ('+[...cart.values()].reduce((a,b)=>a+b,0)+')',cartDialog,'primary'),button('My orders',ordersDialog));
}
function cartDialog(){
  show('Your cart');if(!cart.size){modalBody.append(el('p','Your cart is empty.','muted'));return;}
  for(const [id,quantity] of cart){const item=currentRecords.find(x=>x.id===id),row=el('div',null,'row line');row.append(el('span',(item?.values.title||'Item')+' × '+quantity),button('Remove',()=>{cart.delete(id);renderCart();cartDialog();}));modalBody.append(row);}
  modalBody.append(el('p','Demo order only. No online payment is processed.','muted'),button('Place order',async()=>{if(!requireSigned())return;try{const order=await api('/api/orders','POST',{items:[...cart].map(([id,quantity])=>({id,quantity}))});cart.clear();renderCart();modal.close();await load();alert('Order recorded. Total: '+order.total.toFixed(2));}catch(error){alert(error.message,true);}},'primary'));
}
async function ordersDialog(){if(!requireSigned())return;show('Your orders');try{const orders=await api('/api/orders');if(!orders.length)modalBody.append(el('p','No orders yet.','muted'));for(const o of orders)modalBody.append(el('p',o.status+' · '+o.total.toFixed(2)+' · '+new Date(o.created).toLocaleString()));}catch(error){modalBody.append(el('p',error.message));}}
function quiz(){
  $('searchForm').hidden=true;$('account').hidden=true;$('create').hidden=true;filters.hidden=true;cards.className='';detail.hidden=true;
  const questions=config.questions, box=el('section',null,'panel');cards.replaceChildren(box);
  let i=0,score=0,remaining=config.seconds,finished=false,timer;
  const tick=()=>{if(finished)return;if(--remaining<=0){finish();return;}status.textContent=remaining+' seconds remaining';};
  const status=el('p',remaining+' seconds remaining','muted');
  function finish(){finished=true;clearInterval(timer);box.replaceChildren(el('h2','Your score: '+score+' / '+questions.length),button('Try again',()=>quiz(),'primary'));}
  function next(){if(i>=questions.length)return finish();const q=questions[i];box.replaceChildren(status,el('p','Question '+(i+1)+' of '+questions.length,'meta'),el('h2',q.question));const choices=el('div',null,'quiz-choices');q.choices.forEach((choice,index)=>choices.append(button(choice,()=>{if(finished)return;if(index===q.answer)score++;i++;next();})));box.append(choices);}
  next();timer=setInterval(tick,1000);
}
function landing(){
  $('searchForm').hidden=true;$('account').hidden=true;$('create').hidden=true;filters.hidden=true;cards.replaceChildren();
  for(const section of config.sections){const article=el('article',null,'card'),content=el('div',null,'card-body');content.append(el('h2',section.title),el('p',section.text));article.append(content);cards.append(article);}
}
function game(){
  $('searchForm').hidden=true;$('account').hidden=true;$('create').hidden=true;filters.hidden=true;cards.className='';detail.hidden=true;
  const panel=el('section',null,'panel'), status=el('h2',''), board=el('div',null,'game-board');
  cards.replaceChildren(panel);panel.append(status,board,button('Restart',()=>game(),'primary'));
  if(config.game==='grid'){
    const items=Array(9).fill(''),cells=[];let turn='X',done=false;
    const wins=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
    status.textContent='X to move';board.classList.add('three');
    for(let i=0;i<9;i++){const b=button('·',()=>{if(done||items[i])return;items[i]=turn;b.textContent=turn;b.disabled=true;
      if(wins.some(a=>a.every(k=>items[k]===turn))){done=true;status.textContent=turn+' wins!';cells.forEach(x=>x.disabled=true);}
      else if(items.every(Boolean)){done=true;status.textContent='Draw';}else{turn=turn==='X'?'O':'X';status.textContent=turn+' to move';}});
      b.setAttribute('aria-label','Cell '+(i+1));cells.push(b);board.append(b);}
  }else{
    const values=['A','B','C','D','E','F','A','B','C','D','E','F'],cells=[];let first=-1,locked=false,matched=0,moves=0,active=true;
    for(let i=values.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[values[i],values[j]]=[values[j],values[i]];}
    status.textContent='Find the six matching pairs';
    for(let i=0;i<values.length;i++){const b=button('?',()=>{if(!active||locked||b.disabled||i===first)return;b.textContent=values[i];
      if(first<0){first=i;return;}moves++;const old=first;first=-1;
      if(values[old]===values[i]){cells[old].disabled=b.disabled=true;matched++;status.textContent=matched===6?'Completed in '+moves+' moves':matched+' pairs · '+moves+' moves';if(matched===6)active=false;}
      else{locked=true;status.textContent=moves+' moves';setTimeout(()=>{cells[old].textContent=b.textContent='?';locked=false;},650);}});
      b.setAttribute('aria-label','Card '+(i+1));cells.push(b);board.append(b);}
  }
}
if(config.kind==='game')game();
else if(config.kind==='quiz')quiz();
else if(config.kind==='site')landing();
else {
  $('create').onclick=config.kind==='video'?uploadDialog:()=>recordDialog();
  renderFilters();renderAccount();
  if(isCustom)heading.textContent=config.entities[0].label;
  if(config.kind==='store')renderCart();
  else if(!['video','chat','custom'].includes(config.kind))$('heroActions').append(button('Export CSV',csv));
  await load();
  if(config.kind==='chat')refreshTimer=setInterval(()=>{if(!modal.open&&!document.hidden)load();},3000);
}
`;
