import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import type { RemoteAppSyncEntry, RemoteAppSyncResult } from "@netplus/shared";
import { RemoteAppSyncEntrySchema } from "@netplus/shared";
import { currentTokenElevation } from "./wts-session.js";

const TS_APPLICATIONS_KEY =
  "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Terminal Server\\TSAppAllowList\\Applications";
const KEY_PREFIX = "NetPlus_";
const MAX_SYNC_ENTRIES = 512;
const WINDOWS_ABSOLUTE_PATH = /^(?:[a-zA-Z]:\\|\\\\)/;

export function remoteAppRegistryKeyName(applicationId: string): string {
  return `${KEY_PREFIX}${applicationId}`;
}

/**
 * Only applications whose executable actually exists on this host may be
 * registered in the RemoteApp allow-list. Different hosts can have different
 * installed programs; reporting a path that is not present would let the
 * broker choose a host that cannot run the application.
 */
export function filterInstalledRemoteAppEntries(
  entries: readonly RemoteAppSyncEntry[],
  isFile: (path: string) => boolean,
): RemoteAppSyncEntry[] {
  return entries.filter((entry) => {
    try {
      return isFile(entry.executablePath);
    } catch {
      return false;
    }
  });
}

export function validateRemoteAppEntries(entries: unknown): RemoteAppSyncEntry[] {
  if (!Array.isArray(entries) || entries.length > MAX_SYNC_ENTRIES) {
    throw new Error("INVALID_REMOTEAPP_ENTRIES");
  }
  const seen = new Set<string>();
  const result: RemoteAppSyncEntry[] = [];
  for (const raw of entries) {
    const parsed = RemoteAppSyncEntrySchema.safeParse(raw);
    if (!parsed.success) throw new Error("INVALID_REMOTEAPP_ENTRY");
    const entry = parsed.data;
    if (/[\u0000-\u001f\u007f]/.test(entry.name) || /[\u0000-\u001f\u007f]/.test(entry.executablePath)) {
      throw new Error("INVALID_REMOTEAPP_CHARACTERS");
    }
    if (entry.executablePath.length > 1024 || !WINDOWS_ABSOLUTE_PATH.test(entry.executablePath)) {
      throw new Error("INVALID_REMOTEAPP_PATH");
    }
    if (seen.has(entry.applicationId)) throw new Error("DUPLICATE_REMOTEAPP_ENTRY");
    seen.add(entry.applicationId);
    result.push(entry);
  }
  return result;
}

function runReg(args: string[], timeoutMs = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "reg.exe",
      args,
      { encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout ?? ""));
      },
    );
  });
}

export function parseNetPlusApplicationKeys(output: string): string[] {
  const keys: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!/^HKEY_/i.test(trimmed)) continue;
    const leaf = trimmed.slice(trimmed.lastIndexOf("\\") + 1);
    if (leaf.startsWith(KEY_PREFIX)) keys.push(leaf);
  }
  return [...new Set(keys)];
}

export async function syncRemoteAppAllowList(entries: unknown): Promise<RemoteAppSyncResult> {
  if (process.platform !== "win32") {
    return { ok: false, syncedPaths: [], error: { code: "UNSUPPORTED_PLATFORM", message: "Windows is required" } };
  }
  let validated: RemoteAppSyncEntry[];
  try {
    validated = validateRemoteAppEntries(entries);
  } catch (error) {
    return {
      ok: false,
      syncedPaths: [],
      error: { code: "VALIDATION_FAILED", message: (error as Error).message.slice(0, 200) },
    };
  }
  const elevation = currentTokenElevation();
  if (!elevation?.elevated) {
    return {
      ok: false,
      syncedPaths: [],
      error: {
        code: "BLOCKED_PRIVILEGE",
        message: "The host agent must run elevated to update the RemoteApp allow-list",
      },
    };
  }
  try {
    const present = filterInstalledRemoteAppEntries(validated, (path) => statSync(path).isFile());
    let existing: string[];
    try {
      existing = parseNetPlusApplicationKeys(await runReg(["query", TS_APPLICATIONS_KEY]));
    } catch {
      existing = [];
    }
    const desired = new Set<string>();
    for (const entry of present) {
      const keyName = remoteAppRegistryKeyName(entry.applicationId);
      desired.add(keyName);
      const keyPath = `${TS_APPLICATIONS_KEY}\\${keyName}`;
      const values: [string, string, string][] = [
        ["Name", "REG_SZ", entry.name],
        ["Path", "REG_SZ", entry.executablePath],
        ["IconPath", "REG_SZ", entry.executablePath],
        ["IconIndex", "REG_DWORD", "0"],
        ["CommandLineSetting", "REG_DWORD", "0"],
        ["ShowInTSWA", "REG_DWORD", "1"],
      ];
      for (const [name, type, value] of values) {
        await runReg(["add", keyPath, "/v", name, "/t", type, "/d", value, "/f"]);
      }
    }
    for (const keyName of existing) {
      if (desired.has(keyName)) continue;
      await runReg(["delete", `${TS_APPLICATIONS_KEY}\\${keyName}`, "/f"]).catch(() => undefined);
    }
    return { ok: true, syncedPaths: present.map((entry) => entry.executablePath) };
  } catch (error) {
    return {
      ok: false,
      syncedPaths: [],
      error: {
        code: "REGISTRY_SYNC_FAILED",
        message: (error instanceof Error ? error.message : "RemoteApp registry sync failed").slice(0, 200),
      },
    };
  }
}
