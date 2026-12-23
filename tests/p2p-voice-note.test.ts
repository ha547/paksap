import test from 'node:test';
import assert from 'node:assert/strict';
import {createEncryptedFileManifest} from '../src/services/paksapFileTransfer';
import {getDeterministicConvId} from '../src/services/paksapPrivacy';
import {INLINE_VOICE_BYTES,prepareVoice,readVoice,voiceGesture,voicePeaks,voiceTime} from '../src/services/voiceNote';

test('legacy recordings still play, invalid audio cannot supply a URL',()=>{
  const read=(v:unknown)=>readVoice('PAKSAP_VOICE_V1:'+JSON.stringify(v),'alice','bob');
  assert.deepEqual(read({mimeType:'audio/webm;codecs=opus',data:'QUJD'}),{
    src:'data:audio/webm;codecs=opus;base64,QUJD',waveform:[],durationMs:0,
  });
  assert.equal(read({mimeType:'text/html',data:'QUJD'}),null);
  assert.equal(read({mimeType:'audio/mp4',data:'https://example.com/'}),null);
  assert.equal(read({mimeType:'audio/webm',data:'QUJD',durationMs:50,waveform:[-500]})?.durationMs,0);
});

test('a multi-hour note switches transport without truncation and binds to its original chat',async()=>{
  const durationMs=7_205_000, waveform=[30,20,100,40];
  const blob=new Blob([new Uint8Array(INLINE_VOICE_BYTES+1)],{type:'audio/webm;codecs=opus'});
  const ready=await prepareVoice({blob,durationMs,waveform});
  assert.ok(ready.file);
  assert.equal(ready.file.size,blob.size);
  assert.equal(ready.payload,undefined);
  const manifest=await createEncryptedFileManifest({file:ready.file,senderUid:'alice',recipientUid:'bob',conversationId:getDeterministicConvId('alice','bob')});
  assert.ok(manifest.chunkCount>1);
  const descriptor='PAKSAP_FILE_V1:'+JSON.stringify({...manifest,voiceNote:ready.voiceNote});
  const clip=readVoice(descriptor,'alice','bob');
  assert.deepEqual(clip?.waveform,waveform);
  assert.equal(clip?.durationMs,durationMs);
  assert.equal(clip?.file?.fileId,manifest.fileId);
  assert.equal(readVoice(descriptor,'alice','eve'),null);
  assert.equal(readVoice(descriptor,'bob','alice'),null);
  assert.equal(readVoice('PAKSAP_FILE_V1:'+JSON.stringify(manifest),'alice','bob'),null);
  assert.equal(voiceTime(durationMs/1000),'120:05');
  await assert.rejects(prepareVoice({blob:new Blob([]),durationMs,waveform}));
});

test('live and final waveforms keep bounded peaks for long recordings',()=>{
  const peaks=voicePeaks();
  for(let n=0;n<150000;n++)peaks.push(n===777?100:10);
  assert.equal(peaks.live().length,44);
  const levels=peaks.finish();
  assert.equal(levels.length,44);
  assert.equal(Math.max(...levels),100);
  assert.ok(levels.every(n=>n>0&&n<=100));
});

test('voice gestures distinguish horizontal cancel and vertical lock from a steady hold',()=>{
  assert.equal(voiceGesture(-20,-15),'hold');
  assert.equal(voiceGesture(-64,-1),'cancel');
  assert.equal(voiceGesture(-70,-95),'lock');
  assert.equal(voiceGesture(-95,-70),'cancel');
});
