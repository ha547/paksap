import test from 'node:test';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('Android exposes only verified native releases and an explicit web installation',()=>{
  const page=read('public/downloads.html');
  const script=read('public/install-app.js');
  const manifest=read('android/app/src/main/AndroidManifest.xml');
  assert.match(page,/id="download-android" data-native hidden/);
  assert.doesNotMatch(page,/href="[^"]*\.apk/i);
  assert.doesNotMatch(page,/github\.com/i);
  assert.match(page,/id="install-web-app" type="button"/);
  assert.match(script,/document\.addEventListener\('click'/);
  assert.match(script,/await prompt\.prompt\(\)/);
  assert.match(script,/appinstalled/);
  assert.doesNotMatch(manifest,/REQUEST_INSTALL_PACKAGES|MANAGE_EXTERNAL_STORAGE|READ_CONTACTS|READ_SMS|ACCESS_BACKGROUND_LOCATION/);
  assert.match(script,/await navigator\.install\(\)/);
});

test('production release is gated on the verified persistent signing certificate',()=>{
  const ci=read('.github/workflows/ci.yml');
  assert.match(ci,/ANDROID_PUBLIC_READY: \x24\{\{ needs\.verify\.result == 'success' && needs\.verify\.outputs\.android_release_ready == 'true' \}\}/);
  assert.match(ci,/if \[\[ "\$ANDROID_PUBLIC_READY" == true \]\]; then\s+cp android-download\/paksap-android\.apk release-files\//);
  assert.doesNotMatch(ci,/PREVIEW="paksap-android-preview-/);
  assert.match(ci,/mv release-files\/paksap-\{android,mobile\}\.apk/);
  assert.match(ci,/needs\.windows-desktop\.result == 'success'/);
  assert.match(ci,/\[\[ "\$CERT" == "\$PAKSAP_ANDROID_EXPECTED_CERT" \]\]/);
  assert.match(ci,/github\.ref == 'refs\/heads\/main' && secrets\.PAKSAP_ANDROID_KEYSTORE_BASE64/);
  assert.match(ci,/git\/ref\/heads\/main/);
  assert.match(ci,/assembleRelease bundleRelease/);
  assert.match(ci,/public_ready=false/);
});

test('incomplete release signing fails instead of generating a substitute certificate',()=>{
  const temp=mkdtempSync(join(tmpdir(),'paksap-signing-test-'));
  try {
    const result=spawnSync('bash',[new URL('../scripts/prepare-android-signing.sh',import.meta.url).pathname],{
      env:{...process.env,RUNNER_TEMP:temp,GITHUB_ENV:join(temp,'env'),GITHUB_OUTPUT:join(temp,'output'),ANDROID_KEYSTORE_B64:'',ANDROID_KEYSTORE_PASSWORD:'',ANDROID_KEY_ALIAS:'',ANDROID_SIGNER_SHA256:'f'.repeat(64)},encoding:'utf8'
    });
    assert.equal(result.status,1);
    assert.match(result.stderr,/Incomplete persistent signing configuration/);
  } finally { rmSync(temp,{recursive:true,force:true}); }
});

test('certificate parser accepts old and new apksigner formats but rejects ambiguity',()=>{
  const temp=mkdtempSync(join(tmpdir(),'paksap-cert-test-'));
  const file=join(temp,'cert.txt'), sha='a'.repeat(64);
  const check=(log:string)=>{writeFileSync(file,log);return spawnSync('bash',[new URL('../scripts/verify-android-certificate.sh',import.meta.url).pathname,file],{encoding:'utf8'});};
  try {
    for(const signer of ['Signer #1','V2 Signer:','V3.1 Signer:']){
      const result=check('Number of signers: 1\n'+signer+' certificate SHA-256 digest: '+sha+'\n');
      assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.trim(),sha);
    }
    assert.notEqual(check('Number of signers: 2\nV2 Signer: certificate SHA-256 digest: '+sha+'\n').status,0);
    assert.notEqual(check('Number of signers: 1\nV2 Signer: certificate SHA-256 digest: '+sha+'\nV3 Signer: certificate SHA-256 digest: '+'b'.repeat(64)+'\n').status,0);
  } finally {rmSync(temp,{recursive:true,force:true});}
});

test('stable updates preserve the previous public APK package and signer; disposable previews remain separate',()=>{
  const gradle=read('android/app/build.gradle');
  const ci=read('.github/workflows/ci.yml');
  assert.match(gradle,/applicationId \(stable \? existingPackage : "com\.paksap\.messenger\.preview"\)/);
  assert.match(ci,/EXPECTED_PACKAGE="\$\{PAKSAP_ANDROID_RELEASE_PACKAGE:\?\}"[\s\S]+EXPECTED_PACKAGE=com\.paksap\.messenger\.preview/);
  assert.match(ci,/PREVIOUS_CERT" == "\$PAKSAP_ANDROID_EXPECTED_CERT/);
  assert.match(ci,/VERSION_CODE" -gt "\$PAKSAP_ANDROID_PREVIOUS_VERSION/);
  assert.match(ci,/dump badging/);
  assert.match(ci,/github\.event_name == 'workflow_dispatch'/);
  assert.match(read('public/downloads.html'),/Do not remove the old app until you can open and verify your restored messages/);
});
test('owner signing setup requires recoverable backup, rejects pin mismatch and sends secrets via stdin',()=>{
  const script=read('scripts/setup-android-release.sh');
  assert.match(script,/repository certificate is already pinned/);
  assert.match(script,/Local signing key does not match the repository pin/);
  assert.match(script,/BACKED UP/);
  assert.match(script,/sha" == "\$original_cert/);
  assert.doesNotMatch(script,/-genkeypair/);
  assert.match(script,/base64 < "\$keyfile" \| tr -d .* \| gh secret set PAKSAP_ANDROID_KEYSTORE_BASE64/);
  assert.match(script,/printf '%s' "\$STORE_PASSWORD" \| gh secret set PAKSAP_ANDROID_KEYSTORE_PASSWORD/);
  assert.match(script,/gh workflow run ci\.yml --repo "\$repo" --ref main/);
});

test('native permission handling is explicit, scoped to the trusted app and least privilege',()=>{
  const main=read('android/app/src/main/java/com/paksap/app/MainActivity.java');
  const manifest=read('android/app/src/main/AndroidManifest.xml');
  const windows=read('windows/Paksap.Desktop/MainWindow.xaml.cs');
  const ci=read('.github/workflows/ci.yml');
  for(const permission of ['CAMERA','RECORD_AUDIO','POST_NOTIFICATIONS','ACCESS_FINE_LOCATION','ACCESS_COARSE_LOCATION'])assert.match(manifest,new RegExp('android.permission.'+permission));
  assert.doesNotMatch(manifest,/MANAGE_EXTERNAL_STORAGE|READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|READ_CONTACTS|ACCESS_BACKGROUND_LOCATION|FOREGROUND_SERVICE_LOCATION/);
  assert.match(main,/requestPermissions\(needed.toArray/);
  assert.match(main,/onGeolocationPermissionsShowPrompt/);
  assert.match(main,/trusted\(Uri.parse\(origin\)\)/);
  assert.match(windows,/CoreWebView2PermissionKind.Geolocation/);
  // Never allow Google HTML to run in the authenticated, bridge-bearing view.
  assert.match(main,/if \(!request.isForMainFrame\(\)\) return !trusted\(request.getUrl\(\)\)/);
  assert.match(main,/WebView isolated=new WebView\(this\)/);
  assert.match(main,/final WebView player=new WebView\(this\)/);
  assert.doesNotMatch(main,/player\.addJavascriptInterface/);
  assert.doesNotMatch(main,/player\.loadUrl\(APP_URL\+"youtube-player\.html#/);
  assert.match(main,/player\.loadUrl\("https:\/\/m\.youtube\.com\/shorts"\)/);
  assert.match(main,/new ReelsBridge\(\),"PaksapReels"/);
  assert.match(windows,/core\.Navigate\("https:\/\/www\.youtube\.com\/shorts"\)/);
  assert.match(windows,/core\.Settings\.IsWebMessageEnabled = false/);
  assert.match(read('public/youtube-player.html'),/youtube-nocookie\.com\/embed/);
  assert.match(main,/isolated\.setWebViewClient/);
  assert.doesNotMatch(main,/isolated\.addJavascriptInterface/);
  assert.match(windows,/mapUri.Host == "www.google.com"/);
  assert.match(main,/ACTION_APPLICATION_DETAILS_SETTINGS/);
  assert.match(main,/if\(!foreground\|\|!trustedPage\)return "unavailable"/);
  assert.match(main,/trusted\(request.getOrigin\(\)\)/);
  assert.match(windows,/CoreWebView2PermissionKind.Notifications/);
  assert.match(windows,/MessageBoxButton.YesNo/);
  assert.match(ci,/NSCameraUsageDescription/);
  assert.match(ci,/NSMicrophoneUsageDescription/);
});

test('Android Back and predictive gesture navigate inside PAKSAP; only confirmed exit returns to the launcher',()=>{
  const main=read('android/app/src/main/java/com/paksap/app/MainActivity.java');
  const manifest=read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest,/android:enableOnBackInvokedCallback="true"/);
  assert.match(main,/registerOnBackInvokedCallback\(OnBackInvokedDispatcher.PRIORITY_DEFAULT,appBackCallback\)/);
  assert.match(main,/unregisterOnBackInvokedCallback\(appBackCallback\)/);
  assert.match(main,/onBackPressed\(\)\{navigateBack\(\);\}/);
  assert.match(main,/dispatchEvent\(new Event\('paksap:navigate-back'\)\)/);
  assert.doesNotMatch(main,/super\.onBackPressed/);
  assert.match(main,/new AppNavigation\(\),"PaksapNavigation"/);
  assert.match(main,/home.addCategory\(Intent.CATEGORY_HOME\)/);
  assert.match(main,/startActivity\(home\)/);
  assert.match(main,/finishAndRemoveTask\(\)/);
  assert.match(main,/setNegativeButton\("Cancel",null\)\.setPositiveButton\("Exit",\(dialog,which\)->exitToHome\(\)\)/);
});

test('launcher prefers transparent faceted mark on platforms that permit it; Apple uses an opaque blue tile',()=>{
  const manifest=JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.id,'/');assert.equal(manifest.icons.length,2);assert.ok(manifest.icons.every((icon:{src:string;purpose:string})=>icon.purpose==='any'&&icon.src.endsWith('?v=3')));
  assert.doesNotMatch(read('android/app/src/main/AndroidManifest.xml'),/android:roundIcon/);
  assert.match(read('index.html'),/apple-touch-icon.*paksap-maskable-512.png\?v=3/);
  assert.match(read('windows/Paksap.Desktop/Paksap.Desktop.csproj'),/ApplicationIcon>paksap.ico/);
  assert.match(read('windows/Paksap.Desktop/MainWindow.xaml'),/Icon="paksap.ico"/);
  assert.doesNotMatch(read('android/app/src/main/res/values/colors.xml'),/#00A884/i);
});

test('downloads are available on installed sign-in, signed-in workspace and settings',()=>{
  const page=read('public/downloads.html'),panel=read('src/components/AppDownloads.tsx');
  const auth=read('src/components/AuthGate.tsx'),workspace=read('src/App.tsx'),settings=read('src/components/SettingsView.tsx');
  assert.match(auth,/id="paksap-downloads-link" href="\/downloads.html"/);
  assert.match(auth,/<AppDownloads\/>/);
  assert.doesNotMatch(auth,/!installed&&<AppDownloads/);
  assert.match(workspace,/href="\/downloads.html" data-paksap-install aria-label="Install PAKSAP"/);
  assert.match(settings,/<AppDownloads\/>/);
  for(const id of ['android','ios','windows','macos','linux','chromeos','web']){
    assert.ok(panel.includes("id:'"+id+"'"),'Missing platform '+id);
    assert.ok(page.includes('id="'+id+'"'),'Missing download section '+id);
    assert.ok(page.includes('href="#'+id+'"'),'Missing platform navigation '+id);
  }
});

test('Reels Back dismisses the isolated viewer and rejects YouTube home history on Android and Windows',()=>{
  const main=read('android/app/src/main/java/com/paksap/app/MainActivity.java');
  const windows=read('windows/Paksap.Desktop/MainWindow.xaml.cs');
  assert.match(main,/private void navigateBack\(\)\{[\s\S]*?if\(youtubeDialog!=null\)\{dismissYouTube\(\);return;\}/);
  assert.match(main,/setOnKeyListener\([\s\S]*?KeyEvent\.KEYCODE_BACK[\s\S]*?returnToPaksap\.run\(\)/);
  assert.match(main,/if\(Build.VERSION.SDK_INT>=33\)shown\.getOnBackInvokedDispatcher\(\)\.registerOnBackInvokedCallback/);
  assert.match(main,/doUpdateVisitedHistory[\s\S]*?returnIfOutsideShorts\(view,url\)/);
  assert.match(main,/onPageStarted[\s\S]*?returnIfOutsideShorts\(view,url\)/);
  assert.match(windows,/core\.SourceChanged[\s\S]*?ReturnIfOutsideShorts\(core.Source\)/);
  assert.match(windows,/Key\.BrowserBack/);
  assert.match(main,/Back to Paksap/);
  assert.match(windows,/Back to Paksap/);
});

test('in-app Home, redirects and new-window destinations never become a second homepage',()=>{
  const main=read('android/app/src/main/java/com/paksap/app/MainActivity.java');
  const windows=read('windows/Paksap.Desktop/MainWindow.xaml.cs');
  assert.match(main,/"youtube.com".equals\(url.getHost\(\)\)/);
  assert.match(main,/private boolean returnIfOutsideShorts[\s\S]*?allowedReelsPage\(url,false\)[\s\S]*?view.setVisibility\(android.view.View.INVISIBLE\)[\s\S]*?view.post\(returnToPaksap\)/);
  assert.match(main,/onPageCommitVisible[\s\S]*?returnIfOutsideShorts\(view,url\)/);
  assert.match(main,/onPageFinished[\s\S]*?returnIfOutsideShorts\(view,url\)/);
  assert.match(windows,/uri.Host == "youtube.com"/);
  assert.match(windows,/viewer.Visibility = Visibility.Hidden/);
  assert.match(windows,/core.HistoryChanged[\s\S]*?ReturnIfOutsideShorts\(core.Source\)/);
  assert.match(windows,/core.NewWindowRequested[\s\S]*?ReturnIfOutsideShorts\(e.Uri\)/);
  assert.match(read('android/app/build.gradle'),/versionCode\s*=\s*\(System.getenv\("PAKSAP_ANDROID_VERSION_CODE"\) \?: "19"\).toInteger\(\)/);
});

test('official public origin is the default across device releases; legacy storage remains opt-in',async()=>{
  const {OFFICIAL_ORIGIN,LEGACY_ORIGIN,publicOrigin,samePaksapOrigin}=await import('../src/services/publicOrigin');
  assert.equal(OFFICIAL_ORIGIN,'https://paksap.com');
  assert.equal(publicOrigin(LEGACY_ORIGIN),OFFICIAL_ORIGIN);
  assert.equal(publicOrigin('http://localhost:3000'),'http://localhost:3000');
  assert.equal(publicOrigin('https://paksap.com.example.com'),'https://paksap.com.example.com');
  assert.equal(samePaksapOrigin(LEGACY_ORIGIN,OFFICIAL_ORIGIN),true);
  assert.equal(samePaksapOrigin('https://evil.example',OFFICIAL_ORIGIN),false);
  const main=read('android/app/src/main/java/com/paksap/app/MainActivity.java');
  const windows=read('windows/Paksap.Desktop/MainWindow.xaml.cs');
  const recovery=read('src/components/DomainRecovery.tsx');
  assert.match(main,/String HOST = "paksap.com"/);
  assert.match(main,/activeHost = HOST/);
  assert.match(main,/switchDomain\(boolean legacy\)/);
  assert.match(main,/activeHost=LEGACY_STORAGE_HOST/);
  assert.match(main,/activeHost=HOST/);
  assert.match(windows,/OfficialOrigin = "https:\/\/paksap.com"/);
  assert.match(windows,/activeOrigin = OfficialOrigin/);
  assert.match(windows,/activeOrigin = LegacyStorageOrigin/);
  assert.match(windows,/SaveSettings\(activeOrigin\)/);
  assert.match(windows,/ProcessStartInfo\(OfficialOrigin\+"\/downloads.html#windows"\)/);
  assert.match(recovery,/window.confirm/);
  assert.match(recovery,/Recover previous local data/);
  assert.doesNotMatch(recovery,/deleteDatabase|localStorage.clear|\.removeItem/);
  assert.doesNotMatch(read('.github/workflows/ci.yml'),/paksap-production\.up\.railway\.app/);
});

test('download center presents platform-specific update, repair and backup controls',()=>{
  const page=read('public/downloads.html'),script=read('public/install-app.js'),panel=read('src/components/AppDownloads.tsx');
  assert.doesNotMatch(page,/id="check-releases"/);
  for(const id of ['install-web-app','install-web-status','windows-release-status','repair','download-windows'])assert.ok(page.includes('id="'+id+'"'),id);
  assert.match(page,/Install PAKSAP/);
  assert.match(page,/Never uninstall, clear app data/);
  assert.match(panel,/downloads\.html#repair/);
  assert.doesNotMatch(script,/paksap-android-preview|paksap-android\.apk/);
  assert.match(script,/api\/downloads\/catalog/);
  assert.match(script,/release\.packageName===format\.id/);
  assert.match(script,/credentials:'omit'/);
  assert.doesNotMatch(script,/registration\.update\(\)/);
  assert.match(read('src/services/appUpdates.ts'),/registration\.update\(\)/);
  assert.match(read('index.html'),/install-app\.js/);
  assert.match(script,/openOfficialUpdate\(\)/);
  assert.doesNotMatch(script,/deleteDatabase|localStorage\.clear|caches\.delete|ACTION_DELETE|uninstallPackage/);
});

test('the same Install action works on phones and desktops and never prompts automatically',async()=>{
  class Button {
    hidden=true;disabled=false;textContent='';id='install-web-app';
    platform='';
    hasAttribute(name:string){return name==='data-download-platform'&&!!this.platform;}
    getAttribute(){return this.platform;}
    focus(){} scrollIntoView(){} close(){}
    closest(selector:string){return selector.includes('#install-web-app')?this:null;}
  }
  async function run(ua:string,native=false){
    const elements=new Map<string,Button>();
    const element=(id:string)=>{if(!elements.has(id))elements.set(id,new Button());return elements.get(id)!;};
    const handlers:Record<string,(event?:any)=>any>={};
    const addEventListener=(name:string,fn:(e?:any)=>any)=>{handlers[name]=fn;};
    let prompts=0;
    const window={matchMedia:()=>({matches:false}),addEventListener};
    const document={readyState:'complete',documentElement:{dataset:{},toggleAttribute:()=>{}},getElementById:(id:string)=>id==='download-windows'?null:element(id),addEventListener};
    runInNewContext(read('public/install-app.js'),{window,document,Element:Button,location:{protocol:'https:'},localStorage:{getItem:()=>null},
      navigator:{userAgent:ua,install:native?async()=>{prompts++;}:undefined}});
    const click=()=>handlers.click({target:element('install-web-app'),preventDefault(){}});
    assert.equal(prompts,0);
    await click();
    if(native){assert.equal(prompts,1);return;}
    const guide=element('install-web-fallback');
    assert.equal(guide.hidden,false);
    assert.match(guide.textContent,ua.includes('iPhone')?/Share, then Add to Home Screen/:ua.includes('Android')?/Chrome.*Add to Home screen/:/address bar/);
    handlers.beforeinstallprompt({preventDefault(){},prompt:async()=>{prompts++;},userChoice:Promise.resolve({outcome:'dismissed'})});
    assert.equal(prompts,0);
    const tile=new Button();
    tile.platform=ua.includes('Android')?'ios':'android';
    await handlers.click({target:tile,preventDefault(){assert.fail('other devices should open the downloads page');}});
    assert.equal(prompts,0);
    tile.platform=ua==='iPhone'?'ios':ua.toLowerCase()==='cros'?'chromeos':ua.toLowerCase();
    await handlers.click({target:tile,preventDefault(){}});
    assert.equal(prompts,0);
    await click();
    if(ua==='iPhone'){assert.equal(prompts,0);assert.match(guide.textContent,/Share/);return;}
    assert.equal(prompts,1);assert.match(element('install-web-status').textContent,/cancelled/);
    await click();assert.equal(prompts,1);
    handlers.appinstalled();assert.equal(element('install-web-app').disabled,true);
  }
  for(const ua of ['iPhone','Android','Windows','Linux','CrOS'])await run(ua);
  await run('Chrome',true);
});
