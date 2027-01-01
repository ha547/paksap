import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
export function renderDeviceDiscovery(directory){
 const source=readFileSync(join(directory,'device-p2p.html'),'utf8');
 const node=readFileSync(join(directory,'paksap-discovery-node.mjs'),'utf8');
 const client=readFileSync(new URL('./device-discovery-client.js',import.meta.url),'utf8');
 const protocol=node.split('// DISCOVERY_PROTOCOL_START')[1].split('// DISCOVERY_PROTOCOL_END')[0];
 let s=source;
 function replace(old,value){if(!s.includes(old))throw Error('Missing discovery integration: '+old.slice(0,80));s=s.replace(old,value);}
 replace("connect-src 'none'","connect-src https: http://127.0.0.1:* http://localhost:* http://[::1]:*");
 replace('<a id="automatic-device-discovery" href="device-discovery.html">Automatic ID calling</a>','');
 replace('<title>Paksap • Device-to-device</title>','<title>Paksap • Automatic device discovery</title>\n<meta name="paksap-discovery-host" content="client">');
 replace('No account server or media relay in this mode','Optional peer-operated discovery · no media relay');
 replace('href="device-p2p.html" download="Paksap-Device-P2P.html"','href="device-discovery.html" download="Paksap-Device-Discovery.html"');
 replace('Save standalone app','Save discovery app');
 replace('1. Exchange device addresses','1. Device IDs and contacts');
 replace('<div class="grid">','<div class="grid">\n<section class="panel wide"><h2>Automatic ID calling</h2><p>Connect to discovery nodes hosted by participating users. Your device remembers an approved network and reconnects automatically. Open a signed setup link to join without typing node addresses. No default node, account server, TURN, or third-party media relay is used. The nodes see public IDs and routing metadata; call negotiation is encrypted to the recipient.</p><label class="field" for="discovery-nodes">Peer-operated node origins (filled automatically by a trusted setup link or your own node)</label><textarea id="discovery-nodes" placeholder="https://your-peer-node.example" spellcheck="false" autocomplete="off"></textarea><div class="row"><button id="discovery-enable" class="primary" disabled>Enable discovery</button><button id="discovery-disable" disabled>Disable discovery</button><button id="share-setup" disabled>Share automatic setup link</button><a href="paksap-discovery-node.mjs" download>Download user-operated node</a><a href="device-p2p.html">Manual offline mode</a></div><label class="row" style="margin-top:12px"><input type="checkbox" id="remember-discovery" checked> Automatically reconnect on this device after I enable discovery</label><p class="note" id="setup-review" hidden></p><details style="margin-top:12px"><summary>Run your own discovery node</summary><p>Download the node and both HTML applications into one folder. With Node.js 24+, run <code>node paksap-discovery-node.mjs</code> and open <code>http://localhost:8787</code> for a local test. Worldwide access needs your own reachable HTTPS endpoint, a trusted TLS certificate and inbound network access. Use Share automatic setup link to let a contact configure their device and approve the network once. A node-hosted page fills its own origin automatically. Open the discovery page from HTTPS or the local node, not from a file URL.</p><p><a href="device-p2p.html" download>Download manual app</a> · <a href="device-discovery.html" download>Download discovery app</a></p></details><p id="discovery-status" role="status">Discovery off. No node requests are being made.</p><div id="incoming-ring" hidden class="status"><strong id="incoming-label"></strong><div class="row"><button id="ring-accept" class="primary">Accept call</button><button id="ring-decline">Decline</button></div></div></section>');
 replace('<button class="primary" id="create" disabled>Create call invitation</button>','<div class="row"><button class="primary" id="auto-call" disabled>Call by device ID</button><button id="create" disabled>Create manual invitation</button></div>');
 replace('// PROTOCOL_END','// PROTOCOL_END\n'+protocol);
 replace('el(\'lan\').disabled=!!active}',"el('lan').disabled=!!active;meshUI()}");
 replace("el('create').onclick=()=>task(async()=>{","async function createInvitation(automatic=false){if(!newCallAllowed())throw Error('Finish the regular Paksap call or unlock the app first.');");
 replace("const other=peer(),mode=el('mode').value,c=await newCall('outgoing',crypto.randomUUID(),mode,other);","const other=peer(),mode=el('mode').value,c=await newCall('outgoing',crypto.randomUUID(),mode,other);c.automatic=automatic;");
 replace("deadline(c,TTL);status('Invitation ready. Send it privately to your contact, then paste their signed answer.');","deadline(c,automatic?90000:TTL);if(automatic){await meshSend(invitation);if(active===c)status('Ringing verified device. Waiting for acceptance…');}else status('Invitation ready. Send it privately to your contact, then paste their signed answer.');");
 replace("});\nel('apply').onclick=()=>task(async()=>{\n const raw=el('received').value.trim(),other=active?.other||peer(),p=await verifyInvite(raw,identity.address,other);","}\nel('create').onclick=()=>task(()=>createInvitation(false));\nasync function applyInvitation(raw,other,automatic=false){\n if(!active&&!newCallAllowed())throw Error('Finish the regular Paksap call or unlock the app first.');\n const p=await verifyInvite(raw,identity.address,other);");
 replace("const c=await newCall('incoming',p.callId,p.mode,p.from);","const c=await newCall('incoming',p.callId,p.mode,p.from);c.automatic=automatic;");
 replace("deadline(c,TTL);status('Signed answer ready. Send it privately to your contact.');","deadline(c,automatic?45000:TTL);if(automatic){await meshSend(answer);if(active===c)status('Signed answer sent. Connecting directly…');}else status('Signed answer ready. Send it privately to your contact.');");
 replace("});\nasync function localMediaSelfTest(){","}\nel('apply').onclick=()=>task(()=>applyInvitation(el('received').value.trim(),active?.other||peer(),false));\nasync function localMediaSelfTest(){");
 replace(" return false;\n}\nasync function startRecovery(c)"," if(c.automatic&&meshOnline()){void meshSend(raw).catch(()=>{if(active===c)status('Discovery recovery could not reach the contact. Try reconnect or manual invitation.');});return true;}\n return false;\n}\nasync function startRecovery(c)");
 replace("window.addEventListener('pagehide',()=>{if(active)stop(false);});","window.addEventListener('pagehide',()=>{if(active)stop(false);});\n"+client);
 replace("}catch(e){status(e.message);}update();})();","}catch(e){status(e.message);}await initDiscovery();update();})();");
 replace("el('self-test').onclick=()=>task(localMediaSelfTest);","el('self-test').onclick=()=>task(()=>{if(!newCallAllowed())throw Error('Finish the regular Paksap call first.');return localMediaSelfTest();});");
 return s;
}
export function buildDeviceDiscovery(directory=resolve('dist')){
 writeFileSync(join(directory,'device-discovery.html'),renderDeviceDiscovery(directory));
}
if(process.argv[1]?.endsWith('build-device-discovery.mjs'))buildDeviceDiscovery(process.argv[2]||resolve('dist'));
