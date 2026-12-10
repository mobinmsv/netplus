import { execFileSync } from "node:child_process";
import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { clipboardState, collectWorkerIdentity } from "./worker-diagnostics.js";
import { currentTokenSecurity, probeProcessAccess } from "./wts-session.js";

/**
 * Read-only security acceptance probe for the session worker.
 *
 * Returns booleans, counts and Win32 error codes only. It never returns file
 * contents, registry values, process memory or clipboard data.
 */
export interface SecuritySnapshot {
  identity: ReturnType<typeof collectWorkerIdentity>;
  token: ReturnType<typeof currentTokenSecurity>;
  process: ReturnType<typeof probeProcessAccess> | null;
  ownProcess: ReturnType<typeof probeProcessAccess>;
  file: {
    samReadable: boolean;
    samError: string | null;
    tempReadable: boolean;
    tempWritable: boolean;
    tempError: string | null;
  };
  registry: {
    hklmSecurityOk: boolean;
    hklmSecurityCode: number | null;
    hkcuEnvironmentOk: boolean;
    hkcuEnvironmentCode: number | null;
  };
  clipboard: ReturnType<typeof clipboardState>;
}

/**
 * Resolves the Windows directory from the environment but only accepts the
 * canonical `%SystemDrive%\Windows` shape; anything else falls back to
 * C:\Windows so a tampered environment cannot point the probe at a user shim.
 */
function windowsDirectory(): string {
  const raw = (process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows").replace(/\\+$/, "");
  return /^[A-Za-z]:\\Windows$/i.test(raw) ? raw : "C:\\Windows";
}

function regQuery(key: string): { ok: boolean; code: number | null } {
  const regExe = join(windowsDirectory(), "System32", "reg.exe");
  try {
    if (!statSync(regExe).isFile()) return { ok: false, code: null };
    execFileSync(regExe, ["query", key], { stdio: "ignore", timeout: 5_000, windowsHide: true });
    return { ok: true, code: 0 };
  } catch (error) {
    const status = (error as { status?: number }).status;
    return { ok: false, code: typeof status === "number" ? status : null };
  }
}

export function collectSecuritySnapshot(targetPid?: number): SecuritySnapshot {
  const token = currentTokenSecurity();
  const identity = collectWorkerIdentity();
  let samReadable = false;
  let samError: string | null = null;
  let samHandle: number | null = null;
  try {
    // Open for read instead of access(R_OK): on Windows, access() checks the
    // read-only attribute, not the DACL, so it can false-pass a protected file.
    samHandle = openSync(join(windowsDirectory(), "System32", "config", "SAM"), "r");
    samReadable = true;
  } catch (error) {
    samError = (error as NodeJS.ErrnoException).code ?? "UNKNOWN";
  } finally {
    if (samHandle !== null) closeSync(samHandle);
  }
  let tempReadable = false;
  let tempWritable = false;
  let tempError: string | null = null;
  const tempPath = join(tmpdir(), `np-security-${process.pid}-${randomBytes(4).toString("hex")}.tmp`);
  try {
    writeFileSync(tempPath, "netplus-security-probe", { encoding: "utf8", mode: 0o600 });
    tempWritable = true;
    const value = readFileSync(tempPath, "utf8");
    tempReadable = value === "netplus-security-probe";
  } catch (error) {
    tempError = (error as NodeJS.ErrnoException).code ?? "UNKNOWN";
  } finally {
    try {
      unlinkSync(tempPath);
    } catch {
      /* best effort */
    }
  }
  const hklm = regQuery("HKLM\\SECURITY");
  const hkcu = regQuery("HKCU\\Environment");
  return {
    identity,
    token,
    process:
      typeof targetPid === "number" && Number.isInteger(targetPid) && targetPid > 0
        ? probeProcessAccess(targetPid)
        : null,
    ownProcess: probeProcessAccess(process.pid),
    file: { samReadable, samError, tempReadable, tempWritable, tempError },
    registry: {
      hklmSecurityOk: hklm.ok,
      hklmSecurityCode: hklm.code,
      hkcuEnvironmentOk: hkcu.ok,
      hkcuEnvironmentCode: hkcu.code,
    },
    clipboard: clipboardState(),
  };
}
