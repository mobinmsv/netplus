import * as React from "react";
import { useNavigate } from "react-router-dom";
import { Laptop, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { Badge, Button, Card, useToast } from "@netplus/ui";
import { ApiError, del, get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useStepUp, withStepUp } from "../lib/step-up";
import { useI18n } from "../lib/i18n";
import { formatDate } from "../lib/format";
import type { TrustedDevice } from "../lib/types";
import { createOrGetDeviceKey, deviceKeySupported, forgetDeviceKey, signDeviceChallenge } from "../lib/device-key";

function enrollError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "SECURE_COOKIE_REQUIRED":
        return "این قابلیت فقط روی HTTPS با کوکی امن فعال می‌شود.";
      case "TRUSTED_DEVICES_DISABLED":
        return "مدیر سازمان «مرورگر مورد اعتماد» را فعال نکرده است.";
      case "TOTP_REQUIRED":
        return "برای مرورگر مورد اعتماد باید ورود دومرحله‌ای فعال باشد.";
      case "STEP_UP_REQUIRED":
      case "REAUTH_REQUIRED":
        return "برای افزودن مرورگر، دوباره وارد حساب شوید.";
      case "DEVICE_LIMIT":
        return "به سقف مرورگرهای مورد اعتماد رسیده‌اید؛ یکی را حذف کنید.";
      default:
        return error.message;
    }
  }
  if (error instanceof Error && error.message === "DEVICE_KEY_UNSUPPORTED") {
    return "این مرورگر از کلید امن پشتیبانی نمی‌کند یا صفحه روی HTTPS نیست.";
  }
  return error instanceof Error ? error.message : "عملیات ناموفق بود";
}

export function TrustedBrowsersCard(): React.ReactElement {
  const { user, logout } = useAuth();
  const { stepUp } = useStepUp();
  const { locale } = useI18n();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [devices, setDevices] = React.useState<TrustedDevice[] | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const supported = React.useMemo(() => deviceKeySupported(), []);

  const load = React.useCallback(async () => {
    try {
      const result = await get<{ devices: TrustedDevice[] }>("/auth/devices");
      setDevices(result.devices.filter((device) => device.status === "active"));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "خواندن فهرست ناموفق بود");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const enroll = async () => {
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      const options = await withStepUp(stepUp, () =>
        post<{ challengeId: string; challenge: string; expiresAt: string }>(
          "/auth/devices/register/options",
        ),
      );
      const publicKeyJwk = await createOrGetDeviceKey(user.id);
      const signature = await signDeviceChallenge(user.id, options.challenge);
      await withStepUp(stepUp, () => post("/auth/devices/register/verify", {
        challengeId: options.challengeId,
        publicKeyJwk,
        signature,
        label: "این مرورگر",
      }));
      toast({ title: "این مرورگر مورد اعتماد شد", variant: "success" });
      await load();
    } catch (cause) {
      setError(enrollError(cause));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (device: TrustedDevice) => {
    if (!user) return;
    if (!window.confirm("این مرورگر مورد اعتماد حذف شود؟ در صورت حذف مرورگر فعلی، از حساب خارج می‌شوید.")) return;
    setBusy(true);
    setError(null);
    try {
      const result = await withStepUp(stepUp, () => del<{ ok: boolean; signedOut: boolean }>(`/auth/devices/${device.id}`));
      if (result.signedOut) {
        await forgetDeviceKey(user.id).catch(() => undefined);
        await logout();
        navigate("/login", { replace: true });
        return;
      }
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "حذف ناموفق بود");
    } finally {
      setBusy(false);
    }
  };

  if (!user) return <></>;

  return (
    <Card className="p-5 lg:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Laptop className="size-4 text-brand" /> مرورگرهای مورد اعتماد
          </h2>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            مرورگر مورد اعتماد می‌تواند در ورودهای بعدی کد دومرحله‌ای را حذف کند، اما هرگز جای رمز عبور را نمی‌گیرد. کلید خصوصی روی همین مرورگر و غیرقابل‌استخراج است و سرور فقط کلید عمومی را نگه می‌دارد.
          </p>
        </div>
        {supported && (
          <Button size="sm" onClick={() => void enroll()} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} اعتماد به این مرورگر
          </Button>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-surface border-line border-warning/40 bg-warning/10 p-3 text-xs text-warning">
          {error}
        </p>
      )}

      {!supported ? (
        <p className="mt-4 rounded-surface border-line border-border bg-background/60 p-3 text-xs leading-6 text-muted-foreground">
          این مرورگر کلید امن WebCrypto را در دسترس ندارد. برای این قابلیت از HTTPS (یا localhost) استفاده کنید.
        </p>
      ) : loading ? (
        <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> در حال خواندن…
        </p>
      ) : devices && devices.length > 0 ? (
        <ul className="mt-4 divide-y divide-border rounded-surface border-line border-border">
          {devices.map((device) => (
            <li key={device.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <div>
                <p className="font-medium">{device.label || "مرورگر"}</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  افزوده‌شده: {formatDate(device.createdAt, locale)}
                  {device.lastUsedAt ? ` · آخرین استفاده: ${formatDate(device.lastUsedAt, locale)}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="success">فعال</Badge>
                <Button variant="ghost" size="sm" onClick={() => void remove(device)} disabled={busy} aria-label="حذف مرورگر مورد اعتماد">
                  <Trash2 className="size-4 text-destructive" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 rounded-surface border-line border-border bg-background/60 p-3 text-xs leading-6 text-muted-foreground">
          هنوز مرورگری ثبت نشده است. اگر مدیر سازمان این قابلیت را فعال کرده باشد، با دکمه بالا می‌توانید همین مرورگر را ثبت کنید.
        </p>
      )}

      <p className="mt-3 text-[10px] leading-5 text-muted-foreground">
        محدودیت‌ها: کلید نرم‌افزاری است و attestation سخت‌افزاری ندارد؛ بدافزار/XSS در همین مبدأ می‌تواند امضا کند و کلون پروفایل مرورگر قابل تشخیص نیست. لغو در همین کنترل‌پلین فوری است؛ حذف کوکی مرورگر کلید را از بین نمی‌برد.
      </p>
    </Card>
  );
}
