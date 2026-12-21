import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { HostWallpaperResult } from "@netplus/shared";
import { isValidWindowsUsername, WINDOWS_ACCOUNT_USERNAME_MAX } from "@netplus/shared";

const MAX_WALLPAPER_BYTES = 8 * 1024 * 1024;
const PROFILE_LIST_KEY = "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList";

export function detectImageMime(data: Buffer): string | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    data.length >= 8 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47 &&
    data[4] === 0x0d &&
    data[5] === 0x0a &&
    data[6] === 0x1a &&
    data[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString("ascii") === "RIFF" &&
    data.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export function parseProfilePathOutput(output: string): string | null {
  const match = output.match(/ProfileImagePath\s+REG_(?:EXPAND_)?SZ\s+(.+)$/im);
  const value = match?.[1]?.trim();
  if (!value || !/^[a-zA-Z]:\\/.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

export function buildWallpaperCandidates(
  profilePath: string | null,
  username: string,
  systemRoot = process.env.SystemRoot ?? "C:\\Windows",
): string[] {
  const candidates: string[] = [];
  if (profilePath) {
    candidates.push(
      join(profilePath, "AppData", "Roaming", "Microsoft", "Windows", "Themes", "TranscodedWallpaper"),
    );
  }
  if (
    username.length > 0 &&
    username.length <= WINDOWS_ACCOUNT_USERNAME_MAX &&
    isValidWindowsUsername(username)
  ) {
    candidates.push(
      join("C:\\Users", username, "AppData", "Roaming", "Microsoft", "Windows", "Themes", "TranscodedWallpaper"),
    );
  }
  candidates.push(join(systemRoot, "Web", "Wallpaper", "Windows", "img0.jpg"));
  return candidates;
}

function queryProfilePath(sid: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "reg.exe",
      ["query", `${PROFILE_LIST_KEY}\\${sid}`, "/v", "ProfileImagePath"],
      { encoding: "utf8", timeout: 8_000, windowsHide: true, maxBuffer: 256 * 1024 },
      (error, stdout) => {
        if (error) resolve(null);
        else resolve(parseProfilePathOutput(String(stdout ?? "")));
      },
    );
  });
}

async function readBoundedFile(filePath: string): Promise<Buffer | null> {
  try {
    const info = await stat(filePath);
    if (!info.isFile() || info.size <= 0 || info.size > MAX_WALLPAPER_BYTES) return null;
    return await readFile(filePath);
  } catch {
    return null;
  }
}

export async function readWallpaper(input: { sid: string; username: string }): Promise<HostWallpaperResult> {
  if (process.platform !== "win32") return { ok: false, error: "UNSUPPORTED_PLATFORM" };
  if (!/^S-1-5-\d+(-\d+)*$/i.test(input.sid)) return { ok: false, error: "INVALID_SID" };
  const profilePath = await queryProfilePath(input.sid);
  for (const candidate of buildWallpaperCandidates(profilePath, input.username)) {
    const data = await readBoundedFile(candidate);
    if (!data) continue;
    const mimeType = detectImageMime(data);
    if (!mimeType) continue;
    return {
      ok: true,
      mimeType,
      sha256: createHash("sha256").update(data).digest("hex"),
      dataBase64: data.toString("base64"),
    };
  }
  return { ok: false, error: "WALLPAPER_UNAVAILABLE" };
}
