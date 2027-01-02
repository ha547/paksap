import {parseExpression} from './expression-compiler.mjs';

// Compile once per collection. Store the typed trees in dependency order so the
// same calculation runs on create, edit, backup restore and preview.
export function compileCalculations(fields){
  const types=new Map(fields.filter(f=>['number','boolean'].includes(f.type)).map(f=>[f.key,f.type]));
  const definitions=new Map(),active=new Set(),done=new Set(),plan=[];
  for(const f of fields){
    if(!f.formula)continue;
    const tree=parseExpression(f.formula,types);
    if(tree.type!=='number')throw Error(f.label+' needs a number. Use a condition such as score >= 60 ? 1 : 0.');
    const inputs=new Set();
    function collect(n){
      if(!n)return;
      if(n.kind==='parameter')inputs.add(n.name);
      for(const key of ['a','b','yes','no'])collect(n[key]);
    }
    collect(tree);
    definitions.set(f.key,{key:f.key,tree,inputs:[...inputs]});
  }
  function visit(key){
    if(!definitions.has(key)||done.has(key))return;
    if(active.has(key))throw Error('Circular formula involving '+key+'. Each result must depend on earlier calculations or inputs.');
    active.add(key);
    const entry=definitions.get(key);
    for(const name of entry.inputs)visit(name);
    active.delete(key);done.add(key);plan.push(entry);
  }
  for(const key of definitions.keys())visit(key);
  return plan;
}

// Serialized in generated projects. Keep dependency-free and evaluate only
// operations produced by the typed parser. Property values never become code.
export function calculate(plan,values){
  function read(n){
    if(n.kind==='literal')return n.value;
    if(n.kind==='parameter'){
      const v=values[n.name];
      if(!Object.hasOwn(values,n.name)||typeof v!==n.type||(n.type==='number'&&!Number.isFinite(v)))throw Error('Enter a value for '+n.name.replaceAll('_',' ')+'.');
      return v;
    }
    const a=read(n.a);
    if(n.kind==='conditional')return read(a?n.yes:n.no);
    if(n.kind==='unary')return n.operator==='!'?!a:-a;
    if(n.operator==='&&')return a&&read(n.b);
    if(n.operator==='||')return a||read(n.b);
    const b=read(n.b);
    let result;
    switch(n.operator){
      case '==':return a===b;
      case '!=':return a!==b;
      case '>':return a>b;
      case '<':return a<b;
      case '>=':return a>=b;
      case '<=':return a<=b;
      case '+':result=a+b;break;
      case '-':result=a-b;break;
      case '*':result=a*b;break;
      case '/':if(b===0)throw Error('Cannot divide by zero.');result=a/b;break;
      default:throw Error('Invalid operation.');
    }
    if(!Number.isFinite(result))throw Error('Result is outside the supported number range.');
    return result;
  }
  for(const item of plan){
    const v=read(item.tree);
    if(!Number.isFinite(v)||Math.abs(v)>1e12)throw Error('Result outside supported range for '+item.key+'.');
    values[item.key]=v;
  }
  return values;
}

// Share the same read-only calculation view in the preview and both editions.
export function showResults(container,entity,inputs){
  if(!entity.calculations)return;
  const results=document.createElement('div');
  results.setAttribute('aria-live','polite');
  const plan=entity.calculations;
  const fields=entity.fields.filter(f=>f.formula);
  function update(){
    results.replaceChildren();
    const values={};
    try{
      for(const [key,input] of inputs){
        const f=entity.fields.find(x=>x.key===key);
        if(input.value===''||!['boolean','number'].includes(f.type))continue;
        const v=f.type==='boolean'?input.value==='true':Number(input.value);
        if(f.type==='number'&&(!Number.isFinite(v)||Math.abs(v)>1e12||(f.integer&&!Number.isInteger(v))))throw Error('Check '+f.label+'.');
        values[key]=v;
      }
      calculate(plan,values);
      for(const f of fields){
        const line=document.createElement('p');
        line.textContent=f.label+' = '+values[f.key].toLocaleString(undefined,{maximumSignificantDigits:12});
        results.append(line);
      }
    }catch(e){results.textContent=e.message;}
  }
  for(const [,input] of inputs)input.addEventListener('input',update);
  for(const f of fields){
    const label=document.createElement('div');
    label.textContent=f.label+' = '+f.formula;
    container.append(label);
  }
  container.append(results);update();
}

export function previewCalculations(target,entities){
  target.replaceChildren();
  for(const entity of entities){
    const keys=new Set(entity.calculations.flatMap(x=>x.inputs));
    const view=document.createElement('section'),heading=document.createElement('h3'),group=document.createElement('div');
    heading.textContent='Try the calculations · '+entity.label;
    group.className='formula-fields';view.append(heading,group);
    const inputs=[];
    for(const f of entity.fields.filter(f=>!f.formula&&keys.has(f.key))){
      const label=document.createElement('label');
      label.textContent=f.label;
      const input=document.createElement(f.type==='boolean'?'select':'input');
      if(f.type==='boolean')input.append(new Option('Choose…',''),new Option('Yes','true'),new Option('No','false'));
      else{input.type='number';input.step=f.integer?'1':'any';input.placeholder='Enter a number';}
      label.append(input);group.append(label);inputs.push([f.key,input]);
    }
    showResults(view,entity,inputs);target.append(view);
  }
  target.hidden=false;
}

// Source loaders can inject a helper for function names. Include its identity
// operation only when such a loader is active, so each file is self-contained.
export function runtimeSource(...functions){
  const source=functions.map(f=>f.toString()).join('\n')+'\n';
  return (source.includes('__name(')?'const __name = value => value;\n':'')+source;
}
