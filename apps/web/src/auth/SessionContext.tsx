import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import { api, setAccessToken, tenantSlugFromHost, workspaceUrl } from '../lib/api';
import type { PendingSignupResponse, SessionResponse } from '../lib/types';

interface SessionState {
  session: SessionResponse | null;
  loading: boolean;
  signedOutForInactivity: boolean;
  signIn(email: string, password: string): Promise<void>;
  signUp(input: {
    organizationName: string;
    slug: string;
    name: string;
    email: string;
    password: string;
  }): Promise<PendingSignupResponse>;
  /** Confirms a pending signup with the emailed link token or the email plus code, then signs in. */
  verifyEmail(input: { token: string } | { email: string; code: string }): Promise<void>;
  /** Accepts an emailed team invitation and signs into the invited workspace. */
  acceptInvite(input: { token: string; name?: string; password: string }): Promise<void>;
  signOut(): Promise<void>;
  refresh(): Promise<void>;
}

const EMAILED_LINK_PATHS = new Set(['/verify-email', '/reset-password', '/accept-invite']);
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const ACTIVITY_THROTTLE_MS = 1000;
const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'] as const;

function isPublicPath(pathname: string): boolean {
  return (
    pathname === '/confirm-registration' ||
    pathname === '/verify-email' ||
    pathname === '/reset-password' ||
    pathname === '/accept-invite' ||
    pathname === '/register' ||
    pathname.startsWith('/register/') ||
    pathname === '/musician' ||
    pathname.startsWith('/musician/')
  );
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }): JSX.Element {
  const location = useLocation();
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [signedOutForInactivity, setSignedOutForInactivity] = useState(false);

  const adopt = useCallback((next: SessionResponse) => {
    // Each workspace lives on its own subdomain. In production the refresh
    // cookie is shared across subdomains, so the new page signs in from it.
    if (import.meta.env.PROD && tenantSlugFromHost() !== next.tenant.slug) {
      window.location.assign(workspaceUrl(next.tenant.slug));
      return;
    }
    setSignedOutForInactivity(false);
    setAccessToken(next.accessToken);
    setSession(next);
  }, []);

  const performSignOut = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    setAccessToken(null);
    setSession(null);
  }, []);

  // On load, trade the httpOnly refresh cookie for an access token so a page
  // reload does not force the director to sign in again.
  useEffect(() => {
    // Emailed verify/reset links carry a token in the URL; restoring an
    // existing session would redirect to its workspace and drop the token.
    if (EMAILED_LINK_PATHS.has(window.location.pathname)) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    api<SessionResponse>('/auth/refresh', { method: 'POST' })
      .then((next) => {
        if (!cancelled) adopt(next);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [adopt]);

  // Sign out after 15 minutes of inactivity while an authenticated session is active.
  useEffect(() => {
    if (!session || isPublicPath(location.pathname)) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastResetAt = Date.now();

    const schedule = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        setSignedOutForInactivity(true);
        void performSignOut();
      }, IDLE_TIMEOUT_MS);
    };

    const onActivity = (): void => {
      const now = Date.now();
      if (now - lastResetAt < ACTIVITY_THROTTLE_MS) return;
      lastResetAt = now;
      schedule();
    };

    schedule();
    const options: AddEventListenerOptions = { capture: true, passive: true };
    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, onActivity, options);
    }

    return () => {
      if (timer !== null) clearTimeout(timer);
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, onActivity, options);
      }
    };
  }, [session, location.pathname, performSignOut]);

  const value = useMemo<SessionState>(
    () => ({
      session,
      loading,
      signedOutForInactivity,
      async signIn(email, password) {
        adopt(await api<SessionResponse>('/auth/login', { method: 'POST', body: { email, password } }));
      },
      async signUp(input) {
        return api<PendingSignupResponse>('/auth/signup', { method: 'POST', body: input });
      },
      async verifyEmail(input) {
        adopt(await api<SessionResponse>('/auth/verify-email', { method: 'POST', body: input }));
      },
      async acceptInvite(input) {
        adopt(await api<SessionResponse>('/auth/accept-invite', { method: 'POST', body: input }));
      },
      async signOut() {
        setSignedOutForInactivity(false);
        await performSignOut();
      },
      async refresh() {
        adopt(await api<SessionResponse>('/auth/me'));
      },
    }),
    [session, loading, signedOutForInactivity, adopt, performSignOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside SessionProvider');
  return context;
}
