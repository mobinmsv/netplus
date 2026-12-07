import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanFile } from "../../apps/api/src/services/file-scan.js";

describe("file transfer malware/DLP scan hook", () => {
  let directory: string;
  let sample: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "netplus-scan-"));
    sample = join(directory, "sample.txt");
    await writeFile(sample, "hello scan");
  });

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const command = (args: string[], timeoutMs = 5_000) => ({
    command: process.execPath,
    args,
    timeoutMs,
  });

  it("passes when no scanner is configured", async () => {
    await expect(scanFile(sample, { command: "", args: [], timeoutMs: 1_000 })).resolves.toEqual({ ok: true });
  });

  it("passes when the scanner exits zero", async () => {
    await expect(scanFile(sample, command(["-e", "process.exit(0)"]))).resolves.toEqual({ ok: true });
  });

  it("rejects a file when the scanner exits non-zero", async () => {
    const result = await scanFile(sample, command(["-e", "process.exit(1)"]));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("FILE_SCAN_REJECTED");
  });

  it("fails closed when the scanner binary is unavailable", async () => {
    const result = await scanFile(sample, {
      command: join(directory, "missing-scanner.exe"),
      args: [],
      timeoutMs: 1_000,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("FILE_SCAN_UNAVAILABLE");
  });

  it("fails closed when the scanner exceeds its timeout", async () => {
    const result = await scanFile(sample, command(["-e", "setTimeout(() => {}, 5000)"], 150));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("FILE_SCAN_TIMEOUT");
  });

  it("never runs a shell and passes the file as one argument", async () => {
    const weird = join(directory, "a b&c;d.txt");
    await writeFile(weird, "spaces and metacharacters");
    const script = `process.exit(process.argv[1] === ${JSON.stringify(weird)} ? 0 : 2)`;
    await expect(scanFile(weird, command(["-e", script]))).resolves.toEqual({ ok: true });
  });
});
