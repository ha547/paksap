// Direct call metadata competes with signaling sockets and other app services.
// Stop admitting *new* calls before the instance runs out of memory; existing
// peer-to-peer media and hangup/reconnection signals are never throttled here.
import {getHeapStatistics} from 'node:v8';
export type CallMemorySnapshot={heapUsed:number;heapLimit:number;rss:number;containerLimit:number;available:number};
export function hasCallMemory(m:CallMemorySnapshot):boolean{
  if(m.heapLimit>0&&m.heapUsed>=m.heapLimit*0.8)return false;
  if(m.containerLimit>0&&m.rss>=m.containerLimit*0.8)return false;
  if(m.available>=0&&m.available<32*1024*1024)return false;
  return true;
}
export function createCallAdmission():()=>boolean{
  return ()=>{
    const memory=process.memoryUsage();
    return hasCallMemory({heapUsed:memory.heapUsed,heapLimit:getHeapStatistics().heap_size_limit,rss:memory.rss,containerLimit:process.constrainedMemory?.()??0,available:process.availableMemory?.()??-1});
  };
}
