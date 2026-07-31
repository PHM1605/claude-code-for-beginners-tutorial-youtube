import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import api, { setAccessToken, setSessionExpiredHandler } from "../api/client";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [initializing, setInitializing] = useState(true);
  // The refresh token rotates and is single-use, so React 18 StrictMode's
  // dev-only double-invoke of mount effects must not fire this request
  // twice - the loser of that race would wrongly look logged out.
  const attemptedInitialRefresh = useRef(false);

  useEffect(() => {
    setSessionExpiredHandler(() => setUser(null));
  }, []);

  useEffect(() => {
    if (attemptedInitialRefresh.current) return;
    attemptedInitialRefresh.current = true;

    // The access token only lives in memory, so on a fresh page load we
    // silently try to trade the httpOnly refresh cookie for a new one.
    // AuthProvider mounts once for the app's lifetime, so there's nothing
    // to cancel here (and a cancellation flag would fight the ref guard
    // above under StrictMode's dev-only mount->cleanup->remount replay).
    (async () => {
      try {
        const { data } = await api.post("/auth/refresh");
        setAccessToken(data.accessToken);
        setUser(data.user);
      } catch {
        setAccessToken(null);
        setUser(null);
      } finally {
        setInitializing(false);
      }
    })();
  }, []);

  const register = useCallback(async ({ name, email, password }) => {
    const { data } = await api.post("/auth/register", { name, email, password });
    return data.message;
  }, []);

  const verifyEmail = useCallback(async (token) => {
    const { data } = await api.get(`/auth/verify-email/${token}`);
    return data.message;
  }, []);

  const resendVerification = useCallback(async (email) => {
    const { data } = await api.post("/auth/resend-verification", { email });
    return data.message;
  }, []);

  const login = useCallback(async ({ email, password }) => {
    const { data } = await api.post("/auth/login", { email, password });
    setAccessToken(data.accessToken);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post("/auth/logout");
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  const forgotPassword = useCallback(async (email) => {
    const { data } = await api.post("/auth/forgot-password", { email });
    return data.message;
  }, []);

  const resetPassword = useCallback(async (token, password) => {
    const { data } = await api.post(`/auth/reset-password/${token}`, { password });
    return data.message;
  }, []);

  const value = {
    user,
    initializing,
    register,
    verifyEmail,
    resendVerification,
    login,
    logout,
    forgotPassword,
    resetPassword,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
