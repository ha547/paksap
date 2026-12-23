/** Identify an installed shell, never a normal browser tab merely because it runs on a supported OS. */
export type InstalledAppKind = 'android-native' | 'windows-native' | 'ios' | 'android-web' | 'mac-web' | 'desktop-web';
export interface InstallEnvironment {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone: boolean;
  androidBridge?: boolean;
  desktopBridge?: boolean;
  nativePlatform?: string;
}
export function installedAppKind(env: InstallEnvironment): InstalledAppKind | null {
  if (env.androidBridge || env.nativePlatform === 'android') return 'android-native';
  if (env.desktopBridge && /PAKSAPDesktop\//.test(env.userAgent)) return 'windows-native';
  if (env.nativePlatform === 'ios') return 'ios';
  if (!env.standalone) return null;
  if (/iPhone|iPad|iPod/i.test(env.userAgent) || (env.platform === 'MacIntel' && (env.maxTouchPoints ?? 0) > 1)) return 'ios';
  if (/Android/i.test(env.userAgent)) return 'android-web';
  if (/Macintosh|Mac OS X/i.test(env.userAgent)) return 'mac-web';
  return 'desktop-web';
}
type NativeWindow = Window & {
  PaksapNavigation?: {exitApp?: () => void; uninstallApp?: () => void};
  PaksapPermissions?: {openSettings?: () => void};
  chrome?: {webview?: {postMessage: (message: unknown) => void}};
  Capacitor?: {isNativePlatform?: () => boolean; getPlatform?: () => string};
};
export function currentInstalledApp(): InstalledAppKind | null {
  const w = window as NativeWindow;
  const n = navigator as Navigator & {standalone?: boolean};
  return installedAppKind({
    userAgent: n.userAgent, platform: n.platform, maxTouchPoints: n.maxTouchPoints,
    standalone: n.standalone === true || w.matchMedia('(display-mode: standalone)').matches,
    androidBridge: typeof w.PaksapNavigation?.exitApp === 'function' && /PAKSAPAndroid\//.test(n.userAgent),
    desktopBridge: typeof w.chrome?.webview?.postMessage === 'function',
    nativePlatform: w.Capacitor?.isNativePlatform?.() ? w.Capacitor.getPlatform?.() : undefined,
  });
}
export function uninstallInstructions(kind: InstalledAppKind): string {
  switch (kind) {
    case 'android-native': return 'Open Android Settings → Apps → PAKSAP → Uninstall and confirm.';
    case 'windows-native': return 'Use Settings → Apps → Installed apps → PAKSAP → Uninstall. For a portable ZIP, close PAKSAP and remove only the extracted program files. Keep the data folder.';
    case 'ios': return 'Return to the Home Screen, touch and hold PAKSAP, choose Remove App or Delete Bookmark, then confirm removal.';
    case 'android-web': return 'Touch and hold the PAKSAP icon on your home screen or app list, choose Uninstall or Remove, then confirm.';
    case 'mac-web': return 'For Safari apps, quit PAKSAP and move it from your Applications folder to the Trash. For Chrome or Edge apps, open the app menu and choose Uninstall.';
    case 'desktop-web': return 'Open the installed app’s browser menu, choose Uninstall or Remove PAKSAP, and confirm. Alternatively, use your device’s installed apps list.';
  }
}
/** The OS, never web code, performs removal. Return guidance when no uninstall bridge exists. */
export function requestCurrentDeviceUninstall(kind: InstalledAppKind): string {
  const w = window as NativeWindow;
  try {
    if (kind === 'android-native') {
      if (typeof w.PaksapNavigation?.uninstallApp === 'function') {
        w.PaksapNavigation.uninstallApp();
        return uninstallInstructions(kind);
      }
      w.PaksapPermissions?.openSettings?.();
    } else if (kind === 'windows-native' && typeof w.PaksapNavigation?.uninstallApp === 'function') {
      w.PaksapNavigation.uninstallApp();
    }
  } catch { /* The user can still follow the removal guidance. */ }
  return uninstallInstructions(kind);
}
