// Original, corpus-trained code sequence model. No pretrained weights or dependencies.
// Counts are learned over a fixed, non-secret vocabulary, not copied source strings.
import {languages} from './guard.mjs';
import {family} from './atlas-model.mjs';
const SPECIAL=['<start>','<end>','<identifier>','<literal>','<unknown>','\n'];
const WORDS='def class return if else elif while for in import from as pass break continue try except raise with assert yield async await lambda None True False self print len range list dict tuple set int float str bool sum min max sorted map filter append extend get items keys values is not and or function const let var new this null true false undefined export default throw catch switch case void public private static final interface package using namespace include struct enum auto double long short char std vector string number boolean object Array Math console log func type var defer go select chan fmt println fn mut impl match pub use mod let loop nil local end do elseif repeat until table puts sub my use strict warnings foreach when print END SELECT FROM WHERE JOIN ON GROUP BY ORDER LIMIT ASC DESC AS COUNT SUM AVG MIN MAX DISTINCT WITH INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE CASE WHEN THEN ELSE END OVER UNION ALL NULL IS NOT AND OR 0 1 2'.split(/\s+/);
const OPS=['(',')','[',']','{','}',':',';',',','.','+','-','*','/','%','<','>','=','!','&','|','^','~','?','#','@','$','==','!=','<=','>=','=>','->','++','--','+=','-=','*=','/=','&&','||','::','**','//','<<','>>','===','!==',':=','??','?.'];
export const VOCAB=Object.freeze([...new Set([...SPECIAL,...WORDS,...OPS])]);
const V=VOCAB.length, L=languages.length, B=16384, STRIDE=9, CONTEXTS=L*V+B;
if(V>255)throw Error('Vocabulary must fit one byte.');
const ids=new Map(VOCAB.map((v,i)=>[v,i]));
const START=0,END=1,IDENT=2,LITERAL=3,UNKNOWN=4,NL=5;
const encoder=/\r?\n|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|===|!==|==|!=|<=|>=|=>|->|\+\+|--|\+=|-=|\*=|\/=|&&|\|\||::|\*\*|\/\/|<<|>>|:=|\?\?|\?\.|[^\s]/g;
export const SEQUENCE_FORMAT='atlas-sequence-1';
const languageId=lang=>languages.indexOf(lang==='SQL'?'SQLite':lang);
function hash(s){let n=2166136261;for(let i=0;i<s.length;i++)n=Math.imul(n^s.charCodeAt(i),16777619);return n>>>0;}
function tokenize(s,cap=512){
  const out=[];for(const m of String(s||'').slice(0,24000).matchAll(encoder)){
    const t=m[0].replace('\r\n','\n');
    out.push(ids.get(t)??(/^[A-Za-z_$]/.test(t)?IDENT:/^["'`\d]/.test(t)?LITERAL:UNKNOWN));
    if(out.length>=cap)break;
  }return out;
}
const bi=(l,b)=>l*V+b;
const tri=(l,a,b)=>L*V+((Math.imul(l+1,73856093)^Math.imul(a+1,19349663)^Math.imul(b+1,83492791))>>>0)%B;
function encodeBytes(bytes){
  let out='';for(let i=0;i<bytes.length;i+=16384)out+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(out);
}
function decodeBytes(value){const raw=atob(value);return Uint8Array.from(raw,c=>c.charCodeAt(0));}
function top(counts,offset){
  let total=0,first=-1,second=-1,third=-1;
  for(let c=0;c<V;c++){
    const n=counts[offset+c];total+=n;
    if(!n)continue;
    if(first<0||n>counts[offset+first]){third=second;second=first;first=c;}
    else if(second<0||n>counts[offset+second]){third=second;second=c;}
    else if(third<0||n>counts[offset+third])third=c;
  }
  return {total,ids:[first,second,third],confidence:[first,second,third].map(c=>c<0||!total?0:counts[offset+c]/total)};
}
function entry(bytes,i){
  const o=i*STRIDE;
  return {support:bytes[o+6]+256*bytes[o+7]+65536*bytes[o+8],ids:[bytes[o],bytes[o+1],bytes[o+2]],confidence:[bytes[o+3]/255,bytes[o+4]/255,bytes[o+5]/255]};
}
function predict(bytes,l,a,b){
  const t=entry(bytes,tri(l,a,b)),u=entry(bytes,bi(l,b));
  // Sparse contexts back off to language-specific adjacent tokens.
  return t.support>=8&&t.confidence[0]>=.25?t:u;
}
export function makeSequenceTrainer(){
  const counts=new Uint32Array(CONTEXTS*V),unigrams=new Uint32Array(L*V),held=[];
  let rows=0,heldRows=0,transitions=0,seen=0,eligible=0,seed=4153;
  const languageRows=Array(L).fill(0);
  function observe(row){
    const l=languageId(row[1]);if(l<0)return;
    const seq=tokenize(row[7]);if(seq.length<2)return;
    seen++;const group=family(row[0]),hold=hash(group)%10===0;
    if(hold)heldRows++;else {rows++;languageRows[l]++;}
    let a=START,b=START;
    for(let i=0;i<=seq.length;i++){
      const c=seq[i]??END;
      if(hold){if((i+hash(group))%5===0){eligible++;seed=(Math.imul(seed,1664525)+1013904223)>>>0;const index=Math.floor(seed/4294967296*eligible);if(held.length<24000)held.push([l,a,b,c]);else if(index<held.length)held[index]=[l,a,b,c];}}
      else {
        counts[bi(l,b)*V+c]++;counts[tri(l,a,b)*V+c]++;unigrams[l*V+c]++;transitions++;
      }
      a=b;b=c;
    }
  }
  function finish(){
    const bytes=new Uint8Array(CONTEXTS*STRIDE);
    for(let i=0;i<CONTEXTS;i++){
      const t=top(counts,i*V),o=i*STRIDE;
      for(let j=0;j<3;j++){bytes[o+j]=t.ids[j]<0?255:t.ids[j];bytes[o+3+j]=Math.round(t.confidence[j]*255);}
      const n=Math.min(t.total,16777215);bytes[o+6]=n&255;bytes[o+7]=(n>>>8)&255;bytes[o+8]=(n>>>16)&255;
    }
    const base=Array.from({length:L},(_,l)=>top(unigrams,l*V).ids[0]);
    let top1=0,top3=0,baseline=0;
    for(const [l,a,b,c] of held){const p=predict(bytes,l,a,b);if(p.ids[0]===c)top1++;if(p.ids.includes(c))top3++;if(base[l]===c)baseline++;}
    const metric=n=>held.length?n/held.length:null;
    return {format:SEQUENCE_FORMAT,table:encodeBytes(bytes),vocabulary:V,contexts:CONTEXTS,training:{seen,trainRows:rows,heldOutRows:heldRows,transitions,evaluationTokens:held.length,top1:metric(top1),top3:metric(top3),unigramBaseline:metric(baseline),languages:Object.fromEntries(languages.map((l,i)=>[l,languageRows[i]]).filter(([,n])=>n>0))}};
  }
  return {observe,finish};
}
export function validSequence(model){
  if(!model||model.format!==SEQUENCE_FORMAT||model.vocabulary!==V||model.contexts!==CONTEXTS||!Number.isSafeInteger(model.training?.trainRows)||model.training.trainRows<1||typeof model.table!=='string'||model.table.length!==4*Math.ceil(CONTEXTS*STRIDE/3))return false;
  try{return decodeBytes(model.table).length===CONTEXTS*STRIDE;}catch{return false;}
}
// Conservative structural decoding. The learned sequence model cannot validate
// language semantics; refuse mismatched delimiters and stop at a closed input group.
export function nextTokens(model,lang,prefix){
  const l=languageId(lang);if(l<0||!validSequence(model))return null;
  const seq=tokenize(prefix,5000);if(seq.length<2)return null;
  const opens=new Set(['(','[','{']),closes={')':'(',']':'[','}':'{'};
  const stack=[];
  for(const id of seq){
    const token=VOCAB[id];
    if(opens.has(token))stack.push(token);
    else if(Object.hasOwn(closes,token)){
      if(stack.at(-1)!==closes[token])return null;
      stack.pop();
    }
  }
  const initialDepth=stack.length,table=decodeBytes(model.table);
  let a=seq.at(-2),b=seq.at(-1),suffix='',accepted='',acceptedCount=0;
  const predictions=[];
  for(let step=0;step<16;step++){
    const p=predict(table,l,a,b);
    // Do not invent unknown identifiers, literals, new lines or low-confidence continuations.
    const c=p.ids[0];
    if(c<=NL||c>=V||p.support<8||p.confidence[0]<.48)break;
    const token=VOCAB[c];
    if(['#','@','$'].includes(token))break;
    const closing=Object.hasOwn(closes,token);
    if(closing&&stack.at(-1)!==closes[token])break;
    if(lang==='Python'&&token===':'&&stack.at(-1)!=='{'){
      const line=(prefix+suffix).split('\n').at(-1).trim();
      if(!/^(?:async\s+)?(?:def|class|if|elif|else|for|while|try|except|finally|with|match|case)\b/.test(line)||stack.length)break;
    }
    if(opens.has(token))stack.push(token);
    else if(closing)stack.pop();
    const prior=(prefix+suffix).at(-1)||'';
    const tight=/^[),.\];}:]/.test(token)||/[(\[.{:]$/.test(prior)||/^\s$/.test(prior)||token==='(';
    suffix+=(tight?'':' ')+token;
    predictions.push({token,confidence:p.confidence[0],support:p.support});
    a=b;b=c;
    // Only retain a continuation that did not introduce unclosed delimiters.
    if(stack.length<=initialDepth){accepted=suffix;acceptedCount=predictions.length;}
    // A close of a group already opened by the input is a strong stopping boundary.
    if(closing&&stack.length<initialDepth)break;
    if([';',':','}'].includes(token))break;
  }
  return acceptedCount?{code:prefix+accepted,suffix:accepted,predictions:predictions.slice(0,acceptedCount)}:null;
}
export function completionRequest(prompt,lang){
  const m=/^\s*(?:complete|continue|finish)\s+(?:the\s+)?code(?:\s+in\s+([^:\n]{1,40}))?\s*:[ \t]*(?:\r?\n)?([\s\S]+)$/i.exec(prompt);
  if(!m)return null;
  const requested=m[1]?.trim().toLowerCase();
  const selected=requested?({'sql':'SQLite','js':'JavaScript','ts':'TypeScript','py':'Python','cpp':'C++'}[requested]||languages.find(l=>l.toLowerCase()===requested)):lang;
  if(!selected)return {error:'Choose the programming language for the code completion.'};
  if(lang&&m[1]&&selected!==lang)return {error:'The selected language differs from the requested completion language.'};
  const prefix=m[2].replace(/^```[^\n]*\n/,'').replace(/\n```\s*$/,'');
  if(prefix.length>4500||tokenize(prefix).length<2)return {error:'Provide a code prefix with at least two tokens.'};
  return {lang:selected,prefix};
}
