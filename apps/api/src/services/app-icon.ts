import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Best-effort original executable icon for the portal/desktop.
 *
 * The control plane and host agent are co-located in the supported single-host
 * lab deployment, so a published executable path can be read locally. In a
 * multi-host deployment the path may not exist on the API machine; the caller
 * falls back to the configured icon or a letter tile. This never exposes the
 * executable path and never executes the application.
 */
export async function resolveApplicationIcon(executablePath: string): Promise<Buffer | null> {
  if (process.platform !== "win32") return null;
  const path = String(executablePath ?? "").trim();
  if (!path) return null;
  let resolved: string;
  let size: number;
  let mtimeMs: number;
  try {
    resolved = resolve(path);
    const stat = statSync(resolved);
    if (!stat.isFile()) return null;
    size = stat.size;
    mtimeMs = stat.mtimeMs;
  } catch {
    return null;
  }

  const dir = join(process.env.ProgramData ?? "C:\\ProgramData", "NetPlus", "icons");
  const key = createHash("sha256").update(`${resolved.toLowerCase()}|${size}|${Math.round(mtimeMs)}`).digest("hex").slice(0, 32);
  const out = join(dir, `${key}.png`);
  try {
    mkdirSync(dir, { recursive: true });
    if (existsSync(out)) return readFileSync(out);
    const command = [
      "Add-Type -AssemblyName System.Drawing",
      "$icon=[System.Drawing.Icon]::ExtractAssociatedIcon($env:NP_ICON_SRC)",
      "if($icon){$bitmap=$icon.ToBitmap();$bitmap.Save($env:NP_ICON_DST,[System.Drawing.Imaging.ImageFormat]::Png);$bitmap.Dispose();$icon.Dispose()}",
    ].join("; ");
    await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
      env: { ...process.env, NP_ICON_SRC: resolved, NP_ICON_DST: out },
      timeout: 8_000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    if (existsSync(out)) return readFileSync(out);
  } catch {
    /* The caller falls back to the configured icon or the letter tile. */
  }
  return null;
}
