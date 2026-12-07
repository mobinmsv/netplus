/**
 * Optional malware/DLP scan hook for completed file-transfer spools.
 *
 * The scanner is a deployment-provided executable (for example `clamdscan`)
 * invoked with a fixed argument vector and the spool path appended as a single
 * argument. There is no shell, so filenames cannot inject commands. The hook
 * fails closed: a missing binary, a non-zero exit or a timeout rejects the
 * transfer. When no command is configured the hook is disabled and returns
 * `{ ok: true }`; deployments that need scanning must configure it.
 *
 * The scanner's stdout/stderr are deliberately never surfaced: they can contain
 * file content or signatures. Only a coarse reason code is returned.
 */
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";

export interface FileScanOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly timeoutMs: number;
}

export type FileScanFailureCode =
  | "FILE_SCAN_REJECTED"
  | "FILE_SCAN_TIMEOUT"
  | "FILE_SCAN_UNAVAILABLE";

export type FileScanResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: FileScanFailureCode; readonly detail?: string };

export async function scanFile(filePath: string, options: FileScanOptions): Promise<FileScanResult> {
  const command = options.command.trim();
  if (!command) return { ok: true };

  const info = await stat(filePath).catch(() => null);
  if (!info?.isFile()) {
    return { ok: false, code: "FILE_SCAN_UNAVAILABLE", detail: "spool_missing" };
  }

  const timeoutMs =
    Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.min(Math.round(options.timeoutMs), 10 * 60_000)
      : 60_000;

  return new Promise<FileScanResult>((resolve) => {
    execFile(
      command,
      [...options.args, filePath],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024, shell: false },
      (error) => {
        if (!error) {
          resolve({ ok: true });
          return;
        }
        const err = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string };
        if (err.killed || err.code === "ETIMEDOUT" || err.signal === "SIGTERM") {
          resolve({ ok: false, code: "FILE_SCAN_TIMEOUT" });
          return;
        }
        if (err.code === "ENOENT" || err.code === "EACCES") {
          resolve({ ok: false, code: "FILE_SCAN_UNAVAILABLE" });
          return;
        }
        resolve({ ok: false, code: "FILE_SCAN_REJECTED" });
      },
    );
  });
}
