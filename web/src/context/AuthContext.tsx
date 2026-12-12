import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest, tokenStore } from '../lib/api';

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  plan: 'FREE' | 'STARTER' | 'GROWTH';
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
}

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  isVerified: boolean;
  role: string;
  workspaces: WorkspaceSummary[];
}

interface AuthContextValue {
  user: AuthUser | null;
  activeWorkspace: WorkspaceSummary | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  selectWorkspace: (workspaceId: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(
    tokenStore.getWorkspaceId(),
  );
  const [loading, setLoading] = useState(true);

  const syncWorkspaceSelection = useCallback((workspaces: WorkspaceSummary[]) => {
    const saved = tokenStore.getWorkspaceId();
    const match = workspaces.find((w) => w.id === saved) ?? workspaces[0] ?? null;
    if (match) {
      tokenStore.setWorkspaceId(match.id);
      setActiveWorkspaceId(match.id);
    } else {
      setActiveWorkspaceId(null);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!tokenStore.getAccess() && !tokenStore.getRefresh()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await apiRequest<AuthUser>('/api/v1/auth/me');
      setUser(me);
      syncWorkspaceSelection(me.workspaces ?? []);
    } catch {
      tokenStore.clear();
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [syncWorkspaceSelection]);

  useEffect(() => {
    void refreshProfile();
  }, [refreshProfile]);

  const login = async (email: string, password: string) => {
    const res = await apiRequest<{
      accessToken: string;
      refreshToken: string;
      workspaces: WorkspaceSummary[];
    }>('/api/v1/auth/login', {
      method: 'POST',
      auth: false,
      body: { email, password },
    });

    tokenStore.setTokens(res.accessToken, res.refreshToken);
    syncWorkspaceSelection(res.workspaces ?? []);
    await refreshProfile();
  };

  const logout = async () => {
    const refreshToken = tokenStore.getRefresh();
    if (refreshToken) {
      await apiRequest('/api/v1/auth/logout', {
        method: 'POST',
        auth: false,
        body: { refreshToken },
      }).catch(() => undefined);
    }
    tokenStore.clear();
    setUser(null);
    setActiveWorkspaceId(null);
  };

  const selectWorkspace = (workspaceId: string) => {
    tokenStore.setWorkspaceId(workspaceId);
    setActiveWorkspaceId(workspaceId);
  };

  const activeWorkspace =
    user?.workspaces.find((w) => w.id === activeWorkspaceId) ??
    user?.workspaces[0] ??
    null;

  return (
    <AuthContext.Provider
      value={{
        user,
        activeWorkspace,
        loading,
        login,
        logout,
        refreshProfile,
        selectWorkspace,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
