// Capture the browser's one-use prompt before the React workspace mounts.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const ua = navigator.userAgent;
  const embedded = /PAKSAPAndroid\/|PAKSAPDesktop\/|PAKSAPiOS\//.test(ua);
  const apple = /iPhone|iPad|iPod/i.test(ua) || ((/Macintosh/i.test(ua)||navigator.platform==='MacIntel') && navigator.maxTouchPoints > 1);
  const android = !apple && /Android/i.test(ua);
  const platform = apple ? 'ios' : android ? 'android' : /Windows/i.test(ua) ? 'windows'
    : /Macintosh/i.test(ua) ? 'macos' : /CrOS/.test(ua) ? 'chromeos' : /Linux/.test(ua) ? 'linux' : 'web';
  const guidance = {
    ios: 'Install PAKSAP on your iPhone or iPad from Safari today. The App Store version is planned for later.',
    macos: 'Use Add to Dock in Safari or install the web app from Chrome.',
    android: 'Install PAKSAP from Chrome today, or try the independent Android APK preview. The Play Store version is planned for later.',
    windows: 'Choose how to install PAKSAP on your Windows PC.',
    chromeos: 'Install PAKSAP from Chrome and open it from the launcher.',
    linux: 'Install the web app from Chrome or a compatible browser.',
    web: 'Install the web app in a supported browser or choose your device below.'
  };
  const safariMac = /Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Chromium|Edg\//.test(ua);
  let installed = embedded || window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let pendingPrompt = null, installing = false;
  const steps = apple
    ? 'Open paksap.com in Safari. Tap Share, then Add to Home Screen. Turn on Open as Web App if shown and tap Add.'
    : android ? 'Open paksap.com in Chrome. Tap the browser menu, choose Add to Home screen, then tap Install.'
    : safariMac ? 'In Safari, open the File menu and choose Add to Dock. Confirm by clicking Add.'
    : 'Open paksap.com in Chrome or Edge. Use the install icon in the address bar or choose Install PAKSAP from the browser menu. If already installed, open it from your apps.';

  function refresh(){
    const button = $('install-web-app');
    if(button){
      button.disabled = installed || installing;
      button.hidden = false;
      button.textContent = installed ? 'PAKSAP is installed' : installing ? 'Waiting for confirmation…' : apple ? 'How to add to Home Screen' : safariMac ? 'How to add to Dock' : 'Install web app';
    }
    const summary = $('device-summary');
    if(summary) summary.textContent = installed ? 'Use your existing app to open chats and calls. Keep your data when updating.'
      : guidance[platform];
    document.documentElement.toggleAttribute('data-paksap-installed',installed);
  }
  function status(message){
    const target=$('install-web-status');
    if(target) target.textContent=message;
  }
  function showHelp(message){
    const fallback=$('install-web-fallback');
    if(fallback){
      fallback.textContent=message;
      fallback.hidden=false;
      fallback.focus();
      fallback.scrollIntoView({block:'nearest'});
      return;
    }
    // Guide users in place to avoid unloading a live chat or call.
    if($('paksap-install-help'))return;
    const dialog=document.createElement('dialog');
    dialog.id='paksap-install-help';
    dialog.setAttribute('aria-labelledby','install-title');
    const h=document.createElement('h2'), p=document.createElement('p'), done=document.createElement('button');
    h.id='install-title';h.textContent=installed?'PAKSAP is installed':'Install PAKSAP';
    p.textContent=message;
    done.type='button';done.textContent='Done';done.onclick=()=>dialog.close();
    dialog.append(h,p);
    if(!installed){
      const downloads=document.createElement('a');
      downloads.href='/downloads.html';downloads.target='_blank';downloads.rel='noopener';
      downloads.textContent='All installation options';
      dialog.append(downloads);
    }
    dialog.append(done);document.body.append(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    if(typeof dialog.showModal==='function')dialog.showModal();
    else{dialog.setAttribute('open','');done.onclick=()=>dialog.remove();done.focus();}
  }
  window.addEventListener('beforeinstallprompt',event=>{
    if(installed)return;
    event.preventDefault();pendingPrompt=event;refresh();
  });
  window.addEventListener('appinstalled',()=>{
    pendingPrompt=null;installed=true;refresh();
    const fallback=$('install-web-fallback');if(fallback)fallback.hidden=true;
    $('paksap-install-help')?.close();
    status('PAKSAP is installed. Open it from your home screen or apps.');
  });
  document.addEventListener('click',async event=>{
    if(!(event.target instanceof Element))return;
    const entry=event.target.closest('[data-paksap-install]');
    if(entry&&entry.getAttribute('href')?.startsWith('/downloads.html')){
      // Open separately so obtaining an installer does not leave a call or draft.
      if(embedded&&window.PaksapNavigation?.openOfficialUpdate){
        event.preventDefault();window.PaksapNavigation.openOfficialUpdate();
      }else{entry.target='_blank';entry.rel='noopener';}
      return;
    }
    if(embedded&&event.target.closest('[data-native]')){
      event.preventDefault();
      showHelp('Open paksap.com/downloads.html in your device browser to download the app.');
      return;
    }
    const installLink=event.target.closest('#install-web-app,[data-paksap-install]');
    if(!installLink)return;
    if(installLink.hasAttribute?.('data-download-platform'))return;
    const section=installLink.closest('.card');
    if(section&&section.id!=='web'&&(section.id==='desktop'?'macos':section.id)!==platform){
      event.preventDefault();
      showHelp(guidance[section.id==='desktop'?'macos':section.id]+' Open paksap.com on that device to install.');
      return;
    }
    event.preventDefault();
    if(installing)return;
    if(installed){showHelp('This device is already using PAKSAP. To install on another device, open paksap.com there and choose Install.');return;}
    const prompt=pendingPrompt;
    if(apple||safariMac){status('Follow the steps for your browser.');showHelp(steps);return;}
    if(!prompt&&typeof navigator.install!=='function'){
      status('Follow the steps for your browser.');showHelp(steps);return;
    }
    pendingPrompt=null;installing=true;refresh();
    const fallback=$('install-web-fallback');if(fallback)fallback.hidden=true;
    try{
      if(prompt){
        await prompt.prompt();
        const result=await prompt.userChoice;
        if(!installed)status(result.outcome==='accepted'?'Installation requested. Follow the browser’s confirmation.':'Installation cancelled. You can keep using PAKSAP here.');
      }else{
        await navigator.install();
        if(!installed)status('Installation requested. Follow the browser’s confirmation.');
      }
    }catch(error){
      if(error?.name==='AbortError')status('Installation cancelled.');
      else{status('Follow the steps for your browser.');showHelp(steps);}
    }finally{installing=false;refresh();}
  });
  const formats={
    'paksap-mobile.apk':{platform:'android',id:'com.paksap.mobile',label:'Download Android app',note:'Android 8 or later. Open the signed APK and confirm installation. It installs separately from older editions. Keep your original app until you verify your restored backup.'},
    'paksap-setup.exe':{platform:'windows',id:'com.paksap.desktop',label:'Download Windows Setup',note:'Windows x64 with WebView2. Unsigned installer. Keep Windows security enabled. Use the web app if Windows blocks installation.'},
    'paksap-windows.zip':{platform:'windows',id:'com.paksap.desktop',label:'Download Windows ZIP',note:'Portable Windows x64 app with WebView2. Extract the ZIP and open PAKSAP.exe. Unsigned package. Keep Windows security enabled.'}
  };
  let request=0;
  function renderRelease(os,release){
    const button=$('download-'+os),info=$(os+'-release-status');
    if(!button||!info)return;
    const primary=os===platform&&!embedded;
    const targets=primary?[button,$('native-install')]:[button];
    const format=release&&Object.hasOwn(formats,release.file)?formats[release.file]:null;
    const ok=format&&format.platform===os&&release.packageName===format.id&&
      Number.isSafeInteger(release.versionCode)&&release.versionCode>0&&release.versionCode<=2100000000&&
      Number.isSafeInteger(release.size)&&release.size>0&&/^[a-f0-9]{64}$/.test(release.sha256);
    for(const link of targets){
      if(!link)continue;
      link.hidden=!ok;
      if(!ok){link.removeAttribute('href');continue;}
      link.href='/downloads/files/'+release.file+'?build='+release.versionCode;
      link.textContent=format.label+' · '+(release.size/1048576).toFixed(1)+' MB';
    }
    if(primary){
      $('install-web-app').classList.toggle('secondary',!!ok);
      $('native-info').textContent=ok?format.note:'';
    }
    info.textContent=ok?'Build '+release.versionCode+'. '+format.note:'';
    if(ok){
      const details=document.createElement('details'),summary=document.createElement('summary');
      summary.textContent='Verify this download';
      details.append(summary,document.createTextNode('SHA-256 '+release.sha256));
      if(release.mirror){
        const local=document.createElement('a');
        local.href=button.href+'&local=1';local.textContent='Download from the backup server';
        local.setAttribute('data-native','');details.append(document.createElement('br'),local);
      }
      info.append(details);
    }
  }
  function renderIosRelease(release){
    const button=$('download-ios'),info=$('ios-release-status');
    if(!button||!info)return;
    let url=null;
    try{
      const parsed=new URL(release?.storeUrl);
      if(release.packageName==='com.paksap.app'&&Number.isSafeInteger(release.versionCode)&&release.versionCode>0&&release.versionCode<=2100000000&&parsed.origin==='https://apps.apple.com'&&!parsed.username&&!parsed.password&&!parsed.hash&&!parsed.search&&/^\/(?:[a-z]{2}\/)?app\/(?:[a-zA-Z0-9-]+\/)?id[0-9]+$/.test(parsed.pathname))url=parsed.href;
    }catch{}
    for(const link of platform==='ios'?[button,$('native-install')]:[button]){
      if(!link)continue;link.hidden=!url;
      if(url){link.href=url;link.textContent='Install from App Store';link.target='_blank';link.rel='noopener';}
      else link.removeAttribute('href');
    }
    info.textContent=url?'Available through the App Store.':'App Store version is not yet available. Install the web app today.';
    if(platform==='ios')$('native-info').textContent=info.textContent;
  }
  async function nativeReleases(){
    if(!$('download-windows')||embedded)return;
    const serial=++request;
    let catalog=null;
    try{
      const response=await fetch('/api/downloads/catalog',{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
      if(response.ok)catalog=await response.json();
    }catch{/* The web installer remains usable offline. */}
    if(serial!==request)return;
    for(const os of ['android','windows'])renderRelease(os,catalog?.[os]);
    renderIosRelease(catalog?.ios);
    if(catalog&&!catalog.android){$('android-release-status').textContent='Google Play Store version is planned for later. Install the web app now or try the separate APK preview below.';if(platform==='android')$('native-info').textContent=$('android-release-status').textContent;}
    if(!catalog&&['android','windows'].includes(platform))$('native-info').textContent='Could not check app downloads. Reconnect to try again.';
  }
  function initialize(){
    refresh();
    if(!$('install-web-app'))return;
    try{
      const theme=localStorage.getItem('paksap-theme')||'system';
      document.documentElement.dataset.paksapTheme=theme==='light'||(theme==='system'&&window.matchMedia('(prefers-color-scheme: light)').matches)?'light':'dark';
    }catch{}
    void nativeReleases();window.addEventListener('online',nativeReleases);
    if(!embedded&&'serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).catch(()=>{});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initialize,{once:true});else initialize();
})();
