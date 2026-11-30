import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  api,
  setAccessToken,
  setUnauthorizedHandler,
  tenantSlugFromHost,
  workspaceUrl,
} from '../lib/api';
import { useIdleTimeout } from '../lib/useIdleTimeout';
import type { SessionResponse } from '../lib/types';

interface SessionState {
  session: SessionResponse | null;
  loading: boolean;
  /** Set when the last session ended because it was idle too long. */
  timedOut: boolean;
  signIn(email: string, password: string): Promise<void>;
  signUp(input: {
    organizationName: string;
    slug: string;
    name: string;
    email: string;
    password: string;
  }): Promise<void>;
  signOut(): Promise<void>;
  refresh(): Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }): JSX.Element {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [timedOut, setTimedOut] = useState(false);
  const renewing = useRef<Promise<void> | null>(null);

  const adopt = useCallback((next: SessionResponse) => {
    // Each workspace lives on its own subdomain. In production the refresh
    // cookie is shared across subdomains, so the new page signs in from it.
    if (import.meta.env.PROD && tenantSlugFromHost() !== next.tenant.slug) {
      window.location.assign(workspaceUrl(next.tenant.slug));
      return;
    }
    setAccessToken(next.accessToken);
    setTimedOut(false);
    setSession(next);
  }, []);

  const expire = useCallback(() => {
    setAccessToken(null);
    setSession(null);
    setTimedOut(true);
    // No server logout: the refresh cookie is shared by every workspace tab,
    // and the server lets it lapse on its own once all of them are idle.
  }, []);

  // Renews quietly: only the token changes, so pages do not re-render.
  const renew = useCallback(() => {
    renewing.current ??= api<SessionResponse>('/auth/refresh', { method: 'POST' })
      .then((next) => setAccessToken(next.accessToken))
      .catch(expire)
      .finally(() => {
        renewing.current = null;
      });
  }, [expire]);

  useEffect(() => {
    setUnauthorizedHandler(session ? expire : null);
    return () => setUnauthorizedHandler(null);
  }, [session, expire]);

  useIdleTimeout({
    enabled: Boolean(session),
    storageKey: 'sa_last_activity',
    onIdle: expire,
    onActive: renew,
  });

  // On load, trade the httpOnly refresh cookie for an access token so a page
  // reload does not force the director to sign in again.
  useEffect(() => {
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
      timedOut,
      async signIn(email, password) {
        adopt(await api<SessionResponse>('/auth/login', { method: 'POST', body: { email, password } }));
      },
      async signUp(input) {
        adopt(await api<SessionResponse>('/auth/signup', { method: 'POST', body: input }));
      },
      async signOut() {
        // A renewal in flight would otherwise set a fresh cookie after logout.
        await renewing.current;
        await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
        setAccessToken(null);
        setTimedOut(false);
        setSession(null);
      },
      async refresh() {
        adopt(await api<SessionResponse>('/auth/me'));
      },
    }),
    [session, loading, timedOut, adopt],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside SessionProvider');
  return context;
}
