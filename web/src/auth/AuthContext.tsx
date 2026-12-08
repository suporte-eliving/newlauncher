import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiClient } from '../api/client';
import type {
  AuthUser,
  LoginResponseData,
  RegisterPartnerPayload,
  RegisterPartnerResponseData,
} from '../types/api';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  isAuthenticated: boolean;
  isMaster: boolean;
  isPartner: boolean;
  canAccessOwnPartner: boolean;
  ownBrandName: string;
  login: (email: string, password: string, totpCode?: string) => Promise<LoginResponseData>;
  registerPartner: (payload: RegisterPartnerPayload) => Promise<RegisterPartnerResponseData>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function getHomePathForRole(role: AuthUser['role']): string {
  return role === 'super_admin' ? '/master' : '/partner';
}

export function hasOwnPartnerTenant(user?: AuthUser | null): boolean {
  return Boolean(user?.role === 'super_admin' && (user.home_tenant_id || user.tenant_id));
}

export function getOwnBrandLabel(user?: AuthUser | null): string {
  const raw = (user?.brand_name || '').trim();
  return raw || 'Minha Revenda';
}

export const AuthProvider: React.FC<{
  children: React.ReactNode;
  initialUser?: AuthUser | null;
}> = ({ children, initialUser }) => {
  const [user, setUser] = useState<AuthUser | null>(() =>
    initialUser !== undefined ? initialUser : apiClient.getStoredUser(),
  );
  const [loading, setLoading] = useState<boolean>(() => {
    if (initialUser !== undefined) return false;
    return Boolean(apiClient.getAccessToken());
  });

  useEffect(() => {
    const unsubscribe = apiClient.onSessionChange((nextUser) => {
      setUser(nextUser);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (initialUser !== undefined) return;
    const token = apiClient.getAccessToken();
    if (!token) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    apiClient
      .me()
      .then((profile) => {
        if (!cancelled) setUser(profile);
      })
      .catch(() => {
        if (!cancelled) {
          apiClient.clearSession();
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialUser]);

  const login = useCallback(async (email: string, password: string, totpCode?: string) => {
    const res = await apiClient.login({
      email: email.trim(),
      password,
      ...(totpCode?.trim() ? { totp_code: totpCode.trim() } : {}),
    });

    if (res.mfa_required) {
      return res;
    }

    if (res.user) {
      setUser(res.user);
    } else if (res.access_token) {
      const me = await apiClient.me();
      setUser(me);
      return { ...res, user: me };
    }
    return res;
  }, []);

  const registerPartner = useCallback(async (payload: RegisterPartnerPayload) => {
    const res = await apiClient.registerPartner({
      name: payload.name.trim(),
      brand_name: (payload.brand_name || payload.name).trim(),
      email: payload.email.trim(),
      password: payload.password,
      ...(payload.whatsapp?.trim() ? { whatsapp: payload.whatsapp.trim() } : {}),
      ...(payload.slug?.trim() ? { slug: payload.slug.trim() } : {}),
    });

    if (res.user) {
      setUser(res.user);
    } else if (res.access_token) {
      const me = await apiClient.me();
      setUser(me);
      return { ...res, user: me };
    }
    return res;
  }, []);

  const logout = useCallback(async () => {
    await apiClient.logout();
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    const profile = await apiClient.me();
    setUser(profile);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      isAuthenticated: Boolean(user),
      isMaster: user?.role === 'super_admin',
      isPartner: user?.role === 'reseller_owner' || user?.role === 'reseller_tech',
      canAccessOwnPartner: hasOwnPartnerTenant(user),
      ownBrandName: getOwnBrandLabel(user),
      login,
      registerPartner,
      logout,
      refreshUser,
    }),
    [user, loading, login, registerPartner, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser utilizado dentro de AuthProvider.');
  }
  return ctx;
}
