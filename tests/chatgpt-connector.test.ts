import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import { ChatgptGrantStore, CHATGPT_CLIENT, CHATGPT_CALLBACK, CHATGPT_SCOPE, challengeFor, validateAuthorization } from '../src/server/chatgptGrantStore.ts';
import { createChatgptConnector } from '../src/server/chatgptConnector.ts';

const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const sessionToken=()=> 'paksap_account.'+randomBytes(32).toString('base64url');
const verifier=randomBytes(32).toString('base64url');
const codeA='PK-'+'A'.repeat(24),codeB='PK-'+'B'.repeat(24);
function setup(){
  let now=Date.now();
  const db=new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE account_sessions(token_hash TEXT PRIMARY KEY,owner TEXT NOT NULL,expires_at INTEGER NOT NULL)');
  const a=sessionToken(),b=sessionToken();
  db.prepare('INSERT INTO account_sessions VALUES(?,?,?)').run(sha(a),'alice',now+90*86400000);
  db.prepare('INSERT INTO account_sessions VALUES(?,?,?)').run(sha(b),'bob',now+90*86400000);
  return {db,a,b,grants:new ChatgptGrantStore(db,()=>now),advance:(ms:number)=>{now+=ms}};
}
const request=(resource:string)=>({client_id:CHATGPT_CLIENT,redirect_uri:CHATGPT_CALLBACK,resource,scope:CHATGPT_SCOPE,state:'state123',code_challenge:challengeFor(verifier),code_challenge_method:'S256',response_type:'code'});
const grant=(resource:string,code:string)=>({client_id:CHATGPT_CLIENT,redirect_uri:CHATGPT_CALLBACK,resource,grant_type:'authorization_code',code,code_verifier:verifier});
test('validate fixed client, registered callback, exact resource, scope and PKCE',()=>{
  const resource='https://paksap.com/mcp',r=request(resource);
  assert.deepEqual(validateAuthorization(r,resource),r);
  for(const altered of [{redirect_uri:'https://evil.example/callback'},{client_id:'other'},{resource:'https://evil.example/mcp'},{scope:'paksap.write'},{code_challenge_method:'plain'},{state:''}]){
    assert.equal(validateAuthorization({...r,...altered},resource),null);
  }
});
test('temporary grant exchange rejects wrong user, replay, verifier, audience; tokens are hashed and refresh rotates',()=>{
  const {db,a,b,grants,advance}=setup();const resource='https://paksap.com/mcp';
  try{
    const nonce=grants.startDevice(request(resource))!;
    assert.equal(grants.decideDevice('not-a-valid-session',nonce,true),null);
    const result=grants.decideDevice(a,nonce,true)!;
    assert.equal(grants.decideDevice(a,nonce,true),null);
    assert.equal(grants.exchange({...grant(resource,result.code!),code_verifier:'z'.repeat(43)},resource),null);
    const tokens=grants.exchange(grant(resource,result.code!),resource)!;
    assert(tokens.access_token);assert.equal(grants.exchange(grant(resource,result.code!),resource),null);
    assert.deepEqual(grants.authorize(tokens.access_token,resource),{uid:'alice'});
    assert.equal(grants.authorize(tokens.access_token,'https://evil.example/mcp'),null);
    assert.equal(grants.authorize(b,resource),null);
    const stored=JSON.stringify(db.prepare('SELECT * FROM chatgpt_grants').all());
    assert(!stored.includes(tokens.access_token));assert(!stored.includes(tokens.refresh_token));
    advance(300_001);assert.equal(grants.authorize(tokens.access_token,resource),null);
    const refresh={grant_type:'refresh_token',client_id:CHATGPT_CLIENT,resource,refresh_token:tokens.refresh_token};
    const rotated=grants.exchange(refresh,resource)!;assert(rotated.access_token);
    assert.equal(grants.exchange(refresh,resource),null);
    assert.deepEqual(grants.authorize(rotated.access_token,resource),{uid:'alice'});
    db.prepare('DELETE FROM account_sessions WHERE token_hash=?').run(sha(a));
    assert.equal(grants.authorize(rotated.access_token,resource),null);
    assert.equal(grants.exchange({...refresh,refresh_token:rotated.refresh_token},resource),null);
  }finally{db.close();}
});
test('revoking one account invalidates grants and issued codes, not other accounts; expired requests fail',()=>{
  const {db,a,b,grants,advance}=setup();const resource='https://paksap.com/mcp';
  try{
    const code=grants.decideDevice(a,grants.startDevice(request(resource))!,true)!.code!;
    const token=grants.exchange(grant(resource,grants.decideDevice(b,grants.startDevice(request(resource))!,true)!.code!),resource)!;
    grants.revokeAccount('alice');
    assert.equal(grants.exchange(grant(resource,code),resource),null);
    assert.deepEqual(grants.authorize(token.access_token,resource),{uid:'bob'});
    grants.revokeToken(token.refresh_token,resource);
    assert.equal(grants.authorize(token.access_token,resource),null);
    const old=grants.startDevice(request(resource))!;
    advance(600_001);assert.equal(grants.decideDevice(b,old,true),null);
  }finally{db.close();}
});
test('HTTP discovery, first-party consent, token exchange, scoped tools, cross-account and revocation checks', async()=>{
  const {db,a,b,grants}=setup();
  let handler:ReturnType<typeof createChatgptConnector>;
  const server=http.createServer((req,res)=>handler.handle(req,res).catch(()=>{res.statusCode=500;res.end();}));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const addr=server.address();assert(addr&&typeof addr!=='string');
  const origin='http://127.0.0.1:'+addr.port,resource=origin+'/mcp';
  const profile=(uid:string)=>uid==='alice'?{displayName:'Alice',paksapCode:codeA,privateKey:'NEVER RETURN'}:{displayName:'Bob',paksapCode:codeB,privateKey:'NEVER RETURN'};
  handler=createChatgptConnector(origin,{grants,verify:(token)=>[a,b].includes(token)?{token,expiresAt:Date.now()+1e6,account:{uid:token===a?'alice':'bob',displayName:token===a?'Alice':'Bob'}}:null,ownProfile:profile,deviceOnline:uid=>uid==='alice',rateLimit:()=>true});
  const session=(token:string)=>({Authorization:'Bearer '+token});
  const decision=(token:string,request:string,action:string,site=origin)=>({method:'POST',headers:{...session(token),Origin:site,'Content-Type':'application/json'},body:JSON.stringify({request,action})});
  const form=(body:Record<string,string>,headers:Record<string,string>={})=>({method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',...headers},body:new URLSearchParams(body),redirect:'manual' as const});
  const rpc=(method:string,params:unknown={},token?:string)=>fetch(resource,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  const tool=async(name:string,args:unknown={},token?:string)=>(await (await rpc('tools/call',{name,arguments:args},token)).json()).result;
  try{
    for(const [path,expected] of [['/chatgpt','Connect your Paksap account'],['/chatgpt/privacy','Paksap ChatGPT connector privacy'],['/chatgpt/support','infopaksap@gmail.com'],['/chatgpt/terms','Paksap ChatGPT connector terms']]){
      const page=await fetch(origin+path);assert.equal(page.status,200);assert.equal(page.headers.get('cache-control'),'no-store');assert((await page.text()).includes(expected));
    }
    const meta=await (await fetch(origin+'/.well-known/oauth-protected-resource/mcp')).json();assert.equal(meta.resource,resource);
    const issuer=await (await fetch(origin+'/.well-known/oauth-authorization-server')).json();assert.equal(issuer.issuer,origin);
    const discover=await(await rpc('server/discover')).json();assert(discover.result.supportedVersions.includes('2026-07-28'));
    const init=await(await rpc('initialize',{protocolVersion:'2025-11-25'})).json();assert.equal(init.result.protocolVersion,'2025-11-25');
    const list=await(await rpc('tools/list')).json();assert.equal(list.result.tools.length,5);assert(list.result.tools.every((t:any)=>t.annotations.readOnlyHint===true));
    assert((await tool('get_profile')).isError);
    assert((await tool('get_profile',{},a)).isError);
    const authorization=origin+'/oauth/paksap/authorize?'+new URLSearchParams(request(resource)).toString();
    const redirect=await fetch(authorization,{redirect:'manual'});
    assert.equal(redirect.status,303);
    const link=new URL(redirect.headers.get('Location')!);
    const nonce=new URLSearchParams(link.hash.slice(1)).get('chatgpt_link')!;
    assert(nonce);
    assert.equal((await(await fetch(origin+'/oauth/paksap/device-request?request='+nonce)).json()).pending,true);
    const approve=origin+'/oauth/paksap/device-decision';
    assert.equal((await fetch(approve,decision(a,nonce,'allow','https://evil.example'))).status,403);
    assert.equal((await fetch(approve,decision('not-a-session',nonce,'allow'))).status,403);
    const approval=await fetch(approve,decision(a,nonce,'allow'));
    assert.equal(approval.status,200);
    const location=new URL((await approval.json()).redirectUrl);
    assert.equal(location.origin,'https://chatgpt.com');assert.equal(location.searchParams.get('state'),'state123');assert.equal(location.searchParams.get('iss'),origin);
    assert.equal((await fetch(approve,decision(b,nonce,'allow'))).status,400);
    const tokenResponse=await fetch(origin+'/oauth/paksap/token',form(grant(resource,location.searchParams.get('code')!)));
    assert.equal(tokenResponse.status,200);
    const {access_token:token}=await tokenResponse.json();
    assert.equal((await tool('get_profile',{},token)).structuredContent.name,'Alice');
    assert.equal((await tool('get_share_code',{},token)).structuredContent.paksapCode,codeA);
    assert.equal((await tool('get_my_device_status',{},token)).structuredContent.online,true);
    const valid=await tool('check_contact_code',{code:'pk-000042'},token);assert.equal(valid.structuredContent.validFormat,true);assert.equal(valid.structuredContent.accountExistenceVerified,false);
    assert(!JSON.stringify(valid).includes('privateKey'));
    assert((await tool('get_profile',{uid:'bob'},token)).isError);
    assert.equal((await tool('check_contact_code',{code:'PK-'},token)).structuredContent.validFormat,false);
    assert((await tool('send_message',{text:'hello'},token)).isError);
    assert.equal((await tool('get_connection_info',{},token)).structuredContent.canSendMessages,false);
    assert.equal((await fetch(origin+'/oauth/paksap/device-revoke',decision(b,'','revoke'))).status,200);
    assert.equal((await tool('get_profile',{},token)).structuredContent.name,'Alice');
    assert.equal((await fetch(origin+'/oauth/paksap/device-revoke',decision(a,'','revoke'))).status,200);
    assert((await tool('get_profile',{},token)).isError);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));db.close();}
});
