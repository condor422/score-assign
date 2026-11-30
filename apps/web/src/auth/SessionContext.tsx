import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  api,
  setAccessToken,
  setUnauthorizedHandler,
  tenantSlugFromHost,
  workspaceUrl,
} from "../lib/api";
import { recentTimeout, useIdleTimeout } from "../lib/useIdleTimeout";
import type { SessionResponse } from "../lib/types";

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

const ACTIVITY_KEY = "sa_last_activity";

export function SessionProvider({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [timedOut, setTimedOut] = useState(false);
  const renewing = useRef<Promise<boolean> | null>(null);
  const current = useRef<SessionResponse | null>(null);
  current.current = session;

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

  // Renews quietly: only the token changes, so pages do not re-render. A tab
  // kept alive by activity in another tab may hold an expired access token,
  // but the refresh cookie is shared, so renewing still works there.
  const renew = useCallback((): Promise<boolean> => {
    renewing.current ??= api<SessionResponse>("/auth/refresh", {
      method: "POST",
    })
      .then((next) => {
        // The shared cookie may now belong to someone who signed in elsewhere.
        const mine = current.current;
        if (
          !mine ||
          next.user.id !== mine.user.id ||
          next.tenant.id !== mine.tenant.id
        ) {
          expire();
          return false;
        }
        setAccessToken(next.accessToken);
        return true;
      })
      .catch(() => {
        expire();
        return false;
      })
      .finally(() => {
        renewing.current = null;
      });
    return renewing.current;
  }, [expire]);

  useEffect(() => {
    setUnauthorizedHandler(session ? renew : null);
    return () => setUnauthorizedHandler(null);
  }, [session, renew]);

  useIdleTimeout({
    enabled: Boolean(session),
    storageKey: ACTIVITY_KEY,
    onIdle: expire,
    onActive: () => void renew(),
  });

  // On load, trade the httpOnly refresh cookie for an access token so a page
  // reload does not force the director to sign in again.
  useEffect(() => {
    let cancelled = false;
    // The refresh cookie can outlive the idle limit by up to a minute, so a
    // reload right after a timeout tells the server, which only restores a
    // session signed in after that timeout (e.g. a redirect from another host).
    const idleForMs = recentTimeout(ACTIVITY_KEY);
    api<SessionResponse>("/auth/refresh", {
      method: "POST",
      ...(idleForMs === null ? {} : { body: { idleForMs } }),
    })
      .then((next) => {
        if (!cancelled) adopt(next);
      })
      .catch(() => {
        if (!cancelled && idleForMs !== null) setTimedOut(true);
      })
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
        adopt(
          await api<SessionResponse>("/auth/login", {
            method: "POST",
            body: { email, password },
          }),
        );
      },
      async signUp(input) {
        adopt(
          await api<SessionResponse>("/auth/signup", {
            method: "POST",
            body: input,
          }),
        );
      },
      async signOut() {
        // A renewal in flight would otherwise set a fresh cookie after logout.
        await renewing.current;
        await api("/auth/logout", { method: "POST" }).catch(() => undefined);
        setAccessToken(null);
        setTimedOut(false);
        setSession(null);
      },
      async refresh() {
        adopt(await api<SessionResponse>("/auth/me"));
      },
    }),
    [session, loading, timedOut, adopt],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionState {
  const context = useContext(SessionContext);
  if (!context)
    throw new Error("useSession must be used inside SessionProvider");
  return context;
}
