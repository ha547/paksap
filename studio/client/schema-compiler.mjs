import {compileCalculations} from './calculations.mjs';
// Compile user-defined data models rather than matching an inventory of project kinds.
// All schema values are data, not executable source. The generated server enforces them.
const slug=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,48);
const singular=s=>s.endsWith('ies')?s.slice(0,-3)+'y':s.endsWith('sses')?s.slice(0,-2):s.endsWith('s')&&!s.endsWith('ss')?s.slice(0,-1):s;
const title=s=>s.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
const reserved=new Set(['__proto__','prototype','constructor','id','owner','author','created','updated']);
function list(s){return s.split(/\s*,\s*|\s+and\s+/i).map(x=>x.trim()).filter(Boolean);}
function genericFields(entity){return [{key:'name',label:title(singular(entity))+' name',type:'text',required:true},{key:'description',label:'Description',type:'long',required:false},{key:'status',label:'Status',type:'choice',options:['New','In progress','Complete'],required:true}];}
// Domain vocabulary supplies data shapes rather than whole-app templates. Unknown
// collection names are preserved and receive editable generic fields.
const aliases=[
  [/^(?:clients?|customers?|customer records|client records)$/i,'customers'],
  [/^(?:repair jobs?|service jobs?|workshop jobs?|repair orders?)$/i,'repair_jobs'],
  [/^(?:parts inventory|spare parts?|parts?|part stock)$/i,'parts'],
  [/^(?:invoices?|billing records?)$/i,'invoices'],
  [/^(?:products?|product catalog|catalog items?)$/i,'products'],
  [/^(?:warehouse stock|inventory|stock items?)$/i,'inventory'],
  [/^(?:orders?|sales orders?)$/i,'orders'],
  [/^(?:suppliers?|vendors?)$/i,'suppliers'],
  [/^(?:payments?|receipts?)$/i,'payments'],
  [/^(?:employees?|staff members?|staff)$/i,'employees'],
  [/^(?:teams?|departments?)$/i,'teams'],
  [/^(?:appointments?|bookings?|reservations?)$/i,'appointments'],
  [/^(?:patients?|patient records?)$/i,'patients'],
  [/^(?:students?|pupils?)$/i,'students'],
  [/^(?:teachers?|instructors?)$/i,'teachers'],
  [/^(?:courses?|classes?|subjects?)$/i,'courses'],
  [/^(?:grades?|results?|scores?)$/i,'grades'],
  [/^(?:attendance|attendance records?)$/i,'attendance'],
  [/^(?:books?|book catalog)$/i,'books'],
  [/^(?:loans?|book loans?|borrowings?)$/i,'loans'],
  [/^(?:members?|library members?)$/i,'members'],
  [/^(?:work orders?|tasks?|jobs?)$/i,'tasks'],
  [/^(?:projects?|project records?)$/i,'projects'],
  [/^(?:assets?|equipment|machines?|vehicles?)$/i,'assets'],
  [/^(?:expenses?|costs?)$/i,'expenses'],
  [/^(?:events?|sessions?)$/i,'events'],
  [/^(?:tickets?|support tickets?)$/i,'tickets'],
  [/^(?:rooms?|hotel rooms?)$/i,'rooms'],
  [/^(?:leads?|sales leads?)$/i,'leads']
];
const capability=/^(?:(?:a|an|the)\s+)?(?:full\s+)?(?:dashboard|search(?: and filters)?|filters?|(?:data|csv|json|excel|pdf)\s+exports?|exports?|reports?|analytics|charts?|statistics|totals?|backup(?:s| and restore)?|restore|login|sign[ -]?in|accounts?|authentication|user management|roles?|permissions?|notifications?|responsive design|mobile(?: friendly| support)?|dark mode|theme|api|database|crud|settings|pagination|printing|print|sorting|import(?:s)?|data import|data entry|real.time|offline|security|admin(?: panel| access)?|access control|payment gateway|checkout|uploads?|downloads?|calendar|scheduling|tracking|storage|data management|name|title|description|price|unit price|amount|quantity|count|status|date|time|email|phone|address|notes|category|priority|color|colour|score|cost|sku)$/i;
function nameOf(value){
  let name=value.trim().replace(/^(?:my|the|all|our|a|an|manage|track|organize)\s+/i,'').replace(/^(?:modules?|collections?|entities|sections|tables)\s+(?:for|of)\s+/i,'').trim();
  if(!name||name.length>44||name.split(/\s+/).length>5||capability.test(name)||/\b(?:allow|enable|support|display|provide|generate|show|create|edit|delete|export|manage|search|dashboard|report|notification|system|software|using|integrat|secure)\w*\b/i.test(name))return null;
  // Preserve collection wording; aliases guide field inference without renaming it.
  return /^[A-Za-z][A-Za-z0-9 _-]*$/.test(name)?name:null;
}
function naturalEntries(prompt){
  const p=String(prompt);
  if(!/\b(?:management|software|workspace|crm|admin|database|records|tracker|system|dashboard|portal|application|app|project)\b/i.test(p))return [];
  // Specialized interaction engines are not silently turned into CRUD applications.
  if(/\b(?:video[- ]sharing|video[- ]streaming|video platform|youtube|netflix|whatsapp|messaging|chat app|social (?:network|platform)|online (?:store|shop)|e[- ]?commerce|quiz|game|portfolio website)\b/i.test(p)&&!/\b(?:manage|track|organize|entities|collections|tables)\b/i.test(p))return [];
  const results=[];
  const matches=p.matchAll(/\b(?:with|including|comprising|manage|track|organize|catalog(?:ue)?|keep records of|modules for)\s+([A-Za-z][A-Za-z0-9 ,_-]{2,280}?)(?=\s+(?:using|where|that|which|allowing|and allow|and let|and generate|themed|theme)\b|[.;\n]|$)/gi);
  for(const match of matches){
    const names=list(match[1]).map(nameOf).filter(Boolean);
    if(names.length>=2)results.push(...names);
  }
  for(const match of p.matchAll(/(?:^|[;\n])\s*(?:also\s+)?(?:add|include)\s+(?:a\s+)?(?:collection|entity|module|table)\s+([A-Za-z][A-Za-z0-9 _-]{1,42})(?=[;\n.]|$)/gi)){
    const name=nameOf(match[1]);if(name)results.push(name);
  }
  return [...new Map(results.map(name=>[slug(name),{name}])).values()];
}
const concept=e=>aliases.find(([pattern])=>pattern.test(e.key.replace(/_/g,' ')))?.[1]||e.key;
function inferredFields(entity,entities){
  const role=concept(entity);
  const related=(roles,key,required=false)=>{
    const target=entities.find(e=>e.key!==entity.key&&roles.includes(concept(e)));
    return target?key+' ref '+target.key+(required?' required':' optional'):null;
  };
  const person=()=>related(['customers','patients','members'],'customer',true);
  const schemes={
    customers:['name required','email optional','phone optional','address optional','notes long optional'],
    patients:['name required','email optional','phone optional','birth date optional','notes long optional'],
    members:['name required','member number text unique optional','email optional','phone optional','status [Active|Inactive]'],
    repair_jobs:['job number text unique required',person(),'item or vehicle required','description long required','received date','due date','labor cost number','status [Received|In progress|Ready|Completed|Cancelled]','notes long'],
    parts:['part name required','sku unique optional',related(['suppliers'],'supplier'),'quantity integer required','unit cost number','reorder level integer','status [Available|Low stock|Ordered]'],
    inventory:['item name required','sku unique optional',related(['suppliers'],'supplier'),'quantity integer required','unit cost number','reorder level integer','status [Available|Low stock|Ordered]'],
    products:['product name required','sku unique optional',related(['suppliers'],'supplier'),'description long','price number required','quantity integer','status [Active|Inactive]'],
    invoices:['invoice number text unique required',person(),related(['repair_jobs','orders','projects'],'related work'),'invoice date required','due date','amount number required','status [Draft|Issued|Paid|Cancelled]','notes long'],
    orders:['order number text unique required',person(),related(['products','parts'],'item'),'order date required','quantity integer','amount number','status [Pending|Processing|Completed|Cancelled]'],
    suppliers:['name required','email optional','phone optional','address optional','notes long'],
    payments:['receipt number text unique required',related(['invoices','orders'],'related record',true),'payment date required','amount number required','method [Cash|Card|Transfer|Other]','notes long'],
    employees:['name required',related(['teams'],'team'),'email optional','phone optional','start date','position','status [Active|Inactive]'],
    teams:['team name required','description long','status [Active|Inactive]'],
    appointments:['appointment title required',person(),related(['employees','teachers'],'assigned person'),'date required','time text required','status [Requested|Confirmed|Completed|Cancelled]','notes long'],
    students:['name required','student number text unique optional','email optional',related(['courses'],'course'),'enrolled date','status [Enrolled|Active|Completed|Withdrawn]'],
    teachers:['name required','email optional','subject','phone optional','status [Active|Inactive]'],
    courses:['course name required','course code unique optional',related(['teachers'],'teacher'),'description long','start date','end date'],
    grades:['assessment required',related(['students'],'student',true),related(['courses'],'course'),'score number required','maximum score number','date','notes long'],
    attendance:['attendance record required',related(['students','employees'],'person',true),related(['courses','teams'],'group'),'date required','status [Present|Absent|Late|Excused]'],
    books:['title required','book author required','isbn unique optional','quantity integer','status [Available|Unavailable]'],
    loans:['loan number text unique required',related(['books'],'book',true),related(['members','customers','students'],'borrower',true),'borrowed date required','due date required','status [Borrowed|Returned|Overdue]'],
    projects:['project name required',person(),'description long','start date','due date','budget number','status [Planned|In progress|Complete|Cancelled]'],
    tasks:['task title required',related(['projects'],'project'),related(['employees','teams'],'assigned to'),'description long','due date','priority [Low|Normal|High]','status [New|In progress|Complete]'],
    assets:['asset name required','asset number text unique optional',related(['employees','teams'],'assigned to'),'description long','purchase date','cost number','status [Active|Maintenance|Retired]'],
    expenses:['expense title required',related(['projects'],'project'),'date required','amount number required','category [Operations|Travel|Supplies|Other]','notes long'],
    events:['event title required','location','start date required','end date','capacity integer','status [Planned|Confirmed|Complete|Cancelled]'],
    tickets:['ticket number text unique required',person(),related(['employees'],'assigned to'),'subject required','description long','priority [Low|Normal|High]','status [New|In progress|Resolved|Closed]'],
    rooms:['room name required','room number text unique optional','capacity integer','rate number','status [Available|Occupied|Maintenance]'],
    leads:['lead name required','email optional','phone optional','estimated value number','status [New|Contacted|Qualified|Closed]','notes long']
  };
  const raw=schemes[role];
  return raw?raw.filter(Boolean).map((s,i)=>field(s,i,entities)):genericFields(entity.key);
}
function field(raw,index,entities){
  const formula=/^([A-Za-z][\w -]{0,45}?)\s*=(?!=)\s*(.*)$/.exec(raw.trim());
  if(formula&&!/\bref(?:erence)?$/i.test(formula[1])){
    const key=slug(formula[1]);
    if(reserved.has(key)||!formula[2].trim())throw Error('Choose a valid result name and formula.');
    return {key,label:title(key),type:'number',required:false,formula:formula[2].trim().toLowerCase()};
  }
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
// Only treat parentheses outside choice lists as grouping. Arithmetic inside
// a collection can use nested expressions without ending the schema early.
function collectionEntries(rest){
  const rows=[];
  const start=/(?:^|[;\n,])\s*([A-Za-z][A-Za-z0-9 _-]{0,44})\s*\(/g;
  let match;
  while((match=start.exec(rest))){
    const from=start.lastIndex;
    let i=from,depth=1,choice=false;
    for(;i<rest.length&&depth;i++){
      const c=rest[i];
      if(c==='[')choice=true;
      if(c===']')choice=false;
      if(!choice){if(c==='(')depth++;else if(c===')')depth--;}
    }
    if(depth||choice)throw Error('Close the field list for '+match[1].trim()+'.');
    const raw=rest.slice(from,i-1).trim();
    if(!raw||raw.length>4000)throw Error('Use a nonempty field list up to 4,000 characters per collection.');
    rows.push({name:match[1].trim(),raw});
    start.lastIndex=i;
  }
  return rows;
}
const calculators=[
  [/\b(?:time ?sheet|hourly pay|billable hours)\b/i,'Time sheets','time entries(description, hours number required, hourly rate number required, pay = hours * hourly_rate, date required)'],
  [/\b(?:profit margin|gross margin|profit calculator)\b/i,'Margin tracker','products(name, cost number required, price number required, profit = price - cost, margin percent = price == 0 ? 0 : 100 * profit / price)'],
  [/\b(?:grade ?book|grade calculator|marks calculator)\b/i,'Gradebook','results(student, earned number required, possible number required, percentage = 100 * earned / possible, subject, date)'],
  [/\b(?:invoice calculator|quote (?:builder|calculator)|quotation (?:builder|calculator)|price estimator)\b/i,'Quote desk','quotes(description, quantity number required, unit price number required, tax percent number required, subtotal = quantity * unit_price, total = subtotal * (1 + tax_percent / 100))'],
  [/\b(?:room area|flooring (?:cost|calculator|estimator)|area calculator)\b/i,'Area planner','rooms(name, length number required, width number required, unit cost number required, area = length * width, cost = area * unit_cost)'],
  [/\b(?:fuel economy|fuel efficiency|mileage calculator)\b/i,'Fuel log','trips(name, distance number required, fuel number required, distance per unit = distance / fuel, date)'],
  [/\b(?:event budget|budget calculator)\b/i,'Budget planner','events(name, guests integer required, cost per guest number required, fixed cost number required, budget number required, total = fixed_cost + guests * cost_per_guest, balance = budget - total)']
];
function calculationSchema(prompt){
  const custom=/\binputs?\s*:\s*([^;\n]+)[;\n]\s*(?:formulas?|calculations?|outputs?)\s*:\s*([\s\S]+)/i.exec(prompt);
  if(custom){
    const inputs=list(custom[1]).map(v=>/\b(?:integer|number|boolean|bool)$/i.test(v)?v+' required':v+' number required');
    const formulas=custom[2].split(/[;,\n]/).map(v=>v.trim().replace(/\.$/,'')).filter(s=>s&&!/^(?:add|also|rename|change|use)\b/i.test(s));
    if(!inputs.length||!formulas.length||formulas.some(s=>!s.includes('=')))throw Error('List inputs followed by formulas such as total = price * units.');
    return ['Calculator',[{name:'calculations',raw:[...inputs,...formulas].join(', ')}]];
  }
  const selected=calculators.find(([re])=>re.test(prompt));
  if(selected)return [selected[1],collectionEntries(selected[2])];
  return null;
}
export function compileSchema(prompt){
  const marker=/\b(?:entities|collections|tables|data models)\s*:\s*/i.exec(prompt);
  let entries=[], inferred=false,defaultTitle;
  if(marker){
    const rest=prompt.slice(marker.index+marker[0].length);
    entries=collectionEntries(rest);
    if(!entries.length)entries=list(rest.split(/[;\n.]/)[0]).map(name=>({name}));
  }else{
    const calc=calculationSchema(prompt);
    entries=naturalEntries(prompt);
    if(calc&&(entries.length<2||/\binputs?\s*:/i.test(prompt)))[defaultTitle,entries]=calc;
    else if(entries.length<2)return null;
    inferred=!/\binputs?\s*:/i.test(prompt);
  }
  if(!entries.length||entries.length>24)throw Error('Describe 1–24 collections, e.g. clients(name, email); visits(client ref clients, date, notes).');
  const entities=entries.map(({name})=>({key:slug(name),label:title(slug(name)),singular:title(singular(slug(name))).toLowerCase()}));
  if(entities.some(e=>!e.key||! /^[a-z][a-z0-9_]*$/.test(e.key)||reserved.has(e.key))||new Set(entities.map(e=>e.key)).size!==entities.length)throw Error('Collection names must be distinct, non-reserved names.');
  const additions=new Map(entities.map(e=>[e.key,[]]));
  for(const match of prompt.matchAll(/(?:^|[;\n])\s*(?:also\s+)?add\s+(?:a\s+)?(?:computed\s+)?(?:formula|field)\s+([\w -]+?\s*=[^;\n]+?)(?:\s+to\s+([\w -]+))?\s*\.?(?=[;\n]|$)/ig)){
    const target=match[2]?slug(match[2]):entities.length===1?entities[0].key:'';
    if(!additions.has(target))throw Error('Name the collection for the new formula.');
    additions.get(target).push(match[1]);
  }
  for(let i=0;i<entities.length;i++){
    const raw=entries[i].raw;
    const values=raw?fields(raw).map((s,index)=>field(s,index,entities)):inferredFields(entities[i],entities);
    for(const raw of additions.get(entities[i].key))values.push(field(raw,values.length,entities));
    if(!values.length||values.length>30||new Set(values.map(f=>f.key)).size!==values.length)throw Error('Use 1–30 distinct fields for each collection.');
    entities[i].fields=values;
    const plan=compileCalculations(values);
    if(plan.length)entities[i].calculations=plan;
  }
  return {entities,defaultTitle,inferred:inferred||entries.some(e=>!e.raw)};
}
