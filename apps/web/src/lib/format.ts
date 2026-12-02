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
