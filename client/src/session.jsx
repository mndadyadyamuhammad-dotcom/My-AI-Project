import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const [state, setState] = useState({ loading: true, user: null, quota: null, app: null, error: null });

  const apply = useCallback((data) => {
    setState((previous) => ({
      loading: false,
      error: null,
      user: data?.user ?? null,
      quota: data?.quota ?? previous.quota,
      app: data?.app ?? previous.app
    }));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api.me();
      apply(data);
      return data;
    } catch (error) {
      setState((previous) => ({ ...previous, loading: false, error: error.message }));
      return null;
    }
  }, [apply]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const login = useCallback(
    async (email, password) => {
      const data = await api.login(email, password);
      apply(data);
      return data;
    },
    [apply]
  );

  const signup = useCallback(
    async (email, password, displayName) => {
      const data = await api.signup(email, password, displayName);
      apply(data);
      return data;
    },
    [apply]
  );

  const logout = useCallback(async () => {
    await api.logout();
    await refresh();
  }, [refresh]);

  const setQuota = useCallback((quota) => {
    if (quota) setState((previous) => ({ ...previous, quota }));
  }, []);

  const value = useMemo(
    () => ({
      ...state,
      isAdmin: state.user?.role === 'admin',
      refresh,
      login,
      signup,
      logout,
      setQuota
    }),
    [state, refresh, login, signup, logout, setQuota]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside SessionProvider');
  return context;
}
