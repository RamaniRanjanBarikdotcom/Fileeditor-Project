'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { accessVersion, shouldRefreshAccess, type AccessSnapshot } from './access-state';
import { fetchApi, getAccessToken, restoreAccessToken, subscribeAccessVersion, subscribeAuthSession } from './api';

interface AccessView {
  access: AccessSnapshot | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<AccessSnapshot | null>;
}

const AccessContext = createContext<AccessView | undefined>(undefined);
const selectNoToken = () => null;

export function AccessProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isWorkspace = /^\/(app|admin|platform)(?:\/|$)/.test(pathname);
  const token = useSyncExternalStore(subscribeAuthSession, getAccessToken, selectNoToken);
  const [attemptedRestore, setAttemptedRestore] = useState(false);
  const [loaded, setLoaded] = useState<{ token: string; access: AccessSnapshot | null; error: string | null } | null>(null);
  const pending = useRef<{ token: string; promise: Promise<AccessSnapshot | null> } | null>(null);

  const refresh = useCallback((): Promise<AccessSnapshot | null> => {
    const requestToken = getAccessToken();
    if (!requestToken) return Promise.resolve(null);
    if (pending.current?.token === requestToken) return pending.current.promise;
    const promise = fetchApi<AccessSnapshot>('/me/access').then((response) => {
      if (requestToken !== getAccessToken()) return null;
      const access = response.success ? response.data ?? null : null;
      setLoaded({ token: requestToken, access, error: response.error?.message ?? null });
      return access;
    }).finally(() => {
      if (pending.current?.promise === promise) pending.current = null;
    });
    pending.current = { token: requestToken, promise };
    return promise;
  }, []);

  useEffect(() => {
    if (token) void refresh();
    else if (isWorkspace) {
      let mounted = true;
      void restoreAccessToken().finally(() => { if (mounted) setAttemptedRestore(true); });
      return () => { mounted = false; };
    }
  }, [isWorkspace, refresh, token]);

  const access = token && loaded?.token === token ? loaded.access : null;
  const version = access ? accessVersion(access.versions) : undefined;
  useEffect(() => subscribeAccessVersion((responseVersion) => {
    if (!shouldRefreshAccess(version, responseVersion)) return;
    const request = pending.current;
    if (!request) {
      void refresh();
      return;
    }
    void request.promise.then((snapshot) => {
      if (request.token === getAccessToken() && snapshot &&
          shouldRefreshAccess(accessVersion(snapshot.versions), responseVersion)) void refresh();
    });
  }), [refresh, version]);

  useEffect(() => {
    if (!isWorkspace || !token) return;
    const recheck = () => { if (document.visibilityState === 'visible') void refresh(); };
    const interval = window.setInterval(recheck, 30_000);
    window.addEventListener('focus', recheck);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', recheck);
    };
  }, [isWorkspace, refresh, token]);

  const state = useMemo(() => ({
    access, refresh,
    loading: token ? loaded?.token !== token : isWorkspace && !attemptedRestore,
    error: loaded?.token === token ? loaded.error : null,
  }), [access, attemptedRestore, isWorkspace, loaded, refresh, token]);
  return <AccessContext.Provider value={state}>{children}</AccessContext.Provider>;
}

export function useAccess() {
  const context = useContext(AccessContext);
  if (!context) throw new Error('useAccess requires an AccessProvider.');
  return context;
}

export function useCan(key: string): boolean {
  const { access } = useAccess();
  return access?.permissions.includes(key) === true || access?.platformPermissions.includes(key) === true;
}

export function useCanAny(keys: readonly string[]): boolean {
  const { access } = useAccess();
  return !!access && keys.some((key) => access.permissions.includes(key) || access.platformPermissions.includes(key));
}

export function Can({ permission, children, fallback = null }: { permission: string; children: ReactNode; fallback?: ReactNode }) {
  return useCan(permission) ? children : fallback;
}
