import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

/**
 * Real-process helpers for the opt-in Windows tests. They use PowerShell CIM
 * so parent/child relationships come from the OS, not from assumptions in the
 * test. No production code depends on this file.
 */

export interface ProcessInfo {
  pid: number;
  parentPid: number;
  name: string;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but is owned by another account.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export async function listProcesses(): Promise<ProcessInfo[]> {
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Json -Compress",
    ],
    { encoding: "utf8", windowsHide: true, timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
  );
  if (result.status !== 0 || !result.stdout) {
    throw new Error(`could not list Windows processes: ${result.stderr || `exit ${result.status}`}`);
  }
  const parsed = JSON.parse(result.stdout) as
    | { ProcessId: number; ParentProcessId: number; Name: string }
    | { ProcessId: number; ParentProcessId: number; Name: string }[];
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows.map((row) => ({ pid: Number(row.ProcessId), parentPid: Number(row.ParentProcessId), name: String(row.Name) }));
}

export function descendantsOf(processes: readonly ProcessInfo[], rootPid: number): ProcessInfo[] {
  const byParent = new Map<number, ProcessInfo[]>();
  for (const process of processes) {
    const list = byParent.get(process.parentPid);
    if (list) list.push(process);
    else byParent.set(process.parentPid, [process]);
  }
  const result: ProcessInfo[] = [];
  const seen = new Set<number>([rootPid]);
  const queue = [rootPid];
  while (queue.length) {
    const parent = queue.shift()!;
    for (const child of byParent.get(parent) ?? []) {
      if (seen.has(child.pid)) continue;
      seen.add(child.pid);
      result.push(child);
      queue.push(child.pid);
    }
  }
  return result;
}

export function withDescendants(processes: readonly ProcessInfo[], rootPid: number): number[] {
  return [rootPid, ...descendantsOf(processes, rootPid).map((process) => process.pid)];
}

export async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false> | T | null | undefined | false,
  timeoutMs: number,
  intervalMs = 200,
  label = "condition",
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    last = value;
    await sleep(intervalMs);
  }
  throw new Error(`${label} not met within ${timeoutMs}ms (last=${JSON.stringify(last)})`);
}

export async function waitForFile(path: string, timeoutMs: number): Promise<void> {
  await waitFor(() => existsSync(path), timeoutMs, 100, `file ${path}`);
}

export async function waitForNoProcesses(pids: readonly number[], timeoutMs: number): Promise<number[]> {
  const deadline = Date.now() + timeoutMs;
  let alive = pids.filter(pidAlive);
  while (alive.length && Date.now() < deadline) {
    await sleep(200);
    alive = pids.filter(pidAlive);
  }
  return alive;
}

/** Last-resort cleanup so a failed assertion cannot leave a test process behind. */
export function forceKillTree(pid: number): void {
  if (!pidAlive(pid)) return;
  try {
    spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 10_000 });
  } catch {
    /* best effort */
  }
}
