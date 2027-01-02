// Training only; the browser never connects to this worker or sends it prompts.
import {parentPort,workerData} from 'node:worker_threads';
import {trainNetwork} from './atlas-neural-train.mjs';
try {
  const model=await trainNetwork(workerData.dataset,{
    ...workerData.options,
    progress:stats=>parentPort.postMessage({type:'progress',stats})
  });
  parentPort.postMessage({type:'complete',model});
} catch {
  parentPort.postMessage({type:'failed'});
}
