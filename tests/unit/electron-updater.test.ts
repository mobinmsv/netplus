import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  readVerifiedManifestFile,
  verifyArtifactFile,
  verifyUpdateArtifact,
  verifyUpdateManifest,
} from "../../apps/electron-client/src/updater.mjs";
import {
  signUpdateManifest,
  type UnsignedUpdateManifest,
} from "../../packages/shared/src/update-manifest.js";

const ARTIFACT = Buffer.from("electron client update fixture");
const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const PRIVATE_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const KEY_ID = "update-electron-test-1";
const tempDirs: string[] = [];

function unsigned(overrides: Partial<UnsignedUpdateManifest> = {}): UnsignedUpdateManifest {
  return {
    schemaVersion: 1,
    product: "netplus",
    channel: "stable",
    version: "0.3.0",
    platform: "win32",
    arch: "x64",
    minVersion: "0.2.0",
    rollbackFloor: "0.2.0",
    publishedAt: "2026-12-05T10:00:00.000Z",
    expiresAt: "2026-12-12T10:00:00.000Z",
    artifact: {
      url: "https://updates.example.test/netplus-0.3.0-x64.bin",
      size: ARTIFACT.length,
      sha256: createHash("sha256").update(ARTIFACT).digest("hex"),
    },
    keyId: KEY_ID,
    ...overrides,
  };
}

function options(extra: Record<string, unknown> = {}) {
  return {
    keyRing: { keys: { [KEY_ID]: PUBLIC_PEM } },
    now: NOW,
    expected: { channel: "stable", platform: "win32", arch: "x64", installedVersion: "0.2.0" },
    ...extra,
  };
}

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("Electron updater verification helper", () => {
  it("verifies the same canonical signature as the shared module", () => {
    const manifest = signUpdateManifest(unsigned(), PRIVATE_PEM);
    const result = verifyUpdateManifest(manifest, options());
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(result.manifest.signature).toBe(manifest.signature);
  });

  it("verifies a manifest read from disk", async () => {
    const dir = await mkdtemp(join(tmpdir(), "netplus-electron-update-"));
    tempDirs.push(dir);
    const path = join(dir, "manifest.json");
    await writeFile(path, JSON.stringify(signUpdateManifest(unsigned(), PRIVATE_PEM)));
    const result = await readVerifiedManifestFile(path, options());
    expect(result.ok).toBe(true);
  });

  it("rejects tampering, expiry and the wrong key", () => {
    const manifest = signUpdateManifest(unsigned(), PRIVATE_PEM);
    expect(verifyUpdateManifest({ ...manifest, version: "9.9.9" }, options())).toMatchObject({
      ok: false,
      code: "bad_signature",
    });
    expect(verifyUpdateManifest(manifest, options({ now: Date.parse("2026-12-20T00:00:00.000Z") }))).toMatchObject({
      ok: false,
      code: "expired",
    });
    expect(
      verifyUpdateManifest(manifest, options({ keyRing: { keys: {}, revoked: [KEY_ID] } })),
    ).toMatchObject({ ok: false, code: "revoked_key" });
    expect(verifyUpdateManifest({ ...manifest, extra: true }, options())).toMatchObject({
      ok: false,
      code: "invalid_manifest",
    });
  });

  it("rejects duplicate keys and rollback attempts", () => {
    const raw = JSON.stringify(signUpdateManifest(unsigned(), PRIVATE_PEM)).replace(
      '"version":"0.3.0"',
      '"version":"0.3.0","version":"0.3.0"',
    );
    expect(verifyUpdateManifest(raw, options())).toMatchObject({ ok: false, code: "duplicate_key" });
    expect(
      verifyUpdateManifest(
        signUpdateManifest(unsigned({ version: "0.1.9", minVersion: "0.1.0", rollbackFloor: "0.1.0" }), PRIVATE_PEM),
        options(),
      ),
    ).toMatchObject({ ok: false, code: "version_below_installed" });
  });

  it("verifies artifact bytes and files without applying anything", async () => {
    const manifest = signUpdateManifest(unsigned(), PRIVATE_PEM);
    expect(verifyUpdateArtifact(manifest, ARTIFACT)).toMatchObject({ ok: true });
    expect(verifyUpdateArtifact(manifest, ARTIFACT.subarray(1))).toMatchObject({
      ok: false,
      code: "artifact_size_mismatch",
    });

    const dir = await mkdtemp(join(tmpdir(), "netplus-electron-artifact-"));
    tempDirs.push(dir);
    const good = join(dir, "good.bin");
    const bad = join(dir, "bad.bin");
    await writeFile(good, ARTIFACT);
    await writeFile(bad, Buffer.concat([ARTIFACT.subarray(0, -1), Buffer.from("X")]));
    expect(await verifyArtifactFile(manifest, good)).toMatchObject({ ok: true });
    expect(await verifyArtifactFile(manifest, bad)).toMatchObject({ ok: false, code: "artifact_hash_mismatch" });
  });
});
