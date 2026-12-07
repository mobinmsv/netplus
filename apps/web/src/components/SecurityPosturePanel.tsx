import * as React from "react";
import { Loader2, RefreshCw, ShieldCheck, ShieldAlert, Network } from "lucide-react";
import { Badge, Button } from "@netplus/ui";
import { get } from "../lib/api";

interface EndpointStatus {
  available: boolean;
  source: string;
  scope: string;
  state: "protected" | "degraded" | "at_risk" | "unknown";
  checkedAt: string;
  error?: string;
  defender?: {
    realTimeProtectionEnabled: boolean | null;
    tamperProtected: boolean | null;
    signatureAgeDays: number | null;
    controlledFolderAccess: string;
    networkProtection: string;
    asrRules: { id: string; action: string }[];
    exclusions: string;
    runningMode: string;
    thirdPartyAv: { displayName: string; productState: number | null }[];
  };
  limitations: string[];
}

interface FirewallStatus {
  available: boolean;
  checkedAt: string;
  expectedPort: number;
  profiles: { name: string; enabled: boolean }[];
  netplusRules: { name: string; profiles: string[]; localPorts: string[] }[];
  drift: string[];
  error?: string;
  limitations: string[];
}

export function SecurityPosturePanel(): React.ReactElement {
  const [endpoint, setEndpoint] = React.useState<EndpointStatus | null>(null);
  const [firewall, setFirewall] = React.useState<FirewallStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ep, fw] = await Promise.all([
        get<EndpointStatus>("/admin/security/endpoint-protection"),
        get<FirewallStatus>("/admin/security/firewall"),
      ]);
      setEndpoint(ep);
      setFirewall(fw);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "خواندن وضعیت امنیتی ناموفق بود");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="mt-4 overflow-hidden rounded-surface border-line border-border bg-card" aria-labelledby="security-posture-heading">
      <div className="flex items-center justify-between border-b border-border bg-card/50 px-4 py-3">
        <h2 id="security-posture-heading" className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="size-4 text-brand" aria-hidden="true" /> وضعیت محافظت نقطه‌پایانی و فایروال
        </h2>
        <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={loading ? "animate-spin" : undefined} /> به‌روزرسانی
        </Button>
      </div>
      {loading && !endpoint ? (
        <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> در حال خواندن وضعیت واقعی…</div>
      ) : error ? (
        <div role="alert" className="p-4 text-sm text-destructive">{error}</div>
      ) : (
        <div className="grid gap-4 p-4 lg:grid-cols-2">
          <div className="space-y-2">
            <h3 className="flex items-center gap-2 text-xs font-semibold"><ShieldAlert className="size-3.5" /> Windows Defender</h3>
            {!endpoint?.available ? (
              <Badge variant="warning">وضعیت در دسترس نیست: {endpoint?.error ?? "unknown"}</Badge>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant={endpoint.defender?.realTimeProtectionEnabled ? "success" : "destructive"}>Real-time</Badge>
                  <Badge variant={endpoint.defender?.tamperProtected ? "success" : "warning"}>Tamper</Badge>
                  <Badge variant={endpoint.state === "protected" ? "success" : endpoint.state === "at_risk" ? "destructive" : "warning"}>{endpoint.state}</Badge>
                  <Badge variant={(endpoint.defender?.signatureAgeDays ?? 99) <= 7 ? "success" : "warning"}>Signature {endpoint.defender?.signatureAgeDays ?? "?"}d</Badge>
                  <Badge variant="outline">CFA: {endpoint.defender?.controlledFolderAccess}</Badge>
                  <Badge variant="outline">NP: {endpoint.defender?.networkProtection}</Badge>
                  <Badge variant="outline">ASR: {endpoint.defender?.asrRules.length ?? 0}</Badge>
                </div>
                <p className="text-[10px] text-muted-foreground">وضعیت گزارش‌شده توسط همین میزبان است، نه ادغام EDR، تشخیص/پاسخ یا تضمین ضدباج‌گیری. حالت: {endpoint.state} · exclusions: {endpoint.defender?.exclusions}</p>
              </>
            )}
          </div>
          <div className="space-y-2">
            <h3 className="flex items-center gap-2 text-xs font-semibold"><Network className="size-3.5" /> Windows Firewall</h3>
            {!firewall?.available ? (
              <Badge variant="warning">وضعیت در دسترس نیست: {firewall?.error ?? "unknown"}</Badge>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {firewall.profiles.map((profile) => (
                    <Badge key={profile.name} variant={profile.enabled ? "success" : "destructive"}>{profile.name}</Badge>
                  ))}
                  <Badge variant="outline">قوانین NetPlus: {firewall.netplusRules.length}</Badge>
                  <Badge variant={firewall.drift.length ? "warning" : "success"}>Drift: {firewall.drift.length}</Badge>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  خواندن Effective Store و drift به‌صورت on-demand؛ این پنل هیچ پورتی را باز نمی‌کند و سیاست را اعمال نمی‌کند. پورت انتظار: {firewall.expectedPort}. تغییر فقط با اسکریپت installer/lab و rollback.
                </p>
                {firewall.drift.length > 0 && <p className="text-[10px] text-warning">{firewall.drift.join(" · ")}</p>}
              </>
            )}
          </div>
          <div className="lg:col-span-2 text-[10px] text-muted-foreground">
            {endpoint?.limitations[0]} {firewall?.limitations[0]}
          </div>
        </div>
      )}
    </section>
  );
}
