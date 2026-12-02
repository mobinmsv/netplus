import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import {
  isAllowedFileExtension,
  validateRequestedHostPath,
  validateTransferFilename,
} from "@netplus/shared";

/**
 * Host-side file-transfer primitives.
 *
 * The agent never trusts a path from the browser. Uploads are written only
 * inside a per-session directory under the configured transfer root; downloads
 * are read only from policy-allowed directories (plus that same session
 * directory, so an uploaded file can be retrieved). Every operation resolves
 * real paths, rejects symlinks and refuses to cross the root boundary.
 *
 * This is not OS-level drive redirection and not a malware scanner. See
 * docs/FILE_TRANSFER.md for the residual risks.
 */

export class FileTransferError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "FileTransferError";
  }
}

export function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function isPathInside(child: string, parent: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && !rel.includes(`..${sep}`));
}

function assertSafeSessionId(sessionId: string): void {
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(sessionId) || sessionId === "." || sessionId === "..") {
    throw new FileTransferError("FILE_SESSION_ID_INVALID", "Session id contains unsafe path characters");
  }
}

export async function ensureTransferRoots(root: string, sessionId: string): Promise<string> {
  if (!isAbsolute(root)) throw new FileTransferError("FILE_TRANSFER_ROOT_INVALID", "File-transfer root must be absolute");
  assertSafeSessionId(sessionId);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const sessionDirectory = resolve(root, sessionId);
  if (!isPathInside(sessionDirectory, root) || relative(root, sessionDirectory) === "") {
    throw new FileTransferError("FILE_PATH_ESCAPE", "Session directory escapes the transfer root");
  }
  await mkdir(sessionDirectory, { recursive: true, mode: 0o700 });
  const [realRoot, realSession] = await Promise.all([realpath(root), realpath(sessionDirectory)]);
  if (!isPathInside(realSession, realRoot)) {
    throw new FileTransferError("FILE_PATH_ESCAPE", "Session directory resolves outside the transfer root");
  }
  return sessionDirectory;
}

export interface UploadTarget {
  sessionDirectory: string;
  targetPath: string;
  filename: string;
}

/** Pure (apart from the returned path) name validation used before any write. */
export function resolveUploadTarget(root: string, sessionId: string, filenameInput: string): UploadTarget {
  if (!isAbsolute(root)) throw new FileTransferError("FILE_TRANSFER_ROOT_INVALID", "File-transfer root must be absolute");
  assertSafeSessionId(sessionId);
  const name = validateTransferFilename(filenameInput);
  if (!name.ok) throw new FileTransferError(name.code, "Upload filename is not safe");
  const sessionDirectory = resolve(root, sessionId);
  const targetPath = resolve(sessionDirectory, name.filename);
  if (!isPathInside(targetPath, sessionDirectory)) {
    throw new FileTransferError("FILE_PATH_ESCAPE", "Upload target escapes the session directory");
  }
  return { sessionDirectory, targetPath, filename: name.filename };
}

async function assertTargetInsideRealRoot(sessionDirectory: string, targetPath: string): Promise<void> {
  const [realSession, realParent] = await Promise.all([
    realpath(sessionDirectory),
    realpath(resolve(targetPath, "..")),
  ]);
  if (!isPathInside(realParent, realSession) || !isPathInside(targetPath, realSession)) {
    throw new FileTransferError("FILE_PATH_ESCAPE", "Target resolves outside the session directory");
  }
}

export interface WrittenUpload {
  path: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * Writes a fully verified upload into the session directory.
 * `overwrite=false` uses O_EXCL; `overwrite=true` writes a temporary file in
 * the same directory and renames it over the target. Symlinks and directories
 * are never replaced.
 */
export async function writeUploadFile(
  root: string,
  sessionId: string,
  filename: string,
  data: Uint8Array,
  overwrite: boolean,
): Promise<WrittenUpload> {
  const resolved = resolveUploadTarget(root, sessionId, filename);
  const sessionDirectory = await ensureTransferRoots(root, sessionId);
  await assertTargetInsideRealRoot(sessionDirectory, resolved.targetPath);

  const existing = await lstat(resolved.targetPath).catch(() => null);
  if (existing) {
    if (existing.isSymbolicLink()) throw new FileTransferError("FILE_TARGET_SYMLINK", "Refusing to replace a symlink");
    if (!existing.isFile()) throw new FileTransferError("FILE_TARGET_INVALID", "Target is not a regular file");
    if (!overwrite) throw new FileTransferError("FILE_EXISTS", "A file with this name already exists");
  } else if (overwrite) {
    // Nothing to overwrite; fall through to the exclusive create below.
  }

  if (!overwrite) {
    try {
      await writeExclusive(resolved.targetPath, data);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new FileTransferError("FILE_EXISTS", "A file with this name already exists");
      }
      throw error;
    }
  } else {
    const temporary = join(sessionDirectory, `.netplus-${randomBytes(8).toString("hex")}.part`);
    try {
      await writeExclusive(temporary, data);
      await rename(temporary, resolved.targetPath);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }
  return {
    path: resolved.targetPath,
    filename: resolved.filename,
    sizeBytes: data.byteLength,
    sha256: sha256Hex(data),
  };
}

async function writeExclusive(path: string, data: Uint8Array): Promise<void> {
  const handle = await open(path, "wx", 0o600);
  try {
    if (data.byteLength > 0) await handle.writeFile(data);
    await handle.sync().catch(() => undefined);
  } finally {
    await handle.close();
  }
}

export interface DownloadRead {
  path: string;
  bytes: Buffer;
  sizeBytes: number;
  sha256: string;
}

export interface DownloadOptions {
  requestedPath: string;
  allowedDirectories: readonly string[];
  sessionDirectory: string;
  allowedExtensions: readonly string[];
  maxBytes: number;
}

/**
 * Reads a host file for an authorized download. Allowed roots are the
 * policy-listed directories plus the agent-managed session directory. Real
 * paths are compared after symlink resolution, and symlinked files are
 * rejected outright.
 */
export async function readDownloadFile(options: DownloadOptions): Promise<DownloadRead> {
  const shape = validateRequestedHostPath(options.requestedPath);
  if (!shape.ok) throw new FileTransferError(shape.code, "Requested path shape is not safe");
  if (!isAllowedFileExtension(shape.path, options.allowedExtensions)) {
    throw new FileTransferError("FILE_EXTENSION_DENIED", "File extension is not in the allow-list");
  }
  const requested = resolve(shape.path);
  const roots = [...options.allowedDirectories, options.sessionDirectory]
    .filter((entry) => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => resolve(entry));

  const realRoots: string[] = [];
  for (const root of roots) {
    const info = await stat(root).catch(() => null);
    if (!info?.isDirectory()) continue;
    realRoots.push(await realpath(root));
  }
  if (realRoots.length === 0) throw new FileTransferError("FILE_PATH_DENIED", "No allowed directory exists on this host");

  // Check the containing directory before dereferencing the target. This makes
  // an out-of-root path fail as PATH_DENIED even when the file does not exist,
  // instead of leaking existence through a generic not-found response.
  const requestedParent = resolve(requested, "..");
  const realParent = await realpath(requestedParent).catch(() => null);
  if (realParent && !realRoots.some((root) => isPathInside(realParent, root))) {
    throw new FileTransferError("FILE_PATH_DENIED", "Requested file is outside the allowed directories");
  }

  const info = await lstat(requested).catch(() => null);
  if (!info) throw new FileTransferError("FILE_NOT_FOUND", "Requested file does not exist");
  if (info.isSymbolicLink()) throw new FileTransferError("FILE_TARGET_SYMLINK", "Symbolic links cannot be downloaded");
  if (!info.isFile()) throw new FileTransferError("FILE_NOT_REGULAR", "Requested path is not a regular file");

  const realFile = await realpath(requested);
  if (!realRoots.some((root) => isPathInside(realFile, root))) {
    throw new FileTransferError("FILE_PATH_DENIED", "Requested file is outside the allowed directories");
  }
  const realInfo = await stat(realFile);
  if (realInfo.size > options.maxBytes) {
    throw new FileTransferError("FILE_TOO_LARGE", "Requested file exceeds the configured size limit");
  }
  const bytes = await readFile(realFile);
  if (bytes.byteLength > options.maxBytes) {
    throw new FileTransferError("FILE_TOO_LARGE", "Requested file exceeds the configured size limit");
  }
  return { path: realFile, bytes, sizeBytes: bytes.byteLength, sha256: sha256Hex(bytes) };
}

function controlPlaneUrl(server: string, path: string): URL {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) {
    throw new FileTransferError("FILE_URL_INVALID", "Transfer URL must be a relative control-plane path");
  }
  let base: URL;
  let target: URL;
  try {
    base = new URL(server);
    target = new URL(path, base);
  } catch {
    throw new FileTransferError("FILE_URL_INVALID", "Transfer URL is not valid");
  }
  if (!["http:", "https:"].includes(target.protocol) || target.origin !== base.origin) {
    throw new FileTransferError("FILE_URL_INVALID", "Transfer URL is outside the pinned control-plane origin");
  }
  return target;
}

async function readCappedBody(response: Response, maxBytes: number): Promise<Buffer> {
  const length = Number(response.headers.get("content-length") ?? "NaN");
  if (Number.isFinite(length) && length > maxBytes) {
    throw new FileTransferError("FILE_TOO_LARGE", "Remote file exceeds the configured size limit");
  }
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) throw new FileTransferError("FILE_TOO_LARGE", "Remote file exceeds the size limit");
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new FileTransferError("FILE_TOO_LARGE", "Remote file exceeds the configured size limit");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

export async function fetchUploadContent(
  server: string,
  urlPath: string,
  maxBytes: number,
): Promise<{ bytes: Buffer; sha256: string; sizeBytes: number }> {
  const url = controlPlaneUrl(server, urlPath);
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  }).catch(() => {
    throw new FileTransferError("FILE_FETCH_FAILED", "Could not fetch the uploaded file from the control plane");
  });
  if (!response.ok) throw new FileTransferError("FILE_FETCH_FAILED", `Control plane returned ${response.status}`);
  const bytes = await readCappedBody(response, maxBytes);
  return { bytes, sha256: sha256Hex(bytes), sizeBytes: bytes.byteLength };
}

export async function postDownloadContent(
  server: string,
  urlPath: string,
  bytes: Uint8Array,
  sha256: string,
): Promise<void> {
  const url = controlPlaneUrl(server, urlPath);
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/octet-stream",
      "content-length": String(bytes.byteLength),
      "x-file-sha256": sha256,
    },
    body: Buffer.from(bytes) as unknown as BodyInit,
    signal: AbortSignal.timeout(120_000),
  }).catch(() => {
    throw new FileTransferError("FILE_CALLBACK_FAILED", "Could not deliver the file to the control plane");
  });
  if (!response.ok) throw new FileTransferError("FILE_CALLBACK_FAILED", `Control plane returned ${response.status}`);
}

/** Small helper for tests that need a readable byte stream. */
export async function drainReadable(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/** Exported for tests: avoid leaving test temp directories behind. */
export async function removeTransferDirectory(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
