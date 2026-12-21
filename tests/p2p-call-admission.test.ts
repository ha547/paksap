import test from 'node:test';
import assert from 'node:assert/strict';
import {hasCallMemory} from '../src/server/callAdmission.ts';
const MB=1024*1024;
test('call admission uses available memory rather than a fixed number of sessions',()=>{
 const healthy={heapUsed:50*MB,heapLimit:100*MB,rss:100*MB,containerLimit:200*MB,available:100*MB};
 assert(hasCallMemory(healthy));
 assert(!hasCallMemory({...healthy,heapUsed:80*MB}));
 assert(!hasCallMemory({...healthy,rss:160*MB}));
 assert(!hasCallMemory({...healthy,available:20*MB}));
 assert(hasCallMemory({...healthy,containerLimit:0,available:-1}));
});
