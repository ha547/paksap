/** A device-local UI safeguard; this does not replace encryption or server auth. */
export type PinAttempts = { failures: number; retryAt: number };
const MAX_DELAY = 300_000;
const empty = (): PinAttempts => ({ failures: 0, retryAt: 0 });
const memory = new Map<string, PinAttempts>();
const key = (uid: string) => 'paksap-app-lock-attempts-v1:' + uid;

export function failedPinAttempt(prior: PinAttempts, now = Date.now()): PinAttempts {
  const failures = Math.min(32, prior.failures + 1);
  const delay = failures <= 2 ? 0 : Math.min(MAX_DELAY, 1000 * 2 ** (failures - 3));
  return { failures, retryAt: now + delay };
}
export function parsePinAttempts(raw: string | null, now = Date.now()): PinAttempts {
  try {
    const v = JSON.parse(raw ?? 'null');
    if (v && Number.isSafeInteger(v.failures) && v.failures >= 0 &&
        Number.isSafeInteger(v.retryAt) && v.retryAt >= 0) {
      return { failures: Math.min(32, v.failures), retryAt: Math.min(now + MAX_DELAY, v.retryAt) };
    }
  } catch { /* Invalid metadata must not break the lock screen. */ }
  return empty();
}
export function readPinAttempts(uid: string): PinAttempts {
  try {
    const raw = localStorage.getItem(key(uid));
    const parsed = parsePinAttempts(raw);
    const prior = memory.get(uid);
    // If persistence failed earlier in this tab, do not lose its retry delay.
    return prior && prior.retryAt > parsed.retryAt ? prior : parsed;
  } catch { return memory.get(uid) ?? empty(); }
}
export function savePinAttempts(uid: string, state: PinAttempts): void {
  memory.set(uid, state);
  try { localStorage.setItem(key(uid), JSON.stringify(state)); memory.delete(uid); } catch { /* Keep the in-memory rate limit. */ }
}
export function clearPinAttempts(uid: string): void {
  memory.delete(uid);
  try { localStorage.removeItem(key(uid)); } catch { /* Storage may be disabled. */ }
}
export function equalPinHash(candidate: string, expected: string): boolean {
  if (!candidate || candidate.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= candidate.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
