import test from 'node:test';
import assert from 'node:assert/strict';
import {EMPTY_CALL_STATS,summarizeCallStats,formatCallRate} from '../src/services/callQuality.ts';

const r=(id:string,type:string,timestamp:number,fields:Record<string,unknown>)=>({id,type,timestamp,...fields});
function sample(time:number,increment:number,capacity=3_000_000,rtt=.07,lost=0){
  return [
    r('old','candidate-pair',time,{state:'succeeded',currentRoundTripTime:9,nominated:false}),
    r('transport','transport',time,{selectedCandidatePairId:'selected'}),
    r('selected','candidate-pair',time,{state:'succeeded',nominated:true,currentRoundTripTime:rtt,availableOutgoingBitrate:capacity}),
    r('audio-out','outbound-rtp',time,{kind:'audio',bytesSent:1000+increment*8000}),
    r('video-out','outbound-rtp',time,{kind:'video',bytesSent:50000+increment*200000,frameWidth:1920,frameHeight:1080}),
    r('audio-in','inbound-rtp',time,{kind:'audio',bytesReceived:1000+increment*6000,packetsReceived:increment*100,packetsLost:lost}),
    r('video-in','inbound-rtp',time,{kind:'video',bytesReceived:50000+increment*180000,packetsReceived:increment*200,packetsLost:0,frameWidth:720,frameHeight:1280}),
  ];
}
test('call stats sum independent audio and video streams, use selected pair and show actual received resolution',()=>{
  const initial=summarizeCallStats(sample(1000,0),new Map(),'connected',true);
  assert.equal(initial.stats.bitrateKbps,null);
  const next=summarizeCallStats(sample(2000,1),initial.history,'connected',true).stats;
  assert.equal(next.bitrateKbps,1664);assert.equal(next.receiveKbps,1488);
  assert.equal(next.rttMs,70);assert.equal(next.availableKbps,3000);
  assert.equal(next.resolution,'1920×1080');assert.equal(next.remoteResolution,'720×1280');
  assert.equal(next.lossPercent,0);assert.equal(next.quality,'good');
});
test('weak link turns red on low available upload, excessive latency, packet loss and disconnect',()=>{
  const previous=summarizeCallStats(sample(1000,0),new Map(),'connected',true).history;
  assert.equal(summarizeCallStats(sample(2000,1,400000),previous,'connected',true).stats.quality,'weak');
  assert.equal(summarizeCallStats(sample(2000,1,3000000,.6),previous,'connected',true).stats.quality,'weak');
  assert.equal(summarizeCallStats(sample(2000,1,3000000,.07,80),previous,'connected',true).stats.quality,'weak');
  assert.equal(summarizeCallStats([],new Map(),'disconnected',true).stats.quality,'weak');
  assert.deepEqual(summarizeCallStats([],new Map(),'connected',true).stats,EMPTY_CALL_STATS);
  assert.equal(summarizeCallStats(sample(2000,1,200000),previous,'connected',false).stats.quality,'good');
});
test('new/restarted RTP counters wait for a valid delta instead of producing bogus speed',()=>{
  const previous=summarizeCallStats(sample(2000,5),new Map(),'connected',true).history;
  const next=summarizeCallStats(sample(3000,0),previous,'connected',true).stats;
  assert.equal(next.bitrateKbps,null);assert.equal(next.receiveKbps,null);
  assert.equal(formatCallRate(1234),'1.2 Mbps');assert.equal(formatCallRate(25),'25 kbps');assert.equal(formatCallRate(null),'—');
});
