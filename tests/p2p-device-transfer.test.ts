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
    static OPEN=1;readyState=1;onclose?:Handler;onerror?:Handler;onmessage?:Handler;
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

    const signaled=begin();
    pc!.ondatachannel?.({channel:pc!.channel});
    pc!.channel.receive(start);pc!.channel.receive(Uint8Array.of(1,2,3).buffer);pc!.channel.receive(end);
    ws!.onmessage?.({data:JSON.stringify({type:'transfer:closed'})});
    await new Promise(r=>setImmediate(r));
    assert.equal(pc!.channel.readyState,'closed','Completed archive must be settled when the broker closes');
    assert.deepEqual([...new Uint8Array(await (await signaled)!.arrayBuffer())],[1,2,3]);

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

test('cancelled or failed direct transfer setup never leaks a connection or sends a late chunk',async()=>{
  let peers=0,sockets=0,peerCloses=0,socketCloses=0;
  let failSocket=false,failChannel=false,throwClose=false;
  let peer:Peer;
  class Channel {
    label='paksap-device-backup';readyState='open';bufferedAmount=0;
    onopen?:()=>void;
    sent:(string|ArrayBuffer)[]=[];
    // Model a channel whose close state has not yet propagated.
    send(data:string|ArrayBuffer){this.sent.push(data);}
    close(){}
  }
  class Peer {
    channel=new Channel();
    constructor(){peers++;peer=this;}
    createDataChannel(){if(failChannel)throw Error('Could not open channel');return this.channel;}
    close(){peerCloses++;if(throwClose)throw Error('Peer already closed');}
  }
  class Socket {
    static OPEN=1;readyState=1;
    constructor(){sockets++;if(failSocket)throw Error('Could not initialize socket');}
    close(){socketCloses++;if(throwClose)throw Error('Socket already closed');}
    send(){}
  }
  const replacements={RTCPeerConnection:Peer,WebSocket:Socket,location:{protocol:'https:',host:'test.invalid'}};
  const originals=Object.fromEntries(Object.keys(replacements).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  for(const [key,value] of Object.entries(replacements))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  const begin=(signal:AbortSignal,file?:File)=>transferBackup({code:'b'.repeat(32),file,signal,progress:()=>{}});
  try{
    const cancelled=new AbortController();cancelled.abort();
    await assert.rejects(begin(cancelled.signal),/cancelled/);
    assert.equal(peers,0);assert.equal(sockets,0);
    failSocket=true;
    await assert.rejects(begin(new AbortController().signal),/socket|connection/i);
    assert.equal(peerCloses,1);assert.equal(socketCloses,0);
    failSocket=false;failChannel=true;
    await assert.rejects(begin(new AbortController().signal,new File(['abc'],'fixture.paksap')),/channel|connection/i);
    assert.equal(peerCloses,2);assert.equal(socketCloses,1);
    failChannel=false;
    const active=new AbortController();
    let finishRead!: (data:ArrayBuffer)=>void;
    const file={size:3,name:'fixture.paksap',slice:()=>({arrayBuffer:()=>new Promise<ArrayBuffer>(r=>{finishRead=r;})})} as unknown as File;
    const outgoing=begin(active.signal,file);
    peer!.channel.onopen?.();
    const rejection=assert.rejects(outgoing,/cancelled/);
    active.abort();await rejection;
    finishRead(Uint8Array.of(1,2,3).buffer);
    await new Promise(r=>setImmediate(r));
    assert.deepEqual(peer!.channel.sent,[JSON.stringify({kind:'start',size:3,name:'fixture.paksap'})]);
    assert.equal(peerCloses,3);assert.equal(socketCloses,2);
    throwClose=true;
    const closing=new AbortController(),pending=begin(closing.signal);
    const settled=assert.rejects(pending,/cancelled/);
    closing.abort();await settled;
    assert.equal(peerCloses,4);assert.equal(socketCloses,3);
  }finally{
    for(const [key,descriptor] of Object.entries(originals)){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);
    }
  }
});
