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
  /** Optional probe: a 401 is returned as an error without ending the session. */
  silentUnauthorized?: boolean;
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
  if (response.status === 401 && !options.silentUnauthorized) {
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
  const utf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const ascii = disposition.match(/filename="([^"]+)"/);
  let headerName: string | null = null;
  if (utf8?.[1]) {
    try {
      headerName = decodeURIComponent(utf8[1]);
    } catch {
      headerName = ascii?.[1] ?? null;
    }
  } else {
    headerName = ascii?.[1] ?? null;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = headerName ?? fallbackName;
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

const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024;
const UPLOAD_MAX_RETRIES = 3;

interface ChunkedUploadStart {
  uploadedBytes: number;
  transfer?: { id: string };
  file?: { id: string };
}

function xhrUploadRequest<T>(
  method: string,
  url: string,
  body: Blob | null,
  headers: Record<string, string>,
  onProgress?: (loaded: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.withCredentials = true;
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
    const csrf = readCsrfCookie();
    if (csrf) xhr.setRequestHeader("x-csrf-token", csrf);
    if (body) {
      xhr.setRequestHeader("content-type", "application/octet-stream");
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress?.(event.loaded);
      };
    }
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
        resolve(parsed as T);
        return;
      }
      const error = (parsed as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
      reject(new ApiError(xhr.status, error?.code ?? "UPLOAD_FAILED", error?.message ?? "بارگذاری فایل ناموفق بود", error?.details));
    };
    xhr.send(body ?? undefined);
  });
}

/**
 * Chunked resumable upload shared by session transfers and shared folders.
 * The server is the only source of truth for how many bytes it accepted, so a
 * retry continues at the confirmed offset instead of restarting the file.
 */
async function uploadChunkedFile<T>(
  base: string,
  file: File,
  startHeaders: Record<string, string>,
  completeHeaders: (sha256: string) => Record<string, string>,
  onProgress?: (loaded: number, total: number) => void,
): Promise<T> {
  const sha256 = await sha256Hex(await file.arrayBuffer());
  const start = await xhrUploadRequest<ChunkedUploadStart>("POST", base, null, {
    "x-file-name": encodeURIComponent(file.name),
    "x-file-sha256": sha256,
    "x-file-size": String(file.size),
    ...startHeaders,
  });
  const uploadId = start.transfer?.id ?? start.file?.id;
  if (!uploadId) throw new ApiError(500, "UPLOAD_FAILED", "شناسه‌ی ارسال فایل دریافت نشد");
  let offset = Math.min(start.uploadedBytes, file.size);
  let retries = 0;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + UPLOAD_CHUNK_BYTES);
    try {
      const result = await xhrUploadRequest<{ receivedBytes: number }>(
        "PUT",
        `${base}/${uploadId}`,
        file.slice(offset, end),
        { "x-file-offset": String(offset) },
        (loaded) => onProgress?.(Math.min(file.size, offset + loaded), file.size),
      );
      offset = Math.min(result.receivedBytes, file.size);
      retries = 0;
    } catch (error) {
      if (error instanceof ApiError && error.code === "FILE_OFFSET_MISMATCH") {
        const received = (error.details as { receivedBytes?: unknown } | undefined)?.receivedBytes;
        if (typeof received === "number" && received >= 0 && received <= file.size) {
          offset = received;
          continue;
        }
      }
      if (error instanceof ApiError && error.status > 0 && error.status < 500 && error.code !== "RATE_LIMITED") throw error;
      retries += 1;
      if (retries > UPLOAD_MAX_RETRIES) throw error;
    }
  }
  onProgress?.(file.size, file.size);
  return xhrUploadRequest<T>("POST", `${base}/${uploadId}/complete`, null, completeHeaders(sha256));
}

export async function uploadSessionFile(
  sessionId: string,
  file: File,
  overwrite: boolean,
  onProgress?: (loaded: number, total: number) => void,
): Promise<UploadedTransferResponse> {
  return uploadChunkedFile<UploadedTransferResponse>(
    `/api/v1/portal/sessions/${encodeURIComponent(sessionId)}/files/uploads`,
    file,
    overwrite ? { "x-file-overwrite": "1" } : {},
    () => ({}),
    onProgress,
  );
}

export const cancelSessionTransfer = (sessionId: string, transferId: string) =>
  post<UploadedTransferResponse>(
    `/portal/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(transferId)}/cancel`,
    {},
  );

export type SessionTransferPreview = { kind: "text"; text: string } | { kind: "image"; url: string };

/** First 512 KB only; the API decides which types may be rendered inline. */
async function fetchPreview(path: string): Promise<SessionTransferPreview> {
  const response = await fetch(`/api/v1${path}`, { credentials: "include" });
  if (response.status === 401) window.dispatchEvent(new CustomEvent("np:unauthorized"));
  if (!response.ok) {
    let code = "PREVIEW_FAILED";
    let message = "پیش‌نمایش فایل ناموفق بود";
    try {
      const body = (await response.json()) as { error?: { code?: string; message?: string } };
      code = body.error?.code ?? code;
      message = body.error?.message ?? message;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(response.status, code, message);
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.startsWith("image/")) {
    return { kind: "image", url: URL.createObjectURL(await response.blob()) };
  }
  return { kind: "text", text: await response.text() };
}

export async function previewSessionTransfer(sessionId: string, transferId: string): Promise<SessionTransferPreview> {
  return fetchPreview(
    `/portal/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(transferId)}/content?preview=1`,
  );
}

export const getSessionFiles = (sessionId: string) =>
  get<import("./types").SessionFilesResponse>(`/portal/sessions/${encodeURIComponent(sessionId)}/files`);

export const getSessionDisplay = (sessionId: string) =>
  get<import("./types").SessionDisplayResponse>(`/portal/sessions/${encodeURIComponent(sessionId)}/display`);

export const requestSessionDownload = (sessionId: string, path: string) =>
  post<UploadedTransferResponse>(`/portal/sessions/${encodeURIComponent(sessionId)}/files/download`, { path });

export const requestSessionPrint = (sessionId: string, imageBase64: string, title?: string) =>
  post<{ printJobId: string; transferId: string }>(
    `/portal/sessions/${encodeURIComponent(sessionId)}/print`,
    { imageBase64, ...(title ? { title } : {}) },
  );

export const getSessionPrints = (sessionId: string) =>
  get<import("./types").SessionPrintResponse>(`/portal/sessions/${encodeURIComponent(sessionId)}/print`);

export const sessionPrintContentPath = (sessionId: string, transferId: string) =>
  `/api/v1/portal/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(transferId)}/content`;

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

export const getSharedFolders = () => get<import("./types").SharedFoldersResponse>("/portal/shared-folders");

export const createSharedFolder = (input: {
  name: string;
  visibility: "org" | "restricted";
}) => post<{ folder: import("./types").SharedFolderSummary }>("/portal/shared-folders", input);

export const deleteSharedFolder = (folderId: string) =>
  del<{ ok: boolean }>(`/portal/shared-folders/${encodeURIComponent(folderId)}`);

export const getSharedFolderFiles = (folderId: string) =>
  get<import("./types").SharedFolderFilesResponse>(`/portal/shared-folders/${encodeURIComponent(folderId)}/files`);

export async function uploadSharedFile(
  folderId: string,
  file: File,
  overwrite: boolean,
  onProgress?: (loaded: number, total: number) => void,
): Promise<{ file: import("./types").SharedFile }> {
  return uploadChunkedFile<{ file: import("./types").SharedFile }>(
    `/api/v1/portal/shared-folders/${encodeURIComponent(folderId)}/files/uploads`,
    file,
    overwrite ? { "x-file-overwrite": "1" } : {},
    (sha256) => ({ "x-file-sha256": sha256 }),
    onProgress,
  );
}

export const renameSharedFile = (folderId: string, fileId: string, name: string) =>
  patch<{ file: import("./types").SharedFile }>(
    `/portal/shared-folders/${encodeURIComponent(folderId)}/files/${encodeURIComponent(fileId)}`,
    { name },
  );

export const deleteSharedFile = (folderId: string, fileId: string) =>
  del<{ ok: boolean }>(`/portal/shared-folders/${encodeURIComponent(folderId)}/files/${encodeURIComponent(fileId)}`);

export async function downloadSharedFile(folderId: string, fileId: string, fallbackName: string): Promise<void> {
  await downloadFile(
    `/portal/shared-folders/${encodeURIComponent(folderId)}/files/${encodeURIComponent(fileId)}/content`,
    fallbackName,
  );
}

export async function previewSharedFile(folderId: string, fileId: string): Promise<SessionTransferPreview> {
  return fetchPreview(
    `/portal/shared-folders/${encodeURIComponent(folderId)}/files/${encodeURIComponent(fileId)}/content?preview=1`,
  );
}

export const getHostFolderGrants = () => get<{ grants: import("./types").HostFolderGrant[] }>("/portal/host-folders");

export const getHostFolderEntries = (grantId: string, path: string) => {
  const query = new URLSearchParams();
  if (path) query.set("path", path);
  return get<import("./types").HostFolderEntriesResponse>(
    `/portal/host-folders/${encodeURIComponent(grantId)}/entries${query.size ? `?${query.toString()}` : ""}`,
  );
};

export async function downloadHostFolderFile(grantId: string, path: string, fallbackName: string): Promise<void> {
  const query = new URLSearchParams({ path });
  await downloadFile(
    `/portal/host-folders/${encodeURIComponent(grantId)}/file?${query.toString()}`,
    fallbackName,
  );
}

/** Upload one recorded MediaRecorder WebM chunk for an RDP launch. */
export async function uploadRdpRecordingChunk(launchId: string, seq: number, chunk: Blob): Promise<void> {
  const csrf = readCsrfCookie();
  const response = await fetch(
    `/api/v1/portal/rdp/launches/${encodeURIComponent(launchId)}/recording-chunks`,
    {
      method: "POST",
      credentials: "include",
      headers: {
        "content-type": "application/octet-stream",
        "x-chunk-seq": String(seq),
        ...(csrf ? { "x-csrf-token": csrf } : {}),
      },
      body: chunk,
    },
  );
  if (!response.ok) {
    let message = "ذخیره‌ی قطعه‌ی ضبط ناموفق بود";
    let code = "RECORDING_UPLOAD_FAILED";
    try {
      const body = (await response.json()) as { error?: { code?: string; message?: string } };
      if (body.error?.message) message = body.error.message;
      if (body.error?.code) code = body.error.code;
    } catch {
      /* non-JSON error */
    }
    throw new ApiError(response.status, code, message);
  }
}

/** Finalize uploaded RDP recording chunks into one seekable WebM with finite duration. */
export async function finalizeRdpRecording(launchId: string, durationMs: number): Promise<void> {
  const csrf = readCsrfCookie();
  const response = await fetch(
    `/api/v1/portal/rdp/launches/${encodeURIComponent(launchId)}/recording-finalize`,
    {
      method: "POST",
      credentials: "include",
      headers: {
        "content-type": "application/json",
        ...(csrf ? { "x-csrf-token": csrf } : {}),
      },
      body: JSON.stringify({ durationMs: Math.max(100, Math.round(durationMs)) }),
    },
  );
  if (!response.ok) {
    let message = "نهایی‌سازی ویدئوی ضبط ناموفق بود";
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      /* non-JSON error */
    }
    throw new ApiError(response.status, "RECORDING_FINALIZE_FAILED", message);
  }
}

/** Fetch protected binary content with cookie auth (no CSRF needed for GET). */
export async function fetchBinary(path: string): Promise<{ bytes: Uint8Array; contentType: string | null }> {
  const response = await fetch(`/api/v1${path}`, { credentials: "include" });
  if (!response.ok) {
    let message = "دریافت فایل ناموفق بود";
    let code = "BINARY_FETCH_FAILED";
    try {
      const body = (await response.json()) as { error?: { code?: string; message?: string } };
      if (body.error?.message) message = body.error.message;
      if (body.error?.code) code = body.error.code;
    } catch {
      /* non-JSON */
    }
    throw new ApiError(response.status, code, message);
  }
  return { bytes: new Uint8Array(await response.arrayBuffer()), contentType: response.headers.get("content-type") };
}
