import * as React from "react";
import { Link } from "react-router-dom";
import { DEFAULT_FOOTER_TEXT, DEFAULT_FOOTER_URL } from "@netplus/shared";
import { get } from "../lib/api";
import { useI18n } from "../lib/i18n";
import type { Branding } from "../lib/types";

let cache: Branding | null = null;
let inflight: Promise<Branding | null> | null = null;

/** Call after saving settings so the next mounted footer/logo refetches. */
export function invalidateBranding(): void {
  cache = null;
}

function loadBranding(): Promise<Branding | null> {
  if (cache) return Promise.resolve(cache);
  inflight ??= get<{ branding: Branding }>("/public/branding")
    .then((result) => (cache = result.branding))
    .catch(() => null)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function useBranding(): Branding | null {
  const [branding, setBranding] = React.useState<Branding | null>(cache);
  React.useEffect(() => {
    if (branding) return;
    let cancelled = false;
    void loadBranding().then((value) => {
      if (!cancelled && value) setBranding(value);
    });
    return () => {
      cancelled = true;
    };
  }, [branding]);
  return branding;
}

function httpsUrl(value: string | undefined): string {
  if (!value) return "";
  try {
    return new URL(value).protocol === "https:" ? value : "";
  } catch {
    return "";
  }
}

export function BrandingLogo({ compact = false }: { compact?: boolean }) {
  const branding = useBranding();
  const { t } = useI18n();
  const name = branding?.organizationName?.trim() || t("brand.name");
  return (
    <Link to="/" className="flex items-center gap-2.5 text-foreground no-underline">
      {branding?.logoUrl ? (
        <img src={branding.logoUrl} alt="" className="size-9 shrink-0 object-contain" />
      ) : (
        <span className="grid size-9 shrink-0 place-items-center rounded-control border-line border-brand/40 bg-brand/10 text-brand">
          <svg viewBox="0 0 32 32" className="size-5" aria-hidden="true">
            <path d="M6 24V8h4l8 10V8h4v16h-4L10 14v10z" fill="currentColor" />
            <path d="M24 8v16" stroke="currentColor" strokeWidth="2.5" />
          </svg>
        </span>
      )}
      {compact ? (
        <span className="sr-only">{name}</span>
      ) : (
        <span className="min-w-0">
          <span className="block truncate font-display text-base font-semibold leading-tight">{name}</span>
          <span className="block text-[10px] text-muted-foreground">RemoteAccess Enterprise</span>
        </span>
      )}
    </Link>
  );
}

function FooterText({ text, url }: { text: string; url: string }) {
  const hostname = React.useMemo(() => {
    if (!url) return "";
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  }, [url]);
  const index = hostname ? text.indexOf(hostname) : -1;
  if (index < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, index)}
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="underline decoration-brand/50 underline-offset-2 hover:text-foreground"
      >
        {hostname}
      </a>
      {text.slice(index + hostname.length)}
    </>
  );
}

export function BrandingFooter() {
  const branding = useBranding();
  const text = branding?.footerText?.trim() || DEFAULT_FOOTER_TEXT;
  const url = httpsUrl(branding?.footerUrl ?? DEFAULT_FOOTER_URL);
  return (
    <footer className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-5 text-[11px] text-muted-foreground">
      <span className="flex min-w-0 items-center gap-2">
        {branding?.footerLogoUrl && <img src={branding.footerLogoUrl} alt="" className="h-5 w-auto max-w-24 object-contain" />}
        <span>
          <FooterText text={text} url={url} />
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {branding?.copyrightText && <span>{branding.copyrightText}</span>}
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-success" /> سرویس کنترل فعال
        </span>
      </span>
    </footer>
  );
}
