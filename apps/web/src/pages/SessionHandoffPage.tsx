import * as React from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Loader2, ShieldAlert } from "lucide-react";
import { Button } from "@netplus/ui";
import { post } from "../lib/api";
import { FullPageLoader, useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";

const TOKEN_KEY = "np.handoff.token";
const HASH_PREFIX = "#nph1.";

function readStoredToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/**
 * Public landing for a handoff link. The token arrives in the fragment, is
 * stripped from the address bar immediately and kept only in sessionStorage
 * until the phone signs in normally. It is never a login credential: this
 * page only redeems it after an authenticated session exists.
 */
export function SessionHandoffPage() {
  const { user, loading } = useAuth();
  const { t, dir } = useI18n();
  const navigate = useNavigate();
  const storageFailed = React.useRef(false);
  const [token] = React.useState<string | null>(() => {
    const hash = window.location.hash;
    if (!hash.startsWith(HASH_PREFIX)) return readStoredToken();
    const value = hash.slice(1);
    // Remove the token from the address bar and browser history.
    window.history.replaceState(window.history.state, "", window.location.pathname);
    try {
      sessionStorage.setItem(TOKEN_KEY, value);
    } catch {
      // The token cannot survive the login redirect without sessionStorage.
      // Do not pretend the flow will work; show an explicit error instead.
      storageFailed.current = true;
    }
    return value;
  });
  const [state, setState] = React.useState<"idle" | "redeeming" | "error">("idle");
  const [error, setError] = React.useState<string | null>(null);
  const started = React.useRef(false);

  const clearToken = () => {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      /* nothing to clean */
    }
  };

  React.useEffect(() => {
    if (loading || !user || !token || started.current) return;
    started.current = true;
    setState("redeeming");
    post<{ sessionId: string; wsToken: string }>("/portal/handoffs/redeem", { token })
      .then((result) => {
        try {
          sessionStorage.setItem(`np.ws.${result.sessionId}`, result.wsToken);
        } catch {
          /* the session page can request a fresh ws token itself */
        }
        clearToken();
        navigate(`/session/${result.sessionId}`, { replace: true });
      })
      .catch((err) => {
        clearToken();
        setError(err instanceof Error ? err.message : t("handoff.redeemError"));
        setState("error");
      });
  }, [loading, user, token, navigate, t]);

  if (loading) return <FullPageLoader />;
  if (!user && token && storageFailed.current) {
    return (
      <div className="grid min-h-screen place-items-center p-6" dir={dir}>
        <div className="max-w-md text-center">
          <ShieldAlert className="mx-auto mb-3 size-8 text-warning" aria-hidden="true" />
          <h1 className="text-lg font-semibold">{t("handoff.storageRequired")}</h1>
          <Button className="mt-5" onClick={() => navigate("/")}>
            {t("handoff.backToPortal")}
          </Button>
        </div>
      </div>
    );
  }
  if (!user && token) return <Navigate to="/login" state={{ from: "/handoff" }} replace />;

  if (!user || !token) {
    return (
      <div className="grid min-h-screen place-items-center p-6" dir={dir}>
        <div className="max-w-md text-center">
          <ShieldAlert className="mx-auto mb-3 size-8 text-warning" aria-hidden="true" />
          <h1 className="text-lg font-semibold">{t("handoff.invalid")}</h1>
          <Button className="mt-5" onClick={() => navigate("/")}>
            {t("handoff.backToPortal")}
          </Button>
        </div>
      </div>
    );
  }

  if (state === "error") {
    return (
      <div className="grid min-h-screen place-items-center p-6" dir={dir}>
        <div className="max-w-md text-center">
          <ShieldAlert className="mx-auto mb-3 size-8 text-warning" aria-hidden="true" />
          <h1 className="text-lg font-semibold">{t("handoff.redeemError")}</h1>
          <p className="mt-2 text-sm leading-7 text-muted-foreground">{error ?? t("handoff.invalid")}</p>
          <Button className="mt-5" onClick={() => navigate("/")}>
            {t("handoff.backToPortal")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid min-h-screen place-items-center p-6" dir={dir}>
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        {t("handoff.redeeming")}
      </p>
    </div>
  );
}
