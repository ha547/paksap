// Compile user-defined data models rather than matching an inventory of project kinds.
// All schema values are data, not executable source. The generated server enforces them.
const slug=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,48);
const singular=s=>s.endsWith('ies')?s.slice(0,-3)+'y':s.endsWith('sses')?s.slice(0,-2):s.endsWith('s')&&!s.endsWith('ss')?s.slice(0,-1):s;
const title=s=>s.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
const reserved=new Set(['__proto__','prototype','constructor','id','owner','author','created','updated']);
function list(s){return s.split(/\s*,\s*|\s+and\s+/i).map(x=>x.trim()).filter(Boolean);}
function defaultFields(entity){return [{key:'name',label:title(singular(entity))+' name',type:'text',required:true},{key:'description',label:'Description',type:'long',required:false},{key:'status',label:'Status',type:'choice',options:['New','In progress','Complete'],required:true}];}
function field(raw,index,entities){
  let s=raw.trim(), required=index===0||/\brequired\b/i.test(s), unique=/\bunique\b/i.test(s);
  s=s.replace(/\b(?:required|optional|unique)\b/gi,'').trim();
  if(/\boptional\b/i.test(raw))required=false;
  const option=/\s*\[([^\]]+)\]\s*$/.exec(s);
  let type='text', keyName=s, options, ref;
  const rel=/^(.+?)\s+(?:ref(?:erence)?(?:\s*[:=]\s*|\s+(?:to\s+)?)|->\s*)([\w -]+)$/i.exec(s);
  if(rel){keyName=rel[1];const target=slug(rel[2]);ref=entities.find(e=>e.key===target||singular(e.key)===singular(target))?.key;if(!ref)throw Error('Unknown collection reference: '+rel[2]);type='ref';}
  else if(option){keyName=s.slice(0,option.index).replace(/\s*(?:choice|enum)\s*$/i,'');options=[...new Set(option[1].split('|').map(x=>x.trim().slice(0,60)).filter(Boolean))].slice(0,20);if(options.length<2)throw Error('A choice field needs at least two options separated by |.');type='choice';}
  else {
    const typed=/^(.+?)\s*[: ]\s*(text|string|long|textarea|number|decimal|integer|int|date|email|boolean|bool)$/i.exec(s);
    if(typed){keyName=/^(?:date|email)$/i.test(typed[2])&&!s.includes(':')?s:typed[1];type=({string:'text',textarea:'long',decimal:'number',int:'integer',bool:'boolean'})[typed[2].toLowerCase()]||typed[2].toLowerCase();}
    else if(/\b(?:amount|price|cost|total|value|weight|score|rate)\b/i.test(s))type='number';
    else if(/\b(?:count|quantity|age|capacity)\b/i.test(s))type='integer';
    else if(/\bdate\b/i.test(s))type='date';
    else if(/\bemail\b/i.test(s))type='email';
    else if(/\b(?:description|notes|comments|details)\b/i.test(s))type='long';
    else if(/\b(?:active|enabled|completed)\b/i.test(s))type='boolean';
    else if(/\bstatus\b/i.test(s)){type='choice';options=['New','In progress','Complete'];}
    else {const target=slug(s.replace(/\s+(?:id|reference)$/i,''));const entity=entities.find(e=>singular(e.key)===singular(target));if(entity){type='ref';ref=entity.key;}}
  }
  const key=slug(keyName);if(!key||reserved.has(key))throw Error('Choose a different field name: '+keyName);
  return {key,label:title(key),type:type==='integer'?'number':type,required,...(type==='integer'?{integer:true}:{}),...(type==='choice'?{options}:{}),...(type==='ref'?{ref}:{}),...(unique?{unique:true}:{})};
}
function fields(raw){return (raw.match(/(?:[^,\[]|\[[^\]]*\])+/g)||[]).map(x=>x.trim()).filter(Boolean);}
export function compileSchema(prompt){
  const marker=/\b(?:entities|collections|tables|data models)\s*:\s*/i.exec(prompt);
  let entries=[], inferred=false;
  if(marker){
    const rest=prompt.slice(marker.index+marker[0].length);
    const rows=[...rest.matchAll(/(?:^|[;\n,])\s*([A-Za-z][A-Za-z0-9 _-]{0,44})\s*\(([^()]{1,1400})\)/g)];
    if(rows.length)entries=rows.map(m=>({name:m[1].trim(),raw:m[2]}));
    else entries=list(rest.split(/[;\n.]/)[0]).map(name=>({name}));
  }else{
    const m=/\b(?:manage|track|organize|catalog(?:ue)?|keep records of)\s+([A-Za-z][A-Za-z0-9 ,_-]{2,170}?)(?=\s+(?:with|using|where|that|including|and allow|and let|and generate)\b|[.;\n]|$)/i.exec(prompt);
    if(!m)return null;
    const names=list(m[1]).map(x=>x.replace(/^(?:my|the|all|our)\s+/i,'').trim());
    if(names.length<2||names.some(x=>x.length>42||x.split(/\s+/).length>4))return null;
    entries=names.map(name=>({name}));inferred=true;
  }
  if(!entries.length||entries.length>24)throw Error('Describe 1–24 collections, e.g. clients(name, email); visits(client ref clients, date, notes).');
  const entities=entries.map(({name})=>({key:slug(name),label:title(slug(name)),singular:title(singular(slug(name))).toLowerCase()}));
  if(entities.some(e=>!e.key||! /^[a-z][a-z0-9_]*$/.test(e.key)||reserved.has(e.key))||new Set(entities.map(e=>e.key)).size!==entities.length)throw Error('Collection names must be distinct, non-reserved names.');
  for(let i=0;i<entities.length;i++){
    const raw=entries[i].raw;
    const values=raw?fields(raw).map((s,index)=>field(s,index,entities)):defaultFields(entities[i].key);
    if(!values.length||values.length>30||new Set(values.map(f=>f.key)).size!==values.length)throw Error('Use 1–30 distinct fields for each collection.');
    entities[i].fields=values;
  }
  return {entities,inferred};
}
