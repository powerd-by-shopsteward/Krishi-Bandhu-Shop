import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api, invalidateApiCache } from '../lib/api.ts';
import {
  DEFAULT_SETTINGS,
  SESSION_LOGIN_AT_KEY,
  SESSION_MAX_AGE_HOURS,
  SESSION_MAX_AGE_MS,
} from '../shared/constants.ts';
import {
  clearThemeWave,
  drawThemeBurstSnapshot,
  triggerThemeWave,
} from '../components/ui/ThemeTransitionOverlay.tsx';
import type { AuthStatusResponse, LangCode, ShopSettings, ThemeMode } from '../shared/types.ts';

export interface ThemeToggleOrigin {
  x: number;
  y: number;
}

export type ToastKind = 'info' | 'success' | 'error';

export interface ToastMessage {
  id: string;
  text: string;
  kind: ToastKind;
}

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
}

interface AppContextValue {
  configured: boolean;
  authenticated: boolean;
  authLoading: boolean;
  user: { id: string; email: string } | null;
  settings: ShopSettings;
  lang: LangCode;
  theme: ThemeMode;
  calcOpen: boolean;
  toasts: ToastMessage[];
  confirmState: (ConfirmOptions & { resolve: (ok: boolean) => void }) | null;
  setLang: (lang: LangCode) => void;
  toggleTheme: (origin?: ThemeToggleOrigin) => void;
  setCalcOpen: React.Dispatch<React.SetStateAction<boolean>>;
  refreshSettings: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  toast: (text: string, kind?: ToastKind) => void;
  dismissToast: (id: string) => void;
  confirmAction: (opts: ConfirmOptions) => Promise<boolean>;
  resolveConfirm: (ok: boolean) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function applyFavicon(logo: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.href =
    logo ||
    "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🌾</text></svg>";
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [configured, setConfigured] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<{ id: string; email: string } | null>(null);
  const [settings, setSettings] = useState<ShopSettings>(DEFAULT_SETTINGS);
  const [lang, setLangState] = useState<LangCode>(() => {
    try {
      return (localStorage.getItem('kb_lang') as LangCode) === 'bn' ? 'bn' : 'en';
    } catch {
      return 'en';
    }
  });
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem('kb_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [calcOpen, setCalcOpen] = useState(false);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
  const expiringRef = useRef(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [confirmState, setConfirmState] = useState<
    (ConfirmOptions & { resolve: (ok: boolean) => void }) | null
  >(null);

  useEffect(() => {
    if (theme === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    try {
      localStorage.setItem('kb_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const setLang = useCallback((next: LangCode) => {
    setLangState(next);
    try {
      localStorage.setItem('kb_lang', next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleTheme = useCallback(
    (origin?: ThemeToggleOrigin) => {
      const nextTheme: ThemeMode = theme === 'dark' ? 'light' : 'dark';
      const prefersReduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (prefersReduced) {
        document.documentElement.classList.toggle('dark', nextTheme === 'dark');
        setThemeState(nextTheme);
        return;
      }

      const x = origin?.x ?? window.innerWidth - 96;
      const y = origin?.y ?? 48;
      const endRadius =
        Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 8;

      const docWithTransition = document as Document & {
        startViewTransition?: (cb: () => void) => {
          ready: Promise<void>;
          finished: Promise<void>;
        };
      };

      if (typeof docWithTransition.startViewTransition === 'function') {
        const transition = docWithTransition.startViewTransition(() => {
          flushSync(() => {
            document.documentElement.classList.toggle('dark', nextTheme === 'dark');
            setThemeState(nextTheme);
            drawThemeBurstSnapshot({ x, y, nextTheme });
          });
        });
        transition.ready
          .then(() => {
            document.documentElement.animate(
              {
                clipPath: [
                  `circle(0px at ${x}px ${y}px)`,
                  `circle(${endRadius}px at ${x}px ${y}px)`,
                ],
              },
              {
                duration: 1250,
                easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
                pseudoElement: '::view-transition-new(root)',
              }
            );
            document.documentElement.animate(
              [
                {
                  transform: 'scale(0.06) rotate(-14deg)',
                  transformOrigin: `${x}px ${y}px`,
                  opacity: 0.1,
                },
                {
                  transform: 'scale(0.68) rotate(-6deg)',
                  transformOrigin: `${x}px ${y}px`,
                  opacity: 1,
                  offset: 0.18,
                },
                {
                  transform: 'scale(1.95) rotate(6deg)',
                  transformOrigin: `${x}px ${y}px`,
                  opacity: 0.88,
                  offset: 0.66,
                },
                {
                  transform: 'scale(2.85) rotate(14deg)',
                  transformOrigin: `${x}px ${y}px`,
                  opacity: 0,
                },
              ],
              {
                duration: 1380,
                easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
                pseudoElement: '::view-transition-new(theme-burst)',
              }
            );
          })
          .catch(() => {
            // View transition skipped/cancelled — state already updated
          });
        transition.finished
          .finally(() => {
            clearThemeWave();
          });
        return;
      }

      // Fallback for browsers without View Transitions API
      triggerThemeWave({ x, y, nextTheme, mode: 'live' });
      window.setTimeout(() => {
        document.documentElement.classList.toggle('dark', nextTheme === 'dark');
        setThemeState(nextTheme);
      }, 420);
    },
    [theme]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (text: string, kind: ToastKind = 'info') => {
      const id = Math.random().toString(36).slice(2, 10);
      setToasts((prev) => [...prev, { id, text, kind }]);
      setTimeout(() => dismissToast(id), 3600);
    },
    [dismissToast]
  );

  const confirmAction = useCallback((opts: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setConfirmState({ ...opts, resolve });
    });
  }, []);

  const resolveConfirm = useCallback(
    (ok: boolean) => {
      if (confirmState) {
        const current = confirmState;
        setConfirmState(null);
        current.resolve(ok);
      }
    },
    [confirmState]
  );

  const refreshSettings = useCallback(async () => {
    try {
      const data = await api.get<ShopSettings>('/api/settings');
      setSettings(data);
      applyFavicon(data.logo || '');
    } catch {
      // keep defaults
    }
  }, []);

  const clearLocalSessionTimestamp = useCallback(() => {
    try {
      localStorage.removeItem(SESSION_LOGIN_AT_KEY);
    } catch {
      // ignore
    }
  }, []);

  const saveLocalSessionTimestamp = useCallback((loginAt: number) => {
    try {
      localStorage.setItem(SESSION_LOGIN_AT_KEY, String(loginAt));
    } catch {
      // ignore
    }
  }, []);

  const readLocalSessionTimestamp = useCallback((): number | null => {
    try {
      const raw = localStorage.getItem(SESSION_LOGIN_AT_KEY);
      if (!raw) return null;
      const ts = Number(raw);
      return Number.isFinite(ts) && ts > 0 ? ts : null;
    } catch {
      return null;
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    setAuthLoading(true);
    try {
      const status = await api.get<AuthStatusResponse>('/api/auth/status');
      setConfigured(status.configured);
      setAuthenticated(status.authenticated);
      setUser(status.user);
      if (status.authenticated) {
        const loginAt = status.loginAt ?? readLocalSessionTimestamp() ?? Date.now();
        const expiresAt = status.expiresAt ?? loginAt + SESSION_MAX_AGE_MS;
        saveLocalSessionTimestamp(loginAt);
        setSessionExpiresAt(expiresAt);
        if (Date.now() >= expiresAt) {
          clearLocalSessionTimestamp();
          invalidateApiCache();
          await api.post('/api/auth/logout').catch(() => {});
          setAuthenticated(false);
          setUser(null);
          setSessionExpiresAt(null);
          toast(
            `Session expired after ${SESSION_MAX_AGE_HOURS} hours. Please sign in again.`,
            'info'
          );
          return;
        }
        await refreshSettings();
      } else {
        clearLocalSessionTimestamp();
        setSessionExpiresAt(null);
      }
    } catch {
      clearLocalSessionTimestamp();
      setSessionExpiresAt(null);
      setAuthenticated(false);
      setUser(null);
    } finally {
      setAuthLoading(false);
    }
  }, [clearLocalSessionTimestamp, readLocalSessionTimestamp, refreshSettings, saveLocalSessionTimestamp, toast]);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api.post<{
        user: { id: string; email: string };
        loginAt?: number;
        expiresAt?: number;
      }>('/api/auth/login', {
        email,
        password,
      });
      const loginAt = res.loginAt ?? Date.now();
      const expiresAt = res.expiresAt ?? loginAt + SESSION_MAX_AGE_MS;
      saveLocalSessionTimestamp(loginAt);
      setSessionExpiresAt(expiresAt);
      expiringRef.current = false;
      setConfigured(true);
      setAuthenticated(true);
      setUser(res.user);
      await refreshSettings();
    },
    [refreshSettings, saveLocalSessionTimestamp]
  );

  const logout = useCallback(
    async (reason?: 'manual' | 'expired') => {
      clearLocalSessionTimestamp();
      invalidateApiCache();
      setSessionExpiresAt(null);
      try {
        await api.post('/api/auth/logout');
      } catch {
        // ignore
      }
      setAuthenticated(false);
      setUser(null);
      window.location.hash = '#/';
      if (reason === 'expired') {
        toast(
          `Session expired after ${SESSION_MAX_AGE_HOURS} hours. Please sign in again.`,
          'info'
        );
      }
    },
    [clearLocalSessionTimestamp, toast]
  );

  // Enforce strict 72-hour auto-logout from last login across active tabs, sleep/wake, and 401 responses
  useEffect(() => {
    if (!authenticated || !sessionExpiresAt) return;

    const triggerExpiredLogout = () => {
      if (expiringRef.current) return;
      expiringRef.current = true;
      void logout('expired').finally(() => {
        expiringRef.current = false;
      });
    };

    const checkExpiry = () => {
      const storedLoginAt = readLocalSessionTimestamp();
      const effectiveExpiresAt = storedLoginAt
        ? Math.min(sessionExpiresAt, storedLoginAt + SESSION_MAX_AGE_MS)
        : sessionExpiresAt;
      if (Date.now() >= effectiveExpiresAt) {
        triggerExpiredLogout();
      }
    };

    const remainingMs = sessionExpiresAt - Date.now();
    if (remainingMs <= 0) {
      triggerExpiredLogout();
      return;
    }

    const timer = window.setTimeout(checkExpiry, remainingMs);
    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') checkExpiry();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === SESSION_LOGIN_AT_KEY && e.newValue === null) {
        invalidateApiCache();
        setSessionExpiresAt(null);
        setAuthenticated(false);
        setUser(null);
        window.location.hash = '#/';
      }
    };
    const onSessionExpired = () => {
      triggerExpiredLogout();
    };

    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('storage', onStorage);
    window.addEventListener('kb:session-expired', onSessionExpired);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('kb:session-expired', onSessionExpired);
    };
  }, [authenticated, logout, readLocalSessionTimestamp, sessionExpiresAt]);

  return (
    <AppContext.Provider
      value={{
        configured,
        authenticated,
        authLoading,
        user,
        settings,
        lang,
        theme,
        calcOpen,
        toasts,
        confirmState,
        setLang,
        toggleTheme,
        setCalcOpen,
        refreshSettings,
        refreshAuth,
        login,
        logout,
        toast,
        dismissToast,
        confirmAction,
        resolveConfirm,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
