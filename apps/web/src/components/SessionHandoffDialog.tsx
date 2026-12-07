import * as React from "react";
import { Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { Button, Dialog } from "@netplus/ui";
import { post } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { handoffQrDataUrl } from "../lib/qr";
import type { ActiveSession } from "../lib/types";

/**
 * Shows a 120-second, single-use handoff QR. Only the QR image is rendered;
 * the raw URL/token is never printed in the dialog. The token is not a login:
 * the phone signs in normally and keeps MFA/passkey/OIDC/LDAP enforcement.
 */
export function SessionHandoffDialog({
  session,
  open,
  onOpenChange,
}: {
  session: ActiveSession | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, digits } = useI18n();
  const [qr, setQr] = React.useState<string | null>(null);
  const [expiresAt, setExpiresAt] = React.useState<number | null>(null);
  const [remaining, setRemaining] = React.useState(0);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const requestId = React.useRef(0);

  const sessionId = session?.id ?? null;

  const mint = React.useCallback(async () => {
    if (!sessionId) return;
    const current = ++requestId.current;
    setLoading(true);
    setError(null);
    setQr(null);
    setExpiresAt(null);
    setRemaining(0);
    try {
      const result = await post<{ url: string; expiresAt: string }>(`/portal/sessions/${sessionId}/handoff`);
      const image = await handoffQrDataUrl(result.url);
      if (current !== requestId.current) return;
      setQr(image);
      setExpiresAt(new Date(result.expiresAt).getTime());
      setRemaining(120);
    } catch (err) {
      if (current === requestId.current) setError(err instanceof Error ? err.message : t("handoff.error"));
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [sessionId, t]);

  React.useEffect(() => {
    if (!open) {
      requestId.current += 1;
      setQr(null);
      setExpiresAt(null);
      setRemaining(0);
      setError(null);
      setLoading(false);
      return;
    }
    void mint();
  }, [open, mint]);

  React.useEffect(() => {
    if (!open || expiresAt === null) return;
    const tick = () => setRemaining(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [open, expiresAt]);

  const expired = expiresAt !== null && remaining === 0;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("handoff.title")}
      description={t("handoff.description")}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.close")}
          </Button>
          <Button variant="outline" onClick={() => void mint()} disabled={loading}>
            <RefreshCw className={loading ? "animate-spin" : undefined} />
            {t("handoff.regenerate")}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-center">
        {session && <p className="text-sm font-medium">{session.application_name}</p>}
        <div className="mx-auto grid min-h-[220px] w-full max-w-[280px] place-items-center rounded-surface border-line border-border bg-white p-3">
          {loading ? (
            <span className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              {t("handoff.loading")}
            </span>
          ) : qr && !expired ? (
            <img src={qr} alt={t("handoff.qrAlt")} width={240} height={240} className="size-60" />
          ) : (
            <div className="px-3 text-xs leading-6 text-muted-foreground">
              {error ?? t("handoff.expired")}
            </div>
          )}
        </div>
        {qr && !expired && (
          <p className="text-xs text-muted-foreground">
            {t("handoff.expiresIn")} {digits(remaining)} {t("handoff.seconds")}
          </p>
        )}
        <p className="flex items-start gap-2 text-start text-[11px] leading-5 text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-brand" aria-hidden="true" />
          {t("handoff.securityNote")}
        </p>
      </div>
    </Dialog>
  );
}
