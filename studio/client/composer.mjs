import {compileExpression} from './expression-compiler.mjs';
import {portableCode,portableLanguages} from './portable-compiler.mjs';
// Conservative typed composition: no execution of supplied code and no dynamic evaluation.
const n='(-?\\d+(?:\\.\\d+)?)';
const operations=[
 ['filterEven',/\b(?:filters?|keeps?|selects?|retains?|only)\s+(?:only\s+|the\s+)?even(?:\s+(?:numbers|values|integers|elements))?\b/i],
 ['filterOdd',/\b(?:filters?|keeps?|selects?|retains?|only)\s+(?:only\s+|the\s+)?odd(?:\s+(?:numbers|values|integers|elements))?\b/i],
 ['filterPositive',/\b(?:filters?|keeps?|selects?|retains?|only)\s+(?:only\s+|the\s+)?positive(?:\s+(?:numbers|values|elements))?\b/i],
 ['filterNegative',/\b(?:filters?|keeps?|selects?|retains?|only)\s+(?:only\s+|the\s+)?negative(?:\s+(?:numbers|values|elements))?\b/i],
 ['filterNonzero',/\b(?:filters?|keeps?|selects?|retains?|only)\s+(?:only\s+|the\s+)?non[- ]?zero(?:\s+(?:numbers|values|elements))?\b|\bremove\s+(?:all\s+)?(?:zeros|zero values)\b/i],
 ['filterGt',new RegExp('\\b(?:filters?|keeps?|selects?|retains?|only)\\s+(?:only\\s+)?(?:numbers|values|elements)?\\s*(?:greater than|above|over)\\s+'+n+'\\b','i')],
 ['filterLt',new RegExp('\\b(?:filters?|keeps?|selects?|retains?|only)\\s+(?:only\\s+)?(?:numbers|values|elements)?\\s*(?:less than|below|under)\\s+'+n+'\\b','i')],
 ['filterGe',new RegExp('\\b(?:filters?|keeps?|selects?|retains?|only)\\s+(?:only\\s+)?(?:numbers|values|elements)?\\s*(?:at least|greater than or equal to)\\s+'+n+'\\b','i')],
 ['filterLe',new RegExp('\\b(?:filters?|keeps?|selects?|retains?|only)\\s+(?:only\\s+)?(?:numbers|values|elements)?\\s*(?:at most|less than or equal to)\\s+'+n+'\\b','i')],
 ['multiply',new RegExp('\\b(?:multiply|multiplies|scale)\\s*(?:each|every|all|them|the|result|number|numbers|values|elements|value|element|it|results|by| )*\\s+by\\s+'+n+'\\b','i')],
 ['multiply',new RegExp('\\b(?:multiply|multiplies|scale)\\s+by\\s+'+n+'\\b','i')],
 ['add',new RegExp('\\b(?:adds?|plus|increase by)\\s+'+n+'(?:\\s+to\\s+(?:each|every|all|them|the result|each number|each value|every number|every value))?\\b','i')],
 ['subtract',new RegExp('\\b(?:subtracts?|minus|decrease by)\\s+'+n+'(?:\\s+from\\s+(?:each|every|all|them|the result|each number|each value|every number|every value))?\\b','i')],
 ['divide',new RegExp('\\b(?:divides?)\\s*(?:(?:each|every|all|number|numbers|values|elements|value|element|them|it|result)\\s+)*by\\s+'+n+'\\b','i')],
 ['square',/\b(?:square|squares)\s*(?:each|every|all|them|the|numbers|values|elements|number|value|element| )*\b/i],
 ['absolute',/\b(?:absolute values?|abs|make (?:each |all )?(?:values |numbers )?absolute)\b/i],
 ['deduplicate',/\b(?:deduplicate|remove (?:all )?duplicates|unique(?: values| numbers| elements)?|distinct(?: values| numbers| elements)?)\b/i],
 ['sortDesc',/\b(?:sorts?|orders?)\s*(?:(?:the|numbers|values|elements|list|result|them|in)\s+)*(?:descending|largest to smallest|highest to lowest)(?:\s+order)?\b/i],
 ['sortAsc',/\b(?:sorts?|orders?)\s*(?:(?:the|numbers|values|elements|list|result|them|in)\s+)*(?:ascending|smallest to largest|lowest to highest)(?:\s+order)?\b/i],
 ['sortAsc',/\b(?:sorts?)\b/i],
 ['reverse',/\b(?:reverse|reverses)\b/i],
 ['sum',/\b(?:sums?|total)(?:\s+(?:of|the|numbers|values|elements|result|list))*\b/i],
 ['count',/\b(?:counts?|length|number of elements|number of values)\b/i],
 ['average',/\b(?:average|mean)\b/i],
 ['median',/\bmedian\b/i],
 ['minimum',/\b(?:minimum|min|smallest(?: number| value)?)\b/i],
 ['maximum',/\b(?:maximum|max|largest(?: number| value)?)\b/i],
 ['csv',/\b(?:csv(?: string| text| output)?|comma[- ]separated (?:string|values|text))\b/i]
];
const listOnly=new Set(['filterEven','filterOdd','filterPositive','filterNegative','filterNonzero','filterGt','filterLt','filterGe','filterLe','deduplicate','sortAsc','sortDesc','reverse','sum','count','average','median','minimum','maximum','csv']);
const aggregate=new Set(['sum','count','average','median','minimum','maximum']);
const arithmetic=new Set(['multiply','add','subtract','divide','square','absolute']);
const filler=new Set('a an the i me my please write writes create build make implement generate develop code coding programming python py javascript js typescript ts function named called solve that which takes accepts receives given input an array arrays list lists sequence of integers integer number numbers numerical numeric values value elements element data then and after followed by finally next first second third also do use using in on with to from for all each every them it result results return returns output outputs export exports calculate computes compute calculates as into produces produce take process processing modify change now can you would want need should must be is this these those its their our your order array integer list sequence'.split(' '));
function languageOk(lang){return !lang||['Python','JavaScript','TypeScript',...portableLanguages].includes(lang);}
export function plan(prompt,history=[]){
  let raw=String(prompt||'').trim();
  const previous=history.findLast?.(x=>x.role==='user')?.content;
  if(previous&&/^(?:then|also|now also|add another step|after that)\b/i.test(raw))raw=previous+' then '+raw.replace(/^(?:now also|add another step|after that|then|also)\s*/i,'');
  if(!raw||raw.length>3500||/[{};<>\[\]]/.test(raw))return null;
  // Explicitly recognize list/numeric input rather than guessing an interface.
  if(!/\b(?:numbers|numeric|integers|number list|list|array|sequence|values|elements|each number|every number|each value|every value)\b/i.test(raw))return null;
  const named=/\b(?:named|called)\s+([a-z][a-z0-9_]{0,45})\b/i.exec(raw);
  let remaining=named?raw.replace(named[0],' '):raw;
  const hits=[];
  while(remaining.length){
    let best=null;
    for(const [op,re] of operations){
      const m=re.exec(remaining);
      if(m&&(!best||m.index<best.m.index||(m.index===best.m.index&&m[0].length>best.m[0].length)))best={op,m};
    }
    if(!best)break;
    const {op,m}=best;
    // Keep source positions stable and remove the recognized operation.
    const v=m[1]===undefined?null:Number(m[1]);
    if(v!==null&&(!Number.isFinite(v)||Math.abs(v)>1e12))return {error:'Numeric constants must be finite and within ±1 trillion.'};
    hits.push({op,v,index:m.index});
    remaining=remaining.slice(0,m.index)+' '.repeat(m[0].length)+remaining.slice(m.index+m[0].length);
  }
  if(!hits.length)return null;
  if(hits.length>30)return {error:"Use at most 30 operations per function."};
  let name='solve';
  if(named){
    name=named[1];
    if(/^(?:def|class|return|for|while|if|else|import|let|var|const|function|new|delete|try|catch|export|await|async|yield|with|match|case|print|len|sum|min|max|list|set|map|filter|sorted|str|float|int|numbers|values|x|math|array|number|object|range|type|bool|dict|any|all|isinstance|typeerror|valueerror|overflowerror|rangeerror|result|mid|true|false|null|none|break|continue|finally|throw|except|raise|lambda|assert|global|nonlocal|pass|in|is|del|switch|default|void|typeof|instanceof|extends|super|this|package|public|private|protected|static|interface|enum|implements|arguments)$/i.test(name))return {error:'Choose a different, non-reserved function name.'};

  }
  if((remaining.toLowerCase().match(/[a-z_0-9]+/g)||[]).some(w=>!filler.has(w)))return null;
  let type='list';
  for(const h of hits){
    if(listOnly.has(h.op)&&type!=='list')return {error:'Cannot '+h.op+' after the pipeline produces '+type+'. Move that step before the reduction or export.'};
    if(arithmetic.has(h.op)&&type==='text')return {error:'Arithmetic cannot follow CSV text export.'};
    if(h.op==='divide'&&h.v===0)return {error:'Division by zero is invalid. Choose a nonzero divisor.'};
    if(aggregate.has(h.op))type='number';
    if(h.op==='csv')type='text';
  }
  return {name,steps:hits,output:type};
}
const filters={filterEven:['x % 2 == 0','x % 2 === 0'],filterOdd:['x % 2 != 0','x % 2 !== 0'],filterPositive:['x > 0','x > 0'],filterNegative:['x < 0','x < 0'],filterNonzero:['x != 0','x !== 0']};
const operators={filterGt:'>',filterLt:'<',filterGe:'>=',filterLe:'<=',multiply:'*',add:'+',subtract:'-',divide:'/'};
function expr(h,py){
  if(h.op==='square')return 'x * x';
  if(h.op==='absolute')return py?'abs(x)':'Math.abs(x)';
  if(filters[h.op])return filters[h.op][py?0:1];
  return 'x '+operators[h.op]+' ('+String(h.v)+')';
}
function pyCode(p){
  const l=['import math','','def '+p.name+'(values):','    """Apply the requested steps in order without mutating the input."""','    if not isinstance(values, (list, tuple)):','        raise TypeError("values must be a list or tuple")','    if any(isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x) for x in values):','        raise ValueError("values must contain only finite numbers")','    result = list(values)'];
  let list=true;
  for(const h of p.steps){
    const op=h.op, e=expr(h,true);
    if(op.startsWith('filter'))l.push('    result = [x for x in result if '+e+']');
    else if(arithmetic.has(op))l.push(list?'    result = ['+e+' for x in result]':'    x = result','    '+(list?'# Preserve finite numeric results.':'result = '+e),list?'    if any(not math.isfinite(x) for x in result): raise OverflowError("non-finite result")':'    if not math.isfinite(result): raise OverflowError("non-finite result")');
    else if(op==='deduplicate')l.push('    result = list(dict.fromkeys(result))');
    else if(op==='sortAsc'||op==='sortDesc')l.push('    result = sorted(result'+(op==='sortDesc'?', reverse=True':'')+')');
    else if(op==='reverse')l.push('    result = list(reversed(result))');
    else if(op==='sum')l.push('    result = sum(result)');
    else if(op==='count')l.push('    result = len(result)');
    else if(op==='csv')l.push('    result = ",".join(str(x) for x in result)');
    else{
      l.push('    if not result: raise ValueError("'+op+' requires at least one number")');
      if(op==='average')l.push('    result = sum(result) / len(result)');
      if(op==='minimum')l.push('    result = min(result)');
      if(op==='maximum')l.push('    result = max(result)');
      if(op==='median')l.push('    result = sorted(result)','    mid = len(result) // 2','    result = result[mid] if len(result) % 2 else (result[mid - 1] + result[mid]) / 2');
    }
    if(aggregate.has(op)||op==='csv')list=false;
  }
  if(p.output==='number')l.push('    if not math.isfinite(result): raise OverflowError("non-finite result")');
  return l.join('\n')+'\n    return result';
}
function jsCode(p,ts){
  const l=['function '+p.name+'(values'+(ts?': readonly number[]':'')+')'+(ts?': '+({list:'number[]',number:'number',text:'string'}[p.output]):'')+' {','  if (!Array.isArray(values) || !Array.from(values).every(x => typeof x === "number" && Number.isFinite(x))) {','    throw new TypeError("values must contain only finite numbers");','  }','  let result = Array.from(values);'];
  let current='result', type='list', counter=0;
  for(const h of p.steps){
    const op=h.op,e=expr(h,false);
    if(op.startsWith('filter'))l.push('  '+current+' = '+current+'.filter(x => '+e+');');
    else if(arithmetic.has(op)){
      if(type==='list')l.push('  '+current+' = '+current+'.map(x => '+e+');','  if (!'+current+'.every(Number.isFinite)) throw new RangeError("non-finite result");');
      else l.push('  '+current+' = ((x'+(ts?': number':'')+') => '+e+')('+current+');','  if (!Number.isFinite('+current+')) throw new RangeError("non-finite result");');
    }else if(op==='deduplicate')l.push('  '+current+' = [...new Set('+current+')];');
    else if(op==='sortAsc'||op==='sortDesc')l.push('  '+current+'.sort((a, b) => '+(op==='sortDesc'?'b - a':'a - b')+');');
    else if(op==='reverse')l.push('  '+current+'.reverse();');
    else{
      let next='output'+(++counter);
      if(op==='csv'){l.push('  const '+next+' = '+current+'.join(",");');type='text';}
      else{
        if(!['sum','count'].includes(op))l.push('  if (!'+current+'.length) throw new RangeError("'+op+' requires at least one number");');
        if(op==='sum'||op==='average')l.push('  let '+next+' = '+current+'.reduce((a, b) => a + b, 0)'+(op==='average'?' / '+current+'.length':'')+';');
        else if(op==='count')l.push('  let '+next+' = '+current+'.length;');
        else if(op==='minimum'||op==='maximum')l.push('  let '+next+' = '+current+'.reduce((a, b) => Math.'+(op==='minimum'?'min':'max')+'(a, b));');
        else l.push('  '+current+'.sort((a, b) => a - b);','  const mid = Math.floor('+current+'.length / 2);','  let '+next+' = '+current+'.length % 2 ? '+current+'[mid] : ('+current+'[mid - 1] + '+current+'[mid]) / 2;');
        l.push('  if (!Number.isFinite('+next+')) throw new RangeError("non-finite result");');type='number';
      }
      current=next;
    }
  }
  return l.concat('  return '+current+';','}').join('\n');
}
const typeNames=new Set(['number','string','boolean','number[]','string[]','boolean[]']);
function connector(prompt,lang){
  // A narrow explicit schema avoids inventing signatures for arbitrary snippets.
  if(!/^connect\s+functions\s*:/i.test(prompt))return null;
  const input=prompt.replace(/^connect\s+functions\s*:\s*/i,'').trim().replace(/[.]$/,'');
  const parts=input.split(/\s*,\s*/).map(s=>/^([A-Za-z_][\w]*)\s*:\s*(number\[\]|string\[\]|boolean\[\]|number|string|boolean)\s*->\s*(number\[\]|string\[\]|boolean\[\]|number|string|boolean)$/.exec(s));
  if(parts.length<2||parts.length>20||parts.some(p=>!p||!typeNames.has(p[2])||!typeNames.has(p[3])))return {error:'Use: Connect functions: parse: string -> number, format: number -> string. Provide each declared input and output type.'};
  if(parts.some(p=>/^(?:def|class|let|const|var|function|return|for|while|if|else|await|new|input|value|pipeline|result|connect|print|import|export)$/i.test(p[1])))return {error:'A function name conflicts with a reserved or generated name.'};
  for(let i=1;i<parts.length;i++)if(parts[i-1][3]!==parts[i][2])return {error:'Type mismatch: '+parts[i-1][1]+' returns '+parts[i-1][3]+', but '+parts[i][1]+' requires '+parts[i][2]+'.'};
  const py=lang==='Python',ts=lang==='TypeScript';
  const pyt=t=>({number:'float',string:'str',boolean:'bool','number[]':'list[float]','string[]':'list[str]','boolean[]':'list[bool]'}[t]);
  let e='value';for(const p of parts)e=p[1]+'('+e+')';
  const code=py?'# Define the declared functions before calling pipeline.\ndef pipeline(value: '+pyt(parts[0][2])+') -> '+pyt(parts.at(-1)[3])+':\n    return '+e:'// Define the declared functions before calling pipeline.\nfunction pipeline(value'+(ts?': '+parts[0][2]:'')+')'+(ts?': '+parts.at(-1)[3]:'')+' {\n  return '+e+';\n}';
  return {code,summary:'Connected '+parts.length+' declared interfaces. Their implementations still need to be supplied and tested.'};
}
/** @returns {{code?:string,error?:string,lang?:string,summary?:string,steps?:string[]}|null} */
export function compose(prompt,lang='Python',history=[]){
  lang=lang||'Python';
  const expression=compileExpression(prompt,lang);if(expression)return expression;
  if(!languageOk(lang))return null;
  const link=['Python','JavaScript','TypeScript'].includes(lang)?connector(prompt,lang):null;
  if(link)return {...link,lang};
  const p=plan(prompt,history);
  if(!p)return null;
  if(p.error)return p;
  const emitted=portableLanguages.includes(lang)?portableCode(p,lang):{code:lang==='Python'?pyCode(p):jsCode(p,lang==='TypeScript')};
  if(!emitted||emitted.error)return emitted;
  return {...emitted,lang,summary:'Composed '+p.steps.length+' compatible operation'+(p.steps.length===1?'':'s')+' in the requested order. Output: '+p.output+'. Review and test with your own inputs.',steps:p.steps.map(h=>h.op)};
}
