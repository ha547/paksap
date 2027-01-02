// Offline owner/developer command-line use. Does not execute generated code.
import {readFileSync} from 'node:fs';
import {compose} from '../client/composer.mjs';
import {validModel,learnedScore} from '../client/atlas-model.mjs';
import {validSequence,nextTokens,completionRequest} from '../client/atlas-sequence.mjs';
import {fixedCheck} from '../client/guard.mjs';
const [file,lang,...words]=process.argv.slice(2);
const prompt=words.join(' ');
if(!file||!lang||!prompt)throw Error('Usage: node studio/tools/run-atlas.mjs atlas-weights.json Python "filter even numbers then sum"');
const model=JSON.parse(readFileSync(file,'utf8'));
if(!validModel(model))throw Error('Invalid or incompatible model.');
if(fixedCheck(prompt))throw Error('Request restricted.');
const request=completionRequest(prompt,lang);
if(request){
  if(request.error)throw Error(request.error);
  if(!validSequence(model.sequence))throw Error('This model does not include a trained sequence table. Retrain with the Atlas 2 tool.');
  const predicted=nextTokens(model.sequence,request.lang,request.prefix);
  if(!predicted||fixedCheck(predicted.code,true))throw Error('No acceptable high-confidence continuation.');
  console.error('Learned draft continuation only; review and validate before running.');
  console.log(predicted.code);process.exit(0);
}
const result=compose(prompt,lang);
if(result?.error)throw Error(result.error);
if(!result?.code)throw Error('Unsupported composition. Use the hosted corpus search for a relevant example.');
if(fixedCheck(result.code,true))throw Error('Result restricted.');
console.error(result.summary+' Learned-model score: '+learnedScore(model,prompt,result.code).toFixed(4));
console.log(result.code);
