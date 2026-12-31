import type {
  AuthSession,
  AuthSignInInput,
  AuthState,
  AuthUpdateProfileInput,
  AuthUser,
} from '@/types/auth';
import { AuthChannel } from '@/types/ipc-channel';
import React, {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useGlobal } from './use-global';

type AuthContextValue = {
  enabled: boolean;
  loading: boolean;
  session: AuthSession | null;
  user: AuthUser | null;
  loginOpen: boolean;
  setLoginOpen: (open: boolean) => void;
  openLogin: () => void;
  signIn: (input: AuthSignInInput) => Promise<AuthSession>;
  signOut: () => Promise<void>;
  updateProfile: (input: AuthUpdateProfileInput) => Promise<AuthSession>;
  refresh: () => Promise<AuthState>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { appInfo } = useGlobal();
  const enabled = Boolean(appInfo?.authEnabled);
  const [loading, setLoading] = useState(enabled);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);

  const applyState = useCallback((state: AuthState) => {
    setSession(state.session);
    if (state.session) {
      setLoginOpen(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) {
      const empty = { enabled: false, session: null };
      applyState(empty);
      setLoading(false);
      return empty;
    }
    const state = await window.electron.auth.getState();
    applyState(state);
    setLoading(false);
    return state;
  }, [applyState, enabled]);

  useEffect(() => {
    refresh().catch(() => {
      setLoading(false);
    });
  }, [refresh]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    return window.electron.ipcRenderer.on(AuthChannel.Changed, (state) => {
      applyState(state as AuthState);
    });
  }, [applyState, enabled]);

  const signIn = useCallback(async (input: AuthSignInInput) => {
    const next = await window.electron.auth.signIn(input);
    setSession(next);
    setLoginOpen(false);
    return next;
  }, []);

  const signOut = useCallback(async () => {
    await window.electron.auth.signOut();
    setSession(null);
  }, []);

  const updateProfile = useCallback(async (input: AuthUpdateProfileInput) => {
    const next = await window.electron.auth.updateProfile(input);
    setSession(next);
    return next;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      enabled,
      loading,
      session,
      user: session?.user ?? null,
      loginOpen,
      setLoginOpen,
      openLogin: () => setLoginOpen(true),
      signIn,
      signOut,
      updateProfile,
      refresh,
    }),
    [
      enabled,
      loading,
      session,
      loginOpen,
      signIn,
      signOut,
      updateProfile,
      refresh,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
