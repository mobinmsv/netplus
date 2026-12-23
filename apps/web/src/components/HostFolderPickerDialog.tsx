import * as React from "react";
import { ArrowUp, Folder, FolderOpen, Loader2, RefreshCw } from "lucide-react";
import { Button, Dialog, Select } from "@netplus/ui";
import { get } from "../lib/api";

interface HostOption {
  id: string;
  name: string;
  online: boolean;
}

interface FolderListing {
  path: string;
  parent: string | null;
  entries: { name: string; path: string }[];
  truncated: boolean;
}

export function HostFolderPickerDialog({
  open,
  onOpenChange,
  hosts,
  defaultHostId,
  onSelect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hosts: HostOption[];
  defaultHostId?: string;
  onSelect: (input: { hostId: string; path: string }) => void;
}) {
  const [hostId, setHostId] = React.useState("");
  const [listing, setListing] = React.useState<FolderListing | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const requestId = React.useRef(0);

  const load = React.useCallback(async (targetHostId: string, path?: string) => {
    if (!targetHostId) {
      setListing(null);
      return;
    }
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const query = path ? `?path=${encodeURIComponent(path)}` : "";
      const result = await get<{ listing: FolderListing }>(`/admin/hosts/${targetHostId}/folders${query}`);
      if (id !== requestId.current) return;
      setListing(result.listing);
    } catch (cause) {
      if (id !== requestId.current) return;
      setListing(null);
      setError(cause instanceof Error ? cause.message : "دریافت پوشه‌های میزبان ناموفق بود");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const preferred =
      (defaultHostId && hosts.some((host) => host.id === defaultHostId) ? defaultHostId : null) ??
      hosts.find((host) => host.online)?.id ??
      hosts[0]?.id ??
      "";
    setHostId(preferred);
    setListing(null);
    setError(null);
    if (preferred) void load(preferred);
  }, [open, hosts, defaultHostId, load]);

  const chooseHost = (nextHostId: string) => {
    setHostId(nextHostId);
    setListing(null);
    if (nextHostId) void load(nextHostId);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!loading) onOpenChange(next);
      }}
      title="انتخاب پوشه از میزبان"
      description="پوشه‌های واقعی روی رایانه‌ی میزبان را مرور کنید و پوشه‌ی موردنظر را انتخاب کنید؛ بدون تایپ مسیر."
      className="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            انصراف
          </Button>
          <Button
            type="button"
            disabled={!listing?.path || loading}
            onClick={() => {
              if (!listing?.path) return;
              onSelect({ hostId, path: listing.path });
              onOpenChange(false);
            }}
            data-testid="host-folder-picker-select"
          >
            <FolderOpen className="size-4" /> انتخاب این پوشه
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <Select
              aria-label="میزبان"
              value={hostId}
              onChange={(event) => chooseHost(event.target.value)}
              options={hosts.map((host) => ({
                value: host.id,
                label: `${host.name}${host.online ? "" : " (آفلاین)"}`,
              }))}
              placeholder={hosts.length === 0 ? "میزبانی ثبت نشده است" : "انتخاب میزبان…"}
              disabled={loading || hosts.length === 0}
              data-testid="host-folder-picker-host"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void load(hostId, listing?.path || undefined)}
            disabled={!hostId || loading}
          >
            {loading ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            تازه‌سازی
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => listing?.parent && void load(hostId, listing.parent)}
            disabled={!listing?.parent || loading}
          >
            <ArrowUp className="size-4" /> پوشه‌ی بالا
          </Button>
        </div>

        <div
          className="flex min-h-9 items-center gap-2 rounded-control border border-border bg-muted/25 px-3 py-2 text-xs"
          data-testid="host-folder-picker-current"
          dir="ltr"
        >
          <Folder className="size-4 shrink-0 text-brand" aria-hidden="true" />
          <span className="mono min-w-0 flex-1 truncate text-muted-foreground">
            {listing?.path || (loading ? "در حال خواندن…" : "ریشه‌ی درایوها")}
          </span>
        </div>

        {error && (
          <p role="alert" className="rounded-control border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
            {error}
          </p>
        )}

        <div className="scrollbar-thin max-h-72 min-h-32 overflow-y-auto rounded-control border border-border bg-background/50">
          {loading ? (
            <p className="flex items-center justify-center gap-2 p-6 text-xs text-muted-foreground" role="status">
              <Loader2 className="size-4 animate-spin" /> در حال خواندن پوشه‌ها…
            </p>
          ) : !listing ? (
            <p className="p-6 text-center text-xs text-muted-foreground">میزبانی انتخاب نشده است.</p>
          ) : listing.entries.length === 0 ? (
            <p className="p-6 text-center text-xs text-muted-foreground">زیرپوشه‌ای در این مسیر نیست؛ همین پوشه را می‌توانید انتخاب کنید.</p>
          ) : (
            <ul className="divide-y divide-border" role="list">
              {listing.entries.map((entry) => (
                <li key={entry.path}>
                  <button
                    type="button"
                    dir="ltr"
                    onClick={() => void load(hostId, entry.path)}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-start text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <Folder className="size-4 shrink-0 text-brand" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate font-medium">{entry.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {listing?.truncated && (
          <p className="text-xs text-warning">تعداد پوشه‌ها بیش از حد نمایش است؛ برای دیدن بقیه وارد زیرپوشه‌ها شوید.</p>
        )}
      </div>
    </Dialog>
  );
}
