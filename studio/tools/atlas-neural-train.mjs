// Independent backpropagation and Adam training for OPLEAI's byte Transformer.
import {family} from '../client/atlas-model.mjs';
import {BYTE_VOCAB,EOS,SEP,productionArch,initModel,forward,softmax,makeRng,packModel,instructionTokens,unpackModel} from '../client/atlas-neural.mjs';
const V=BYTE_VOCAB;
function familyHash(id){const s=family(id);let v=2166136261;for(let i=0;i<s.length;i++)v=Math.imul(v^s.charCodeAt(i),16777619);return v>>>0;}
function add(a,b){for(let i=0;i<a.length;i++)a[i]+=b[i];return a;}
function matBack(x,w,dy,dw,t,ni,no){
  const dx=new Float32Array(t*ni);
  for(let i=0;i<t;i++){const xi=i*ni,yi=i*no;for(let k=0;k<ni;k++){
    const val=x[xi+k],wi=k*no;let sum=0;
    for(let j=0;j<no;j++){const g=dy[yi+j];dw[wi+j]+=val*g;sum+=w[wi+j]*g;}
    dx[xi+k]=sum;
  }}return dx;
}
function rmsBack(x,scale,dy,t,d){
  const dx=new Float32Array(x.length);
  for(let i=0;i<t;i++){const o=i*d,r=scale[i];let dot=0;for(let j=0;j<d;j++)dot+=x[o+j]*dy[o+j];const correction=r*r*r*dot/d;for(let j=0;j<d;j++)dx[o+j]=r*dy[o+j]-x[o+j]*correction;}
  return dx;
}
function attentionBack(q,k,v,a,dy,t,d,h){
  const hd=d/h,scale=1/Math.sqrt(hd),dq=new Float32Array(q.length),dk=new Float32Array(k.length),dv=new Float32Array(v.length),dp=new Float32Array(t);
  for(let head=0;head<h;head++){
    const vo=head*hd,base=head*t*t;
    for(let i=0;i<t;i++){
      const o=base+i*t,qi=i*d+vo;let mean=0;
      for(let j=0;j<=i;j++){const vj=j*d+vo,p=a[o+j];let dot=0;for(let u=0;u<hd;u++){dot+=dy[qi+u]*v[vj+u];dv[vj+u]+=p*dy[qi+u];}dp[j]=dot;mean+=p*dot;}
      for(let j=0;j<=i;j++){const kj=j*d+vo,g=a[o+j]*(dp[j]-mean)*scale;for(let u=0;u<hd;u++){dq[qi+u]+=g*k[kj+u];dk[kj+u]+=g*q[qi+u];}}
    }
  }return {dq,dk,dv};
}
export function lossAndGrad(model,window,gradient=true){
  const {ids,targets,mask}=window,t=ids.length,{width:d,hidden:f,heads:h,layers:l}=model.arch,p=model.p;
  const out=forward(model,ids,true),dy=gradient?new Float32Array(t*V):null;
  let loss=0,n=0,hits=0;for(let i=0;i<t;i++){
    if(!mask[i])continue;
    const prob=softmax(out.logits.subarray(i*V,(i+1)*V)),label=targets[i];loss-=Math.log(Math.max(1e-12,prob[label]));n++;
    let top=0;for(let j=1;j<V;j++)if(prob[j]>prob[top])top=j;if(top===label)hits++;
    if(dy){dy.set(prob,i*V);dy[i*V+label]-=1;}
  }
  if(!n)throw Error('No supervised tokens');if(!dy)return {loss:loss/n,tokens:n,hits};
  for(let i=0;i<dy.length;i++)dy[i]/=n;
  const g=Object.fromEntries(Object.entries(p).map(([name,w])=>[name,new Float32Array(w.length)]));
  for(let i=0;i<t;i++)for(let j=0;j<V;j++)g.bias[j]+=dy[i*V+j];
  let dx=rmsBack(out.x,out.final.r,matBack(out.final.y,p.output,dy,g.output,t,d,V),t,d);
  for(let i=l-1;i>=0;i--){
    const b=out.blocks[i],pre='b'+i;
    const ff=matBack(b.relu,p[pre+'down'],dx,g[pre+'down'],t,f,d);
    for(let j=0;j<ff.length;j++)if(b.u[j]<=0)ff[j]=0;
    const dn2=matBack(b.n2.y,p[pre+'up'],ff,g[pre+'up'],t,d,f);
    const dy2=add(new Float32Array(dx),rmsBack(b.y,b.n2.r,dn2,t,d));
    const dat=matBack(b.att.out,p[pre+'o'],dy2,g[pre+'o'],t,d,d);
    const att=attentionBack(b.q,b.k,b.v,b.att.a,dat,t,d,h);
    const dn1=matBack(b.n1.y,p[pre+'q'],att.dq,g[pre+'q'],t,d,d);
    add(dn1,matBack(b.n1.y,p[pre+'k'],att.dk,g[pre+'k'],t,d,d));
    add(dn1,matBack(b.n1.y,p[pre+'v'],att.dv,g[pre+'v'],t,d,d));
    dx=add(dy2,rmsBack(b.x,b.n1.r,dn1,t,d));
  }
  for(let i=0;i<t;i++)for(let j=0;j<d;j++){const value=dx[i*d+j];g.embedding[ids[i]*d+j]+=value;g.position[i*d+j]+=value;}
  return {loss:loss/n,tokens:n,hits,g};
}
export function adam(model){
  const m={},v={};for(const [k,w] of Object.entries(model.p)){m[k]=new Float32Array(w.length);v[k]=new Float32Array(w.length);}
  let step=0;
  return (g,lr)=>{
    let ss=0;for(const w of Object.values(g))for(const value of w)ss+=value*value;
    if(!Number.isFinite(ss))throw Error('Non-finite gradient');
    const scale=Math.min(1,1/(Math.sqrt(ss)+1e-9));step++;
    const a=1-.9**step,b=1-.999**step;
    for(const [key,w] of Object.entries(model.p))for(let i=0;i<w.length;i++){
      const grad=g[key][i]*scale;m[key][i]=.9*m[key][i]+.1*grad;v[key][i]=.999*v[key][i]+.001*grad*grad;
      w[i]-=lr*(m[key][i]/a)/(Math.sqrt(v[key][i]/b)+1e-8);
    }
  };
}
// Fixed corpus-source label and family split are applied before sampling.
const suspicious=/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:ghp_|github_pat_|sk-[a-z0-9_-]{30,}|AKIA[A-Z0-9]{16})|\b(?:password|api[_ -]?key|access[_ -]?token|secret)\s*[:=]\s*["'][^"'\n]{12,}["'])/i;
const redact=s=>String(s||'').replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,'contact@example.test');
export function makeDataset({trainCap=8192,evalCap=1024,seed=9921}={}){
  const random=makeRng(seed),train=[],held=[];let seen=0,trainSeen=0,heldSeen=0,excluded=0;
  function observe(row){
    if(row?.[9]!=='Core'||typeof row[7]!=='string'||typeof row[6]!=='string'||suspicious.test(row[6])||suspicious.test(row[7])){excluded++;return;}
    const code=redact(row[7]).slice(0,2048),prompt=redact(String(row[5]||'')+' '+row[6]).slice(0,300);if(code.length<6)return;
    const lang=String(row[1]||'Code').slice(0,40),tokens=instructionTokens(lang,prompt,code);tokens.push(EOS);
    const sep=tokens.indexOf(SEP);if(sep<0||tokens.length-sep<5)return;
    const record={tokens:Uint16Array.from(tokens),sep,lang};
    seen++;const hold=familyHash(row[0])%10===0,list=hold?held:train,cap=hold?evalCap:trainCap;
    const count=hold?++heldSeen:++trainSeen;
    if(list.length<cap)list.push(record);else{const n=Math.floor(random()*count);if(n<cap)list[n]=record;}
  }
  return {observe,finish:()=>({train,held,seen,trainSeen,heldSeen,excluded})};
}
export function sampleWindow(record,context,random,forced=false){
  const n=record.tokens.length;
  // Mix windows near the instruction separator with windows within the code.
  const boundary=forced||random()<.35;
  const start=boundary?Math.max(0,record.sep-Math.floor(context*.35)):Math.max(0,Math.min(n-2,record.sep+Math.floor(random()*Math.max(1,n-record.sep-2))-Math.floor(context*.2)));
  const length=Math.min(context,n-start-1);
  const ids=record.tokens.slice(start,start+length),targets=record.tokens.slice(start+1,start+length+1),mask=new Uint8Array(length);
  for(let i=0;i<length;i++)if(start+i+1>record.sep)mask[i]=1;
  return {ids,targets,mask};
}
function evalWindows(dataset,context,seed=929){
  const rand=makeRng(seed),held=dataset.held;
  if(!held.length)return [];
  return Array.from({length:Math.min(128,held.length*2)},(_,i)=>sampleWindow(held[Math.floor(rand()*held.length)],context,rand,i%3===0));
}
export function evaluate(model,windows){
  let loss=0,tokens=0,hits=0;
  for(const w of windows){const v=lossAndGrad(model,w,false);loss+=v.loss*v.tokens;tokens+=v.tokens;hits+=v.hits;}
  return {loss:tokens?loss/tokens:null,accuracy:tokens?hits/tokens:null,tokens};
}
export async function trainNetwork(dataset,{arch=productionArch,steps=8192,window=64,lr=.0015,seed=827,deadlineMs=130000,pauseMs=8,checkpoint,progress=()=>{}}={}){
  if(!dataset.train.length||!dataset.held.length)throw Error('Need disjoint training and held-out records');
  const model=checkpoint?unpackModel(checkpoint):initModel(arch,seed),update=adam(model),rand=makeRng(seed+19);
  const context=Math.min(window,model.arch.context),evalSet=evalWindows(dataset,context),initial=evaluate(model,evalSet);
  let processed=0,trainedTokens=0,ema=initial.loss,valid=initial;
  const used=new Set(),byLanguage=new Map(),started=Date.now();
  const order=Array.from(dataset.train.keys());
  function shuffle(){for(let j=order.length-1;j>0;j--){const k=Math.floor(rand()*(j+1));[order[j],order[k]]=[order[k],order[j]];}}
  shuffle();
  while(processed<steps&&Date.now()-started<deadlineMs){
    if(processed&&processed%order.length===0)shuffle();
    const index=order[processed%order.length],record=dataset.train[index],w=sampleWindow(record,context,rand);
    const result=lossAndGrad(model,w);
    if(!Number.isFinite(result.loss))throw Error('Non-finite training loss');
    update(result.g,lr*(.2+.8*Math.min(1,(processed+1)/40)));
    processed++;trainedTokens+=result.tokens;used.add(index);byLanguage.set(record.lang,(byLanguage.get(record.lang)||0)+result.tokens);ema=ema*.97+result.loss*.03;
    if(processed%100===0){progress({steps:processed,tokens:trainedTokens,loss:ema,elapsedMs:Date.now()-started});}
    if(processed%8===0&&pauseMs>0)await new Promise(r=>setTimeout(r,pauseMs));
  }
  valid=evaluate(model,evalSet);
  const stats={seen:dataset.seen,trainEligible:dataset.trainSeen,heldOutEligible:dataset.heldSeen,trainSample:dataset.train.length,heldOutSample:dataset.held.length,excluded:dataset.excluded,steps:processed,trainedRows:used.size,trainedTokens,validationTokens:valid.tokens,initialLoss:initial.loss,validationLoss:valid.loss,byteAccuracy:valid.accuracy,perplexity:Math.exp(valid.loss),languages:Object.fromEntries(byLanguage),elapsedMs:Date.now()-started,resumed:!!checkpoint};
  if(!processed||!Number.isFinite(valid.loss)||valid.loss>=initial.loss)throw Error('Neural training did not improve held-out loss');
  const packed=packModel(model,stats);
  return packed;
}
