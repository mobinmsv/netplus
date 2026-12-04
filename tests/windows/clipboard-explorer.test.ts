import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  readClipboardFileList,
  writeClipboardFileList,
} from "../../apps/host-agent/src/win32.js";
import { filterClipboardFilesForDownload, resolveClipboardPasteFiles } from "../../apps/host-agent/src/clipboard-files.js";

const execFileAsync = promisify(execFile);

/**
 * Opt-in real Windows clipboard acceptance. It is not part of CI and needs an
 * interactive Windows desktop:
 *
 *   $env:NETPLUS_REAL_CLIPBOARD="1"
 *   pnpm exec vitest run --config vitest.windows.config.ts tests/windows/clipboard-explorer.test.ts
 *
 * The last test asks Explorer itself to execute its folder "Paste" verb, which
 * is the same shell operation Ctrl+V triggers. If the console session is
 * locked there is no foreground window for SendKeys, so the verb is used as a
 * deterministic equivalent; the remaining limitation is documented in
 * docs/FILE_TRANSFER.md.
 */
const enabled = process.platform === "win32" && process.env.NETPLUS_REAL_CLIPBOARD === "1";

const PASTE_SCRIPT = `
param([Parameter(Mandatory=$true)][string]$Destination, [Parameter(Mandatory=$true)][string]$ExpectedName)
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject Shell.Application
$folder = $shell.Namespace($Destination)
if ($null -eq $folder) { throw "cannot open destination namespace" }
$paste = @($folder.Self.Verbs()) | Where-Object { $_.Name -match '(?i)paste|چسباندن' } | Select-Object -First 1
if ($null -eq $paste) {
  $names = (@($folder.Self.Verbs()) | ForEach-Object { $_.Name }) -join '|'
  throw "paste verb not found; verbs=$names"
}
$paste.DoIt()
$target = Join-Path $Destination $ExpectedName
$deadline = (Get-Date).AddSeconds(15)
while (-not (Test-Path -LiteralPath $target) -and (Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 250
}
if (-not (Test-Path -LiteralPath $target)) { throw "Explorer did not create the pasted file" }
Write-Output "PASTED"
`;

describe.skipIf(!enabled)("real Windows CF_HDROP acceptance", () => {
  let base: string;
  let previousClipboard: string[] = [];

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), "netplus-clipboard-real-"));
    previousClipboard = await readClipboardFileList().catch(() => []);
  });

  afterAll(async () => {
    // Leave the host clipboard as we found it when possible.
    if (previousClipboard.length > 0) {
      await writeClipboardFileList(previousClipboard).catch(() => undefined);
    }
    await rm(base, { recursive: true, force: true });
  });

  it("sets CF_HDROP and reads the same file list back with the native Windows clipboard", async () => {
    const source = join(base, "native-read");
    await mkdir(source, { recursive: true });
    const file = join(source, "netplus-cf-hdrop.txt");
    await writeFile(file, "native CF_HDROP proof\r\n", "utf8");

    await writeClipboardFileList([file]);
    const read = await readClipboardFileList();
    expect(read.map((entry) => entry.toLowerCase())).toContain(file.toLowerCase());
    expect(await readFile(read.find((entry) => entry.toLowerCase() === file.toLowerCase())!, "utf8")).toBe(
      "native CF_HDROP proof\r\n",
    );
  });

  it("reads a remote file list and filters it to the download policy roots", async () => {
    const allowed = join(base, "allowed");
    const outside = join(base, "outside");
    await mkdir(allowed, { recursive: true });
    await mkdir(outside, { recursive: true });
    const allowedFile = join(allowed, "report.txt");
    const deniedFile = join(outside, "secret.txt");
    await writeFile(allowedFile, "report", "utf8");
    await writeFile(deniedFile, "secret", "utf8");

    await writeClipboardFileList([allowedFile, deniedFile]);
    const read = await readClipboardFileList();
    expect(read).toHaveLength(2);

    const files = await filterClipboardFilesForDownload({
      paths: read,
      allowedDirectories: [allowed],
      sessionDirectory: null,
      allowedExtensions: [".txt"],
    });
    expect(files.map((file) => file.name)).toEqual(["report.txt"]);
  });

  it("pastes the agent-confined multi-file list through Explorer's own paste command", async () => {
    const root = join(base, "transfer-root");
    const sessionId = "session-acceptance";
    const source = join(root, sessionId);
    const destination = join(base, "explorer-destination");
    await mkdir(source, { recursive: true });
    await mkdir(destination, { recursive: true });
    const firstName = "netplus-explorer-paste.txt";
    const secondName = "netplus-explorer-second.txt";
    const first = join(source, firstName);
    const second = join(source, secondName);
    const firstContent = "Explorer CF_HDROP paste acceptance\r\n";
    const secondContent = "Second file in the same CF_HDROP list\r\n";
    await writeFile(first, firstContent, "utf8");
    await writeFile(second, secondContent, "utf8");

    // Exercise the same host-agent confinement the WebSocket paste handler
    // uses before it touches the Windows clipboard.
    const files = await resolveClipboardPasteFiles({
      root,
      sessionId,
      paths: [first, second],
      allowedExtensions: [".txt"],
      maxBytes: 1024 * 1024,
    });
    expect(files.map((file) => file.name)).toEqual([firstName, secondName]);

    const scriptPath = join(base, "explorer-paste.ps1");
    await writeFile(scriptPath, PASTE_SCRIPT, "utf8");
    await writeClipboardFileList(files.map((file) => file.path));

    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", scriptPath, destination, firstName],
      { timeout: 120_000, windowsHide: true },
    );
    expect(stdout).toContain("PASTED");
    expect(await readdir(destination)).toEqual(expect.arrayContaining([firstName, secondName]));
    expect(await readFile(join(destination, firstName), "utf8")).toBe(firstContent);
    expect(await readFile(join(destination, secondName), "utf8")).toBe(secondContent);
  });
});
