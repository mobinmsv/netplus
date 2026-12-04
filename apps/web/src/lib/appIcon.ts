/**
 * Application icons are administrator-provided URLs. The server stores the
 * string but never fetches it, so the browser must refuse anything that is not
 * an image over HTTPS or an inline raster data URL. In particular javascript:,
 * blob: and SVG data URLs are not accepted: SVG can execute script when opened
 * as a document and has no place in a published-app icon.
 */
const SAFE_HTTPS = /^https:\/\/[^\s]+$/i;
const SAFE_DATA = /^data:image\/(?:png|jpeg|jpg|webp);base64,[a-z0-9+/=\s]+$/i;

export function normalizeAppIcon(icon: string | null | undefined): string | null {
  if (!icon) return null;
  const value = icon.trim();
  if (!value) return null;
  if (SAFE_HTTPS.test(value)) return value;
  if (SAFE_DATA.test(value)) return value.replace(/\s+/g, "");
  return null;
}
