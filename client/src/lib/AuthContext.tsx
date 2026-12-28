import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, getToken, setToken, clearToken } from "./api";
import { disconnectSocket, withSocketPaused } from "./socket";
import type { AuthUser } from "./types";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    api
      .get<AuthUser>("/auth/me")
      .then((res) => setUser(res.data))
      .catch(() => clearToken())
      .finally(() => setLoading(false));
  }, []);

  async function login(email: string, password: string) {
    const res = await api.post("/auth/login", { email, password });
    // The next person to sign in on a shared device may work at another restaurant, so nothing the
    // last one loaded may still be on screen.
    queryClient.clear();
    setToken(res.data.token);
    setUser(res.data.user);
  }

  async function changePassword(currentPassword: string, newPassword: string) {
    await withSocketPaused(async () => {
      const res = await api.post<{ token: string }>("/auth/change-password", { currentPassword, newPassword });
      setToken(res.data.token);
    });
  }

  function logout() {
    clearToken();
    disconnectSocket();
    setUser(null);
    queryClient.clear();
  }

  return <AuthContext.Provider value={{ user, loading, login, logout, changePassword }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
