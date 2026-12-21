// Installation is always initiated by a user gesture and confirmed by the browser.
// Never request installation privileges or attempt to run a downloaded APK.
(() => {
  'use strict';
  let pendingPrompt = null;
  let installing = false;
  let installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ua = navigator.userAgent;
  const embedded = /PAKSAPAndroid\/|PAKSAPDesktop\//.test(ua);
  // Device type is only a recommendation: regular websites cannot enumerate
  // apps installed on an operating system, and nothing is sent to the server.
  const device = /PAKSAPDesktop\//.test(ua) ? 'windows' : /Android|PAKSAPAndroid\//i.test(ua) ? 'android' :
    /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' :
    /CrOS/i.test(ua) ? 'chromeos' : /Windows/i.test(ua) ? 'windows' : /Macintosh|Mac OS/i.test(ua) ? 'macos' :
    /Linux/i.test(ua) ? 'linux' : 'web';
  const deviceLabels = {android:'Android',ios:'iPhone / iPad',windows:'Windows',macos:'Mac',linux:'Linux',chromeos:'Chromebook',web:'web browser'};
  const $ = id => document.getElementById(id);
  const nativeCode = Number(ua.match(/\bPAKSAPNative\/(\d+)\b/)?.[1]);
  const desktopCode = Number(ua.match(/\bPAKSAPDesktop\/(\d+)\b/)?.[1]);
  const nativePackage = ua.match(/\bPAKSAPNativePackage\/(com\.paksap\.(?:app|messenger))(?=\s|$)/)?.[1] || 'com.paksap.messenger';
  const stableCode = value => Number.isSafeInteger(value) && value > 0 && value <= 2100000000;
  let checking = false;
  let lastCheck = 0;

  function renderDevice() {
    const target = $('device-summary');
    const recommendation = $('recommended-device');
    if (target) target.textContent = embedded ? 'You are using the installed PAKSAP application on ' + deviceLabels[device] + '. Check for an in-place update before downloading another copy.' :
      installed ? 'You are using the installed home-screen app. Open it to keep receiving updates without reinstalling.' :
      'Recommended for your device: ' + deviceLabels[device] + '. Already installed? Open your existing app instead of installing another copy.';
    if (recommendation) {
      recommendation.href = '#' + device;
      recommendation.textContent = 'View ' + deviceLabels[device] + ' options';
    }
    const card = $(device === 'macos' ? 'desktop' : device);
    if (card) card.classList.add('recommended');
  }
  async function getReleaseJSON(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const result = await fetch(url, {cache:'no-store',credentials:'omit',signal:controller.signal});
      if (result.status === 404) return {kind:'missing'};
      if (!result.ok) return {kind:'unavailable'};
      return {kind:'ok',data:await result.json()};
    } catch { return {kind:'unavailable'}; }
    finally { clearTimeout(timer); }
  }

  function setDownload(link, available, text) {
    if (!link) return;
    if (available === false) link.setAttribute('aria-disabled','true');
    else link.removeAttribute('aria-disabled');
    if (text) link.textContent = text;
  }

  function renderPackage(platform, reply, availability) {
    const android = platform === 'android';
    const name = android ? 'paksap-android.apk' : 'paksap-windows.zip';
    const link = $(android ? 'download-android-apk' : 'download-windows');
    const card = $(platform + '-release-status');
    if (!card || !link) return;
    const release = reply.kind === 'ok' ? reply.data : null;
    const verified = release && stableCode(release.versionCode) && /^[a-f0-9]{64}$/.test(release.sha256 || '') &&
      (android ? ['com.paksap.app','com.paksap.messenger'].includes(release.packageName) : release.packageName === 'com.paksap.desktop');
    const local = embedded && (android ? device === 'android' && stableCode(nativeCode) : device === 'windows' && stableCode(desktopCode));
    const code = android ? nativeCode : desktopCode;
    const matching = !android || release?.packageName === nativePackage;
    const exists = availability.kind === 'ok' && typeof availability.data?.[name] === 'boolean' ? availability.data[name] : null;
    let title, detail, label;
    if (exists === false) {
      title='Package temporarily unavailable'; detail='Use PAKSAP Web while the installation package is prepared.'; label='Download unavailable';
    } else if (verified) {
      if (local && matching && release.versionCode > code) {
        title='Update available'; detail='Installed build '+code+' · available build '+release.versionCode+'. Update in place; do not uninstall.'; label='Download update';
      } else if (local && matching) {
        title='No newer verified build'; detail='Installed build '+code+' · published build '+release.versionCode+'. Keep your existing installation.'; label='Download package for another device';
      } else if (local && !matching) {
        title='Different installation identity'; detail='This package cannot be confirmed as an in-place update. Keep the existing app and verify an encrypted backup first.'; label='View Android package';
      } else {
        title='Published build '+release.versionCode; detail='Release metadata available. If already installed, check the version inside your existing PAKSAP app before downloading.'; label=android?'Download Android APK':'Download Windows app';
      }
      if (!android) detail+=' Windows package is unsigned.';
    } else if (reply.kind === 'missing') {
      title='No verified newer release announced'; detail=android?'The older APK may still be available, but a safe in-place upgrade has not been established. Use the current web app.':'The older desktop package may still be available. Keep your existing installation and check for a newer verified release later.'; label=android?'Download existing Android APK':'Download existing Windows package';
    } else {
      title='Release check unavailable'; detail='Could not confirm release information. Recheck when connected; do not uninstall your existing app.'; label=android?'Download existing Android APK':'Download Windows app';
    }
    // Insert only plain text; published metadata cannot inject markup or links.
    card.querySelector('strong').textContent = title;
    card.querySelector('p').textContent = detail;
    card.dataset.state = verified && exists !== false ? 'ready' : 'unknown';
    setDownload(link, exists, label);
  }

  async function checkReleases(manual = false) {
    if (checking || (!manual && Date.now()-lastCheck < 30000)) return;
    checking = true; lastCheck = Date.now();
    const message = $('release-check-status');
    if (message) message.textContent = navigator.onLine ? 'Checking official releases…' : 'You are offline. Keep your current installation.';
    try {
      if (!navigator.onLine) return;
      const [android,windows,availability] = await Promise.all([
        getReleaseJSON('/api/downloads/android-release'),
        getReleaseJSON('/api/downloads/windows-release'),
        getReleaseJSON('/api/downloads/availability')
      ]);
      renderPackage('android',android,availability);
      renderPackage('windows',windows,availability);
      const preview = availability.kind === 'ok' && typeof availability.data?.['paksap-android-preview.apk'] === 'boolean' ? availability.data['paksap-android-preview.apk'] : null;
      setDownload($('download-android-preview'),preview,preview===false?'Testing preview unavailable':'Download testing preview');
      if (message) message.textContent = availability.kind !== 'ok' || android.kind === 'unavailable' || windows.kind === 'unavailable' ?
        'Some release details could not be confirmed. Try again later.' :
        'Release information is current. Open your existing app instead of reinstalling.';
    } finally { checking = false; }
  }
  function button() { return document.getElementById('install-web-app'); }
  function status(message) {
    const target = document.getElementById('install-web-status');
    if (target) target.textContent = message;
  }
  function refresh() {
    const b = button();
    if (!b) return;
    b.disabled = embedded || installed || installing;
    b.textContent = installed || embedded ? 'PAKSAP is installed' :
      installing ? 'Waiting for confirmation…' : 'Install home-screen app';
  }
  window.addEventListener('beforeinstallprompt', (event) => {
    if (embedded || installed) return;
    event.preventDefault();
    pendingPrompt = event;
    refresh();
  });
  window.addEventListener('appinstalled', () => {
    pendingPrompt = null;
    installed = true;
    refresh();
    renderDevice();
    status('PAKSAP is installed. Open it from your home screen or app list.');
  });
  document.addEventListener('click', async (event) => {
    if (!(event.target instanceof Element)) return;
    const packageLink=event.target.closest('#download-android-apk,#download-android-preview,#download-windows');
    if (packageLink) {
      if (packageLink.getAttribute('aria-disabled') === 'true') { event.preventDefault(); return; }
      // Native WebViews cannot install external packages. Their trusted bridge
      // opens the official download center in the system browser.
      if (embedded) {
        event.preventDefault();
        if ((device === 'android' && packageLink.id !== 'download-windows') || (device === 'windows' && packageLink.id === 'download-windows')) {
          if (typeof window.PaksapNavigation?.openOfficialUpdate === 'function') window.PaksapNavigation.openOfficialUpdate();
          else status('Open paksap.com/downloads.html in your browser to download this package.');
        } else if ($('release-check-status')) $('release-check-status').textContent='Open paksap.com/downloads.html on the device you want to install.';
      }
      return;
    }
    const iosButton=event.target.closest('#install-ios-app');
    if(iosButton){
      const steps=document.getElementById('install-ios-steps');
      if(steps){steps.hidden=!steps.hidden;iosButton.setAttribute('aria-expanded',String(!steps.hidden));iosButton.textContent=steps.hidden?'Show iPhone installation steps':'Hide installation steps';}
      return;
    }
    if (!event.target.closest('#install-web-app')) return;
    if (embedded || installed || installing) return;
    if (!pendingPrompt) {
      const instructions = document.getElementById('install-web-fallback');
      if (instructions) instructions.hidden = false;
      status('Use your browser’s Install app or Add to Home screen option if the install dialog is unavailable.');
      return;
    }
    const prompt = pendingPrompt;
    pendingPrompt = null;
    installing = true;
    refresh();
    try {
      await prompt.prompt();
      const result = await prompt.userChoice;
      if (result.outcome === 'accepted') {
        // The user accepted the prompt; appinstalled is the completion signal.
        if (!installed) status('Installation requested. Follow the browser’s confirmation.');
      } else status('Installation cancelled. You can continue using PAKSAP in your browser.');
    } catch {
      status('The browser could not open its install dialog. Use its Install app or Add to Home screen option.');
      const instructions = document.getElementById('install-web-fallback');
      if (instructions) instructions.hidden = false;
    } finally {
      installing = false;
      refresh();
    }
  });
  function initialize() {
    // Use the same device preference as the messaging workspace.
    try {
      const theme=localStorage.getItem('paksap-theme')||'system';
      const light=theme==='light'||(theme==='system'&&window.matchMedia('(prefers-color-scheme: light)').matches);
      document.documentElement.dataset.paksapTheme=light?'light':'dark';
    } catch {/* The default blue palette remains readable. */}
    refresh();
    renderDevice();
    if ($('release-check-status')) {
      void checkReleases();
      window.addEventListener('online', () => void checkReleases(true));
      window.addEventListener('focus', () => void checkReleases());
    }
    if (!embedded && 'serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, {once:true});
  else initialize();
})();
