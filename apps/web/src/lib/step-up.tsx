import * as React from "react";
import { Button, Dialog, Field, Input } from "@netplus/ui";
import { ApiError, post } from "./api";
import { useAuth } from "./auth";

interface StepUpContextValue {
  /** Open the fresh-auth dialog; resolves true after a successful step-up. */
  stepUp: () => Promise<boolean>;
}

const StepUpContext = React.createContext<StepUpContextValue | null>(null);

/**
 * F-020: a login is not a step-up. Sensitive credential operations call this
 * before retrying; the server only accepts an explicit password/TOTP proof.
 */
export function StepUpProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [open, setOpen] = React.useState(false);
  const [password, setPassword] = React.useState("");
  const [totp, setTotp] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const resolver = React.useRef<((ok: boolean) => void) | null>(null);
  const pending = React.useRef<Promise<boolean> | null>(null);

  const finish = React.useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    pending.current = null;
    setOpen(false);
    setPassword("");
    setTotp("");
    setError(null);
    setBusy(false);
  }, []);

  const stepUp = React.useCallback((): Promise<boolean> => {
    if (pending.current) return pending.current;
    const promise = new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setOpen(true);
    });
    pending.current = promise;
    return promise;
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post("/auth/reauth", {
        password,
        ...(user?.totpEnabled ? { totp } : {}),
      });
      finish(true);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "MFA_REQUIRED") {
        setError("کد دومرحله‌ای را وارد کنید.");
      } else if (cause instanceof ApiError && cause.code === "INVALID_CREDENTIALS") {
        setError("رمز عبور یا کد دومرحله‌ای نادرست است. اگر حساب شما فقط از طریق سرویس سازمانی وارد می‌شود، تأیید محلی ممکن نیست.");
      } else {
        setError(cause instanceof Error ? cause.message : "تأیید هویت ناموفق بود");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <StepUpContext.Provider value={{ stepUp }}>
      {children}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) finish(false);
        }}
        title="تأیید هویت تازه"
        description="برای این عملیات حساس، هویت خود را دوباره تأیید کنید."
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => finish(false)} disabled={busy}>
              انصراف
            </Button>
            <Button type="submit" form="step-up-form" disabled={busy || !password}>
              {busy ? "در حال تأیید…" : "تأیید"}
            </Button>
          </div>
        }
      >
        <form id="step-up-form" className="space-y-3" onSubmit={(event) => void submit(event)}>
          <Field label="رمز عبور">
            <Input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
              autoFocus
            />
          </Field>
          {user?.totpEnabled && (
            <Field label="کد دومرحله‌ای">
              <Input
                inputMode="numeric"
                value={totp}
                onChange={(event) => setTotp(event.target.value)}
                autoComplete="one-time-code"
                placeholder="۶ رقم"
                required
              />
            </Field>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
      </Dialog>
    </StepUpContext.Provider>
  );
}

export function useStepUp(): StepUpContextValue {
  const ctx = React.useContext(StepUpContext);
  if (!ctx) throw new Error("useStepUp must be used inside StepUpProvider");
  return ctx;
}

/** Retry an action once after a successful step-up. */
export async function withStepUp<T>(stepUp: () => Promise<boolean>, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof ApiError && error.code === "STEP_UP_REQUIRED") {
      if (!(await stepUp())) throw error;
      return action();
    }
    throw error;
  }
}
