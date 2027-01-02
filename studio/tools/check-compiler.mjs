import {compose} from '../client/composer.mjs';
import {fixedCheck} from '../client/guard.mjs';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {spawnSync} from 'node:child_process';import assert from 'node:assert/strict';
const dir=mkdtempSync(join(tmpdir(),'opleai-compiler-'));
function run(cmd,args,input){const r=spawnSync(cmd,args,{input,encoding:'utf8',timeout:30000,cwd:dir});if(r.error||r.status!==0)throw Error(cmd+' '+args.join(' ')+'\n'+(r.error||r.stderr));return r.stdout.trim();}
const data=[-4,-2,0,1,2,3,4,4,5,3.5];
// Maintainer integration test: requires Python, Node 22+, GCC/G++, Perl and jq in PATH.
const cases=[
 ['Filter even numbers then multiply by 3 then add 1 then remove duplicates then sort descending then sum',9],
 ['Filter positive numbers then sort descending then count',7],
 ['Filter odd numbers then multiply by 2 then sort ascending then maximum',10],
 ['Filter even numbers then square each number then remove duplicates then median',4],
 ['Filter even numbers then sort ascending then reverse then minimum',-4],
 ['Filter positive numbers then average',22.5/7],
 ['Filter even numbers then sum then multiply by 2',8],
 ['Filter even numbers then remove duplicates then sort ascending',[-4,-2,0,2,4]],
 ['Filter even numbers then remove duplicates then sort ascending then csv','-4,-2,0,2,4'],
];
let checked=0;
function expected(prompt){let v=data.slice();if(prompt.includes('even'))v=v.filter(x=>x%2===0);if(prompt.includes('odd'))v=v.filter(x=>x%2!==0);if(prompt.includes('positive'))v=v.filter(x=>x>0);if(prompt.includes('multiply by 3'))v=v.map(x=>x*3);if(prompt.includes('add 1'))v=v.map(x=>x+1);if(prompt.includes('multiply by 2')&&!prompt.includes('sum then multiply'))v=v.map(x=>x*2);if(prompt.includes('square'))v=v.map(x=>x*x);if(prompt.includes('remove duplicates'))v=[...new Set(v)];if(prompt.includes('sort ascending'))v.sort((a,b)=>a-b);if(prompt.includes('sort descending'))v.sort((a,b)=>b-a);if(prompt.includes('reverse'))v.reverse();if(prompt.includes('median')){v.sort((a,b)=>a-b);return v.length%2?v[v.length>>1]:(v[v.length/2-1]+v[v.length/2])/2;}if(prompt.includes('maximum'))return Math.max(...v);if(prompt.includes('minimum'))return Math.min(...v);if(prompt.includes('count'))return v.length;if(prompt.includes('average'))return v.reduce((a,b)=>a+b,0)/v.length;if(prompt.includes('sum'))return v.reduce((a,b)=>a+b,0)*(prompt.includes('sum then multiply')?2:1);if(prompt.includes('csv'))return v.join(',');return v;}
function same(got,want){if(typeof want==='number')assert.ok(Math.abs(Number(got)-want)<1e-8,String(got)+' != '+want);else assert.deepEqual(got,want);}
try{
for(const [prompt] of cases){
 const want=expected(prompt);
 for(const l of ['C++','Perl','jq']){
   const a=compose(prompt,l); assert.ok(a?.code,a?.error);assert.equal(fixedCheck(a.code,true),'');
   let output;
   if(l==='C++'){
      const printer=Array.isArray(want)?'std::cout << "["; for(std::size_t i=0;i<v.size();++i){if(i)std::cout<<",";std::cout<<v[i];}std::cout<<"]";':typeof want==='string'?'std::cout<<v;':'std::cout<<std::setprecision(17)<<v;';
      writeFileSync(join(dir,'task.cpp'),a.code+'\n#include <iostream>\nint main(){auto v=solve({'+data.join(',')+'});'+printer+'}\n');
      run('g++',['-std=c++17','-O0','task.cpp','-o','task']);output=run(join(dir,'task'),[]);
      if(Array.isArray(want))output=JSON.parse(output);
   }else if(l==='Perl'){
      writeFileSync(join(dir,'task.pl'),a.code+'\nuse JSON::PP; print encode_json(solve(['+data.join(',')+']));');output=JSON.parse(run('perl',['task.pl']));
   }else{writeFileSync(join(dir,'task.jq'),a.code);output=JSON.parse(run('jq',['-c','-f','task.jq'],JSON.stringify(data)));}
   same(output,want);checked++;
 }
}
const cases2=[
 ['Define function ratio(a, b, active: boolean) = active ? a / b : 0',[12,4,true],3],
 ['Define function ratio(a, b, active: boolean) = active ? a / b : 0',[12,0,false],0],
 ['Define function ratio(a, b, active: boolean) = active && (a / b > 2)',[12,0,false],false],
 ['Define function ratio(a, b, active: boolean) = (a - b) * (a + b) + (active ? 1 : 2)',[12,4,true],129],
 ['Define function ratio(a, b, active: boolean) = (not active) || a < b',[12,4,true],false],
];
for(const [prompt,args,want] of cases2){
 for(const l of ['Python','JavaScript','TypeScript','C','C++','Perl','jq']){
  const a=compose(prompt,l);assert.ok(a?.code,a?.error);assert.equal(fixedCheck(a.code,true),'');let output;
  if(l==='Python'){writeFileSync(join(dir,'task.py'),a.code+'\nimport json\nprint(json.dumps(ratio('+args.map(x=>x===true?'True':x===false?'False':x).join(',')+')))');output=JSON.parse(run('python3',['task.py']));}
  if(l==='JavaScript'||l==='TypeScript'){writeFileSync(join(dir,l==='TypeScript'?'task.ts':'task.mjs'),a.code+'\nconsole.log(JSON.stringify(ratio('+args.join(',')+')));');output=JSON.parse(run('node',[l==='TypeScript'?'task.ts':'task.mjs']));}
  if(l==='C++'){writeFileSync(join(dir,'task.cpp'),a.code+'\n#include <iostream>\nint main(){std::cout<<std::boolalpha<<ratio('+args.join(',')+');}');run('g++',['-std=c++17','task.cpp','-o','task']);output=JSON.parse(run(join(dir,'task'),[]));}
  if(l==='C'){writeFileSync(join(dir,'task.c'),a.code+'\n#include <stdio.h>\nint main(){'+(typeof want==='boolean'?'bool':'double')+' v; if(!ratio('+args.join(',')+', &v))return 1; '+(typeof want==='boolean'?'printf("%s",v?"true":"false");':'printf("%.17g",v);')+'}\n');run('gcc',['-std=c17','task.c','-lm','-o','task']);output=JSON.parse(run(join(dir,'task'),[]));}
  if(l==='Perl'){writeFileSync(join(dir,'task.pl'),a.code+'\nprint ratio('+args.map(x=>x===true?1:x===false?0:x).join(',')+');');output=run('perl',['task.pl']);output=typeof want==='boolean'?output==='1':Number(output);}
  if(l==='jq'){writeFileSync(join(dir,'task.jq'),a.code);output=JSON.parse(run('jq',['-c','-f','task.jq'],JSON.stringify({a:args[0],b:args[1],active:args[2]})));}
  same(output,want);checked++;
 }
}
console.log('Verified '+checked+' generated program/runtime combinations on 7 languages.');
}finally{rmSync(dir,{recursive:true,force:true});}
