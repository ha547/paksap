// The complete inference runtime is shipped by PAKSAP. No third-party model or network calls.
import {validModel,referenceMatch,learnedScore} from './atlas-model.mjs';
import {compose} from './composer.mjs';
import {fixedCheck} from './guard.mjs';
let weights,busy=false;
const stage=text=>postMessage({type:'status',text});
async function load(){
  if(weights)return weights;
  stage('Loading the OPLEAI model from PAKSAP…');
  for(let i=0;i<10;i++){
    const r=await fetch('/opleai/assets/atlas-weights.json',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(r.ok){
      const next=await r.json();
      if(!validModel(next))throw Error('The local model could not be verified.');
      weights=next;return weights;
    }
    if(r.status!==503)throw Error('The local model is unavailable.');
    stage('The new model is preparing. Retrying…');
    await new Promise(resolve=>setTimeout(resolve,800));
  }
  throw Error('The model is preparing or public generation is paused. Try again shortly.');
}
self.onmessage=async({data})=>{
  if(busy)return;busy=true;
  try{
    const prompt=String(data.prompt||'').trim().slice(0,5000);
    const history=Array.isArray(data.history)?data.history.slice(-2):[];
    const lang=data.lang||'Python';
    if(!prompt||fixedCheck([...history.map(x=>x.content),prompt].join('\n')))throw Error('This coding request is restricted.');
    const model=await load();
    stage('Composing code on this device…');
    const composed=compose(prompt,lang,history);
    if(composed?.error)throw Error(composed.error);
    if(composed?.code){
      if(fixedCheck(composed.code,true))throw Error('The output did not pass the baseline safety check.');
      const tag=({'Python':'python','JavaScript':'javascript','TypeScript':'typescript'})[composed.lang];
      // Score the generated candidate with the trained prompt/code model; never override a grammar rejection.
      const score=learnedScore(model,prompt,composed.code);
      const text=composed.summary+'\n\n'+String.fromCharCode(96).repeat(3)+tag+'\n'+composed.code+'\n'+String.fromCharCode(96).repeat(3);
      postMessage({type:'answer',text,hardware:'OPLEAI Atlas 1 · local CPU',training:model.training,score});
      return;
    }
    if(!Array.isArray(data.references)){postMessage({type:'needExamples'});return;}
    const query=history.length&&/^(?:then|also|change|add|now|make it|modify)\b/i.test(prompt)?history[0].content+' '+prompt:prompt;
    const safe=data.references.filter(row=>Array.isArray(row)&&typeof row[7]==='string'&&!fixedCheck(row[6])&&!fixedCheck(row[7],true));
    const match=referenceMatch(model,query,safe,data.lang);
    if(!match)throw Error('This model cannot reliably compose the requested program. Try a smaller task, describe the steps precisely, or search the examples.');
    postMessage({type:'example',rows:[match.row],hardware:'OPLEAI Atlas 1 · learned retrieval'});
  }catch(e){postMessage({type:'error',text:e?.message||'The coding engine could not finish the request.'});}
  finally{busy=false;}
};
