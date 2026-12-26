/** The legacy origin remains reachable only to recover origin-bound data and old links. */
export const OFFICIAL_ORIGIN = 'https://paksap.com';
export const LEGACY_ORIGIN = 'https://paksap-production.up.railway.app';

export function publicOrigin(origin: string): string {
  return origin === LEGACY_ORIGIN || origin === OFFICIAL_ORIGIN || origin === 'capacitor://localhost' || (origin === 'null' && typeof location !== 'undefined' && location.protocol === 'capacitor:' && location.hostname === 'localhost') ? OFFICIAL_ORIGIN : origin;
}
export function samePaksapOrigin(left: string, right: string): boolean {
  return publicOrigin(left) === publicOrigin(right);
}
