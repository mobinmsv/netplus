import { spawn } from "node:child_process";

export interface InventoryApp {
  name: string;
  executablePath: string;
  version: string;
  publisher: string;
}

const SCRIPT = String.raw`
$paths = @(
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
$seen = @{}
$items = @()
foreach ($p in $paths) {
  Get-ItemProperty $p -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName } | ForEach-Object {
    $icon = [string]$_.DisplayIcon
    if (-not $icon) { return }
    $exe = $icon.Trim('"').Split(',')[0].Trim()
    if ($exe -notmatch '\.exe$') { return }
    if (-not (Test-Path -LiteralPath $exe)) { return }
    $key = $exe.ToLowerInvariant()
    if ($seen.ContainsKey($key)) { return }
    $seen[$key] = $true
    $items += [PSCustomObject]@{
      name = [string]$_.DisplayName
      executablePath = $exe
      version = [string]$_.DisplayVersion
      publisher = [string]$_.Publisher
    }
  }
}
$items | Select-Object -First 5000 | ConvertTo-Json -Compress -Depth 3
`;

/** Reads the Windows uninstall registry. Paths are verified to exist and deduplicated. */
export async function scanInstalledApplications(): Promise<InventoryApp[]> {
  return new Promise((resolve) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", SCRIPT], {
      windowsHide: true,
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      resolve([]);
    }, 25_000);
    child.stdout.on("data", (chunk) => (out += chunk.toString("utf8")));
    child.stderr.on("data", (chunk) => (err += chunk.toString("utf8")));
    child.on("error", () => {
      clearTimeout(timer);
      resolve([]);
    });
    child.on("close", () => {
      clearTimeout(timer);
      if (err) console.warn("[inventory] powershell warning:", err.trim().slice(0, 500));
      const text = out.trim();
      if (!text) return resolve([]);
      try {
        const parsed = JSON.parse(text) as InventoryApp | InventoryApp[];
        const list = Array.isArray(parsed) ? parsed : [parsed];
        resolve(
          list.filter(
            (item) =>
              item &&
              typeof item.name === "string" &&
              typeof item.executablePath === "string" &&
              item.name.length > 0 &&
              item.executablePath.length > 2,
          ),
        );
      } catch (error) {
        console.warn("[inventory] parse failed", (error as Error).message);
        resolve([]);
      }
    });
  });
}
