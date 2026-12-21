import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {installedAppKind,uninstallInstructions,requestCurrentDeviceUninstall,currentInstalledApp} from '../src/services/installedApp.ts';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('uninstall is hidden in ordinary browsers on all platforms',()=>{
  for(const ua of ['Windows NT','Macintosh','iPhone','Android','CrOS','Linux','PAKSAPDesktop/2','PAKSAPAndroid/5'])
    assert.equal(installedAppKind({userAgent:ua,standalone:false}),null);
});
test('installed shells and home-screen apps are identified correctly',()=>{
  assert.equal(installedAppKind({userAgent:'Android PAKSAPAndroid/5',standalone:false,androidBridge:true}),'android-native');
  assert.equal(installedAppKind({userAgent:'Windows PAKSAPDesktop/2',standalone:false,desktopBridge:true}),'windows-native');
  assert.equal(installedAppKind({userAgent:'iPhone',standalone:false,nativePlatform:'ios'}),'ios');
  assert.equal(installedAppKind({userAgent:'iPhone',standalone:true}),'ios');
  assert.equal(installedAppKind({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5,standalone:true}),'ios');
  assert.equal(installedAppKind({userAgent:'Android',standalone:true}),'android-web');
  assert.equal(installedAppKind({userAgent:'Macintosh',standalone:true}),'mac-web');
  for(const ua of ['Windows NT','Linux','CrOS'])assert.equal(installedAppKind({userAgent:ua,standalone:true}),'desktop-web');
  assert.match(uninstallInstructions('ios'),/Home Screen/);
  assert.match(uninstallInstructions('windows-native'),/portable ZIP/);
});
test('uninstall section is single-device and wired to settings, native removal targets only own package',()=>{
  const section=read('src/components/ApplicationManagement.tsx');
  assert.match(section,/if \(!kind\) return null/);
  assert.match(section,/Uninstall from this device/);
  assert.doesNotMatch(section,/Uninstall from all/);
  assert.match(read('src/components/SettingsView.tsx'),/<ApplicationManagement\/>/);
  const main=read('android/app/src/main/java/com/paksap/app/MainActivity.java');
  assert.match(main,/uninstallApp\(\)[\s\S]*?if\(!foreground\|\|!screenCapturePage/);
  assert.match(main,/Intent.ACTION_DELETE,Uri.parse\("package:"\+getPackageName\(\)\)/);
  assert.match(read('android/app/src/main/AndroidManifest.xml'),/REQUEST_DELETE_PACKAGES/);
  const xaml=read('windows/Paksap.Desktop/MainWindow.xaml');
  assert.doesNotMatch(xaml,/ServerAddress|Open in browser|StatusText/);
  assert.match(read('windows/Paksap.Desktop/MainWindow.xaml.cs'),/paksap:uninstall/);
});

test('the uninstall action calls only the local native bridge or displays platform instructions',()=>{
  const prevWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
  const prevNavigator=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  let android=0, settings=0; const desktop:unknown[]=[];
  const w={matchMedia:()=>({matches:false}),PaksapNavigation:{exitApp(){},uninstallApp(){android++;}},PaksapPermissions:{openSettings(){settings++;}},chrome:{webview:{postMessage(message:unknown){desktop.push(message);}}}};
  const n={userAgent:'Android PAKSAPAndroid/5',platform:'Linux',maxTouchPoints:5};
  try{
    Object.defineProperty(globalThis,'window',{configurable:true,value:w});
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:n});
    assert.equal(currentInstalledApp(),'android-native');
    requestCurrentDeviceUninstall('android-native');
    assert.equal(android,1);
    assert.equal(settings,0);
    // Older APKs without the new bridge open only their own app settings.
    delete (w.PaksapNavigation as Partial<typeof w.PaksapNavigation>).uninstallApp;
    requestCurrentDeviceUninstall('android-native');
    assert.equal(settings,1);
    n.userAgent='Windows PAKSAPDesktop/2';
    w.PaksapNavigation.uninstallApp=()=>w.chrome.webview.postMessage({type:'paksap:uninstall'});
    assert.equal(currentInstalledApp(),'windows-native');
    requestCurrentDeviceUninstall('windows-native');
    assert.deepEqual(desktop,[{type:'paksap:uninstall'}]);
    n.userAgent='Windows PAKSAPDesktop/1';
    delete (w.PaksapNavigation as Partial<typeof w.PaksapNavigation>).uninstallApp;
    requestCurrentDeviceUninstall('windows-native');
    assert.equal(desktop.length,1);
    n.userAgent='iPhone';
    assert.match(requestCurrentDeviceUninstall('ios'),/Home Screen/);
    assert.equal(desktop.length,1);
  }finally{
    if(prevWindow)Object.defineProperty(globalThis,'window',prevWindow);else Reflect.deleteProperty(globalThis,'window');
    if(prevNavigator)Object.defineProperty(globalThis,'navigator',prevNavigator);else Reflect.deleteProperty(globalThis,'navigator');
  }
});

test('official support email is visible from sign-in, settings and downloads',()=>{
  const email='infopaksap@gmail.com';
  const support=read('src/components/HelpSupport.tsx');
  assert.ok(support.includes(email));
  assert.match(support,/mailto:/);
  assert.match(support,/Copy email/);
  for(const path of ['src/components/AuthGate.tsx','src/components/SettingsView.tsx'])
    assert.match(read(path),/<HelpSupport\/>/);
  assert.ok(read('public/downloads.html').includes('mailto:'+email));
  assert.ok(read('android/app/src/main/java/com/paksap/app/MainActivity.java').includes('mailto:'+email));
  assert.ok(read('windows/Paksap.Desktop/MainWindow.xaml.cs').includes('mailto:'+email));
});
