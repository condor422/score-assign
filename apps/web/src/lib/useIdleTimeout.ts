import { useEffect, useRef } from 'react';
import { SESSION_IDLE_MINUTES } from '@score-assign/shared';

const IDLE_MS = SESSION_IDLE_MINUTES * 60 * 1000;
/** Renewing the session on every keystroke would be wasteful; once a minute is enough. */
const RENEW_EVERY_MS = 60 * 1000;
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/**
 * The last activity recorded under `storageKey` if this origin timed out
 * recently enough that the server may still accept its refresh cookie, else
 * null. Older records are ignored because that cookie has lapsed by now.
 */
export function recentTimeout(storageKey: string): number | null {
  try {
    const last = Number(localStorage.getItem(storageKey));
    const age = Date.now() - last;
    return last > 0 && age >= IDLE_MS && age < IDLE_MS + 2 * 60 * 1000 ? last : null;
  } catch {
    return null;
  }
}

/**
 * Calls `onIdle` after SESSION_IDLE_MINUTES without user activity, and
 * `onActive` (throttled) while the user is active so the server session is
 * renewed. With a `storageKey`, the last activity time is shared through
 * localStorage, so a busy tab keeps the user's other tabs signed in too; only
 * use it when every tab can renew from shared credentials (a cookie).
 */
export function useIdleTimeout(options: {
  enabled: boolean;
  storageKey?: string;
  onIdle(): void;
  onActive(): void;
}): void {
  const { enabled, storageKey } = options;
  const callbacks = useRef(options);
  callbacks.current = options;

  useEffect(() => {
    if (!enabled) return;
    let lastActivity = Date.now();
    let lastRenew = Date.now();
    let lastWrite = 0;

    const write = (now: number): void => {
      lastWrite = now;
      if (!storageKey) return;
      try {
        localStorage.setItem(storageKey, String(now));
      } catch {
        // Storage can be unavailable (private mode); this tab still times out on its own.
      }
    };
    const sharedLastActivity = (): number => {
      if (!storageKey) return lastActivity;
      try {
        return Math.max(lastActivity, Number(localStorage.getItem(storageKey)) || 0);
      } catch {
        return lastActivity;
      }
    };

    const check = (): void => {
      if (Date.now() - sharedLastActivity() >= IDLE_MS) callbacks.current.onIdle();
    };
    const onActivity = (): void => {
      const now = Date.now();
      // Activity that arrives after the deadline must not revive the session.
      if (now - sharedLastActivity() >= IDLE_MS) return check();
      lastActivity = now;
      if (now - lastWrite > 5000) write(now);
      if (now - lastRenew >= RENEW_EVERY_MS) {
        lastRenew = now;
        callbacks.current.onActive();
      }
    };
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') check();
    };

    write(lastActivity);
    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, onActivity, { passive: true, capture: true });
    }
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(check, 15 * 1000);
    return () => {
      for (const name of ACTIVITY_EVENTS) {
        window.removeEventListener(name, onActivity, { capture: true });
      }
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [enabled, storageKey]);
}
