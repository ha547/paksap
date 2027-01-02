// OPLEAI Atlas 1: original contrastive prompt/code model. No pretrained weights.
export const VERSION='atlas-1';
export const DIM=160;
const stop=new Set('a an the i me in on as to is of for that it this you your with and or from by please write create make code function program using use should return returns build can want need implement given following'.split(' '));
export function tokens(value,code=false){
  const list=String(value||'').normalize('NFKC').toLowerCase().match(code?/[a-z_$][\w$]*|<=|>=|==|!=|=>|[+*/%<>=-]/g:/[a-z][a-z0-9_]*(?:\+\+)?/g)||[];
  return [...new Set(list.filter(x=>code||x.length>1&&!stop.has(x)))].slice(0,code?64:48);
}
function hash(s){let v=2166136261;for(let i=0;i<s.length;i++)v=Math.imul(v^s.charCodeAt(i),16777619);return v>>>0;}
function features(s,code=false){return [...new Set(tokens(s,code).map(t=>hash(t)%DIM))];}
function rand(seed){return()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};}
function scoreFeatures(w,x,y){
  if(!x.length||!y.length)return 0;
  let s=0;
  for(const a of x)for(const b of y)s+=w[a*DIM+b];
  return s/Math.sqrt(x.length*y.length);
}
export function family(id){
  const s=String(id||'');
  return /^(series|text|report)-/.test(s)?s.replace(/-[^-]+$/,''):s;
}
export function makeTrainer(){
  const random=rand(7813);
  const w=new Float32Array(DIM*DIM);
  for(let i=0;i<w.length;i++)w[i]=(random()-.5)*.002;
  let learned=0,held=0,seen=0;
  const negatives=new Map();
  const evaluation=[];
  function observe(row){
    const x=features(String(row[5]||'')+' '+String(row[6]||''));
    const y=features(row[7],true);
    if(!x.length||!y.length)return;
    seen++;
    const group=family(row[0]);
    if(hash(group)%10===0){
      held++;
      if(evaluation.length<1200)evaluation.push({x,y,lang:row[1],group});
      return;
    }
    const pool=negatives.get(row[1])||[];
    const choices=pool.filter(v=>v.group!==group);
    const negative=choices.length?choices[Math.floor(random()*choices.length)].y:null;
    const posScore=scoreFeatures(w,x,y),negScore=negative?scoreFeatures(w,x,negative):0;
    // Pairwise logistic loss: make the intended code more likely than unrelated code.
    const gradient=.045/(1+Math.exp(Math.max(-30,Math.min(30,posScore-negScore))));
    const scale=gradient/Math.sqrt(x.length*y.length);
    for(const a of x)for(const b of y)w[a*DIM+b]+=scale;
    if(negative){
      const n=gradient/Math.sqrt(x.length*negative.length);
      for(const a of x)for(const b of negative)w[a*DIM+b]-=n;
    }
    pool.push({group,y});if(pool.length>48)pool.shift();negatives.set(row[1],pool);learned++;
  }
  function finish(){
    let correct=0,compared=0;
    for(let i=0;i<evaluation.length;i++){
      const item=evaluation[i];
      // Select a different held-out target, prefer the same programming language.
      let other;
      for(let j=1;j<evaluation.length;j++){
        const candidate=evaluation[(i+j*17)%evaluation.length];
        if(candidate!==item&&candidate?.lang===item.lang&&candidate.group!==item.group&&candidate.y.join(',')!==item.y.join(',')){other=candidate;break;}
      }
      if(!other)continue;
      compared++;
      if(scoreFeatures(w,item.x,item.y)>scoreFeatures(w,item.x,other.y))correct++;
    }
    // Quantization is portable, bounded and contains no source strings or credentials.
    const weights=Array.from(w,v=>Math.round(Math.max(-32,Math.min(32,v))*10000)/10000);
    return {format:VERSION,dimension:DIM,weights,training:{seen,trainRows:learned,heldOutRows:held,evaluationPairs:compared,pairAccuracy:compared?correct/compared:null}};
  }
  return {observe,finish};
}
export function validModel(m){
  return !!m&&m.format===VERSION&&m.dimension===DIM&&Array.isArray(m.weights)&&m.weights.length===DIM*DIM&&m.weights.every(x=>Number.isFinite(x)&&Math.abs(x)<=32)&&Number.isInteger(m.training?.trainRows)&&m.training.trainRows>0;
}
export function learnedScore(model,prompt,code){return scoreFeatures(model.weights,features(prompt),features(code,true));}
export function referenceMatch(model,prompt,rows,lang=''){
  const query=tokens(prompt);if(!query.length)return null;
  const broad=new Set('python javascript typescript html css java c sqlite sql go rust kotlin lua perl bash tcl awk jq code coding basic simple example numbers values data list text'.split(' '));
  const focus=query.filter(w=>!broad.has(w));
  if(!focus.length)return null;
  const stem=w=>w.replace(/(?:ing|ed|s)$/,'');
  const queryTerms=focus.map(stem);
  const candidates=[];
  for(const row of rows||[]){
    if(!Array.isArray(row)||typeof row[7]!=='string'||!row[7].trim()||lang&&row[1]!==lang&&!(lang==='SQLite'&&row[1]==='SQL'))continue;
    const words=new Set(tokens(row[5]+' '+row[6]).map(stem));
    const hits=queryTerms.filter(t=>words.has(t)).length;
    if(hits<Math.min(2,queryTerms.length)||hits/queryTerms.length<.45)continue;
    const overlap=hits/queryTerms.length;
    const neural=learnedScore(model,prompt,row[7]);
    candidates.push({row,overlap,rank:overlap*5+Math.max(-1,Math.min(1,neural))});
  }
  return candidates.sort((a,b)=>b.rank-a.rank)[0]||null;
}
