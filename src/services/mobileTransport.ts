import {Capacitor,CapacitorHttp,type HttpOptions,type HttpResponse} from '@capacitor/core';
import {OFFICIAL_ORIGIN} from './publicOrigin';

/** Installed iOS uses a signed, locally bundled interface. Only its explicit
 * API requests cross the native HTTP bridge, never arbitrary web content.
 * The website and Android's existing HTTPS storage origin keep normal fetch. */
export function bundledIos(locationLike:Pick<Location,'protocol'|'hostname'>|undefined=typeof location==='undefined'?undefined:location,platform=Capacitor.getPlatform()):boolean {
  return platform==='ios'&&locationLike?.protocol==='capacitor:'&&locationLike.hostname==='localhost';
}
export function apiUrl(path:string):string {
  if(!path.startsWith('/api/')||path.includes('\\')||path.includes('#'))throw new TypeError('Only PAKSAP API paths are accepted.');
  const url=new URL(path,OFFICIAL_ORIGIN);
  if(url.origin!==OFFICIAL_ORIGIN||!url.pathname.startsWith('/api/'))throw new TypeError('Invalid PAKSAP API path.');
  return url.href;
}
export function signalingUrl(loc:Pick<Location,'protocol'|'host'|'hostname'>=location,platform=Capacitor.getPlatform()):string {
  return bundledIos(loc,platform)?'wss://paksap.com/ws':(loc.protocol==='https:'?'wss:':'ws:')+'//'+loc.host+'/ws';
}
type NativeRequest=(options:HttpOptions)=>Promise<HttpResponse>;
export async function iosApiFetch(path:string,init:RequestInit={},request:NativeRequest=options=>CapacitorHttp.request(options)):Promise<Response> {
  const url=apiUrl(path),method=(init.method||'GET').toUpperCase();
  if(!['GET','POST','PATCH','PUT','DELETE','HEAD'].includes(method)||init.body!=null&&typeof init.body!=='string')throw new TypeError('Unsupported native API request.');
  if(init.signal?.aborted)throw new DOMException('Request aborted','AbortError');
  const headers=Object.fromEntries(new Headers(init.headers));
  // Neither origin nor cookies are supplied from the local page. Server
  // session authorization and proof of possession remain unchanged.
  for(const key of ['origin','cookie','host','sec-fetch-site','referer'])delete headers[key];
  const operation=request({url,method,headers,data:init.body??undefined,disableRedirects:true,connectTimeout:15000,readTimeout:15000,responseType:'text'});
  let listener:(()=>void)|undefined;
  const aborted=new Promise<never>((_,reject)=>{listener=()=>reject(new DOMException('Request aborted','AbortError'));init.signal?.addEventListener('abort',listener,{once:true});});
  try{
    const native=await Promise.race([operation,aborted]);
    if(native.url&&new URL(native.url).origin!==OFFICIAL_ORIGIN)throw new TypeError('Unexpected API response origin.');
    const resultHeaders=new Headers();
    for(const [key,value] of Object.entries(native.headers??{}))if(key.toLowerCase()!=='set-cookie'&&typeof value==='string')resultHeaders.set(key,value);
    const body=[204,205,304].includes(native.status)||method==='HEAD'?null:typeof native.data==='string'?native.data:JSON.stringify(native.data??null);
    return new Response(body,{status:native.status,headers:resultHeaders});
  }catch(error){if(error instanceof DOMException&&error.name==='AbortError')throw error;throw new TypeError('PAKSAP connection unavailable.',{cause:error});}
  finally{if(listener)init.signal?.removeEventListener('abort',listener);}
}
export function apiFetch(path:string,init?:RequestInit):Promise<Response>{
  return bundledIos()?iosApiFetch(path,init):fetch(path,init);
}
