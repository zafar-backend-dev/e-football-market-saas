import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export interface AuthUser {
  id: number;
  login: string;
  fullName: string;
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN';
  status: string;
  mustChangePassword: boolean;
  tenantId: number | null;
  email?: string | null;
  phone?: string | null;
  telegramAdminId?: string | null;
  lastLoginAt?: string | null;
  createdAt?: string | null;
}

export interface AttachedTenantInfo {
  id: number;
  slug: string;
  name: string;
  plan: string;
  status: string;
  botName: string | null;
  botUsername: string | null;
  botStatus: string | null;
  subscriptionEndsAt: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  tenant: AttachedTenantInfo | null;
  accessToken: string | null;
  loading: boolean;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  setSession: (token: string, user: AuthUser) => Promise<void>;
  refreshProfile: () => Promise<void>;
  logout: () => Promise<void>;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
  wsEvent: { event: string; payload: Record<string, unknown>; seq: number } | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Keep access tokens strictly in JS memory — never in localStorage/sessionStorage
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [tenant, setTenant] = useState<AttachedTenantInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return window.localStorage.getItem('efm_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [wsEvent, setWsEvent] = useState<{
    event: string;
    payload: Record<string, unknown>;
    seq: number;
  } | null>(null);
  const seqRef = useRef(0);
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = accessToken;

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      window.localStorage.setItem('efm_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const authFetch = useCallback(async (input: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (tokenRef.current) {
      headers.set('Authorization', `Bearer ${tokenRef.current}`);
    }
    if (typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    let res = await fetch(input, { ...init, headers, credentials: 'same-origin' });
    if (res.status === 401 && tokenRef.current) {
      // Attempt one refresh via HttpOnly cookie
      const refRes = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (refRes.ok) {
        const refData = (await refRes.json()) as { accessToken?: string };
        if (refData.accessToken) {
          tokenRef.current = refData.accessToken;
          setAccessToken(refData.accessToken);
          headers.set('Authorization', `Bearer ${refData.accessToken}`);
          res = await fetch(input, { ...init, headers, credentials: 'same-origin' });
        }
      } else {
        tokenRef.current = null;
        setAccessToken(null);
        setUser(null);
        setTenant(null);
      }
    }
    return res;
  }, []);

  const loadMe = useCallback(async (tokenOverride?: string) => {
    const activeToken = tokenOverride ?? tokenRef.current;
    if (!activeToken) return;
    const res = await fetch('/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${activeToken}` },
      credentials: 'same-origin',
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      user: AuthUser;
      tenant: AttachedTenantInfo | null;
    };
    setUser({
      ...data.user,
      tenantId: data.tenant?.id ?? null,
    });
    setTenant(data.tenant);
  }, []);

  const setSession = useCallback(
    async (token: string, nextUser: AuthUser) => {
      tokenRef.current = token;
      setAccessToken(token);
      setUser(nextUser);
      await loadMe(token);
    },
    [loadMe],
  );

  const refreshProfile = useCallback(async () => {
    await loadMe();
  }, [loadMe]);

  const logout = useCallback(async () => {
    try {
      await authFetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    tokenRef.current = null;
    setAccessToken(null);
    setUser(null);
    setTenant(null);
  }, [authFetch]);

  // Silent session bootstrap via HttpOnly refresh cookie
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/v1/auth/refresh', {
          method: 'POST',
          credentials: 'same-origin',
        });
        if (!res.ok) {
          if (active) setLoading(false);
          return;
        }
        const data = (await res.json()) as { accessToken?: string };
        if (data.accessToken && active) {
          tokenRef.current = data.accessToken;
          setAccessToken(data.accessToken);
          await loadMe(data.accessToken);
        }
      } catch {
        // user not logged in
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadMe]);

  // Authenticated tenant-isolated WebSocket connection
  useEffect(() => {
    if (!accessToken || !user) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(accessToken)}`;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let stopped = false;

    const connect = () => {
      if (stopped) return;
      ws = new WebSocket(wsUrl);
      ws.onmessage = (evt) => {
        try {
          const data = JSON.parse(String(evt.data)) as {
            event?: string;
            payload?: Record<string, unknown>;
          };
          if (data.event && data.event !== 'ws:connected') {
            seqRef.current += 1;
            setWsEvent({
              event: data.event,
              payload: data.payload || {},
              seq: seqRef.current,
            });
          }
        } catch {
          // ignore malformed messages
        }
      };
      ws.onclose = () => {
        if (!stopped) {
          reconnectTimer = window.setTimeout(connect, 4000);
        }
      };
    };

    connect();
    return () => {
      stopped = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [accessToken, user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        tenant,
        accessToken,
        loading,
        theme,
        toggleTheme,
        setSession,
        refreshProfile,
        logout,
        authFetch,
        wsEvent,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
