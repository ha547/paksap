import {calculate as compute,showResults as renderResults,runtimeSource} from './calculations.mjs';
// Keep dependency names stable when the builder runs under a module loader.
const calculate=compute,showResults=renderResults;
// Portable one-file data software. No network calls, libraries or account service.
// Same validation core is tested here and shipped as readable browser source.
export function localWorkspace(schema) {
  const types=new Map(schema.map(e=>[e.key,e]));
  function validate(records){
    if(!Array.isArray(records)||records.length>25000)throw Error('Invalid workspace or too many records for this local edition.');
    const ids=new Map(),unique=new Map(),result=[];
    for(const row of records){
      if(!row||typeof row!=='object'||typeof row.id!=='string'||!/^[a-f0-9]{32}$/.test(row.id)||ids.has(row.id)||!types.has(row.entity)||!row.values||typeof row.values!=='object'||Array.isArray(row.values))throw Error('Invalid record in workspace.');
      ids.set(row.id,row.entity);
    }
    for(const row of records){
      const entity=types.get(row.entity),values={};
      for(const f of entity.fields){
        if(f.formula)continue;
        const v=row.values[f.key];
        if(v==null||v===''){
          if(f.required)throw Error('Required: '+f.label);
          values[f.key]=null;continue;
        }
        let value;
        if(f.type==='number'){
          if(!['number','string'].includes(typeof v)||!String(v).trim())throw Error('Invalid '+f.label);
          value=Number(v);if(!Number.isFinite(value)||Math.abs(value)>1e12||(f.integer&&!Number.isInteger(value))||(f.min!==undefined&&value<f.min))throw Error('Invalid '+f.label);
        }else if(f.type==='boolean'){
          if(v===true||v==='true')value=true;else if(v===false||v==='false')value=false;else throw Error('Invalid '+f.label);
        }else if(f.type==='choice'){
          if(!f.options.includes(v))throw Error('Invalid '+f.label);value=v;
        }else if(f.type==='ref'){
          if(ids.get(v)!==f.ref)throw Error('Choose an existing '+f.label);value=v;
        }else{
          if(typeof v!=='string')throw Error('Invalid '+f.label);value=v.trim();
          if((f.required&&!value)||value.length>(f.type==='long'?4000:180))throw Error('Invalid '+f.label);
          if(f.type==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))throw Error('Invalid '+f.label);
          if(f.type==='date'&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value))throw Error('Invalid '+f.label);
        }
        if(f.unique){
          const k=entity.key+'\u0000'+f.key+'\u0000'+String(value).toLowerCase();
          if(unique.has(k))throw Error('Already exists: '+f.label);
          unique.set(k,true);
        }
        values[f.key]=value;
      }
      if(entity.calculations)calculate(entity.calculations,values);
      const created=typeof row.created==='string'&&Number.isFinite(Date.parse(row.created))?new Date(row.created).toISOString():new Date().toISOString();
      const updated=typeof row.updated==='string'&&Number.isFinite(Date.parse(row.updated))?new Date(row.updated).toISOString():created;
      result.push({id:row.id,entity:row.entity,values,created,updated});
    }
    return result;
  }
  function upsert(records,row){
    const i=records.findIndex(r=>r.id===row.id);
    if(i>=0&&records[i].entity!==row.entity)throw Error('Cannot change the record collection.');
    const next=records.slice();if(i>=0)next[i]=row;else next.push(row);
    return validate(next);
  }
  function remove(records,id){
    if(records.some(r=>r.id!==id&&types.get(r.entity).fields.some(f=>f.type==='ref'&&r.values[f.key]===id)))throw Error('This record is referenced by another record.');
    return validate(records.filter(r=>r.id!==id));
  }
  function label(row){return String(row.values[types.get(row.entity).fields[0].key]??row.id);}
  function display(f,v,byId){return v==null?'':f.type==='ref'?(byId.has(v)?label(byId.get(v)):v):f.type==='boolean'?(v?'Yes':'No'):String(v);}
  function csv(entity,records){
    const fields=types.get(entity).fields,byId=new Map(records.map(r=>[r.id,r]));
    const quote=v=>{let s=String(v);if(/^\s*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
    return [fields.map(f=>quote(f.label)).join(','),...records.filter(r=>r.entity===entity).map(r=>fields.map(f=>quote(display(f,r.values[f.key],byId))).join(','))].join('\n');
  }
  return {validate,upsert,remove,label,display,csv};
}
function boot(config){
  const core=localWorkspace(config.entities),get=id=>document.getElementById(id);
  const make=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
  const btn=(label,fn,cls)=>{const n=make('button',label,cls);n.type='button';n.onclick=fn;return n;};
  const randomId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  const schemaText=JSON.stringify(config.entities);let hash=2166136261;for(const c of config.title+schemaText)hash=Math.imul(hash^c.charCodeAt(0),16777619);
  const key='opleai-workspace-v1-'+(hash>>>0).toString(16);
  let records=[],entity=config.entities[0],offset=0,query='',filter='',saved=true;
  const note=(s,bad=false)=>{get('notice').textContent=s;get('notice').className=bad?'bad':'';};
  try{const value=localStorage.getItem(key);if(value){const data=JSON.parse(value);if(data.format!=='opleai-workspace-v1'||JSON.stringify(data.schema)!==schemaText)throw Error('Saved schema differs.');records=core.validate(data.records);}localStorage.setItem(key,JSON.stringify({format:'opleai-workspace-v1',title:config.title,schema:config.entities,records}));}
  catch(e){saved=false;note('Local storage unavailable or incompatible. Export your data before closing this file.',true);}
  const backup=()=>({format:'opleai-workspace-v1',title:config.title,schema:config.entities,records});
  function store(next){records=next;try{localStorage.setItem(key,JSON.stringify(backup()));saved=true;}catch{saved=false;}get('storage').textContent=saved?'Saved on this device':'Memory only · export before closing';if(!saved)note('Storage unavailable or full. Export JSON before closing.',true);}
  function save(filename,data,type){const link=make('a');link.download=filename;link.href=URL.createObjectURL(new Blob([data],{type}));link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);}
  get('brand').textContent=config.title;document.title=config.title;
  get('storage').textContent=saved?'Saved on this device':'Memory only · export before closing';
  get('export').onclick=()=>save('workspace-data.json',JSON.stringify(backup(),null,2),'application/json');
  get('csv').onclick=()=>save(entity.key+'.csv',core.csv(entity.key,records),'text/csv;charset=utf-8');
  get('importBtn').onclick=()=>get('inputFile').click();
  get('inputFile').onchange=async()=>{
    const file=get('inputFile').files[0];if(!file)return;
    try{if(file.size>20*1024*1024)throw Error('The backup is too large for this browser edition.');
      const data=JSON.parse(await file.text());
      if(data.format!=='opleai-workspace-v1'||JSON.stringify(data.schema)!==schemaText)throw Error('The backup does not match this workspace schema.');
      const next=core.validate(data.records);
      if(!confirm('Replace this local workspace with '+next.length+' records from this backup? Export existing records first if needed.'))return;
      store(next);offset=0;render();if(saved)note('Workspace imported.');
    }catch(e){note(e.message,true);}finally{get('inputFile').value='';}
  };
  const show=(title)=>{get('modalTitle').textContent=title;get('modalBody').replaceChildren();if(!get('modal').open)get('modal').showModal();};
  get('close').onclick=()=>get('modal').close();
  function select(e){entity=e;query='';filter='';offset=0;get('search').value='';render();}
  function overview(){
    show('Workspace dashboard');const body=get('modalBody');
    body.append(make('p',records.length+' total records','muted'));
    for(const e of config.entities){
      const rows=records.filter(r=>r.entity===e.key),box=make('section',null,'summary');
      box.append(make('h3',e.label+' · '+rows.length));
      for(const f of e.fields.filter(f=>f.type==='number'))box.append(make('p','Total '+f.label+': '+rows.reduce((a,r)=>a+(Number(r.values[f.key])||0),0).toLocaleString(undefined,{maximumFractionDigits:2})));
      box.append(btn('Open '+e.label,()=>{get('modal').close();select(e);}));
      body.append(box);
    }
  }
  get('dashboard').onclick=overview;
  function edit(row=null){
    show((row?'Edit ':'Add ')+entity.singular);const form=make('form',null,'form'),inputs=[];
    for(const f of entity.fields){
      if(f.formula)continue;
      const label=make('label',f.label+(f.required?' *':''));let input;
      if(['ref','choice','boolean'].includes(f.type)){
        input=make('select');
        const option=(text,value)=>{const o=make('option',text);o.value=value;input.append(o);};
        option(f.required?'Choose…':'None','');
        if(f.type==='ref')for(const r of records.filter(r=>r.entity===f.ref&&r.id!==row?.id))option(core.label(r),r.id);
        else if(f.type==='boolean'){option('Yes','true');option('No','false');}else for(const v of f.options)option(v,v);
      }else if(f.type==='long')input=make('textarea');
      else{input=make('input');input.type=f.type==='number'?'number':f.type==='date'?'date':f.type==='email'?'email':'text';if(f.type==='number')input.step=f.integer?'1':'any';}
      input.value=row?.values[f.key]??'';input.required=!!f.required;input.name=f.key;label.append(input);form.append(label);inputs.push([f.key,input]);
    }
    showResults(form,entity,inputs);
    const err=make('p','','bad'),saveBtn=make('button',row?'Save changes':'Create','primary');saveBtn.type='submit';form.append(err,saveBtn);get('modalBody').append(form);
    form.onsubmit=e=>{e.preventDefault();try{const time=new Date().toISOString();const next=core.upsert(records,{id:row?.id||randomId(),entity:entity.key,values:Object.fromEntries(inputs.map(([key,input])=>[key,input.value])),created:row?.created||time,updated:time});store(next);get('modal').close();offset=0;render();if(saved)note('Record saved.');}catch(e){err.textContent=e.message;}};
  }
  get('add').onclick=()=>edit();
  get('search').oninput=e=>{query=e.target.value.toLowerCase().trim();offset=0;renderRows();};
  get('filter').onchange=e=>{filter=e.target.value;offset=0;renderRows();};
  function renderRows(){
    const rows=records.filter(r=>r.entity===entity.key),byId=new Map(records.map(r=>[r.id,r]));
    const found=rows.filter(r=>(!query||entity.fields.some(f=>core.display(f,r.values[f.key],byId).toLowerCase().includes(query)))&&(!filter||Object.values(r.values).includes(filter))).slice().reverse();
    if(offset>=found.length)offset=Math.max(0,Math.floor((found.length-1)/100)*100);
    get('count').textContent=found.length+' matching · '+rows.length+' total';
    const view=get('rows');view.replaceChildren();
    const fields=entity.fields;
    if(!found.length)view.append(make('p','No records yet. Add the first '+entity.singular+'.','empty'));
    else for(const r of found.slice(offset,offset+100)){
      const card=make('article',null,'record');card.append(make('h3',core.label(r)));
      for(const f of fields.slice(1)){const v=core.display(f,r.values[f.key],byId);if(v){const p=make('p');p.append(make('strong',f.label+': '),document.createTextNode(v));card.append(p);}}
      const actions=make('div',null,'actions');actions.append(btn('Edit',()=>edit(r)),btn('Remove',()=>{if(!confirm('Remove this record?'))return;try{store(core.remove(records,r.id));render();}catch(e){note(e.message,true);}},'danger'));card.append(actions);view.append(card);
    }
    get('prev').disabled=!offset;get('next').disabled=offset+100>=found.length;get('page').textContent=found.length?(offset+1)+'–'+Math.min(offset+100,found.length)+' of '+found.length:'0 records';
    const metrics=get('metrics');metrics.replaceChildren();
    for(const f of fields.filter(f=>f.type==='number').slice(0,4))metrics.append(make('span','Total '+f.label+': '+rows.reduce((a,r)=>a+(Number(r.values[f.key])||0),0).toLocaleString(undefined,{maximumFractionDigits:2}),'metric'));
  }
  get('prev').onclick=()=>{offset=Math.max(0,offset-100);renderRows();};get('next').onclick=()=>{offset+=100;renderRows();};
  function render(){
    const nav=get('collections');nav.replaceChildren();for(const e of config.entities){const b=btn(e.label,()=>select(e));b.setAttribute('aria-pressed',String(entity.key===e.key));nav.append(b);}
    get('heading').textContent=entity.label;get('add').textContent='Add '+entity.singular;
    const f=get('filter'),status=entity.fields.find(f=>f.key==='status'&&f.type==='choice');f.replaceChildren();const opt=(label,v)=>{const n=make('option',label);n.value=v;f.append(n);};opt('All statuses','');for(const value of status?.options||[])opt(value,value);f.hidden=!status;f.value=filter;
    renderRows();
  }
  render();
}
export function offlineHtml(config){
  const data=JSON.stringify({title:config.title,accent:config.accent,entities:config.entities}).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  const css=`*{box-sizing:border-box}body{margin:0;font:15px system-ui;color:#182438;background:#f2f6fb}header{background:#fff;border-bottom:1px solid #dce5ec;padding:19px clamp(15px,5vw,60px);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}h1,h2,h3,p{margin:0 0 10px}header strong{font-size:24px;letter-spacing:-.04em}.muted,small{color:#617189}main{max-width:1400px;margin:auto;padding:28px clamp(14px,4vw,48px)}nav,.actions,.tools,.pager{display:flex;gap:8px;align-items:center;flex-wrap:wrap}nav{margin:0 0 24px}button,input,select,textarea{font:inherit;border:1px solid #d4deeb;border-radius:9px;padding:10px 13px;background:white;color:#182438}button{cursor:pointer;min-height:38px}button:hover,button[aria-pressed=true]{border-color:var(--accent);color:var(--accent);background:#edf3ff}button.primary{background:var(--accent);color:#fff;border-color:var(--accent)}button:disabled{opacity:.5;cursor:default}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #95b6f4}textarea{min-height:85px}.tools{margin:15px 0}.tools input{min-width:160px;flex:1}.metric{display:inline-block;padding:12px 15px;margin:4px 5px 12px 0;background:white;border:1px solid #d4deeb;border-radius:10px}.records{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:14px;margin:15px 0}.record,.summary{padding:18px;border-radius:14px;border:1px solid #dce5ec;background:white;overflow-wrap:anywhere}.record p{line-height:1.4}.record h3{font-size:19px}.empty{grid-column:1/-1;background:white;border:1px dashed #c2d0df;padding:35px;text-align:center;border-radius:14px}.pager{justify-content:center;margin:20px 0}.danger,.bad{color:#ab2441}#notice{margin:10px 0;min-height:18px}dialog{width:min(94vw,580px);max-height:90vh;overflow:auto;border:1px solid #d4deeb;border-radius:18px;padding:22px;color:#182438}dialog::backdrop{background:#18314f80}dialog header{padding:0 0 14px;border:0}.form{display:grid;gap:12px}.form label{display:grid;gap:5px;color:#495b74}.summary{margin:9px 0}[hidden]{display:none!important}@media(max-width:620px){header{align-items:start}.tools input{width:100%}.tools{align-items:stretch}button{font-size:14px}}`;
  // User data is serialized with escaped '<'; no executable prompt fragments.
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; connect-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'"><title>Local workspace</title><style>:root{--accent:'+config.accent+'}'+css+'</style></head><body><header><div><strong id="brand">Workspace</strong><br><small id="storage"></small></div><div class="actions"><button id="dashboard">Dashboard</button><button id="export">Export JSON</button><button id="importBtn">Import JSON</button><input type="file" id="inputFile" accept=".json,application/json" hidden></div></header><main><nav id="collections" aria-label="Collections"></nav><h1 id="heading"></h1><div class="tools"><input id="search" type="search" placeholder="Search records" aria-label="Search records"><select id="filter" aria-label="Status"></select><button id="csv">Export collection CSV</button><button class="primary" id="add">Add record</button></div><p id="notice" role="status" aria-live="polite"></p><p id="count" class="muted"></p><div id="metrics"></div><section id="rows" class="records"></section><div class="pager"><button id="prev">Previous</button><span id="page"></span><button id="next">Next</button></div><p class="muted">Single-device edition. No account system or remote connections. Export JSON regularly.</p></main><dialog id="modal"><header><h2 id="modalTitle"></h2><button id="close">Close</button></header><div id="modalBody"></div></dialog><script>'+runtimeSource(calculate,showResults,localWorkspace,boot)+'boot('+data+');</script></body></html>';
}
