import * as React from 'react';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthUser } from '@fest/shared';
import { api, ApiClientError } from '@/lib/api';
import { ToastProvider } from '@/components/shared/Toast';

// eslint-disable-next-line react-refresh/only-export-components
export const AUTH_ME_QUERY_KEY = ['auth', 'me'] as const;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) {
          return false;
        }
        return failureCount < 1;
      },
      refetchOnWindowFocus: false,
    },
  },
});

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  setUser: (user: AuthUser | null) => void;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

function AuthProviderInner({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();

  const meQuery = useQuery({
    queryKey: AUTH_ME_QUERY_KEY,
    queryFn: async () => {
      try {
        const res = await api.getMe();
        return res.user;
      } catch (err) {
        if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) {
          return null;
        }
        throw err;
      }
    },
    staleTime: 30_000,
  });

  const setUser = React.useCallback(
    (user: AuthUser | null) => {
      qc.setQueryData(AUTH_ME_QUERY_KEY, user);
    },
    [qc]
  );

  const logout = React.useCallback(async () => {
    try {
      await api.logout();
    } finally {
      qc.setQueryData(AUTH_ME_QUERY_KEY, null);
      qc.clear();
    }
  }, [qc]);

  const refresh = React.useCallback(async () => {
    await qc.invalidateQueries({ queryKey: AUTH_ME_QUERY_KEY });
  }, [qc]);

  return (
    <AuthContext.Provider
      value={{
        user: meQuery.data ?? null,
        isLoading: meQuery.isLoading,
        setUser,
        logout,
        refresh,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AppProviders');
  return ctx;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProviderInner>{children}</AuthProviderInner>
      </ToastProvider>
    </QueryClientProvider>
  );
}
