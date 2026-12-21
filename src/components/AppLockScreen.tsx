import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Lock, ShieldCheck } from './PaksapIcons';
import { hashPin } from '../crypto/paksapCrypto';
import { clearPinAttempts, equalPinHash, failedPinAttempt, readPinAttempts, savePinAttempts } from '../services/appLockAttempts';

interface AppLockScreenProps {
  uid: string;
  expectedHash: string;
  onUnlock: () => void;
  onSignOut: () => void;
}

export const AppLockScreen: React.FC<AppLockScreenProps> = (props) =>
  <AccountLock key={JSON.stringify([props.uid, props.expectedHash])} {...props} />;

function AccountLock({ uid, expectedHash, onUnlock, onSignOut }: AppLockScreenProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [retryAt, setRetryAt] = useState(() => readPinAttempts(uid).retryAt);
  const [now, setNow] = useState(Date.now);
  const busy = useRef(false);
  const active = useRef(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const remaining = Math.max(0, Math.ceil((retryAt - now) / 1000));
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    const sync = () => {
      setRetryAt(readPinAttempts(uid).retryAt);
      setNow(Date.now());
    };
    window.addEventListener('storage', sync);
    window.addEventListener('focus', sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('focus', sync);
    };
  }, [uid]);
  useEffect(() => {
    if (!remaining) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [remaining > 0]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy.current || !pin.trim()) return;
    const prior = readPinAttempts(uid);
    const time = Date.now();
    setNow(time);
    setRetryAt(prior.retryAt);
    if (prior.retryAt > time) return;
    busy.current = true;
    setChecking(true);
    setError('');
    try {
      const candidate = await hashPin(pin.trim(), uid);
      if (!active.current) return;
      setPin('');
      if (equalPinHash(candidate, expectedHash)) {
        clearPinAttempts(uid);
        onUnlock();
      } else {
        const next = failedPinAttempt(readPinAttempts(uid));
        savePinAttempts(uid, next);
        setRetryAt(next.retryAt);
        setNow(Date.now());
        setError('Incorrect PIN. Please try again.');
      }
    } catch {
      if (active.current) {
        setPin('');
        setError('PIN verification is temporarily unavailable. Please try again.');
      }
    } finally {
      busy.current = false;
      if (active.current) setChecking(false);
    }
  };

  return (
    <main className="fixed inset-0 z-50 flex items-center justify-center overflow-auto overscroll-contain bg-[var(--ps-canvas)] p-4 text-[var(--ps-text)]">
      <div className="my-auto w-full max-w-sm space-y-5 rounded-2xl border border-[var(--ps-line)] bg-[var(--ps-surface)] p-6 shadow-sm">
        <div className="flex flex-col items-center space-y-3 text-center">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-[var(--ps-selected)] text-[var(--ps-accent)]">
            <Lock className="w-6 h-6" aria-hidden="true" />
          </div>
          <h1 className="text-lg font-semibold">Paksap is locked</h1>
          <p className="text-sm text-[var(--ps-muted)]">Enter your security PIN to open this device's Paksap workspace.</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3" aria-busy={checking}>
          <label htmlFor="paksap-unlock-pin" className="block text-sm font-medium">Security PIN</label>
          <input id="paksap-unlock-pin" ref={inputRef} type="password" inputMode="numeric" autoComplete="off"
            maxLength={12} value={pin} disabled={checking || remaining > 0}
            onChange={(e) => { setPin(e.target.value); setError(''); }}
            aria-invalid={!!error} aria-describedby={error || remaining ? 'paksap-unlock-feedback' : undefined}
            placeholder="Enter PIN" autoFocus
            className="w-full rounded-xl border border-[var(--ps-line)] bg-[var(--ps-control)] px-4 py-3 text-center font-mono text-lg tracking-widest placeholder:text-[var(--ps-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ps-accent)] disabled:opacity-60"
          />
          {(error || remaining > 0) && <p id="paksap-unlock-feedback" role="status" className="text-sm text-[var(--ps-danger)]">
            {remaining > 0 ? 'Too many attempts. Try again in ' + remaining + 's.' : error}
          </p>}
          <button type="submit" disabled={checking || remaining > 0 || !pin.trim()}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[var(--ps-primary)] px-4 text-sm font-semibold text-[var(--ps-on-primary)] transition-colors hover:bg-[var(--ps-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ps-accent)] disabled:opacity-50">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            {checking ? 'Verifying…' : 'Unlock Paksap'}
          </button>
        </form>
        <div className="border-t border-[var(--ps-line)] pt-1 text-center">
          <button type="button" disabled={checking} onClick={() => { setPin(''); onSignOut(); }}
            className="min-h-11 rounded-lg px-3 text-sm text-[var(--ps-muted)] hover:text-[var(--ps-text)] focus-visible:outline-2 focus-visible:outline-[var(--ps-accent)] disabled:opacity-50">
            Sign out of this account
          </button>
        </div>
      </div>
    </main>
  );
}
