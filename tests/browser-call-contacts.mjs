import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CallContactPicker} from '../src/components/CallContactPicker.tsx';
import {GroupCallsPanel} from '../src/components/GroupCallsPanel.tsx';
import {requestAppBack} from '../src/services/appNavigation.ts';

export async function testCallContacts(){
  const host=document.body.appendChild(document.createElement('div'));
  const root=createRoot(host);
  const wait=async(fn,what)=>{
    const end=Date.now()+5000;
    do{
      const found=fn();if(found)return found;
      await new Promise(resolve=>setTimeout(resolve,25));
    }while(Date.now()<end);
    throw Error(what);
  };
  const picker=()=>document.querySelector('dialog.ps-call-picker[open]');
  const rows=()=>[...picker().querySelectorAll('label')];
  const submit=()=>picker().querySelector('.ps-picker-send');
  const contacts=[
    {uid:'bob',name:'Bob',code:'PK-000123'},
    {uid:'carol',name:'Carol',code:'PK-000234'},
    {uid:'dan',name:'Dan',code:'PK-000345'},
  ];
  let chosen=[],closed=false;
  const render=contacts=>root.render(React.createElement(CallContactPicker,{
    contacts,exclude:['alice','bob'],transition:true,onClose:()=>{closed=true;},onInvite:ids=>{chosen=ids;},
  }));
  try{
    render(contacts);
    await wait(picker,'Direct picker missing');
    if(rows().length!==2||rows().some(row=>row.textContent.includes('Bob'))||!submit().disabled)throw Error('Current caller selectable');
    const query=value=>{
      const input=picker().querySelector('input[aria-label="Search contacts"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    };
    rows()[0].click();
    await wait(()=>!submit().disabled,'Selection missing');
    query('unknown');
    await wait(()=>rows().length===0,'Unknown names must never create an invite');
    query('PK000345');
    await wait(()=>rows().length===1&&rows()[0].textContent.includes('Dan'),'Cannot find saved code');
    rows()[0].click();
    await wait(()=>picker().querySelectorAll('.ps-picker-chips button').length===2,'Selection lost on search');
    render(contacts.filter(c=>c.uid!=='carol'));
    await wait(()=>picker().querySelectorAll('.ps-picker-chips button').length===1,'Removed contact remained selected');
    submit().click();
    if(chosen.join(',')!=='dan')throw Error('Direct call can include a stale contact');
    picker().querySelector('.ps-picker-chips button').click();
    await wait(()=>submit().disabled,'Remove chip must disable empty submit');
    if(!requestAppBack()||!closed)throw Error('Back did not dismiss the picker');

    // Exercise the actual group join subscription, including a contacts change
    // between pressing Call and receiving the server acknowledgment.
    let listener;
    const packets=[];
    const props={
      owner:'alice',ownerName:'Alice',contacts,initialTargets:['bob','dan','unknown'],
      acceptedGroup:{id:'grp_'+'e'.repeat(32),roomId:'grp_'+'e'.repeat(32),name:'Group call'},
      onClose:()=>{},signTicket:async()=>'',queueUpdate:async()=>({ok:false}),
      send:p=>{packets.push(p);return true;},iceServers:()=>[],
      subscribe:cb=>{listener=cb;return()=>{listener=undefined;}},
    };
    root.render(React.createElement(GroupCallsPanel,props));
    await wait(()=>packets.some(m=>m.type==='group:join'),'Group join missing');
    const refreshed={...props,contacts:contacts.slice(0,2)};
    flushSync(()=>root.render(React.createElement(GroupCallsPanel,refreshed)));
    listener({type:'group:joined',roomId:props.acceptedGroup.roomId,peers:[]});
    const ring=await wait(()=>packets.find(m=>m.type==='group:ring'),'Initial ring missing');
    if(ring.targets.join(',')!=='bob')throw Error('Group join rang a removed or unknown contact');
    const add=await wait(()=>host.querySelector('button[aria-label="Add participants"]'),'Missing Add control');
    if(host.textContent.includes('Copy invite link'))throw Error('Temporary call exposed a link');
    add.click();
    await wait(picker,'Group contact picker missing');
    if(rows().length!==2)throw Error('Wrong number of saved contacts');
    rows()[1].click();
    await wait(()=>!submit().disabled,'Cannot invite a saved contact');
    submit().click();
    await wait(()=>!picker(),'Group picker did not close');
    if(packets.at(-1).targets?.join(',')!=='carol')throw Error('Incorrect group ring targets');
    add.click();
    await wait(picker,'Cannot reopen contact picker');
    requestAppBack();
    await wait(()=>!picker(),'Back did not close the group picker');
    if(packets.some(m=>m.type==='group:leave'))throw Error('Back ended the group call');
    return 'Saved contacts, direct picker, group invite, removal during join and Back navigation: PASS';
  }finally{root.unmount();host.remove();}
}
