/**
 * Inert preview allow-list shared by session file transfers and shared
 * folders. Bytes from either source must never be executed by the portal
 * origin; anything outside this map is served as an attachment.
 */
export const PREVIEW_MAX_BYTES = 512 * 1024;

const PREVIEW_TYPES: Record<string, string> = {
  txt: "text/plain; charset=utf-8",
  log: "text/plain; charset=utf-8",
  csv: "text/plain; charset=utf-8",
  json: "text/plain; charset=utf-8",
  xml: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  ini: "text/plain; charset=utf-8",
  cfg: "text/plain; charset=utf-8",
  yml: "text/plain; charset=utf-8",
  yaml: "text/plain; charset=utf-8",
  js: "text/plain; charset=utf-8",
  ts: "text/plain; charset=utf-8",
  css: "text/plain; charset=utf-8",
  html: "text/plain; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export function previewContentType(filename: string): string | null {
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  return PREVIEW_TYPES[extension] ?? null;
}
