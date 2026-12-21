/** Stateless JSON-RPC MCP transport plus an OAuth consent surface.
 * No device secrets, chat history, contact lists, location or message sending.
 * The device token is presented only during explicit first-party consent; MCP accepts
 * separately scoped opaque OAuth tokens, never Paksap account credentials.
 */
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHATGPT_CLIENT, CHATGPT_SCOPE, validateAuthorization, type ChatgptGrantStore } from './chatgptGrantStore.ts';

type Profile = { displayName:string; paksapCode:string };
type AccountSession = { account:{uid:string;displayName:string}; token:string; expiresAt:number };
export interface ConnectorDeps {
  grants:ChatgptGrantStore;
  verify:(token:string)=>AccountSession|null;
  ownProfile:(uid:string)=>Profile|null;
  deviceOnline:(uid:string)=>boolean;
  rateLimit:(scope:string,key:string,max:number,window:number)=>boolean;
}
type Request = IncomingMessage & { body?:unknown; originalUrl?:string; ip?:string };
const OAUTH_PREFIX='/oauth/paksap';
const PATHS=new Set(['/mcp','/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-authorization-server',OAUTH_PREFIX+'/authorize',OAUTH_PREFIX+'/token',OAUTH_PREFIX+'/revoke',OAUTH_PREFIX+'/device-request',OAUTH_PREFIX+'/device-decision',OAUTH_PREFIX+'/device-revoke','/chatgpt','/chatgpt/connections','/chatgpt/support','/chatgpt/privacy','/chatgpt/terms']);
const CODE=/^PK-(?:[0-9]{6,39}|[A-F0-9]{24})$/;
const ACCOUNT_TOKEN=/^paksap_account\.[A-Za-z0-9_-]{43}$/;
const VERSIONS=['2026-07-28','2025-11-25','2025-06-18','2025-03-26'];
const record=(value:unknown):Record<string,unknown>|null=>value && typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
const esc=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const text=(value:unknown)=>typeof value==='string'?value:'';
const noArgs={type:'object',properties:{},additionalProperties:false};
const security=[{type:'oauth2',scopes:[CHATGPT_SCOPE]}];
const hints={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const tools=[
  {name:'get_profile',title:'My Paksap profile',description:'Read only the display name and stable account identifier of the connected Paksap account.',inputSchema:noArgs,outputSchema:{type:'object',properties:{id:{type:'string',minLength:1},name:{type:'string'},nickname:{type:'string'}},required:['id'],additionalProperties:false},annotations:hints},
  {name:'get_share_code',title:'My Paksap code',description:'Read your own Paksap code to share with a trusted contact. Returns no code if the device identity is not yet set up.',inputSchema:noArgs,annotations:hints},
  {name:'check_contact_code',title:'Check a Paksap contact code',description:'Validate the format of a Paksap code before using it in Paksap. This does not confirm account existence, search people, or disclose private information.',inputSchema:{type:'object',properties:{code:{type:'string',maxLength:42}},required:['code'],additionalProperties:false},annotations:hints},
  {name:'get_my_device_status',title:'My Paksap device availability',description:'Check whether your own Paksap account has an online signed-in messaging device. Does not track other people or reveal location.',inputSchema:noArgs,annotations:hints},
  {name:'get_connection_info',title:'Paksap connection information',description:'Show available features, where to open Paksap and how to revoke the connector. Never sends a message or reads chat history.',inputSchema:noArgs,annotations:hints},
].map(tool=>({...tool,securitySchemes:security,_meta:{securitySchemes:security,...(tool.name==='get_profile'?{'openai/profile':true}:{})}}));
function json(res:ServerResponse,status:number,data:unknown){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));
}
function html(res:ServerResponse,status:number,title:string,body:string){
  res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'});
  res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><style>body{margin:0;background:#f4f8ff;color:#16314d;font:16px system-ui,sans-serif;line-height:1.65}main{max-width:620px;margin:7vh auto;background:white;border:1px solid #dce7f4;border-radius:20px;padding:30px;box-shadow:0 12px 35px #23456710}h1{font-size:28px;line-height:1.2}h2{font-size:20px}a{color:#175bd0}button,.button{font:inherit;border:0;border-radius:10px;background:#195bd5;color:white;padding:12px 18px;font-weight:600;text-decoration:none;display:inline-block;cursor:pointer}button[value=deny]{color:#16314d;background:#e8eff8}li{margin:6px 0}footer{margin-top:24px;border-top:1px solid #dce7f4;padding-top:12px;font-size:14px}@media(max-width:680px){main{margin:16px;padding:24px}}</style></head><body><main><p><strong>PAKSAP</strong> / ChatGPT connector</p><h1>'+esc(title)+'</h1>'+body+'<footer><a href="/chatgpt">About this connection</a> · <a href="/chatgpt/privacy">Privacy</a> · <a href="/chatgpt/terms">Terms</a> · <a href="/chatgpt/support">Support</a></footer></main></body></html>');
}
function formRecord(params:URLSearchParams):Record<string,string>|null {
  const result:Record<string,string>=Object.create(null);
  for(const [k,v] of params){if(Object.hasOwn(result,k)||k.length>128||v.length>4096)return null;result[k]=v;}
  return result;
}
async function parseBody(req:Request, format:'form'|'json'):Promise<Record<string,unknown>|null>{
  const contentType=(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
  if(contentType!==(format==='form'?'application/x-www-form-urlencoded':'application/json'))return null;
  if(format==='json'&&req.body!==undefined)return record(req.body);
  const parts:Buffer[]=[];let size=0;
  for await(const chunk of req){const part=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=part.length;if(size>32_768)return null;parts.push(part);}
  const raw=Buffer.concat(parts).toString('utf8');
  if(format==='form')return formRecord(new URLSearchParams(raw));
  try{return record(JSON.parse(raw));}catch{return null;}
}
function deviceToken(req:Request):string {
  const auth=req.headers.authorization||'';
  return auth.startsWith('Bearer ')&&ACCOUNT_TOKEN.test(auth.slice(7))?auth.slice(7):'';
}
function bearer(req:Request):string {
  return /^Bearer [A-Za-z0-9_-]{43}$/.test(req.headers.authorization||'')?req.headers.authorization!.slice(7):'';
}
function success(data:unknown){return {content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data};}
function toolError(message:string,challenge?:string){return {isError:true,content:[{type:'text',text:message}],...(challenge?{_meta:{'mcp/www_authenticate':[challenge]}}:{})};}

export function createChatgptConnector(origin:string,deps:ConnectorDeps){
  const canonical=new URL(origin);
  if(canonical.origin!==origin|| (canonical.protocol!=='https:'&& !(process.env.NODE_ENV!=='production'&&canonical.hostname==='127.0.0.1')))throw new Error('PAKSAP_CHATGPT_ORIGIN must be a canonical HTTPS origin.');
  const resource=origin+'/mcp',metadata=origin+'/.well-known/oauth-protected-resource/mcp';
  const authChallenge='Bearer resource_metadata="'+metadata+'", scope="'+CHATGPT_SCOPE+'"';
  const sameOrigin=(req:Request)=>req.headers.origin===origin&&req.headers['sec-fetch-site']!=='cross-site';
  const limited=(req:Request,key:string,limit:number)=>deps.rateLimit('chatgpt-'+key,req.ip||req.socket.remoteAddress||'unknown',limit,60_000);
  const signedIn=(req:Request)=>deps.verify(deviceToken(req));
  const accountConsent='<ul><li>Your name, Paksap sharing code and a stable identifier derived from your account ID</li><li>Format checks for contact codes (no directory searches)</li><li>Your own device availability</li></ul><p>Chat history, keys, message sending, contact lists, files and location are not accessible to this connector.</p>';
  function callback(request:{redirect_uri:string;state:string},code?:string){
    const to=new URL(request.redirect_uri);
    to.searchParams.set('iss',origin);to.searchParams.set('state',request.state);
    if(code)to.searchParams.set('code',code);else to.searchParams.set('error','access_denied');
    return to.toString();
  }
  function call(name:string,args:Record<string,unknown>,uid:string){
    if(name==='check_contact_code'){
      if(Object.keys(args).length!==1||typeof args.code!=='string'||args.code.length>42)return toolError('Supply one Paksap code.');
      const normalized=args.code.trim().toUpperCase();
      return success({validFormat:CODE.test(normalized),code:CODE.test(normalized)?normalized:null,accountExistenceVerified:false,appUrl:origin+'/'});
    }
    if(Object.keys(args).length)return toolError('This tool takes no arguments and can only access your own account.');
    if(name==='get_profile'){
      const profile=deps.ownProfile(uid);
      return success({id:createHash('sha256').update('paksap-chatgpt:'+uid).digest('hex'),...(profile?{name:profile.displayName}:{})});
    }
    if(name==='get_share_code'){
      const profile=deps.ownProfile(uid);
      return success(profile?{paksapCode:profile.paksapCode,shareWithTrustedContacts:true}:{paksapCode:null,message:'Open Paksap and finish setting up your device first.'});
    }
    if(name==='get_my_device_status')return success({online:deps.deviceOnline(uid),meaning:'An authenticated Paksap device is currently connected to this service.'});
    if(name==='get_connection_info')return success({connected:true,scope:CHATGPT_SCOPE,appUrl:origin+'/',manageUrl:origin+'/chatgpt/connections',canReadChats:false,canSendMessages:false,canReadLocation:false,canReadContactList:false});
    return toolError('Unknown Paksap tool.');
  }
  const matches=(req:Request)=>{try{return PATHS.has(new URL(req.originalUrl||req.url||'/',origin).pathname);}catch{return false;}};
  async function handle(req:Request,res:ServerResponse):Promise<void>{
    const url=new URL(req.originalUrl||req.url||'/',origin),p=url.pathname,method=req.method||'GET';
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');
    if(req.headers.host!==canonical.host){json(res,421,{error:'Use the configured Paksap connector origin.'});return;}
    if(p.startsWith('/.well-known/')){
      if(method!=='GET'){res.setHeader('Allow','GET');json(res,405,{error:'method_not_allowed'});return;}
      if(p==='/.well-known/oauth-authorization-server'){json(res,200,{issuer:origin,authorization_endpoint:origin+OAUTH_PREFIX+'/authorize',token_endpoint:origin+OAUTH_PREFIX+'/token',revocation_endpoint:origin+OAUTH_PREFIX+'/revoke',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],revocation_endpoint_auth_methods_supported:['none'],scopes_supported:[CHATGPT_SCOPE],authorization_response_iss_parameter_supported:true});return;}
      json(res,200,{resource,authorization_servers:[origin],scopes_supported:[CHATGPT_SCOPE],bearer_methods_supported:['header']});return;
    }
    if(p==='/chatgpt'&&method==='GET'){html(res,200,'Connect your Paksap account','<p>Connect Paksap to ChatGPT to view your own profile and sharing code, check the format of contact codes, and check whether your own messaging device is online.</p>'+accountConsent+'<p>Start the connection from the Paksap plugin in ChatGPT. Sign in only at Paksap, then approve the requested access.</p><p><a class="button" href="/">Open Paksap</a> <a href="/chatgpt/connections">Manage connections</a></p>');return;}
    if(p==='/chatgpt/support'&&method==='GET'){html(res,200,'Paksap connector support','<p>For connection, privacy or account assistance, email <a href="mailto:infopaksap@gmail.com">infopaksap@gmail.com</a>.</p><p>Never include passwords, authorization codes, private keys, or access and refresh tokens in support requests.</p><p><a href="/chatgpt/connections">Manage or disconnect ChatGPT</a></p>');return;}
    if(p==='/chatgpt/privacy'&&method==='GET'){html(res,200,'Paksap ChatGPT connector privacy','<p>This explains the specific data used by the Paksap ChatGPT connector.</p>'+accountConsent+'<p>When you explicitly authorize the connection, Paksap keeps hashed authorization and access credentials only in the transient, in-memory account session database. Access tokens last up to five minutes; refresh grants last at most 24 hours and require a still-active device session. Logging out or restarting the server invalidates the connection. No connector records are written to the durable ID counter database. Expired records are cleaned during subsequent authorization or token requests.</p><p>Tool calls are authenticated and rate-limited using hashed account and network-address buckets in the transient database. The tools return the limited information described above to ChatGPT when invoked. Paksap does not collect private chat content through this connector. OpenAI separately handles information received by ChatGPT under its own settings and policies. Revocation stops future connector access; it does not erase information that ChatGPT previously received. If you contact support by email, your message and reply address are used to respond to your request.</p><p>Use <a href="/chatgpt/connections">Manage connections</a> to revoke access; for assistance or data questions contact <a href="mailto:infopaksap@gmail.com">infopaksap@gmail.com</a>.</p>');return;}
    if(p==='/chatgpt/terms'&&method==='GET'){html(res,200,'Paksap ChatGPT connector terms','<p>These terms apply to the optional Paksap ChatGPT connector provided by Paksap. The connector is free to connect and use; internet access and access to ChatGPT may be subject to separate charges or terms.</p><h2>Connection and scope</h2><p>Only connect a Paksap account that you own or are authorized to use. Review the permissions before approving; the connector reads limited information about your own account and validates the format of contact codes. It does not read messages, access other people’s accounts or locations, or send messages or calls.</p><h2>Responsible use</h2><p>Do not use the connector to impersonate others, bypass account or access controls, harvest account information, or interfere with Paksap or ChatGPT. Keep your account and device credentials private. Use the connector consistently with applicable law and the applicable ChatGPT terms.</p><h2>Availability and disconnecting</h2><p>Connection requires an unlocked, supported Paksap device session and internet access. Sessions expire and may be interrupted by service restarts; you may need to reconnect. Information returned describes the service at the time of the request. A correctly formatted sharing code does not verify that an account exists. You can disconnect at any time through <a href="/chatgpt/connections">Manage connections</a>. Revocation stops future connector access but does not remove previous ChatGPT conversation content.</p><h2>Privacy and help</h2><p>See <a href="/chatgpt/privacy">Paksap connector privacy</a> for the data processed and available controls. ChatGPT is a separate service governed by its own terms and privacy practices. For questions or assistance, contact <a href="mailto:infopaksap@gmail.com">infopaksap@gmail.com</a>.</p>');return;}
    if(p==='/chatgpt/connections'&&method==='GET'){
      res.writeHead(303,{Location:origin+'/#chatgpt_manage=1'});res.end();return;
    }
    if(p===OAUTH_PREFIX+'/authorize'){
      if(method!=='GET'||!limited(req,'consent',40)){json(res,429,{error:'rate_limited'});return;}
      const params=formRecord(url.searchParams),request=params&&validateAuthorization(params,resource);
      if(!request){html(res,400,'Unable to authorize','<p>Invalid or unsupported authorization request. Start again from the Paksap ChatGPT plugin.</p>');return;}
      const nonce=deps.grants.startDevice(request);
      if(!nonce){html(res,429,'Unable to authorize','<p>Please restart the connection request after a few minutes.</p>');return;}
      // The existing Paksap workspace resumes/unlocks its local device identity.
      // Only an opaque, one-time request handle is carried in the fragment.
      res.writeHead(303,{Location:origin+'/#chatgpt_link='+nonce});res.end();return;
    }
    if(p===OAUTH_PREFIX+'/device-request'&&method==='GET'){
      if(!limited(req,'request',60)){json(res,429,{error:'rate_limited'});return;}
      json(res,200,{pending:deps.grants.deviceRequestPending(url.searchParams.get('request')||'')});return;
    }
    if(p===OAUTH_PREFIX+'/device-decision'||p===OAUTH_PREFIX+'/device-revoke'){
      const session=signedIn(req);
      if(method!=='POST'||!sameOrigin(req)||!session||!deps.rateLimit('chatgpt-consent-user',session.account.uid,20,60_000)){json(res,403,{error:'Sign in to Paksap and approve from your own unlocked device.'});return;}
      const body=await parseBody(req,'json');
      if(p.endsWith('/device-revoke')){if(body?.action!=='revoke'){json(res,400,{error:'invalid_request'});return;}deps.grants.revokeAccount(session.account.uid);json(res,200,{revoked:true});return;}
      if(!body||!['allow','deny'].includes(text(body.action))){json(res,400,{error:'invalid_request'});return;}
      const result=deps.grants.decideDevice(session.token,text(body.request),body.action==='allow');
      if(!result){json(res,400,{error:'Expired authorization request. Start again from ChatGPT.'});return;}
      json(res,200,{redirectUrl:callback(result.request,result.code)});return;
    }
    if(p===OAUTH_PREFIX+'/token'||p===OAUTH_PREFIX+'/revoke'){
      if(method!=='POST'||req.headers.origin&&req.headers.origin!==origin||!limited(req,'token',100)){json(res,403,{error:'invalid_request'});return;}
      const body=await parseBody(req,'form');
      if(!body||body.client_id!==CHATGPT_CLIENT){json(res,400,{error:'invalid_client'});return;}
      if(p.endsWith('/revoke')){deps.grants.revokeToken(text(body.token),resource);res.writeHead(200);res.end();return;}
      const tokens=deps.grants.exchange(body,resource);
      if(!tokens){json(res,400,{error:'invalid_grant'});return;}
      json(res,200,tokens);return;
    }
    if(p==='/mcp'){
      if(method!=='POST'){res.setHeader('Allow','POST');json(res,405,{error:'method_not_allowed'});return;}
      if(req.headers.origin&&req.headers.origin!==origin){json(res,403,{error:'invalid_origin'});return;}
      if(!limited(req,'mcp',600)){json(res,429,{error:'rate_limited'});return;}
      const body=await parseBody(req,'json');
      if(!body||body.jsonrpc!=='2.0'||typeof body.method!=='string'||(body.id!==undefined&&typeof body.id!=='number'&&typeof body.id!=='string'&&body.id!==null)){
        json(res,400,{jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid Request'}});return;
      }
      const rpc=(result:unknown)=>json(res,200,{jsonrpc:'2.0',id:body.id,result});
      const rpcError=(code:number,message:string)=>json(res,200,{jsonrpc:'2.0',id:body.id,error:{code,message}});
      if(body.id===undefined){res.writeHead(202);res.end();return;}
      if(body.method==='server/discover'){rpc({supportedVersions:['2026-07-28'],capabilities:{tools:{}},serverInfo:{name:'paksap',version:'0.1.0'}});return;}
      if(body.method==='initialize'){const params=record(body.params),requested=text(params?.protocolVersion);rpc({protocolVersion:VERSIONS.includes(requested)?requested:VERSIONS[0],serverInfo:{name:'paksap',version:'0.1.0'},capabilities:{tools:{}}});return;}
      if(body.method==='ping'){rpc({});return;}
      if(body.method==='tools/list'){rpc({tools});return;}
      if(body.method==='tools/call'){
        const params=record(body.params),args=params?.arguments===undefined?{}:record(params.arguments);
        if(!params||typeof params.name!=='string'||!args){rpcError(-32602,'Invalid tool arguments');return;}
        const auth=deps.grants.authorize(bearer(req),resource);
        if(!auth){res.setHeader('WWW-Authenticate',authChallenge);rpc(toolError('Connect your own Paksap account to continue.',authChallenge));return;}
        if(!deps.rateLimit('chatgpt-tool',auth.uid,60,60_000)){rpc(toolError('Too many requests. Please try again shortly.'));return;}
        rpc(call(params.name,args,auth.uid));return;
      }
      rpcError(-32601,'Method not found');return;
    }
    json(res,404,{error:'Not found'});
  }
  return {matches,handle};
}
