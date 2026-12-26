"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";

import {
  authApi,
  isApiError,
  type UserResponse
} from "@/lib/api";
import { clearAuthenticatedImageCache } from "@/lib/use-authenticated-image";

export type AuthStatus = "loading" | "authenticated" | "unauthenticated";

type AuthContextValue = {
  user: UserResponse | null;
  status: AuthStatus;
  error: string | null;
  isAuthenticated: boolean;
  login: (payload: { email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
};

const AuthContext = React.createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider = ({
  children
}: {
  children: React.ReactNode;
}) => {
  const [user, setUser] = React.useState<UserResponse | null>(null);
  const [status, setStatus] = React.useState<AuthStatus>("loading");
  const [error, setError] = React.useState<string | null>(null);
  const queryClient = useQueryClient();

  const loadUser = React.useCallback(async () => {
    // Keep the current status while reloading: "loading" makes AuthGuard unmount
    // the open page, together with its forms and messages.
    setError(null);
    try {
      const data = await authApi.me();
      setUser(data);
      setStatus("authenticated");
    } catch (err) {
      if (isApiError(err) && (err.status === 401 || err.status === 403)) {
        setUser(null);
        setStatus("unauthenticated");
      } else {
        // An unreachable server does not end a session that is already open.
        setStatus((current) => current === "authenticated" ? current : "unauthenticated");
        setError(isApiError(err) ? err.detail : "Unable to reach server");
      }
    }
  }, []);

  React.useEffect(() => {
    void loadUser();
  }, [loadUser]);

  const login = React.useCallback(
    async (payload: { email: string; password: string }) => {
      setError(null);
      await authApi.login(payload);
      queryClient.clear();
      clearAuthenticatedImageCache();
      await loadUser();
    },
    [loadUser, queryClient]
  );

  const logout = React.useCallback(async () => {
    setError(null);
    try {
      await authApi.logout();
    } finally {
      setUser(null);
      setStatus("unauthenticated");
      // Drop every cached response and image blob, so the next account that
      // signs in on this device never sees the previous one's data.
      queryClient.clear();
      clearAuthenticatedImageCache();
    }
  }, [queryClient]);

  const refresh = React.useCallback(async () => {
    await loadUser();
  }, [loadUser]);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      error,
      isAuthenticated: status === "authenticated",
      login,
      logout,
      refresh
    }),
    [user, status, error, login, logout, refresh]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = React.useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return context;
};
