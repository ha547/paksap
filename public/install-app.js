// Capture the browser's one-use prompt before the React workspace mounts.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const ua = navigator.userAgent;
  const embedded = /PAKSAPAndroid\/|PAKSAPDesktop\/|PAKSAPiOS\//.test(ua);
  const apple = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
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
      button.textContent = installed ? 'PAKSAP is installed' : installing ? 'Waiting for confirmation…' : 'Install PAKSAP';
    }
    const summary = $('device-summary');
    if(summary) summary.textContent = installed ? 'Use your existing app to open chats and calls. Keep your data when updating.'
      : apple ? 'Add PAKSAP to your iPhone or iPad Home Screen using Safari.'
      : android ? 'Open your chats and calls from your Android home screen.'
      : 'Open your chats and calls in a separate window on your desktop.';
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
    const windows=event.target.closest('#download-windows');
    if(windows){
      if(windows.getAttribute('aria-disabled')==='true'){event.preventDefault();return;}
      if(embedded){event.preventDefault();if(/PAKSAPDesktop\//.test(ua)&&window.PaksapNavigation?.openOfficialUpdate)window.PaksapNavigation.openOfficialUpdate();
        else showHelp('Open paksap.com on your Windows computer to install PAKSAP.');}
      return;
    }
    const ios=event.target.closest('#install-ios-app');
    if(ios){
      const list=$('install-ios-steps');
      list.hidden=!list.hidden;ios.setAttribute('aria-expanded',String(!list.hidden));
      ios.textContent=list.hidden?'Show iPhone installation steps':'Hide installation steps';
      return;
    }
    const installLink=event.target.closest('#install-web-app,[data-paksap-install]');
    if(!installLink)return;
    if(installLink.hasAttribute?.('data-download-platform')){
      if(installed)return;
      const target=installLink.getAttribute('data-download-platform');
      if(!(apple&&target==='ios'||android&&target==='android'||target==='web'||
        !apple&&!android&&(target==='windows'&&/Windows/.test(ua)||target==='macos'&&/Macintosh/.test(ua)||
        target==='linux'&&/Linux/.test(ua)||target==='chromeos'&&/CrOS/.test(ua))))return;
    }
    event.preventDefault();
    if(installing)return;
    if(installed){showHelp('This device is already using PAKSAP. To install on another device, open paksap.com there and choose Install.');return;}
    const prompt=pendingPrompt;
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
  async function windowsRelease(){
    const link=$('download-windows'),card=$('windows-release-status');
    if(!link||!card)return;
    const get=async url=>{
      const res=await fetch(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000)});
      return res.ok?res.json():null;
    };
    try{
      const [release,availability]=await Promise.all([get('/api/downloads/windows-release'),get('/api/downloads/availability')]);
      if(availability?.['paksap-windows.zip']===false){
        link.setAttribute('aria-disabled','true');link.textContent='Desktop package unavailable';
      }else link.removeAttribute('aria-disabled');
      const verified=release?.packageName==='com.paksap.desktop'&&/^[a-f0-9]{64}$/.test(release.sha256)&&Number.isSafeInteger(release.versionCode)&&release.versionCode>0;
      const code=Number(ua.match(/PAKSAPDesktop\/(\d+)/)?.[1]);
      card.querySelector('strong').textContent=verified?'Windows build '+release.versionCode:'Windows desktop';
      card.querySelector('p').textContent=(verified&&code&&release.versionCode>code?'A newer build is available. ':'')+'Unsigned Windows package. Keep Windows security enabled.';
    }catch{card.querySelector('p').textContent='Release details are unavailable. Try again when connected.';}
  }
  function initialize(){
    refresh();
    if(!$('install-web-app'))return;
    try{
      const theme=localStorage.getItem('paksap-theme')||'system';
      document.documentElement.dataset.paksapTheme=theme==='light'||(theme==='system'&&window.matchMedia('(prefers-color-scheme: light)').matches)?'light':'dark';
    }catch{}
    void windowsRelease();window.addEventListener('online',windowsRelease);
    if(!embedded&&'serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).catch(()=>{});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initialize,{once:true});else initialize();
})();
