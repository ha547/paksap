// CI generates the Capacitor project on every build. Only edit generated iOS files.
import {readFileSync,writeFileSync} from 'node:fs';
if(process.env.CAPACITOR_PLATFORM_NAME!=='ios')process.exit(0);
const root='ios/App/App/';
const plist=root+'Info.plist', controller=root+'CapacitorView.swift',configFile=root+'capacitor.config.json';
let info=readFileSync(plist,'utf8');
if(!/<key>UIBackgroundModes<\/key>\s*<array>[^]*?<string>audio<\/string>/.test(info)){
  info=info.includes('<key>UIBackgroundModes</key>')?
    info.replace(/(<key>UIBackgroundModes<\/key>\s*<array>)/,'$1\n        <string>audio</string>'):
    info.replace('</dict>\n</plist>','    <key>UIBackgroundModes</key>\n    <array><string>audio</string></array>\n</dict>\n</plist>');
}
if(!info.includes('<string>audio</string>'))throw Error('Cannot enable iOS background audio');
writeFileSync(plist,info);
// Calls and account APIs use same-origin sessions. Do not load them from capacitor://localhost.
const config=JSON.parse(readFileSync(configFile,'utf8'));
config.server={...config.server,url:'https://paksap.com',cleartext:false};
config.ios={...config.ios,appendUserAgent:'PAKSAPiOS/1'};
writeFileSync(configFile,JSON.stringify(config,null,2));
const source=readFileSync(controller,'utf8');
if(!source.includes('class PaksapCallController')){
  if(!source.includes('CAPBridgeViewController()'))throw Error('Unexpected Capacitor view template');
  writeFileSync(controller,source.replace('CAPBridgeViewController()','PaksapCallController()')+
    '\n'+readFileSync(new URL('./PaksapCallController.swift',import.meta.url),'utf8'));
}
