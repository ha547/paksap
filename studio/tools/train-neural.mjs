// Offline training utility: node studio/tools/train-neural.mjs authorized-core.jsonl output.json [steps] [resume.json]
// Rows use the CodeAtlas schema. Only baseline-screened Core rows enter training.
import {createReadStream,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {inspect} from '../client/guard.mjs';
import {makeDataset,trainNetwork} from './atlas-neural-train.mjs';
const [source,output,steps='8192',resume]=process.argv.slice(2);
if(!source||!output||!Number.isSafeInteger(+steps)||+steps<1||+steps>10000000)throw Error('Provide an authorized Core JSONL, output path, and positive step count.');
const dataset=makeDataset(),rules={enabled:true,phrases:[],categories:[],blockedLanguages:[]};
for await(const line of createInterface({input:createReadStream(source),crlfDelay:Infinity})){
  if(!line.trim())continue;
  const row=JSON.parse(line);
  if(row?.[9]==='Core'&&!inspect(row[6],row[1],rules)&&!inspect(row[7],row[1],rules,true))dataset.observe(row);
}
const model=await trainNetwork(dataset.finish(),{steps:+steps,deadlineMs:Infinity,pauseMs:0,checkpoint:resume?JSON.parse(readFileSync(resume,'utf8')):undefined,progress:s=>console.info(JSON.stringify(s))});
const temp=output+'.tmp-'+process.pid;
writeFileSync(temp,JSON.stringify(model),{mode:0o600,flag:'wx'});renameSync(temp,output);console.info(JSON.stringify(model.training));
