export type { User } from "./types";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function readCsrfCookie(): string {
  const match = document.cookie.match(/(?:^|; )np_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]!) : "";
}

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  raw?: boolean;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers(options.headers);
  const method = options.method ?? "GET";
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (!["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())) {
    const csrf = readCsrfCookie();
    if (csrf) headers.set("x-csrf-token", csrf);
  }
  const response = await fetch(`/api/v1${path}`, {
    ...options,
    method,
    headers,
    credentials: "include",
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  if (response.status === 401) {
    window.dispatchEvent(new CustomEvent("np:unauthorized"));
  }
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (!response.ok) {
    const error = (parsed as { error?: { code?: string; message?: string; details?: unknown } })?.error;
    throw new ApiError(
      response.status,
      error?.code ?? "REQUEST_FAILED",
      error?.message ?? "درخواست ناموفق بود",
      error?.details,
    );
  }
  return parsed as T;
}

export const get = <T>(path: string) => api<T>(path);
export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: "POST", body });
export const patch = <T>(path: string, body?: unknown) => api<T>(path, { method: "PATCH", body });
export const put = <T>(path: string, body?: unknown) => api<T>(path, { method: "PUT", body });
export const del = <T>(path: string, options: Omit<RequestOptions, "method"> = {}) =>
  api<T>(path, { ...options, method: "DELETE" });

export function wsUrl(path: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${path}`;
}

export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const csrf = readCsrfCookie();
  const response = await fetch(`/api/v1${path}`, {
    credentials: "include",
    headers: csrf ? { "x-csrf-token": csrf } : {},
  });
  if (!response.ok) throw new ApiError(response.status, "DOWNLOAD_FAILED", "دانلود ناموفق بود");
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = disposition.match(/filename="([^"]+)"/);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = match?.[1] ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "۰";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error("مرورگر از محاسبه‌ی SHA-256 پشتیبانی نمی‌کند");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface UploadedTransferResponse {
  transfer: import("./types").SessionFileTransfer;
}

/**
 * Uploads a file as a raw body. XHR is used instead of fetch because it is the
 * only browser API that exposes upload progress; the API verifies the SHA-256
 * header before the host agent ever sees the bytes.
 */
export function uploadSessionFile(
  sessionId: string,
  file: File,
  overwrite: boolean,
  onProgress?: (loaded: number, total: number) => void,
): Promise<UploadedTransferResponse> {
  return new Promise((resolve, reject) => {
    void (async () => {
      try {
        const sha256 = await sha256Hex(await file.arrayBuffer());
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `/api/v1/portal/sessions/${encodeURIComponent(sessionId)}/files/upload`);
        xhr.withCredentials = true;
        xhr.setRequestHeader("content-type", "application/octet-stream");
        xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
        xhr.setRequestHeader("x-file-sha256", sha256);
        if (overwrite) xhr.setRequestHeader("x-file-overwrite", "1");
        const csrf = readCsrfCookie();
        if (csrf) xhr.setRequestHeader("x-csrf-token", csrf);
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) onProgress?.(event.loaded, event.total);
        };
        xhr.onerror = () => reject(new ApiError(0, "NETWORK_ERROR", "ارتباط با سرور قطع شد"));
        xhr.onload = () => {
          if (xhr.status === 401) window.dispatchEvent(new CustomEvent("np:unauthorized"));
          let parsed: unknown = null;
          try {
            parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
          } catch {
            parsed = null;
          }
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed as UploadedTransferResponse);
            return;
          }
          const error = (parsed as { error?: { code?: string; message?: string } } | null)?.error;
          reject(new ApiError(xhr.status, error?.code ?? "UPLOAD_FAILED", error?.message ?? "بارگذاری فایل ناموفق بود"));
        };
        xhr.send(file);
      } catch (error) {
        reject(error);
      }
    })();
  });
}

export const getSessionFiles = (sessionId: string) =>
  get<import("./types").SessionFilesResponse>(`/portal/sessions/${encodeURIComponent(sessionId)}/files`);

export const getSessionDisplay = (sessionId: string) =>
  get<import("./types").SessionDisplayResponse>(`/portal/sessions/${encodeURIComponent(sessionId)}/display`);

export const requestSessionDownload = (sessionId: string, path: string) =>
  post<UploadedTransferResponse>(`/portal/sessions/${encodeURIComponent(sessionId)}/files/download`, { path });

export async function downloadSessionTransfer(
  sessionId: string,
  transferId: string,
  fallbackName: string,
): Promise<void> {
  await downloadFile(
    `/portal/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(transferId)}/content`,
    fallbackName,
  );
}
