// Include every public build asset, including lazy-loaded chunks, in one
// immutable release. Do not include API responses, downloads or user data.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {buildDeviceDiscovery} from './build-device-discovery.mjs';
const dist=resolve('dist');
buildDeviceDiscovery(dist);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const pages=['index.html','offline.html','downloads.html','device-p2p.html','device-discovery.html','exit.html','install-app.js','manifest.webmanifest','paksap-icon-192.png','paksap-icon-512.png','paksap-maskable-512.png'];
function files(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?files(join(dir,entry.name)):[join(dir,entry.name)]);}
const paths=[...pages,...['assets','src/assets'].flatMap(dir=>files(join(dist,dir)).map(file=>relative(dist,file).split('\\').join('/')))].sort();
const worker=readFileSync(join(dist,'sw.js'),'utf8');
const indexPath=join(dist,'index.html');
const index=readFileSync(indexPath,'utf8');
const markerTag='<meta name="paksap-shell-release" content="dev"';
if(!index.includes(markerTag))throw Error('Missing shell release marker');
const fingerprint=()=>paths.map(path=>['/'+path,hash(readFileSync(join(dist,path)))]);
const version=hash(worker+JSON.stringify(fingerprint())).slice(0,24);
writeFileSync(indexPath,index.replace(markerTag,`<meta name="paksap-shell-release" content="${version}"`));
// Validate the exact HTML sent to devices, now including its release ID.
const assets=fingerprint();
// Outside the precache so a running app can see a newer site version.
writeFileSync(join(dist,'shell-version.txt'),version);
const marker='/*__PAKSAP_OFFLINE_MANIFEST__*/';
if(!worker.includes(marker))throw Error('Offline worker manifest marker missing');
writeFileSync(join(dist,'sw.js'),worker.replace(marker, 'const RELEASE='+JSON.stringify({version,assets})+';'));
console.log('Offline shell '+version+': '+assets.length+' verified public assets');
