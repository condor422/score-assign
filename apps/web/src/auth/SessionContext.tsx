import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, setAccessToken, tenantSlugFromHost, workspaceUrl } from '../lib/api';
import type { PendingSignupResponse, SessionResponse } from '../lib/types';

interface SessionState {
  session: SessionResponse | null;
  loading: boolean;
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
  signOut(): Promise<void>;
  refresh(): Promise<void>;
}

const EMAILED_LINK_PATHS = new Set(['/verify-email', '/reset-password']);

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }): JSX.Element {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const adopt = useCallback((next: SessionResponse) => {
    // Each workspace lives on its own subdomain. In production the refresh
    // cookie is shared across subdomains, so the new page signs in from it.
    if (import.meta.env.PROD && tenantSlugFromHost() !== next.tenant.slug) {
      window.location.assign(workspaceUrl(next.tenant.slug));
      return;
    }
    setAccessToken(next.accessToken);
    setSession(next);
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

  const value = useMemo<SessionState>(
    () => ({
      session,
      loading,
      async signIn(email, password) {
        adopt(await api<SessionResponse>('/auth/login', { method: 'POST', body: { email, password } }));
      },
      async signUp(input) {
        return api<PendingSignupResponse>('/auth/signup', { method: 'POST', body: input });
      },
      async verifyEmail(input) {
        adopt(await api<SessionResponse>('/auth/verify-email', { method: 'POST', body: input }));
      },
      async signOut() {
        await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
        setAccessToken(null);
        setSession(null);
      },
      async refresh() {
        adopt(await api<SessionResponse>('/auth/me'));
      },
    }),
    [session, loading, adopt],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside SessionProvider');
  return context;
}
