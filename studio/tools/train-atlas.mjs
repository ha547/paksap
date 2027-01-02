// Portable, offline training tool. Supply an authorized CodeAtlas Core row JSONL.
import {createReadStream,writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {makeTrainer,validModel} from '../client/atlas-model.mjs';
import {makeSequenceTrainer,validSequence} from '../client/atlas-sequence.mjs';
import {fixedCheck} from '../client/guard.mjs';
const [input,output]=process.argv.slice(2);
if(!input||!output)throw Error('Usage: node studio/tools/train-atlas.mjs CORE.jsonl atlas-weights.json');
const trainer=makeTrainer(),sequence=makeSequenceTrainer();
let accepted=0,skipped=0;
for await(const line of createInterface({input:createReadStream(input),crlfDelay:Infinity})){
  if(!line.trim())continue;
  const v=JSON.parse(line);
  // Canonical normalized rows or explicit source-labelled objects.
  const row=Array.isArray(v)?v:[v.id,v.language,'','','',v.title,v.prompt,v.code,[],v.source];
  if(row[9]!=='Core'||typeof row[0]!=='string'||typeof row[1]!=='string'||typeof row[6]!=='string'||typeof row[7]!=='string'||fixedCheck(row[6])||fixedCheck(row[7],true)){skipped++;continue;}
  trainer.observe(row);sequence.observe(row);accepted++;
}
const model={...trainer.finish(),sequence:sequence.finish()};
if(!validModel(model)||!validSequence(model.sequence))throw Error('No eligible training records. Check the input schema and Core source label.');
writeFileSync(output,JSON.stringify(model),{flag:'wx'});
console.log(JSON.stringify({accepted,skipped,...model.training,sequence:model.sequence.training},null,2));
