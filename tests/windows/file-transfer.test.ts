import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readDownloadFile,
  writeUploadFile,
} from "../../apps/host-agent/src/file-transfer.js";

/**
 * Opt-in real-Windows filesystem smoke for the file-transfer primitives.
 *
 * Enable with NETPLUS_REAL_FILE_TRANSFER=1. This is not a CI test and does not
 * start the browser; it proves real NTFS path handling, exclusive create,
 * overwrite, allowed-directory containment and SHA-256 round-trip on the host
 * that will run the agent. The full API/agent/browser path is covered by
 * tests/integration/file-transfer.test.ts with a protocol-level fake agent.
 */
const GATED = process.env.NETPLUS_REAL_FILE_TRANSFER === "1";
const onWindows = process.platform === "win32";

describe.skipIf(!GATED || !onWindows)("real Windows file-transfer filesystem smoke", () => {
  it("writes, refuses overwrite, overwrites with consent and reads back under an allowed root", async () => {
    const root = await mkdtemp(join(tmpdir(), "netplus-win-ft-"));
    const allowed = join(root, "allowed");
    await mkdir(allowed, { recursive: true });
    try {
      const bytes = Buffer.from("real Windows file transfer smoke", "utf8");
      const written = await writeUploadFile(root, "windows-session", "smoke.txt", bytes, false);
      expect(written.path.toLowerCase()).toContain("windows-session");
      expect(written.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
      expect(await readFile(written.path)).toEqual(bytes);

      await expect(writeUploadFile(root, "windows-session", "smoke.txt", Buffer.from("x"), false)).rejects.toMatchObject({
        code: "FILE_EXISTS",
      });
      const replaced = await writeUploadFile(root, "windows-session", "smoke.txt", Buffer.from("replaced"), true);
      expect(await readFile(replaced.path, "utf8")).toBe("replaced");

      const inside = join(allowed, "smoke.txt");
      await writeFile(inside, bytes);
      const read = await readDownloadFile({
        requestedPath: inside,
        allowedDirectories: [allowed],
        sessionDirectory: join(root, "windows-session"),
        allowedExtensions: [".txt"],
        maxBytes: 1024 * 1024,
      });
      expect(read.bytes).toEqual(bytes);
      expect(read.sha256).toBe(written.sha256);

      const outside = join(root, "outside.txt");
      await writeFile(outside, bytes);
      await expect(
        readDownloadFile({
          requestedPath: outside,
          allowedDirectories: [allowed],
          sessionDirectory: join(root, "windows-session"),
          allowedExtensions: [".txt"],
          maxBytes: 1024 * 1024,
        }),
      ).rejects.toMatchObject({ code: "FILE_PATH_DENIED" });
    } finally {
      await rm(root, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
