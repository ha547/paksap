// Retrieval runs off the UI thread. Only shelf identifiers go to the host.
const ignore=new Set('a an am about and any app are as at be been build by can code could create do does for from get give has have help how i if in into is it its just let like make me my need new of on or our please programming return returns should show so some that the their then there these they this to use using want we what when where which with without would write you your language example program solution implement function following give called simple include'.split(' '));
const aliases=[
 'todo todos task tasks checklist productivity list planner',
 'chat messages messaging message archive sender conversation transcript inbox search',
 'clock timer countdown timed quiz exam test score questions',
 'budget expenses expense tracker spending finance notebook money paisa',
 'color colors colour colours contrast palette luminance rgb',
 'database sqlite sql query table join rows',
 'endpoint api backend rest http server',
 'note notes notebook crud storage',
 'deduplicate duplicate duplicates remove unique distinct repeated',
 'grade gradebook average marks scores class students lesson',
 'caching cache lru eviction least recent',
 'path graph route cost distance cheapest dijkstra shortest',
 'array arrays sequence numbers values integer list',
 'median average mean typical',
 'sort sorted ascending order ranking rank',
 'repair debug fix error wrong corrected fails bug',
 'folder file directory inventory bytes',
 'calendar meeting overlap date time schedule appointments',
 'extract parse parser format csv import',
 'binary tree search sorted',
 'convert translate port rewrite',
 'normalize clean tidy strip trim',
 'button click page website html css browser web frontend design responsive',
 'connection live online presence status sessions',
 'rolling maximum window consecutive peak',
 'classify label nearest neighbour knn machine learning',
 'signin login account sign',
 'update change edit extend addition add',
 'log errors summary json stream logs'
].map(v=>v.split(' '));
const groups=new Map();
for(const group of aliases)for(const token of group)groups.set(token,[...new Set([...(groups.get(token)||[]),...group])]);
const cache=new Map();
const requests=new Map();
let ticket=0;
function words(s){return (s.toLowerCase().normalize('NFKC').match(/[a-z0-9]+(?:\+\+|#)?/g)||[]).filter(w=>w.length>1&&!ignore.has(w));}
function terms(s){
  const raw=words(s).slice(0,70),weights=new Map();
  for(const term of raw){
    weights.set(term,1);
    if(term.length>=5&&term.endsWith('s'))weights.set(term.slice(0,-1),.83);
    for(const other of groups.get(term)||[])if(!weights.has(other))weights.set(other,.25);
  }
  return {raw,weights};
}
function fetchPart(id){
  if(cache.has(id))return cache.get(id);
  const token=++ticket;
  return new Promise((resolve,reject)=>{requests.set(token,{resolve,reject,id});postMessage({type:'need',id,token});});
}
function score(row,query) {
  if(query.id===row[0].toLowerCase()||query.id===String(row[11]).toLowerCase())return 1e6;

  const [id,lang,ext,task,topic,title,prompt,code,tags]=row;
  const label=new Set(words(title+' '+topic+' '+tags.join(' ')+' '+id));
  const body=words(prompt.slice(0,760));
  const counts=new Map();
  for(const t of body)counts.set(t,(counts.get(t)||0)+1);
  let score=0,hits=0;
  for(const [w,weight] of query.weights){
    const count=counts.get(w)||0;
    const boost=label.has(w)?2.7:0;
    if(weight>=.8&&(count||boost))hits++;
    score+=weight*(boost+count*2.2/(count+.55+.014*body.length));
  }
  if(query.full){
    const content=code.toLowerCase();
    if(query.id.length>1&&content.includes(query.id)){score+=14;hits++;}
    else for(const token of query.raw.slice(0,20))if(token.length>=3&&content.includes(token)){hits++;score+=.8;}
  }
  if(!score)return 0;
  const lower=prompt.toLowerCase();
  for(let i=0;i<query.raw.length-1;i++)if(lower.includes(query.raw[i]+' '+query.raw[i+1]))score+=2.25;
  if(task==='build'&&query.app)score+=hits?6:1;
  if(task===query.task)score+=2;
  if(id.startsWith('recipe-')||id.startsWith('app-'))score*=1.25;
  if(query.lang&&query.lang===lang)score*=1.12;
  return score*(hits?1+Math.min(1,hits/Math.max(1,query.raw.length)):.22);
}
function fits(lang,choice){return !choice||lang===choice||choice==='SQLite'&&lang==='SQL'||choice==='JavaScript'&&lang==='HTML + CSS + JavaScript';}
// A second pass ranks existing candidates. It never generates or executes code.
// Missing weights must leave regular corpus access available.
let ranker;
async function rankExisting(candidates,query){
  try{
    if(!ranker){
      const {validModel,learnedScore}=await import('./atlas-model.mjs');
      const res=await fetch('/opleai/assets/atlas-weights.json',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(6000)});
      if(!res.ok)return false;
      const model=await res.json();
      if(!validModel(model))return false;
      ranker=(text,code)=>learnedScore(model,text,code);
    }
    const rescored=candidates.map(({row,score})=>{
      if(score>=1e6)return score;
      const affinity=ranker(query,String(row[7]).slice(0,4000));
      return score*(1+0.22*Math.tanh(affinity));
    });
    candidates.forEach((item,i)=>item.score=rescored[i]);
    return true;
  }catch{return false;}
}
async function search(job){
  const q=terms(job.text);
  q.task=/\b(fix|debug|bug|repair)\b/i.test(job.text)?'debug':/\b(translate|port)\b/i.test(job.text)?'translate':'';
  q.app=/\b(build|website|page|app|application|site|web|gui|frontend|tool|api|cli|server|dashboard|design|interface|html)\b/i.test(job.text);
  q.lang=job.lang;
  q.id=job.text.trim().toLowerCase();
  q.full=job.owner&&job.all;
  if(q.weights.size===0)for(const term of job.text.toLowerCase().split(/\s+/))q.weights.set(term,1);
  const blocks=job.catalog.filter(b=>b.scope==='starter'||fits(b.lang,q.lang)).map(b=>{
    const w=b.terms.split(' ').reduce((s,t)=>s+(q.weights.get(t)||0),0);
    return {...b,score:w+(b.scope==='starter'?500:b.scope==='verified'?1:0)};
  }).sort((a,b)=>b.score-a.score);
  const selected=job.all?blocks:blocks.slice(0,job.limit||7);
  const results=new Map(),windowSize=job.owner?64:16;
  for(let i=0;i<selected.length;i++){
    const block=selected[i];
    postMessage({type:'status',text:'Searching collection '+(i+1)+' of '+selected.length+'…'});
    const rows=await fetchPart(block.id);
    let threshold=0;
    for(const row of rows){
      if(!fits(row[1],q.lang))continue;
      const value=score(row,q);
      if(value<=threshold)continue;
      const key=job.owner?row[0]:row[0].startsWith('series-')||row[0].startsWith('text-')||row[0].startsWith('report-')?row[0].slice(0,row[0].lastIndexOf('-')):row[0];
      if(value<=(results.get(key)?.score||0))continue;
      results.set(key,{score:value,row});
      if(results.size>windowSize){
        let low=Infinity,worst;
        for (const [k,v] of results)if(v.score<low){low=v.score;worst=k;}
        results.delete(worst);threshold=low;
      }
    }
  }
  const candidates=[...results.values()];
  const ranked=!!job.owner&&candidates.length>1&&await rankExisting(candidates,job.text);
  return {ranked,rows:candidates.sort((a,b)=>b.score-a.score).slice(0,16).map(v=>v.row)};
}
self.onmessage=async({data})=>{
  if(data.type==='part'){
    const item=requests.get(data.token);if(!item)return;requests.delete(data.token);
    if(data.error)return item.reject(Error('Shelf unavailable'));
    try{
      const rows=JSON.parse(new TextDecoder().decode(data.bytes));
      if(cache.size>=5)cache.delete(cache.keys().next().value);
      cache.set(item.id,rows);item.resolve(rows);
    }catch(e){item.reject(e);}
    return;
  }
  try{postMessage({type:'answer',...await search(data)});}
  catch{postMessage({type:'error',text:'The collection is unavailable. Check the connection and try again.'});}
};
