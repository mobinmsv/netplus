import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import {
  signUpdateManifest,
  verifyUpdateManifest,
  type UpdateManifest,
  type UnsignedUpdateManifest,
} from "../../packages/shared/src/update-manifest.js";

const execFileAsync = promisify(execFile);
const repoRoot = process.cwd();
const script = join(repoRoot, "scripts/release/sign-update.mjs");
const tempDirs: string[] = [];

const ARTIFACT = Buffer.from("signed update script fixture");

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "netplus-sign-update-"));
  tempDirs.push(dir);
  return dir;
}

function unsigned(keyId: string): UnsignedUpdateManifest {
  return {
    schemaVersion: 1,
    product: "netplus",
    channel: "stable",
    version: "0.2.0",
    platform: "win32",
    arch: "x64",
    minVersion: "0.1.0",
    rollbackFloor: "0.1.0",
    publishedAt: "2026-12-05T10:00:00.000Z",
    expiresAt: "2026-12-19T10:00:00.000Z",
    artifact: {
      url: "https://updates.example.test/netplus-0.2.0-x64.bin",
      size: ARTIFACT.length,
      sha256: createHash("sha256").update(ARTIFACT).digest("hex"),
    },
    keyId,
  };
}

interface SigFile {
  schemaVersion: number;
  keyId: string;
  signature: string;
  payloadSha256: string;
  publicKeyPem?: string;
}

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("scripts/release/sign-update.mjs", () => {
  it("signs a manifest with an ephemeral key without exposing the private key", async () => {
    const dir = await tempDir();
    const manifestPath = join(dir, "unsigned.json");
    const signedPath = join(dir, "signed.json");
    const sigPath = join(dir, "signed.sig");
    await writeFile(manifestPath, JSON.stringify(unsigned("update-2026-01"), null, 2));

    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [script, "--manifest", manifestPath, "--ephemeral", "--out", signedPath, "--sig-out", sigPath],
      { cwd: repoRoot },
    );

    expect(stderr).toBe("");
    expect(stdout).not.toContain("PRIVATE KEY");
    const signedManifest = JSON.parse(await readFile(signedPath, "utf8")) as UpdateManifest;
    const sig = JSON.parse(await readFile(sigPath, "utf8")) as SigFile;
    expect(sig.schemaVersion).toBe(1);
    expect(sig.keyId).toBe("update-2026-01");
    expect(sig.signature).toBe(signedManifest.signature);
    expect(sig.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(sig.publicKeyPem).toContain("BEGIN PUBLIC KEY");
    expect(sig.publicKeyPem).not.toContain("PRIVATE");

    const result = verifyUpdateManifest(signedManifest, {
      keyRing: { keys: { [sig.keyId]: sig.publicKeyPem! } },
      now: Date.parse("2026-12-05T12:00:00.000Z"),
      expected: { channel: "stable", platform: "win32", arch: "x64", installedVersion: "0.1.0" },
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
  });

  it("refuses to overwrite an existing production key by default", async () => {
    const dir = await tempDir();
    const keyPath = join(dir, "update-ed25519-private.pem");
    await execFileAsync(process.execPath, [script, "--init-key", keyPath, "--key-id", "update-2026-01"], {
      cwd: repoRoot,
    });
    const key = await readFile(keyPath, "utf8");
    expect(key).toContain("BEGIN PRIVATE KEY");
    expect(await readFile(`${keyPath}.pub`, "utf8")).toContain("BEGIN PUBLIC KEY");

    await expect(
      execFileAsync(process.execPath, [script, "--init-key", keyPath, "--key-id", "update-2026-01"], { cwd: repoRoot }),
    ).rejects.toMatchObject({ code: 1 });

    // The first key is untouched and the public/private bytes are distinct.
    expect(await readFile(keyPath, "utf8")).toBe(key);
    const mode = (await stat(keyPath)).mode & 0o777;
    if (process.platform !== "win32") expect(mode).toBe(0o600);
  });

  it("signs with a key file and emits the matching public key", async () => {
    const dir = await tempDir();
    const keyPath = join(dir, "update-private.pem");
    const manifestPath = join(dir, "unsigned.json");
    const signedPath = join(dir, "signed.json");
    const sigPath = join(dir, "signed.sig");
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    await writeFile(keyPath, privatePem, { mode: 0o600 });
    await writeFile(manifestPath, JSON.stringify(unsigned("update-2026-01"), null, 2));
    await writeFile(`${keyPath}.pub`, publicPem);

    await execFileAsync(
      process.execPath,
      [script, "--manifest", manifestPath, "--key", keyPath, "--out", signedPath, "--sig-out", sigPath],
      { cwd: repoRoot },
    );
    const signedManifest = JSON.parse(await readFile(signedPath, "utf8")) as UpdateManifest;
    const sig = JSON.parse(await readFile(sigPath, "utf8")) as SigFile;
    expect(sig.publicKeyPem).toBe(publicPem);

    const result = verifyUpdateManifest(signedManifest, {
      keyRing: { keys: { [sig.keyId]: publicPem } },
      now: Date.parse("2026-12-05T12:00:00.000Z"),
    });
    expect(result.ok).toBe(true);

    // A manifest whose body was signed by another key must not verify.
    const other = generateKeyPairSync("ed25519");
    const otherSigned = signUpdateManifest(unsigned("update-2026-01"), other.privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    expect(verifyUpdateManifest(otherSigned, { keyRing: { keys: { [sig.keyId]: publicPem } }, now: Date.parse("2026-12-05T12:00:00.000Z") })).toMatchObject({
      ok: false,
      code: "bad_signature",
    });
  });
});
