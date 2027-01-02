import {calculate,showResults,runtimeSource} from './calculations.mjs';
// Project synthesis: an explicit feature graph selects original, reusable components.
// Generated programs are returned as source files; OPLEAI never runs them.
import {compileSchema} from './schema-compiler.mjs';
import {offlineHtml} from './offline-builder.mjs';
import {serverCode} from './project-runtime.mjs';
import {styleCode,htmlCode,clientCode} from './project-ui.mjs';
const text=(key,label,required=false)=>({key,label,type:'text',required});
const long=(key,label)=>({key,label,type:'long'});
const number=(key,label,min=0)=>({key,label,type:'number',min,required:true});
const choice=(key,label,options)=>({key,label,type:'choice',options,required:true});
const configs={
 video:{title:'Frame Harbor',heading:'Find something worth watching',subtitle:'Explore original videos, follow creators and keep a personal viewing list.',singular:'video',plural:'videos',features:['Video upload with format and size checks','Video streaming with HTTP range support','Accounts with salted password hashing and expiring sessions','Search and popular videos','Comments, likes, following and saved videos','Persistent data and uploader-only removal']},
 chat:{title:'Relay Rooms',heading:'Keep the conversation moving',subtitle:'A shared message workspace with channels and searchable messages.',singular:'message',plural:'messages',fields:[text('channel','Channel',true),long('message','Message')],features:['Accounts','Shared message feed','Channels','Search','Message editing and removal by the author','Three-second polling','Persistent records']},
 store:{title:'Market Lane',heading:'Discover the catalog',subtitle:'Browse a small marketplace and record demo orders.',singular:'product',plural:'products',fields:[text('title','Product name',true),long('description','Description'),number('price','Price'),{...number('stock','Stock'),integer:true},choice('category','Category',['General','Clothing','Technology','Home','Books'])],features:['Accounts','Product catalog and search','Stock management','Cart','Server-calculated totals','Demo order storage and order history']},
 inventory:{title:'Stock Ledger',heading:'Manage your inventory',subtitle:'Track the items, quantities, prices and status of your stock.',singular:'item',plural:'items',privateRecords:true,fields:[text('title','Item name',true),text('sku','SKU'),number('quantity','Quantity'),number('price','Unit price'),choice('status','Status',['Available','Low stock','Ordered']),long('notes','Notes')],features:['Accounts','Inventory CRUD','Search and status filters','Totals','CSV export']},
 education:{title:'Class Atlas',heading:'Manage student progress',subtitle:'A private record system for courses, grades and learning progress.',singular:'student record',plural:'student records',privateRecords:true,fields:[text('title','Student name',true),text('course','Course'),number('score','Score'),choice('status','Progress',['Enrolled','In progress','Completed']),long('notes','Notes')],features:['Accounts','Student records','Course and score fields','Search and progress filters','CSV export']},
 booking:{title:'Booking Desk',heading:'Manage appointments',subtitle:'Create, review and organize appointments and reservations.',singular:'booking',plural:'bookings',privateRecords:true,fields:[text('title','Customer or event',true),text('date','Date (YYYY-MM-DD)',true),text('time','Time',true),choice('status','Status',['Requested','Confirmed','Completed','Cancelled']),long('notes','Notes')],features:['Accounts','Booking records','Date and time fields','Status filters','Search','CSV export']},
 expense:{title:'Expense Ledger',heading:'See where your money goes',subtitle:'Record and review expenses with categories and totals.',singular:'expense',plural:'expenses',privateRecords:true,fields:[text('title','Expense',true),number('amount','Amount'),text('date','Date'),choice('category','Category',['Food','Travel','Utilities','Education','Other']),long('notes','Notes')],features:['Accounts','Expense records','Category filters','Totals','Search','CSV export']},
 task:{title:'Task Harbor',heading:'Organize your next steps',subtitle:'Manage work, priorities, due dates and progress in one workspace.',singular:'task',plural:'tasks',privateRecords:true,fields:[text('title','Task',true),long('description','Description'),text('due','Due date'),choice('priority','Priority',['Normal','High','Low']),choice('status','Status',['To do','In progress','Done'])],features:['Accounts','Task creation and editing','Priorities and status','Search','CSV export']},
 library:{title:'Book Harbor',heading:'Organize your collection',subtitle:'Catalog books and track availability.',singular:'book',plural:'books',privateRecords:true,fields:[text('title','Book title',true),text('author','Author'),text('isbn','ISBN'),choice('status','Status',['Available','Borrowed','Reserved']),long('notes','Notes')],features:['Accounts','Book catalog','Search and status filters','CSV export']},
 social:{title:'Open Commons',heading:'Share ideas and updates',subtitle:'Publish original posts and explore a shared community feed.',singular:'post',plural:'posts',fields:[text('title','Post title',true),long('content','Post content'),choice('category','Category',['General','News','Ideas','Questions'])],features:['Accounts','Public posts','Search and categories','Editing and removal by author','Persistent feed']},
 records:{title:'Project Desk',heading:'Manage your workspace',subtitle:'Create, search and organize your information.',singular:'record',plural:'records',privateRecords:true,fields:[text('title','Title',true),long('description','Description'),choice('status','Status',['New','In progress','Complete']),text('category','Category')],features:['Accounts','Persistent CRUD records','Search and filters','CSV export','JSON REST API']},
 quiz:{title:'Quiz Studio',heading:'Test what you know',subtitle:'Answer questions before the timer runs out.',singular:'question',plural:'questions',features:['Timed questions','Multiple-choice answers','Automatic scoring','Restartable quiz']},
 game:{title:'Pattern Arena',heading:'Play a quick round',subtitle:'An original browser game with restartable rounds.',singular:'game',plural:'games',features:['Interactive browser gameplay','Score and move tracking','Restartable rounds','Responsive layout']},
 site:{title:'Studio Website',heading:'Welcome',subtitle:'A responsive original website starter.',singular:'page',plural:'pages',features:['Responsive layout','Accessible navigation','Editable content sections']}
};
const clone=x=>JSON.parse(JSON.stringify(x));
function cleanTitle(s){return s.replace(/[<>\u0000-\u001f]/g,'').trim().slice(0,60);}
export function projectIntent(prompt){
  const s=String(prompt||'').normalize('NFKC').toLowerCase().trim();
  if(/^(?:youtube|video sharing(?: platform)?|video streaming(?: platform)?|whatsapp|instagram|facebook|amazon)(?:\s*\.|\s*)$/.test(s))return true;
  const action=/\b(?:make|create|build|develop|design|generate|implement|write|want|need|clone|construct)\b/.test(s);
  const project=/\b(?:app(?:lication)?|website|web site|platform|system|software|workspace|portal|dashboard|store|marketplace|project|management|youtube|whatsapp|instagram|facebook|netflix|amazon|quiz|exam|game|blog|portfolio|api server)\b/.test(s);
  return action&&(project||/\b(?:calculator|estimator|time ?sheet|grade ?book|quote builder|quotation builder|inputs?\s*:)/.test(s)||/\b(?:entities|collections|tables|data models)\s*:/.test(s));
}
function chooseKind(prompt){
  const p=prompt.toLowerCase();
  if(/\b(?:youtube|netflix|video[- ]sharing|video[- ]streaming|video[- ]hosting|video platform|upload videos|video upload|short[- ]video|video website|video app|stream videos)\b/.test(p))return 'video';
  if(/\b(?:chat|messaging|whatsapp|messenger|message rooms?|conversation platform|direct messages)\b/.test(p))return 'chat';
  if(/\b(?:e[- ]?commerce|online (?:shop|store)|shopping|amazon|marketplace|cart|checkout|product store|shop website)\b/.test(p))return 'store';
  if(/\b(?:tic[- ]tac[- ]toe|memory game|matching game|card matching|game)\b/.test(p)&&!/\bquiz\b/.test(p))return 'game';
  if(/\b(?:quiz|examination|exam|multiple.choice|test questions)\b/.test(p))return 'quiz';
  if(/\b(?:inventory|warehouse|stock management|stock tracking)\b/.test(p))return 'inventory';
  if(/\b(?:student|school|gradebook|grades|attendance|classroom|university|learning management)\b/.test(p))return 'education';
  if(/\b(?:booking|appointment|reservation|hotel|calendar scheduling)\b/.test(p))return 'booking';
  if(/\b(?:expense|budget|finance tracker|spending|accounting)\b/.test(p))return 'expense';
  if(/\b(?:to-do|todo|task|kanban|project manager|work planner)\b/.test(p))return 'task';
  if(/\b(?:library|book collection|book catalog)\b/.test(p))return 'library';
  if(/\b(?:social|instagram|facebook|blog|news feed|community|post feed|forum)\b/.test(p))return 'social';
  if(/\b(?:management|system|software|database|dashboard|crud|api|records|platform|app(?:lication)?|portal|tracker|notes|contacts|customer|crm)\b/.test(p))return 'records';
  return 'site';
}
function quizQuestions(count,domain){
  // Original questions with deterministic variants, no external content.
  const basic=[
    ['Which collection allows an item to appear more than once?',['A list','A set','A unique key','A constraint'],0],
    ['What does a conditional statement control?',['File size','Which branch is run','The clock','Network speed'],1],
    ['Which value represents a Boolean?',['7','"blue"','true','3.14'],2],
    ['What does a loop usually do?',['Repeat a block of instructions','Hide text','Create a password','Change hardware'],0],
    ['Which data structure follows last-in, first-out?',['Queue','Stack','Set','Graph'],1],
    ['What does a function return statement do?',['Deletes the function','Stops the entire computer','Supplies its result','Starts an unrelated program'],2],
    ['Which operation sorts values?',['Ordering them','Encrypting them','Duplicating them','Deleting them'],0],
    ['What is an array index usually used for?',['Setting the screen size','Locating an element','Opening an account','Changing the browser'],1],
    ['What is an input validation check for?',['Increasing file size','Making an animation','Checking input meets requirements','Removing every variable'],2],
    ['What does a database query retrieve?',['Requested data','A monitor','An operating system','A password by default'],0]
  ];
  return Array.from({length:count},(_,i)=>{
    let q;
    if(domain==='math'||i>=basic.length){const a=3+i,b=2+(i%7),answer=a*b,correct=i%4,choices=[answer+2,answer-1,answer+5,answer+8];choices[correct]=answer;q=['What is '+a+' × '+b+'? ',choices.map(String),correct];}
    else q=basic[i];
    return {question:q[0],choices:q[1],answer:q[2]};
  });
}
function customFields(prompt){
  const m=/\bfields?\s*:\s*([^.;\n]{3,260})/i.exec(prompt);
  if(!m)return null;
  const seen=new Set();
  const fields=m[1].split(',').slice(0,12).map((raw,index)=>{
    const label=raw.trim().replace(/[^a-zA-Z0-9 _-]/g,'').slice(0,35);
    if(!label)return null;
    const key=(label.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'')||'field')+'_'+index;
    if(seen.has(key))return null;seen.add(key);
    return /\b(?:price|amount|total|score|quantity|count|cost|age|marks|salary)\b/i.test(label)?number(key,label):text(key,label,index===0);
  }).filter(Boolean);
  return fields.length?fields:null;
}
const safeThemes={blue:'#245ac9',purple:'#6941c6',violet:'#6941c6',orange:'#b64c12',slate:'#42566e',red:'#b9394c',black:'#313847'};
function spec(prompt){
  if(!projectIntent(prompt))return null;
  const schema=compileSchema(prompt);
  if(!schema&&/\b(?:calculator|estimator)\b/i.test(prompt)){
    if(!/\b(?:app|application|workspace|project|website|software|system)\b/i.test(prompt))return null;
    throw Error('Describe the inputs and calculations. Try “Build a calculator with inputs: price, units; formulas: total = price * units”.');
  }
  const kind=schema?'custom':chooseKind(prompt), cfg={kind,...clone(configs[kind]||configs.records)};
  if(schema){
    const first=schema.entities[0];
    Object.assign(cfg,{title:schema.defaultTitle||'Custom Workspace',heading:'Workspace overview',subtitle:'Manage related collections, review totals and export your data.',singular:first.singular,plural:first.label.toLowerCase(),fields:first.fields,entities:schema.entities,inferredSchema:schema.inferred,privateRecords:true,features:['Custom collections: '+schema.entities.map(e=>e.label).join(', '),'Typed fields and server-side validation','Private accounts and persistent CRUD API','Collection navigation, search, filters and pagination','Reference integrity and unique field validation','Cross-collection dashboard and record totals','Full collection CSV and private JSON data export','Standalone offline edition with local storage and JSON import/export']});
  }
  if(cfg.entities?.some(e=>e.calculations))cfg.features.push('Live formulas with recalculation on save and import');
  const title=/\b(?:named|called|name it|rename it to|rename to)\s+(?:["“']([^"”'\n]{2,70})["”']|([A-Za-z0-9][A-Za-z0-9 _-]{1,58}?)(?=\s+(?:with|including|using|for|and|in|theme|color|colour)\b|[;,.\n]|$))/ig;
  const found=[...prompt.matchAll(title)].at(-1);
  if(found){const t=cleanTitle(found[1]||found[2]);if(t)cfg.title=t;}
  // Product names are interpreted as capability classes, never as copied branding.
  if(/\b(?:youtube|facebook|instagram|whatsapp|netflix|amazon)\b/i.test(cfg.title))cfg.title=(configs[kind]||configs.records).title;
  const color=/\b(?:theme|accent|color|colour)\s*(?:to|is|:)?\s*(blue|purple|violet|orange|slate|red|black)\b/ig;
  cfg.accent=safeThemes[[...prompt.matchAll(color)].at(-1)?.[1]?.toLowerCase()]||safeThemes.blue;
  if(['records','inventory','education','booking','expense','task','library','social','chat'].includes(kind)){
    const customized=customFields(prompt);if(customized)cfg.fields=customized;
  }
  if(kind==='quiz'){
    const n=/\b(\d{1,3})\s+(?:questions?|items?)\b/i.exec(prompt);
    const time=/\b(\d{1,3})\s*(?:-\s*)?(minutes?|seconds?)\b/i.exec(prompt);
    const count=Math.max(1,Math.min(100,Number(n?.[1])||10));
    cfg.seconds=Math.max(10,Math.min(7200,time?Number(time[1])*(time[2].startsWith('minute')?60:1):60));
    cfg.questions=quizQuestions(count,/\bmath(?:s|ematics)?\b/i.test(prompt)?'math':'coding');
  }
  if(kind==='game')cfg.game=/\btic[- ]tac[- ]toe\b/i.test(prompt)?'grid':'memory';
  if(kind==='site'){
    cfg.heading=cfg.title;cfg.subtitle='An original responsive website ready for your own content.';
    const sections=[{title:'About',text:'Use this section to describe your organization, project or personal work.'},{title:'Services',text:'Add the products, services or capabilities you want visitors to discover.'},{title:'Contact',text:'Add your public contact details and preferred way for visitors to reach you.'}];
    if(/\bportfolio\b/i.test(prompt))sections[1]={title:'Selected work',text:'Replace this section with your own projects, descriptions and links.'};
    cfg.sections=sections;
  }
  return cfg;
}
function notes(config,prompt){
  const limitations={
    video:'A working single-server starter, not a global video service. No adaptive transcoding, live broadcasting, automatic moderation, recommendation network, CDN or third-party video imports.',
    chat:'Messages refresh with polling. No end-to-end encryption, voice/video calls, private rooms or push notification infrastructure.',
    store:'Demo orders only; no payment gateway, tax calculation, shipping service or production seller administration.',
    quiz:'Includes an original sample question bank; replace it with your own subject questions if needed. Scores are per session, not a certified exam record.',
    game:config.game==='grid'?'A local two-player three-in-a-row game; no online matchmaking.':'An original memory matching game; other game mechanics, multiplayer and custom artwork are not included.',
    site:'Responsive starter pages with editable content; no contact delivery, hosting, analytics or external integrations are configured.',
    booking:'Simple booking records, not availability conflict detection, payments or calendar synchronization.',
    education:'Basic private student records, not a complete school management or certification system.',
    social:'Text-post feed, not third-party social network integration, image hosting or an automatic moderation system.'
  };
  if(config.kind==='custom')return 'A working custom data application with the listed collections and fields. '+(config.inferredSchema?'The field structure was inferred; edit config.json or specify exact fields. ':'')+'The server reference picker shows the most recent 300 records per collection. The offline edition is single-device, stores data in browser storage when available, and supports a local JSON backup. CSV exports cover the whole selected collection; JSON export contains only your own records from all collections. Only declared formulas are calculated. Extra integrations, team permissions and unlisted workflows are outside this project. Uses Node.js and HTML/CSS/JavaScript.';
  let result=limitations[config.kind]||'A single-server CRUD starter. It covers the listed features, not every possible project-specific requirement.';
  if(/\b(?:python|django|flask|java|kotlin|rust|golang|typescript|c\+\+|swift|php)\b/i.test(prompt)&&config.kind!=='site')result+=' The complete project uses Node.js and HTML/CSS/JavaScript; the alternate stack is not implemented.';
  return result;
}
function readme(config,limitations){
  const schema=config.entities?'\n## Collections\n\n'+config.entities.map(e=>'- '+e.label+' (/api/records?entity='+e.key+'): '+e.fields.map(f=>f.formula?f.label+' = '+f.formula:f.label+' ('+f.type+(f.ref?' → '+f.ref:'')+(f.required?', required':'')+(f.unique?', unique':'')+')').join(', ')).join('\n')+'\n':'';

  const calculationNote=config.entities?.some(e=>e.calculations)?'## Calculations\n\nResults update while you type. Saved data and restored backups are recalculated from inputs. Formulas use ordinary floating-point arithmetic. Check rounding and domain rules before relying on values. To change a formula, regenerate the project so the compiled operations also change.\n\n':'';
  const local=config.entities?'## Instant local edition\n\nOpen offline.html directly in a modern browser (no installation or server required). It provides the collections, dashboard, search, editing and exports. Use JSON export regularly; browser storage depends on device capacity and browser behavior. The offline edition is single-user, has no account or shared-server security, and supports up to 25,000 local records. Import a matching workspace JSON after verifying the source.\n\n':'';
  return '# '+config.title+'\n\nOriginal software project generated on your device by OPLEAI.\n\n'+local+calculationNote+'## Run locally\n\n1. Extract all files into one folder.\n2. Install Node.js 22 or newer if needed.\n3. Run: node server.mjs\n4. Open the address shown in the terminal (usually http://localhost:8080/).\n\nNo npm packages or external services are required. Run the included functional smoke test: node --test test.mjs\n\n## Included features\n\n'+config.features.map(x=>'- '+x).join('\n')+schema+'\n\n## Project files\n\n- server.mjs — built-in HTTP server, storage and API routes\n- config.json — editable app data, settings and fields\n- index.html — original page structure\n- app.js — interactive browser logic\n- styles.css — responsive styling\n- test.mjs — local health, authentication and data smoke test\n\n## Before deploying publicly\n\n'+limitations+'\n\nThe server listens only on the local machine by default. For a real shared service, use a properly configured TLS reverse proxy, access rules, tested storage/backups, moderation and resource monitoring. Configure HOST, PORT, DATA_DIR and MAX_VIDEO_BYTES as needed. The starter is not a security or scalability guarantee.\n\nReview and test all source before going live. Only upload content that you own or have permission to share.\n';
}
const testCode=String.raw`import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const config=JSON.parse(await readFile(new URL('./config.json',import.meta.url),'utf8'));
test('local service starts and protected routes work',async t=>{
  const data=await mkdtemp(join(tmpdir(),'opleai-project-'));
  process.env.PORT='0';process.env.HOST='127.0.0.1';process.env.DATA_DIR=data;
  const {server,ready}=await import('./server.mjs');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(data,{recursive:true,force:true});});
  const port=await ready;
  const base='http://127.0.0.1:'+port;
  const health=await (await fetch(base+'/api/health')).json();assert.equal(health.ok,true);
  assert.equal((await fetch(base+'/')).status,200);
  const json=(method,payload,token)=>({method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(payload)});
  const a=await fetch(base+'/api/register',json('POST',{name:'test_user',password:'test-password-123'}));assert.equal(a.status,200);
  const auth=await a.json();assert.equal(auth.user.name,'test_user');assert.equal(auth.user.secret,undefined);
  const me=await(await fetch(base+'/api/me',{headers:{Authorization:'Bearer '+auth.token}})).json();assert.equal(me.name,'test_user');
  if(config.kind==='video') {
    assert.equal((await fetch(base+'/api/videos')).status,200);
    assert.equal((await fetch(base+'/api/videos',{method:'POST',headers:{'Content-Type':'video/mp4'},body:'not a video'})).status,401);
  }else if(config.kind==='custom'){
    const entity=config.entities[0];
    const endpoint='/api/records?entity='+encodeURIComponent(entity.key);
    assert.equal((await fetch(base+endpoint)).status,401);
    const list=await (await fetch(base+endpoint,{headers:{Authorization:'Bearer '+auth.token}})).json();assert.equal(list.total,0);
    assert.equal((await fetch(base+'/api/records?entity=unknown',{headers:{Authorization:'Bearer '+auth.token}})).status,404);
    const standalone=config.entities.find(e=>!e.calculations&&e.fields.every(f=>f.type!=='ref'));
    if(standalone){
      const values=Object.fromEntries(standalone.fields.map(f=>[f.key,f.type==='choice'?f.options[0]:f.type==='number'?2:f.type==='date'?'2030-01-01':f.type==='email'?'test@example.test':f.type==='boolean'?true:'Test record']));
      const endpoint='/api/records?entity='+encodeURIComponent(standalone.key);
      assert.equal((await fetch(base+endpoint,json('POST',values,auth.token))).status,201);
    }
  }else if(!['quiz','site','game'].includes(config.kind)){
    const values=Object.fromEntries(config.fields.map(f=>[f.key,f.type==='choice'?f.options[0]:f.type==='number'?Math.max(f.min||0,2):'Test record']));
    const response=await fetch(base+'/api/records',json('POST',values,auth.token));assert.equal(response.status,201);
    const entry=await response.json();assert.ok(entry.id);
    const list=await(await fetch(base+'/api/records',{headers:{Authorization:'Bearer '+auth.token}})).json();assert.equal(list.records.length,1);
  }
});
`;
export function generateProject(prompt,history=[]){
  let request=String(prompt||'').trim();
  const previous=history.findLast?.(m=>m.role==='user')?.content;
  if(previous&&projectIntent(previous)&&/^(?:then|also|add|change|now|make it|modify|rename|use|set|include|remove)\b/i.test(request))request=previous+'; '+request;
  if(request.length>32000)throw Error('The combined project description is too large for one request. Start a new project with an updated specification.');
  const cfg=spec(request);
  if(!cfg)return null;
  const limitations=notes(cfg,request);
  const name=cfg.title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'opleai-project';
  const preview=cfg.entities?.filter(e=>e.calculations)||[];
  const runtime=preview.length?runtimeSource(calculate):'';
  const view=preview.length?runtimeSource(calculate,showResults):'';
  const files=[
    {name:'README.md',content:readme(cfg,limitations),language:'Markdown'},
    {name:'package.json',content:JSON.stringify({name,version:'1.0.0',private:true,type:'module',engines:{node:'>=22'},scripts:{start:'node server.mjs',test:'node --test test.mjs'}},null,2)+'\n',language:'JSON'},
    {name:'config.json',content:JSON.stringify(cfg,null,2)+'\n',language:'JSON'},
    {name:'server.mjs',content:runtime+serverCode,language:'JavaScript'},
    {name:'index.html',content:htmlCode,language:'HTML + CSS + JavaScript'},
    {name:'app.js',content:view+clientCode,language:'JavaScript'},
    {name:'styles.css',content:styleCode.replace('--accent:#245ac9','--accent:'+cfg.accent),language:'HTML + CSS + JavaScript'},
    {name:'test.mjs',content:testCode,language:'JavaScript'}
  ];
  if(cfg.entities)files.push({name:'offline.html',content:offlineHtml(cfg),language:'HTML + CSS + JavaScript'});
  return {title:cfg.title,kind:cfg.kind,preview,name,features:cfg.features,limitations,files,request,summary:cfg.features.join(' · ')+'. '+limitations+' Download all '+files.length+' files together, then follow README.md.'};
}
