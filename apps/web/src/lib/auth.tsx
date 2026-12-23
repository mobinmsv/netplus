import * as React from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ApiError, api, type User } from "./api";
import { loginWithPasskey as beginPasskeyLogin } from "./webauthn";
import { forgetDeviceKey, signDeviceChallenge } from "./device-key";
import { clearSessionCredentials, rememberPortalPassword } from "./session-credentials";

interface LoginInput {
  identifier: string;
  password: string;
  totp?: string;
  recoveryCode?: string;
  skipDevice?: boolean;
}

interface DeviceStepUp {
  stepUp: "device";
  challengeId: string;
  challenge: string;
  expiresAt: string;
  userId: string;
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (input: LoginInput) => Promise<User>;
  loginWithDirectory: (input: { identifier: string; password: string }) => Promise<User>;
  loginWithPasskey: (identifier?: string) => Promise<User>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: string) => boolean;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<User | null>(null);
  const [loading, setLoading] = React.useState(true);

  const refresh = React.useCallback(async () => {
    try {
      const result = await api<{ user: User }>("/auth/me");
      setUser(result.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
    const onUnauthorized = () => {
      clearSessionCredentials();
      setUser(null);
    };
    window.addEventListener("np:unauthorized", onUnauthorized);
    return () => window.removeEventListener("np:unauthorized", onUnauthorized);
  }, [refresh]);

  const login = React.useCallback(async (input: LoginInput) => {
    let result = await api<{ user: User } | DeviceStepUp>("/auth/login", { method: "POST", body: input });
    if ("stepUp" in result && result.stepUp === "device") {
      const stepUp = result;
      try {
        const signature = await signDeviceChallenge(stepUp.userId, stepUp.challenge);
        result = await api<{ user: User }>("/auth/devices/assert", {
          method: "POST",
          body: { challengeId: stepUp.challengeId, signature },
        });
      } catch (error) {
        // A rejected proof or missing key falls back to TOTP, never to a weaker
        // login. A network error must not delete a still-valid local key.
        if (error instanceof ApiError && (error.status === 401 || error.code === "MFA_REQUIRED")) {
          await forgetDeviceKey(stepUp.userId).catch(() => undefined);
        }
        result = await api<{ user: User }>("/auth/login", {
          method: "POST",
          body: { ...input, skipDevice: true },
        });
      }
    }
    if (!("user" in result)) throw new Error("ورود ناموفق بود");
    clearSessionCredentials();
    rememberPortalPassword(result.user.id, input.password);
    setUser(result.user);
    return result.user;
  }, []);

  const loginWithDirectory = React.useCallback(async (input: { identifier: string; password: string }) => {
    const result = await api<{ user: User }>("/auth/directory/login", { method: "POST", body: input });
    clearSessionCredentials();
    rememberPortalPassword(result.user.id, input.password);
    setUser(result.user);
    return result.user;
  }, []);

  const loginWithPasskey = React.useCallback(async (identifier?: string) => {
    const user = await beginPasskeyLogin(identifier);
    clearSessionCredentials();
    setUser(user);
    return user;
  }, []);

  const logout = React.useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch {
      /* a revoked session is already logged out */
    }
    clearSessionCredentials();
    setUser(null);
  }, []);

  const can = React.useCallback((permission: string) => Boolean(user?.permissions.includes(permission)), [user]);

  const value = React.useMemo<AuthContextValue>(
    () => ({ user, loading, login, loginWithDirectory, loginWithPasskey, logout, refresh, can }),
    [user, loading, login, loginWithDirectory, loginWithPasskey, logout, refresh, can],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  return <>{children}</>;
}

export function RequirePermission({ permission, children }: { permission: string; children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  if (loading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.permissions.includes(permission)) {
    return (
      <div className="mx-auto max-w-xl p-8" dir="rtl">
        <div className="rounded-surface border-line border-destructive/40 bg-card p-6">
          <h1 className="text-lg font-semibold">دسترسی مجاز نیست</h1>
          <p className="mt-2 text-sm text-muted-foreground">نقش شما مجوز لازم برای این بخش را ندارد.</p>
          <button type="button" className="mt-4 text-sm text-primary underline" onClick={() => navigate("/")}>
            بازگشت به پرتال
          </button>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export function FullPageLoader() {
  return (
    <div className="grid min-h-screen place-items-center bg-background" role="status" aria-label="در حال بارگذاری">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="size-2 animate-pulse rounded-full bg-brand" />
        در حال بارگذاری…
      </div>
    </div>
  );
}
