import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchProcess, quoteWindowsArg, type LaunchedProcess } from "../../apps/host-agent/src/process.js";
import {
  forceKillTree,
  listProcesses,
  pidAlive,
  sleep,
  waitFor,
  waitForNoProcesses,
  withDescendants,
} from "../helpers/processes.js";

const WINDOWS = process.platform === "win32";
const WSCRIPT = join(process.env.SystemRoot ?? "C:/Windows", "System32", "wscript.exe");
const dirs: string[] = [];
const roots: number[] = [];
const children: number[] = [];

function harnessDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "netplus-tree-"));
  dirs.push(dir);
  return dir;
}

/**
 * WScript is a GUI-subsystem built-in. The harness starts a real child tree
 * (cmd.exe -> ping.exe), writes the direct child PID for verification, and
 * either stays alive (explicit-terminate case) or exits by itself shortly
 * after creating the child (natural-exit case).
 */
function writeHarness(dir: string, exitByItself: boolean): string {
  const lines = [
    "Option Explicit",
    "Dim fso, sh, exec, f, base",
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'Set sh = CreateObject("WScript.Shell")',
    'Set exec = sh.Exec("cmd.exe /c ping.exe -n 120 127.0.0.1")',
    "base = fso.GetParentFolderName(WScript.ScriptFullName)",
    'Set f = fso.CreateTextFile(fso.BuildPath(base, "child.pid"), True)',
    "f.WriteLine CStr(exec.ProcessID)",
    "f.Close",
    exitByItself ? "WScript.Sleep 1500" : "Do",
    ...(exitByItself ? [] : ["  WScript.Sleep 500", "Loop"]),
  ];
  const path = join(dir, exitByItself ? "exit-self.vbs" : "stay.vbs");
  writeFileSync(path, lines.join("\n"), "utf8");
  return path;
}

async function childPidFrom(dir: string): Promise<number> {
  const file = join(dir, "child.pid");
  await waitFor(() => {
    try {
      const value = Number(readFileSync(file, "utf8").trim());
      return Number.isInteger(value) && value > 0 ? value : null;
    } catch {
      return null;
    }
  }, 10_000, 100, "harness child pid file");
  return Number(readFileSync(file, "utf8").trim());
}

function launch(harness: string, dir: string): LaunchedProcess {
  const launched = launchProcess({
    executablePath: WSCRIPT,
    arguments: quoteWindowsArg(harness),
    workingDirectory: dir,
    environment: {},
  });
  roots.push(launched.pid);
  return launched;
}

afterAll(async () => {
  for (const pid of [...children, ...roots]) forceKillTree(pid);
  await sleep(300);
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe.skipIf(!WINDOWS)("Job Object process-tree cleanup (real Windows processes)", () => {
  it("terminates the requested process tree", async () => {
    const dir = harnessDir();
    const launched = launch(writeHarness(dir, false), dir);
    const childPid = await childPidFrom(dir);
    children.push(childPid);

    const processes = await listProcesses();
    const tree = withDescendants(processes, launched.pid);
    expect(tree).toContain(childPid);
    expect(pidAlive(launched.pid)).toBe(true);
    expect(pidAlive(childPid)).toBe(true);

    await launched.terminate();
    const alive = await waitForNoProcesses(tree, 10_000);
    expect(alive, `surviving PIDs after terminate: ${alive.join(",")}`).toEqual([]);
  }, 60_000);

  it("terminates surviving descendants when the root exits by itself", async () => {
    const dir = harnessDir();
    const launched = launch(writeHarness(dir, true), dir);
    const childPid = await childPidFrom(dir);
    children.push(childPid);

    // Let the wrapper spawn its own child, then wait for the root to exit
    // without calling terminate(). This is the regression case: before the
    // fix the job handle stayed open and the orphaned child survived.
    await sleep(1200);
    const beforeExit = await listProcesses();
    const grandchildren = beforeExit.filter((process) => process.parentPid === childPid).map((process) => process.pid);
    const expectedTree = [childPid, ...grandchildren];

    if (launched.child.exitCode === null) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("harness root did not exit by itself")), 10_000);
        launched.child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    expect(launched.child.exitCode).not.toBeNull();

    const alive = await waitForNoProcesses(expectedTree, 10_000);
    expect(alive, `orphaned descendants survived root exit: ${alive.join(",")}`).toEqual([]);
  }, 60_000);
});
