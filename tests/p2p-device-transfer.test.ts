import test from 'node:test';
import assert from 'node:assert/strict';
import {DeviceTransferRooms} from '../src/server/deviceTransferRooms';
import {youtubeVideoId,youtubeSeconds} from '../src/services/youtubeReels';
import {transferBackup} from '../src/services/deviceTransfer';
import type {WebSocket} from 'ws';
test('device transfer rendezvous admits one pair, forwards only bounded signaling, and forgets rooms',()=>{
  const seen=new Map<WebSocket,any[]>(),receiver={} as WebSocket,sender={} as WebSocket,outsider={} as WebSocket;
  let now=0;const r=new DeviceTransferRooms((ws,payload)=>{const l=seen.get(ws)||[];l.push(payload);seen.set(ws,l);},()=>now);
  const code='a'.repeat(32),join=(role:string)=>({type:'transfer:join',code,role});
  r.handle(sender,join('sender'));assert.equal(seen.get(sender)?.at(-1).type,'transfer:error');
  r.handle(receiver,join('receiver'));r.handle(sender,join('sender'));assert.equal(seen.get(receiver)?.at(-1).type,'transfer:ready');
  r.handle(outsider,join('sender'));assert.equal(seen.get(outsider)?.at(-1).type,'transfer:error');
  r.handle(sender,{type:'transfer:sdp',sdp:{type:'offer',sdp:'offer',backup:'secret'}});assert.deepEqual(seen.get(receiver)?.at(-1),{type:'transfer:sdp',sdp:{type:'offer',sdp:'offer'}});
  const len=seen.get(receiver)?.length;r.handle(sender,{type:'transfer:file',data:'private bytes'});r.handle(outsider,{type:'transfer:sdp',sdp:{type:'offer',sdp:'bad'}});assert.equal(seen.get(receiver)?.length,len);
  r.leave(sender);assert.equal(seen.get(receiver)?.at(-1).type,'transfer:closed');r.handle(sender,join('sender'));assert.equal(seen.get(sender)?.at(-1).type,'transfer:error');
  r.handle(receiver,join('receiver'));now=600001;r.handle(sender,join('sender'));assert.equal(seen.get(sender)?.at(-1).type,'transfer:error');
});
test('YouTube only accepts valid official video addresses and parses duration',()=>{
  assert.equal(youtubeVideoId('https://www.youtube.com/shorts/AbCdEfGhI12'),'AbCdEfGhI12');
  assert.equal(youtubeVideoId('https://youtu.be/AbCdEfGhI12?si=x'),'AbCdEfGhI12');
  assert.equal(youtubeVideoId('https://www.youtube.com.evil.test/shorts/AbCdEfGhI12'),undefined);
  assert.equal(youtubeVideoId('javascript:alert(1)'),undefined);
  assert.equal(youtubeSeconds('PT1M'),60);assert.equal(youtubeSeconds('PT1M1S'),61);assert.equal(youtubeSeconds('P1D'),Infinity);
});

test('direct backup transfer completes only after the end frame and preserves a completed archive if signaling drops',async()=>{
  type Handler=(event?:any)=>void;
  class Channel {
    label='paksap-device-backup';readyState='open';bufferedAmount=0;
    onopen?:Handler;onmessage?:Handler;onclose?:Handler;onerror?:Handler;
    sent:(string|ArrayBuffer)[]=[];
    send(data:string|ArrayBuffer){this.sent.push(data);}
    close(){this.readyState='closed';}
    receive(data:string|ArrayBuffer){this.onmessage?.({data});}
  }
  let pc:Peer,ws:Socket;
  class Peer {
    channel=new Channel();ondatachannel?:Handler;
    constructor(){pc=this;}
    createDataChannel(){return this.channel;}
    close(){this.channel.close();}
  }
  class Socket {
    static OPEN=1;readyState=1;onclose?:Handler;onerror?:Handler;
    constructor(){ws=this;}
    close(){this.readyState=3;}
    send(){}
  }
  const replacements={RTCPeerConnection:Peer,WebSocket:Socket,location:{protocol:'https:',host:'test.invalid'}};
  const originals=Object.fromEntries(Object.keys(replacements).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  for(const [key,value] of Object.entries(replacements))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  const begin=(file?:File)=>transferBackup({code:'a'.repeat(32),file,signal:new AbortController().signal,progress:()=>{}});
  const start=JSON.stringify({kind:'start',size:3,name:'fixture.paksap'}),end=JSON.stringify({kind:'end'}),ack=JSON.stringify({kind:'received'});
  try{
    const incoming=begin();
    pc!.ondatachannel?.({channel:pc!.channel});
    pc!.channel.receive(start);pc!.channel.receive(Uint8Array.of(1,2,3).buffer);pc!.channel.receive(end);
    assert.deepEqual(pc!.channel.sent,[ack]);
    ws!.onerror?.();
    const received=await incoming;
    assert.equal(received?.name,'fixture.paksap');
    assert.deepEqual([...new Uint8Array(await received!.arrayBuffer())],[1,2,3]);

    const incomplete=assert.rejects(begin(),/disconnected/);
    pc!.ondatachannel?.({channel:pc!.channel});
    pc!.channel.receive(start);pc!.channel.receive(Uint8Array.of(1,2,3).buffer);pc!.channel.onclose?.();
    await incomplete;

    const empty=assert.rejects(begin(),/Invalid backup chunk/);
    pc!.ondatachannel?.({channel:pc!.channel});
    pc!.channel.receive(start);pc!.channel.receive(new ArrayBuffer(0));await empty;

    const early=assert.rejects(begin(new File([Uint8Array.of(1,2,3)],'fixture.paksap')),/Unexpected transfer acknowledgement/);
    pc!.channel.receive(ack);await early;

    const outgoing=begin(new File([Uint8Array.of(1,2,3)],'fixture.paksap'));
    pc!.channel.onopen?.();
    for(let i=0;i<20&&!pc!.channel.sent.includes(end);i++)await new Promise<void>(resolve=>setImmediate(resolve));
    assert.equal(pc!.channel.sent.at(-1),end);
    pc!.channel.receive(ack);assert.equal(await outgoing,undefined);
  }finally{
    for(const [key,descriptor] of Object.entries(originals)){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);
    }
  }
});
