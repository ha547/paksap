import {languages,inspect,fixedCheck} from './guard.mjs';
import {projectZip} from './project-zip.mjs';
export const $=id=>document.getElementById(id);
export function language(text,choice){
  if(choice)return choice;
  const tests=[['C++',/c\+\+|\bcpp\b/i],['TypeScript',/\b(?:ts|typescript)\b/i],['HTML + CSS + JavaScript',/\b(?:html|css|website|webpage|web page|browser app|landing page|front.end)\b/i],['JavaScript',/\b(?:node(?:\.js)?|javascript|js|react)\b/i],['Python',/\b(?:python3?|py|django|pandas)\b/i],['SQLite',/\b(?:sqlite|sql)\b/i],['C',/\b(?:in c|use c|c language|c program)\b/i],['Go',/\b(?:in go|golang|go language|go program)\b/i],...['Java','Rust','Kotlin','Lua','Bash','Perl','Tcl','AWK','jq'].map(l=>[l,new RegExp('\\b'+l+'\\b','i')])];
  return tests.find(t=>t[1].test(text))?.[0]||'';
}
export function dropdown(el,excluded=[]){
  const prior=el.value;
  el.replaceChildren(new Option('Auto language',''));
  for(const l of languages)if(!excluded.includes(l))el.add(new Option(l==='HTML + CSS + JavaScript'?'HTML / CSS / JS':l,l));
  if([...el.options].some(o=>o.value===prior))el.value=prior;
}
export function device(){
  let controller,active,searchWorker,modelWorker,previous,modelTimer;
  function shutdown(){
    clearTimeout(modelTimer);controller?.abort();active?.reject(Error('Stopped.'));
    active=null;searchWorker?.terminate();modelWorker?.terminate();searchWorker=null;modelWorker=null;previous='';
  }
  function run(type,payload,status,part) {
    if(active)throw Error('Finish or stop the current request first.');
    clearTimeout(modelTimer);
    if(type==='search')searchWorker??=new Worker('/opleai/assets/search.mjs',{type:'module'});
    else {
      if(previous!==payload.mode){modelWorker?.terminate();modelWorker=null;}
      modelWorker??=new Worker('/opleai/assets/model.mjs',{type:'module'});
      previous=payload.mode;
    }
    const w=type==='search'?searchWorker:modelWorker;
    controller=new AbortController();
    const signal=controller.signal;
    return new Promise((resolve,reject)=>{
      active={reject};
      function done(){
        active=null;w.onerror=w.onmessage=null;
        modelTimer=setTimeout(shutdown,10*60*1000);
      }
      w.onmessage=async({data})=>{
        if(data.type==='need'){
          try{
            const response=await part(data.id,signal);
            if(!response.ok)throw Error();
            const bytes=await response.arrayBuffer();
            if(!signal.aborted)w.postMessage({type:'part',token:data.token,bytes},[bytes]);
          }catch{if(!signal.aborted)w.postMessage({type:'part',token:data.token,error:true});}
          return;
        }
        if(data.type==='status')return status(data.text);
        done();
        if(data.type==='error'){reject(Error(data.text));shutdown();}else resolve(data);
      };
      w.onerror=()=>{done();reject(Error('Worker unavailable. Reload this page or try another browser.'));shutdown();};
      w.postMessage(payload);
    });
  }
  return {shutdown,search:(data,status,part)=>run('search',data,status,part),generate:(data,status)=>run('model',data,status)};
}
export function fragment(answer) {
  const start=String.fromCharCode(96).repeat(3),parts=answer.split(start);
  if(parts.length<2)return {code:answer.trim(),intro:'',extension:''};
  const tag=parts[1].split('\n')[0].trim().toLowerCase();
  const map={python:'py',javascript:'js',typescript:'ts',kotlin:'kt',rust:'rs',bash:'sh',shell:'sh','c++':'cpp',perl:'pl',cpp:'cpp',sqlite:'sql'};
  const code=parts[1].includes('\n')?parts[1].slice(parts[1].indexOf('\n')+1).trim():parts[1].trim();
  return {code,intro:[parts[0],...parts.slice(2)].join('\n').trim(),extension:map[tag]||tag};
}
export function bindOutput(container){
  let rows=[],chosen=0,ai=null,project=null;
  const get=key=>container.querySelector('[data-'+key+']');
  const preview=get('calculator');
  let showed=null;
  function render(){
    if(preview&&showed!==project){
      showed=project;preview.replaceChildren();preview.hidden=true;
      const current=project;
      if(current?.preview?.length)import('./calculations.mjs').then(({previewCalculations})=>{
        if(project===current)previewCalculations(preview,current.preview);
      }).catch(()=>{if(project===current){preview.hidden=false;preview.textContent='The preview could not load. Open the downloaded offline edition to try these calculations.';}});
    }
    const row=rows[chosen];
    if(!row&&!ai&&!project){container.hidden=true;return;}
    container.hidden=false;
    const file=project?.files[chosen];
    get('title').textContent=project?project.title:ai?'Generated on your device':row[5];
    get('label').textContent=project?'Original project · '+project.files.length+' files · On device':ai?ai.hardware:row[1]+' · '+row[9]+' · '+row[3];
    get('question').textContent=project?project.summary:ai?ai.intro:row[6];
    get('code').textContent=project?file.content:ai?ai.code:row[7];
    get('foot').textContent=project?'Download the ZIP and read README.md. For custom workspaces, the offline edition opens directly in a browser. Review and test before deployment.':ai?'AI output can contain mistakes. Review it before running.':(row[10]||'Third-party coding example. Review before use.')+'  ·  '+row[0];
    get('save').textContent=project?'Download ZIP':'Download';
    get('offline').hidden=!project?.files.some(f=>f.name==='offline.html');
    const fileLabel=container.querySelector('.codeTools > span');
    if(fileLabel)fileLabel.textContent=file?.name||'Code';
    get('choices').replaceChildren();
    if(project)project.files.forEach((f,i)=>{
      const btn=document.createElement('button');btn.textContent=f.name;btn.className='file-pick';
      btn.setAttribute('aria-pressed',String(i===chosen));btn.onclick=()=>{chosen=i;render();};get('choices').append(btn);
    });
    else if(!ai&&rows.length>1)rows.forEach((r,i)=>{
      const btn=document.createElement('button');btn.textContent=String(i+1);btn.className='pick';
      btn.setAttribute('aria-label','Example '+(i+1));btn.setAttribute('aria-pressed',String(i===chosen));btn.title=r[5];
      btn.onclick=()=>{chosen=i;render();};get('choices').append(btn);
    });
    const full=get('full');
    if(full){
      full.hidden=!row?.[13]&&!row?.[12]?.length;
      full.querySelector('pre').textContent=row?[...(row[12]||[]).map(x=>x.content),row[13]||row[6]].join('\n\n'):'';
    }
    get('code').scrollTop=0;get('code').scrollLeft=0;
  }
  get('copy').onclick=async()=>{
    try{await navigator.clipboard.writeText(get('code').textContent);get('copy').textContent='Copied';}
    catch{const range=document.createRange();range.selectNodeContents(get('code'));const sel=getSelection();sel.removeAllRanges();sel.addRange(range);get('copy').textContent='Selected';}
    setTimeout(()=>get('copy').textContent='Copy',1600);
  };
  get('offline').onclick=()=>{
    const file=project?.files.find(f=>f.name==='offline.html');if(!file)return;
    const link=document.createElement('a');link.download=project.name+'.html';link.href=URL.createObjectURL(new Blob([file.content],{type:'text/html;charset=utf-8'}));link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  get('save').onclick=()=>{
    if(project){
      try{
        const link=document.createElement('a');link.download=project.name+'.zip';
        link.href=URL.createObjectURL(new Blob([projectZip(project.files)],{type:'application/zip'}));
        link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      }catch(e){get('foot').textContent='Could not prepare the project ZIP. Copy the files individually.';}
      return;
    }
    const ext=ai?.extension||rows[chosen]?.[2]||'txt';
    const safe=['py','js','ts','htm','html','css','c','cpp','java','sql','go','rs','kt','lua','pl','awk','tcl','json','jq','md','sh'].includes(ext)?ext:'txt';
    const link=document.createElement('a');
    link.download='opleai.'+safe;
    link.href=URL.createObjectURL(new Blob([get('code').textContent],{type:'text/plain;charset=utf-8'}));
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  return {
    clear(){rows=[];ai=null;project=null;chosen=0;get('code').textContent='';render();},
    examples(values){rows=values;ai=null;project=null;chosen=0;render();},
    generated(result){ai={...fragment(result.text),hardware:result.hardware};rows=[];project=null;chosen=0;render();},
    project(result){project=result;rows=[];ai=null;chosen=0;render();},
    selected:()=>project?.files[chosen]?.content||ai?.code||rows[chosen]?.[7]||''
  };
}
export const sizes={small:'OPLEAI Atlas 3 · accelerated on-device software builder and code generation.'};
export function approve(mode){return mode==='small';}
