// OPLEAI Atlas Neural: original byte-token, decoder-only causal Transformer.
// No pretrained parameters, AI libraries, native extensions or remote inference.
export const NEURAL_FORMAT='atlas-neural-1';
export const BYTE_VOCAB=259;
export const BOS=256, SEP=257, EOS=258;
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true});
export const productionArch=Object.freeze({width:48,heads:4,context:96,layers:2,hidden:96});
export function validArch(a){
  return !!a&&[a.width,a.heads,a.context,a.layers,a.hidden].every(Number.isInteger)&&a.width>=8&&a.width<=128&&a.heads>=1&&a.heads<=8&&a.width%a.heads===0&&a.context>=8&&a.context<=256&&a.layers>=1&&a.layers<=4&&a.hidden>=a.width&&a.hidden<=512;
}
export function paramSpecs(a){
  if(!validArch(a))throw Error('Unsupported neural model architecture');
  const {width:d,hidden:f,context:t,layers:l}=a,v=BYTE_VOCAB;
  const specs={embedding:[v,d],position:[t,d]};
  for(let i=0;i<l;i++){
    for(const n of ['q','k','v','o'])specs['b'+i+n]=[d,d];
    specs['b'+i+'up']=[d,f];specs['b'+i+'down']=[f,d];
  }
  specs.output=[d,v];specs.bias=[v];return specs;
}
export const parameterCount=a=>Object.values(paramSpecs(a)).reduce((s,shape)=>s+shape.reduce((n,v)=>n*v,1),0);
export function makeRng(seed=1729){let x=seed>>>0;return()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return (x+0.5)/4294967296;};}
export function initModel(arch=productionArch,seed=1729){
  const a={...arch},random=makeRng(seed),p={};
  for(const [name,shape] of Object.entries(paramSpecs(a))){
    const size=shape.reduce((n,v)=>n*v,1),w=new Float32Array(size);
    const scale=(name==='embedding'||name==='position') ? .035 :Math.sqrt(2/(shape[0]+(shape[1]||shape[0])))*.55;
    if(name!=='bias')for(let i=0;i<size;i++){let x=0;for(let j=0;j<6;j++)x+=random();w[i]=(x-3)*scale*Math.sqrt(2);}
    p[name]=w;
  }
  return {arch:a,p};
}
export function mat(x,w,t,ni,no){
  const y=new Float32Array(t*no);
  for(let i=0;i<t;i++){const xi=i*ni,yi=i*no;for(let k=0;k<ni;k++){
    const value=x[xi+k],wi=k*no;
    for(let j=0;j<no;j++)y[yi+j]+=value*w[wi+j];
  }}
  return y;
}
export function rms(x,t,d){
  const y=new Float32Array(x.length),r=new Float32Array(t);
  for(let i=0;i<t;i++){const o=i*d;let ss=0;for(let j=0;j<d;j++)ss+=x[o+j]*x[o+j];const s=1/Math.sqrt(ss/d+1e-5);r[i]=s;for(let j=0;j<d;j++)y[o+j]=x[o+j]*s;}
  return {y,r};
}
function plus(x,y){const z=new Float32Array(x.length);for(let i=0;i<z.length;i++)z[i]=x[i]+y[i];return z;}
export function causalAttention(q,k,v,t,d,h){
  const hd=d/h,scale=1/Math.sqrt(hd),a=new Float32Array(h*t*t),out=new Float32Array(t*d);
  for(let head=0;head<h;head++){
    const vo=head*hd,base=head*t*t;
    for(let i=0;i<t;i++){
      const o=base+i*t,qi=i*d+vo;let max=-Infinity;
      for(let j=0;j<=i;j++){const kj=j*d+vo;let s=0;for(let u=0;u<hd;u++)s+=q[qi+u]*k[kj+u];s*=scale;a[o+j]=s;if(s>max)max=s;}
      let sum=0;for(let j=0;j<=i;j++){const e=Math.exp(a[o+j]-max);a[o+j]=e;sum+=e;}
      for(let j=0;j<=i;j++){const p=a[o+j]/sum;a[o+j]=p;const vj=j*d+vo;for(let u=0;u<hd;u++)out[qi+u]+=p*v[vj+u];}
    }
  }
  return {out,a};
}
export function forward(model,ids,retain=true){
  const {arch:{width:d,hidden:f,heads:h,context:c,layers:l},p}=model,t=ids.length;
  if(!t||t>c||ids.some(x=>!Number.isInteger(x)||x<0||x>=BYTE_VOCAB))throw Error('Invalid token window');
  let x=new Float32Array(t*d);
  for(let i=0;i<t;i++){const off=ids[i]*d;for(let j=0;j<d;j++)x[i*d+j]=p.embedding[off+j]+p.position[i*d+j];}
  const blocks=[];
  for(let i=0;i<l;i++){
    const prefix='b'+i,n1=rms(x,t,d),q=mat(n1.y,p[prefix+'q'],t,d,d),k=mat(n1.y,p[prefix+'k'],t,d,d),v=mat(n1.y,p[prefix+'v'],t,d,d);
    const att=causalAttention(q,k,v,t,d,h),y=plus(x,mat(att.out,p[prefix+'o'],t,d,d)),n2=rms(y,t,d),u=mat(n2.y,p[prefix+'up'],t,d,f);
    const relu=new Float32Array(u.length);for(let j=0;j<u.length;j++)relu[j]=Math.max(0,u[j]);
    const z=plus(y,mat(relu,p[prefix+'down'],t,f,d));
    if(retain)blocks.push({x,n1,q,k,v,att,y,n2,u,relu});
    x=z;
  }
  const final=rms(x,t,d);
  if(!retain){const logits=mat(final.y.subarray((t-1)*d),p.output,1,d,BYTE_VOCAB);for(let i=0;i<BYTE_VOCAB;i++)logits[i]+=p.bias[i];return {logits};}
  const logits=mat(final.y,p.output,t,d,BYTE_VOCAB);
  for(let i=0;i<logits.length;i++)logits[i]+=p.bias[i%BYTE_VOCAB];
  return {logits,blocks,x,final};
}
export function softmax(logits){
  const p=new Float32Array(logits.length);let max=-Infinity;for(const x of logits)if(x>max)max=x;let sum=0;
  for(let i=0;i<p.length;i++){p[i]=Math.exp(logits[i]-max);sum+=p[i];}
  if(!Number.isFinite(sum)||!sum)throw Error('Invalid probabilities');for(let i=0;i<p.length;i++)p[i]/=sum;return p;
}
function b64(bytes){let out='';for(let i=0;i<bytes.length;i+=16384)out+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(out);}
function unb64(text){return Uint8Array.from(atob(text),c=>c.charCodeAt(0));}
export function packModel(model,training){
  const weights={};
  for(const [name,w] of Object.entries(model.p)){
    let max=0;for(const x of w){if(!Number.isFinite(x))throw Error('Non-finite neural weight');max=Math.max(max,Math.abs(x));}
    const scale=Math.max(1e-9,max/32767),bytes=new Uint8Array(w.length*2),view=new DataView(bytes.buffer);
    for(let i=0;i<w.length;i++)view.setInt16(i*2,Math.round(w[i]/scale),true);
    weights[name]={scale,bytes:b64(bytes)};
  }
  return {format:NEURAL_FORMAT,arch:model.arch,parameters:parameterCount(model.arch),weights,training};
}
export function validPacked(packed){
  if(!packed||packed.format!==NEURAL_FORMAT||!validArch(packed.arch)||packed.parameters!==parameterCount(packed.arch)||!packed.weights||!packed.training)return false;
  try{
    const specs=paramSpecs(packed.arch);
    if(Object.keys(packed.weights).length!==Object.keys(specs).length)return false;
    for(const [name,dims] of Object.entries(specs)){
      const n=dims.reduce((a,b)=>a*b,1),w=packed.weights[name];
      if(!w||typeof w.bytes!=='string'||w.bytes.length!==4*Math.ceil(n*2/3)||!Number.isFinite(w.scale)||w.scale<=0||w.scale>1||unb64(w.bytes).length!==n*2)return false;
    }
    return true;
  }catch{return false;}
}
export function unpackModel(packed){
  if(!validPacked(packed))throw Error('Invalid neural checkpoint');
  const p={};
  for(const [name,w] of Object.entries(packed.weights)){
    const bytes=unb64(w.bytes),view=new DataView(bytes.buffer),values=new Float32Array(bytes.length/2);
    for(let i=0;i<values.length;i++)values[i]=view.getInt16(i*2,true)*w.scale;p[name]=values;
  }
  return {arch:packed.arch,p};
}
export function instructionTokens(lang,prompt,prefix=''){
  return [BOS,...encoder.encode(String(lang)+'\n'+String(prompt).slice(0,300)),SEP,...encoder.encode(String(prefix))];
}
export function nextByte(model,tokens){
  return softmax(forward(model,tokens.slice(-model.arch.context),false).logits);
}
const closing={')':'(',']':'[','}':'{'};
function simpleShape(text){
  // Lightweight punctuation guard; deliberately not a substitute for a compiler.
  const stack=[];let quote='',escape=false;
  for(const c of text){
    if(quote){if(escape)escape=false;else if(c==='\\')escape=true;else if(c===quote)quote='';continue;}
    if(c==='"'||c==="'"||c===String.fromCharCode(96)){quote=c;continue;}
    if('([{'.includes(c))stack.push(c);
    else if(Object.hasOwn(closing,c)){if(stack.at(-1)!==closing[c])return null;stack.pop();}
  }
  return {stack,quote};
}
export function validDraftShape(prefix,suffix){
  if(typeof prefix!=='string'||typeof suffix!=='string'||!suffix.trim())return false;
  // Unclosed groups, quoted strings, or collapsed repetitive operator loops must not
  // reach the user as code drafts. This remains a structural check, not compilation.
  if(/(.)\1{8}/.test(suffix)||/([=+*\/|&;:])(?:\s*\1){3,}/.test(suffix)||/\b([A-Za-z_][A-Za-z0-9_]*)\b(?:\s+\1\b){3,}/.test(suffix))return false;
  const shape=simpleShape(prefix+suffix);
  return !!shape&&!shape.stack.length&&!shape.quote;
}
export function neuralDraft(model,lang,prompt,prefix='',maxBytes=128){
  const original=String(prefix||''),context=instructionTokens(lang,prompt,original);
  const before=simpleShape(original);if(!before)return null;
  const output=[],confidences=[];const limit=Math.max(1,Math.min(192,maxBytes));
  for(let step=0;step<limit;step++){
    const probs=nextByte(model,context),order=Array.from(probs.keys()).sort((a,b)=>probs[b]-probs[a]);
    // Greedy decoding, bounded to printable bytes and end-of-sequence.
    const id=order[0],confidence=probs[id];
    if(id===EOS||id===BOS||id===SEP||confidence<.10||id<9||(id>13&&id<32)||id===127)break;
    output.push(id);confidences.push(confidence);context.push(id);
    if(original.length&&id===10)break;
    if(original.length&&[41,93,125].includes(id)){
      try{const s=simpleShape(original+decoder.decode(Uint8Array.from(output)));if(!s)break;if(s.stack.length<before.stack.length)break;}catch{}
    }
    if(output.length>=12&&output.slice(-12).every(b=>b===output.at(-1)))break;
  }
  let suffix;try{suffix=decoder.decode(Uint8Array.from(output));}catch{return null;}
  if(!validDraftShape(original,suffix))return null;
  const code=original+suffix,after=simpleShape(code);
  if(!original&&(!/\b(?:def|class|function|return|const|let|var|if|for|while|fn|func|public|select|SELECT|print|import|include)\b/.test(code)||code.trim().length<16||after.stack.length||after.quote))return null;
  return {code,suffix,bytes:output.length,meanConfidence:confidences.reduce((a,b)=>a+b,0)/confidences.length};
}
