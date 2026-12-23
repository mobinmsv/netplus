import { describe, expect, it } from "vitest";
import { parseRdpPortOutput, sha256CertificateLeaf } from "../../apps/host-agent/src/rdp-info.js";
import {
  filterInstalledRemoteAppEntries,
  parseNetPlusApplicationKeys,
  remoteAppRegistryKeyName,
  validateRemoteAppEntries,
} from "../../apps/host-agent/src/remoteapp-sync.js";
import {
  buildWallpaperCandidates,
  detectImageMime,
  parseProfilePathOutput,
} from "../../apps/host-agent/src/wallpaper.js";
import { parseServerToAgent } from "../../apps/host-agent/src/control-validation.js";

describe("host-agent RDP management helpers", () => {
  it("parses the RDP-Tcp port registry output and validates fingerprints", () => {
    expect(parseRdpPortOutput("    PortNumber    REG_DWORD    0xd3d")).toBe(3389);
    expect(parseRdpPortOutput("    PortNumber    REG_DWORD    0x1f90")).toBe(8080);
    expect(parseRdpPortOutput("nothing")).toBeNull();
    expect(parseRdpPortOutput("PortNumber REG_DWORD 70000")).toBeNull();
    expect(sha256CertificateLeaf(Buffer.from("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("validates RemoteApp allow-list entries and builds deterministic NetPlus keys", () => {
    const id = "22222222-2222-4222-8222-222222222222";
    expect(remoteAppRegistryKeyName(id)).toBe(`NetPlus_${id}`);
    expect(
      validateRemoteAppEntries([
        { applicationId: id, name: "Notepad", executablePath: "C:\\Windows\\System32\\notepad.exe" },
      ]),
    ).toHaveLength(1);
    expect(() =>
      validateRemoteAppEntries([
        { applicationId: id, name: "Notepad", executablePath: "relative\\notepad.exe" },
      ]),
    ).toThrow(/INVALID_REMOTEAPP_PATH/);
    expect(() =>
      validateRemoteAppEntries([
        { applicationId: id, name: "a\nb", executablePath: "C:\\Windows\\notepad.exe" },
      ]),
    ).toThrow(/INVALID_REMOTEAPP_CHARACTERS/);
    expect(() =>
      validateRemoteAppEntries([
        { applicationId: id, name: "A", executablePath: "C:\\Windows\\notepad.exe" },
        { applicationId: id, name: "B", executablePath: "C:\\Windows\\charmap.exe" },
      ]),
    ).toThrow(/DUPLICATE_REMOTEAPP_ENTRY/);
    expect(
      parseNetPlusApplicationKeys(
        "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Terminal Server\\TSAppAllowList\\Applications\\NetPlus_abc\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Terminal Server\\TSAppAllowList\\Applications\\AdminEntry\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Terminal Server\\TSAppAllowList\\Applications\\NetPlus_def\r\n",
      ),
    ).toEqual(["NetPlus_abc", "NetPlus_def"]);
  });

  it("only registers RemoteApp entries whose executable exists on this host", () => {
    const entries = [
      { applicationId: "22222222-2222-4222-8222-222222222222", name: "Notepad", executablePath: "C:\\Windows\\System32\\notepad.exe" },
      { applicationId: "33333333-3333-4333-8333-333333333333", name: "Charmap", executablePath: "C:\\Windows\\System32\\charmap.exe" },
    ];
    const present = filterInstalledRemoteAppEntries(entries, (path) => path.toLowerCase().endsWith("\\notepad.exe"));
    expect(present).toHaveLength(1);
    expect(present[0]!.name).toBe("Notepad");
    expect(filterInstalledRemoteAppEntries(entries, () => { throw new Error("missing"); })).toEqual([]);
  });

  it("selects wallpaper paths from the user profile/default Windows wallpaper and sniffs images", () => {
    const candidates = buildWallpaperCandidates("C:\\Users\\test", "test", "C:\\Windows");
    expect(candidates[0]).toBe("C:\\Users\\test\\AppData\\Roaming\\Microsoft\\Windows\\Themes\\TranscodedWallpaper");
    expect(candidates.at(-1)).toBe("C:\\Windows\\Web\\Wallpaper\\Windows\\img0.jpg");
    expect(parseProfilePathOutput("    ProfileImagePath    REG_SZ    C:\\Users\\test")).toBe("C:\\Users\\test");
    expect(parseProfilePathOutput("    ProfileImagePath    REG_SZ    \\\\evil\\share")).toBeNull();
    expect(detectImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(detectImageMime(Buffer.from("RIFFxxxxWEBP", "ascii"))).toBe("image/webp");
    expect(detectImageMime(Buffer.from("not-an-image"))).toBeNull();
  });

  it("accepts new host management messages and rejects malformed payloads", () => {
    const ok = parseServerToAgent(
      JSON.stringify({ type: "host.accounts.request", requestId: "r1", action: "set-password", payload: { sid: "S-1-5-21-1-2-3-1001", password: "StrongPassword!1" } }),
    );
    expect(ok.ok).toBe(true);
    const bad = parseServerToAgent(
      JSON.stringify({ type: "host.accounts.request", requestId: "r1", action: "set-password", payload: { sid: "bad", password: "StrongPassword!1" } }),
    );
    expect(bad.ok).toBe(false);
    expect(parseServerToAgent(JSON.stringify({ type: "host.rdp.request", requestId: "r2" })).ok).toBe(true);
    expect(
      parseServerToAgent(
        JSON.stringify({
          type: "host.remoteapp.sync",
          requestId: "r3",
          entries: [
            {
              applicationId: "22222222-2222-4222-8222-222222222222",
              name: "Notepad",
              executablePath: "C:\\Windows\\notepad.exe",
            },
          ],
        }),
      ).ok,
    ).toBe(true);
    expect(parseServerToAgent(JSON.stringify({ type: "host.wallpaper.request", requestId: "r4", sid: "S-1-5-21-1-2-3-1001", username: "ali" })).ok).toBe(true);
    expect(parseServerToAgent(JSON.stringify({ type: "host.wallpaper.request", requestId: "r4", sid: "bad", username: "ali" })).ok).toBe(false);
  });
});
