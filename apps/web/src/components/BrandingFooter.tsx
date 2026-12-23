import * as React from "react";
import { Link } from "react-router-dom";
import { DEFAULT_FOOTER_TEXT, DEFAULT_FOOTER_URL } from "@netplus/shared";
import { get } from "../lib/api";
import { readableForeground } from "../lib/format";
import { useI18n } from "../lib/i18n";
import type { Branding } from "../lib/types";
import { BrandGlyph } from "./common";

let cache: Branding | null = null;
let inflight: Promise<Branding | null> | null = null;

/** Call after saving settings so mounted branding consumers refetch and re-theme. */
export function invalidateBranding(): void {
  cache = null;
  inflight = null;
  if (typeof window !== "undefined") window.dispatchEvent(new Event("np:branding"));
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
    let cancelled = false;
    const sync = () => {
      if (cache) {
        setBranding(cache);
        return;
      }
      void loadBranding().then((value) => {
        if (!cancelled && value) setBranding(value);
      });
    };
    sync();
    window.addEventListener("np:branding", sync);
    return () => {
      cancelled = true;
      window.removeEventListener("np:branding", sync);
    };
  }, []);
  return branding;
}

/**
 * Applies operator branding (primary colour, readable foregrounds, favicon)
 * at the document root so login, portal, admin, dialogs and embedded windows
 * all use the same palette.
 */
export function BrandingTheme() {
  const branding = useBranding();
  React.useEffect(() => {
    const root = document.documentElement;
    const color = branding?.primaryColor?.trim() ?? "";
    if (/^#[0-9a-f]{6}$/i.test(color)) {
      const foreground = readableForeground(color);
      root.style.setProperty("--primary", color);
      root.style.setProperty("--ring", color);
      root.style.setProperty("--brand", color);
      root.style.setProperty("--primary-foreground", foreground);
      root.style.setProperty("--brand-foreground", foreground);
    } else {
      for (const key of ["--primary", "--ring", "--brand", "--primary-foreground", "--brand-foreground"]) {
        root.style.removeProperty(key);
      }
    }
    if (branding?.logoUrl) {
      let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!link) {
        link = document.createElement("link");
        link.rel = "icon";
        document.head.appendChild(link);
      }
      link.href = branding.logoUrl;
    }
  }, [branding]);
  return null;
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
    <Link to="/" className="flex items-center gap-3 rounded-control text-foreground no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {branding?.logoUrl ? (
        <img src={branding.logoUrl} alt="" className="size-10 shrink-0 object-contain" />
      ) : (
        <BrandGlyph size={compact ? "sm" : "md"} />
      )}
      {compact ? (
        <span className="sr-only">{name}</span>
      ) : (
        <span className="min-w-0">
          <span className="block truncate font-display text-base font-semibold leading-tight">{name}</span>
          <span className="mt-0.5 hidden truncate text-xs leading-5 text-muted-foreground sm:block">{t("brand.tagline")}</span>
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
    <footer className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-5 text-xs text-muted-foreground">
      <span className="flex min-w-0 items-center gap-2">
        {branding?.footerLogoUrl && <img src={branding.footerLogoUrl} alt="" className="h-6 w-auto max-w-28 object-contain" />}
        <span>
          <FooterText text={text} url={url} />
        </span>
      </span>
      {branding?.copyrightText && <span>{branding.copyrightText}</span>}
    </footer>
  );
}
