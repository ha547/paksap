// This gate does NOT contain a classifier. Only a reviewed, device-local
// classifier can supply explicit allow/deny decisions. Never default to allow.
/** @param {{image?: (sample: unknown)=>boolean|Promise<boolean>, speech?: (sample: unknown)=>boolean|Promise<boolean>, onBlock?: ()=>void, timeoutMs?: number}} [options] */
export function createMediaGate({image,speech,onBlock=()=>{},timeoutMs=1200}={}){
  let generation=0,clean=0,ready=false,busy=false;
  const reset=()=>{generation++;clean=0;ready=false;onBlock();};
  return {
    available:typeof image==='function'&&typeof speech==='function',
    reset,
    async approve({visual,audio}={}){
      if(busy){reset();return false;}
      if(typeof image!=='function'||typeof speech!=='function'||visual==null||audio==null){reset();return false;}
      busy=true;const run=++generation;let timer;
      try{
        const decision=await Promise.race([Promise.all([image(visual),speech(audio)]),new Promise(resolve=>{timer=setTimeout(()=>resolve([false,false]),timeoutMs);})]);
        if(run!==generation)return false;
        if(decision[0]!==true||decision[1]!==true){reset();return false;}
        ready=++clean>=2;
        if(!ready)onBlock();
        return ready;
      }catch{if(run===generation)reset();return false;}
      finally{clearTimeout(timer);busy=false;}
    },
    get ready(){return ready;},
  };
}
