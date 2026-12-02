import { formatJalali } from "@netplus/ui";

export function formatDate(value: string | Date | null | undefined, locale: "fa" | "en"): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  if (locale === "fa") {
    const { jy, jm, jd } = formatJalaliParts(date);
    const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const faDigits = (value: string | number) => String(value).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]!);
    return `${faDigits(jy)}/${faDigits(String(jm).padStart(2, "0"))}/${faDigits(String(jd).padStart(2, "0"))} ${faDigits(time)}`;
  }
  return date.toLocaleString("en-GB", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function formatJalaliParts(date: Date) {
  // formatJalali returns a Persian-formatted string; keep a numeric form for tables.
  const text = formatJalali(date, { year: true });
  // The registry helper uses Persian digits; parse them back for a stable slash format.
  const ascii = text.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  const match = ascii.match(/(\d{4})[\/\s]+(\d{1,2})[\/\s]+(\d{1,2})/);
  if (match) return { jy: Number(match[1]), jm: Number(match[2]), jd: Number(match[3]) };
  return { jy: date.getFullYear(), jm: date.getMonth() + 1, jd: date.getDate() };
}

export function formatDuration(seconds: number, locale: "fa" | "en"): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const remainder = s % 60;
  const digits = (value: number) => (locale === "fa" ? String(value).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]!) : String(value));
  if (h > 0) return locale === "fa" ? `${digits(h)} ساعت و ${digits(m)} دقیقه` : `${h}h ${m}m`;
  if (m > 0) return locale === "fa" ? `${digits(m)} دقیقه` : `${m}m`;
  return locale === "fa" ? `${digits(remainder)} ثانیه` : `${remainder}s`;
}

export function formatNumber(value: number | string, locale: "fa" | "en"): string {
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return String(value);
  return locale === "fa" ? n.toLocaleString("fa-IR") : n.toLocaleString("en-GB");
}

/**
 * Branding colours are operator-supplied. Pick the readable foreground for a
 * primary button instead of assuming the theme's light/dark foreground fits.
 * Dark ink is the same near-background ink used by the Lapis theme.
 */
export function readableForeground(hex: string): "#ffffff" | "#0b1020" {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return "#ffffff";
  const value = Number.parseInt(match[1]!, 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
  const whiteContrast = 1.05 / (luminance + 0.05);
  const darkLuminance = 0.006;
  const darkContrast = (luminance + 0.05) / (darkLuminance + 0.05);
  return whiteContrast >= darkContrast ? "#ffffff" : "#0b1020";
}
