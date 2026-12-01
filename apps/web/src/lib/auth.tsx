import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { apiGet, clearToken, getToken, setToken, setUnauthorizedHandler } from "./api";
import { queueSchema } from "./schemas";

interface AuthValue {
  readonly authed: boolean;
  readonly login: (token: string) => Promise<void>;
  readonly logout: () => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const [authed, setAuthed] = useState(() => getToken() !== null);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthed(false);
    });
    return () => {
      setUnauthorizedHandler(() => undefined);
    };
  }, []);

  const login = useCallback(async (token: string) => {
    await apiGet("/api/queue", queueSchema, token);
    setToken(token);
    setAuthed(true);
  }, []);

  const logout = useCallback(() => {
    clearToken();
    setAuthed(false);
  }, []);

  const value = useMemo(() => ({ authed, login, logout }), [authed, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (value === null) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return value;
}
