import test from 'node:test';
import assert from 'node:assert/strict';
import {differentShell} from '../src/services/appUpdates.ts';

const first='a'.repeat(24), next='b'.repeat(24);
test('only a different, verified shell ID can trigger an update',()=>{
  assert.equal(differentShell(first,first),null);
  assert.equal(differentShell(first,null),null);
  assert.equal(differentShell('dev',next),null);
  assert.equal(differentShell(first,next),next);
});

test('stale offers are ignored; verified updates wait for safety and respect opt-out',async()=>{
  const oldFlag='paksap-pending-web-update-v1';
  const values=new Map([[oldFlag,'1'],['local-history-fixture','unchanged']]);
  const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v)};
  const fakeController=(version:string)=>({postMessage:(message:{type:string},[port]:MessagePort[])=>{
    assert.equal(message.type,'paksap:shell-release');
    port.postMessage(version);port.close();
  }});
  const workers=Object.assign(new EventTarget(),{controller:fakeController(first)});
  let tick=()=>{}, now=100000, reloads=0, checks=0;
  const awake=()=>new Promise<void>(resolve=>setTimeout(resolve,10));
  const fakeWindow=Object.assign(new EventTarget(),{setInterval:(cb:()=>void)=>{tick=cb;return 1;},matchMedia:()=>({matches:true})});
  const doc=Object.assign(new EventTarget(),{visibilityState:'visible',activeElement:null,querySelector:()=>null,querySelectorAll:()=>[]});
  const nav={userAgent:'test browser',onLine:true,serviceWorker:workers};
  const replacements:Record<string,unknown>={window:fakeWindow,localStorage:storage,document:doc,navigator:nav,location:{reload:()=>{reloads++;}},HTMLTextAreaElement:class {},HTMLInputElement:class {},HTMLElement:class {}};
  const originals=Object.fromEntries(Object.keys(replacements).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  const originalNow=Date.now;
  for(const [k,value] of Object.entries(replacements))Object.defineProperty(globalThis,k,{value,configurable:true,writable:true});
  Date.now=()=>now;
  const moduleUrl=new URL('../src/services/appUpdates.ts',import.meta.url).href;
  const registration={update:async()=>{checks++;}} as unknown as ServiceWorkerRegistration;
  let stop=()=>{};
  try{
    const app=await import(moduleUrl+'?test');
    app.setAppUpdateGuard(()=>true);
    stop=app.installAutomaticWebUpdates(registration,first);
    await awake();
    now+=6000;tick();
    assert.equal(app.hasPendingWebUpdate(),false);
    assert.equal(reloads,0);
    const begin=app.holdAppUpdate();
    let probes=0;
    workers.controller={postMessage:(message,ports)=>{
      if(++probes===1){ports[0].postMessage(null);ports[0].close();return;}
      fakeController(next).postMessage(message,ports);
    }};
    workers.dispatchEvent(new Event('controllerchange'));
    await awake();
    assert.equal(app.hasPendingWebUpdate(),false);
    now+=4999;tick();await awake();assert.equal(probes,1);
    now+=1;tick();
    await awake();
    assert.equal(app.hasPendingWebUpdate(),true);
    assert.equal(probes,2);
    now+=360000;tick();
    assert.equal(probes,2);
    assert.equal(reloads,0);
    begin();await awake();
    app.setWebUpdatesEnabled(false);
    now+=6000;tick();
    assert.equal(reloads,0);
    const before=checks;
    assert.equal(await app.checkForWebUpdate(),true);
    assert.equal(checks,before+1);
    app.setWebUpdatesEnabled(true);
    nav.onLine=false;
    now+=6000;tick();
    assert.equal(reloads,0);
    nav.onLine=true;
    now+=1000;tick();
    assert.equal(reloads,0);
    now+=5000;tick();tick();
    assert.equal(reloads,1);
    stop();
    stop=app.installAutomaticWebUpdates(registration,next);
    await awake();
    now+=6000;tick();
    assert.equal(app.hasPendingWebUpdate(),false);
    assert.equal(reloads,1);
    assert.equal(values.get('local-history-fixture'),'unchanged');
  }finally{
    stop();Date.now=originalNow;
    for(const [k,descriptor] of Object.entries(originals)){
      if(descriptor)Object.defineProperty(globalThis,k,descriptor);
      else Reflect.deleteProperty(globalThis,k);
    }
  }
});
