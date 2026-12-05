import { createHash, createPrivateKey, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  MAX_UPDATE_ARTIFACT_BYTES,
  UpdateManifestError,
  canonicalJson,
  compareSemver,
  parseUpdateManifest,
  signUpdateManifest,
  updateManifestSigningPayload,
  verifyUpdateArtifact,
  verifyUpdateManifest,
  type UpdateKeyRing,
  type UpdateVerifyOptions,
  type UnsignedUpdateManifest,
} from "../../packages/shared/src/update-manifest.js";

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const PUBLISHED = "2026-12-05T10:00:00.000Z";
const EXPIRES = "2026-12-12T10:00:00.000Z";
const ARTIFACT = Buffer.from("netplus fake update artifact v0.1.1");

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function makeKey(keyId = "update-test-1"): { keyId: string; privatePem: string; publicPem: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    keyId,
    privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

const KEY = makeKey();
const OTHER_KEY = makeKey("update-test-2");

function ring(keys: Record<string, string> = { [KEY.keyId]: KEY.publicPem }, revoked: string[] = []): UpdateKeyRing {
  return { keys, revoked };
}

function unsigned(overrides: Partial<UnsignedUpdateManifest> = {}): UnsignedUpdateManifest {
  return {
    schemaVersion: 1,
    product: "netplus",
    channel: "stable",
    version: "0.1.1",
    platform: "win32",
    arch: "x64",
    minVersion: "0.1.0",
    rollbackFloor: "0.1.0",
    publishedAt: PUBLISHED,
    expiresAt: EXPIRES,
    artifact: {
      url: "https://updates.example.test/netplus-0.1.1-x64.bin",
      size: ARTIFACT.length,
      sha256: sha256(ARTIFACT),
    },
    keyId: KEY.keyId,
    ...overrides,
  };
}

function signed(overrides: Partial<UnsignedUpdateManifest> = {}, privatePem = KEY.privatePem): string {
  return JSON.stringify(signUpdateManifest(unsigned(overrides), privatePem));
}

/**
 * Sign a body the production signer would refuse (schema-invalid). This
 * simulates a malicious or buggy signer, so verification must reject it on
 * its own rather than relying on the signer's validation.
 */
function signedRaw(body: Record<string, unknown>, privatePem = KEY.privatePem): string {
  const signature = cryptoSign(
    null,
    Buffer.from(updateManifestSigningPayload(body as unknown as UnsignedUpdateManifest), "utf8"),
    createPrivateKey(privatePem),
  ).toString("base64url");
  return JSON.stringify({ ...body, signature });
}

function verified(
  overrides: Partial<UnsignedUpdateManifest> = {},
  options: Partial<Omit<UpdateVerifyOptions, "expected">> & { expected?: Record<string, unknown> } = {},
) {
  return verifyUpdateManifest(signed(overrides), {
    keyRing: options.keyRing ?? ring(),
    now: options.now ?? NOW,
    expected: {
      channel: "stable",
      platform: "win32",
      arch: "x64",
      installedVersion: "0.1.0",
      ...(options.expected ?? {}),
    },
    ...(options.artifact ? { artifact: options.artifact } : {}),
  });
}

describe("update manifest signature and policy verification", () => {
  it("accepts a correctly signed manifest", () => {
    const result = verified();
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (result.ok) {
      expect(result.manifest.version).toBe("0.1.1");
      expect(result.manifest.artifact.size).toBe(ARTIFACT.length);
    }
  });

  it("accepts a canonical payload regardless of object key order", () => {
    const base = unsigned();
    const reordered = Object.fromEntries(Object.entries(base).reverse()) as UnsignedUpdateManifest;
    const first = signUpdateManifest(base, KEY.privatePem);
    const second = signUpdateManifest(reordered, KEY.privatePem);
    expect(second.signature).toBe(first.signature);
    expect(canonicalJson(base)).toBe(canonicalJson(reordered));
  });

  it("rejects a manifest modified after signing", () => {
    const manifest = JSON.parse(signed()) as Record<string, unknown>;
    manifest.version = "9.9.9";
    const result = verifyUpdateManifest(JSON.stringify(manifest), { keyRing: ring(), now: NOW });
    expect(result).toMatchObject({ ok: false, code: "bad_signature" });
  });

  it("rejects a signature made by a different key", () => {
    const result = verified({}, { keyRing: ring() });
    expect(result.ok).toBe(true);
    // Signed with OTHER_KEY but carrying KEY's key id: the signature must fail.
    const forged = signed({}, OTHER_KEY.privatePem);
    expect(verifyUpdateManifest(forged, { keyRing: ring(), now: NOW })).toMatchObject({
      ok: false,
      code: "bad_signature",
    });
  });

  it("rejects an unknown key id", () => {
    expect(verified({}, { keyRing: ring({ "some-other-key": OTHER_KEY.publicPem }) })).toMatchObject({
      ok: false,
      code: "unknown_key",
    });
  });

  it("rejects a revoked key id even when the public key is still in the ring", () => {
    expect(verified({}, { keyRing: ring({ [KEY.keyId]: KEY.publicPem }, [KEY.keyId]) })).toMatchObject({
      ok: false,
      code: "revoked_key",
    });
  });

  it("rejects an expired manifest", () => {
    const result = verifyUpdateManifest(signed(), {
      keyRing: ring(),
      now: Date.parse(EXPIRES) + 1,
    });
    expect(result).toMatchObject({ ok: false, code: "expired" });
  });

  it("rejects a not-yet-valid manifest", () => {
    const result = verifyUpdateManifest(signed(), {
      keyRing: ring(),
      now: Date.parse(PUBLISHED) - 1,
    });
    expect(result).toMatchObject({ ok: false, code: "not_yet_valid" });
  });

  it("rejects a version below the rollback floor", () => {
    expect(verified({ version: "0.0.9", minVersion: "0.0.1", rollbackFloor: "0.1.0" })).toMatchObject({
      ok: false,
      code: "version_below_floor",
    });
  });

  it("rejects a version below the installed version", () => {
    expect(verified({ version: "0.1.1" }, { expected: { installedVersion: "0.2.0" } })).toMatchObject({
      ok: false,
      code: "version_below_installed",
    });
  });

  it("rejects when the installed version is too old for the manifest", () => {
    expect(
      verified(
        { version: "0.3.0", minVersion: "0.2.0", rollbackFloor: "0.1.0" },
        { expected: { installedVersion: "0.1.0" } },
      ),
    ).toMatchObject({ ok: false, code: "installed_below_min_version" });
  });

  it.each([
    ["product", { product: "other-product" }, "product_mismatch"],
    ["channel", { channel: "beta" }, "channel_mismatch"],
    ["platform", { platform: "linux" }, "platform_mismatch"],
    ["arch", { arch: "arm64" }, "arch_mismatch"],
  ] as const)("rejects a manifest for the wrong %s", (_label, expected, code) => {
    expect(verified({}, { expected: { ...expected } })).toMatchObject({ ok: false, code });
  });

  it("rejects tampered artifact bytes by size and hash", () => {
    const size = verified({}, { artifact: { bytes: ARTIFACT.subarray(1) } });
    expect(size).toMatchObject({ ok: false, code: "artifact_size_mismatch" });
    const sameSize = Buffer.from(ARTIFACT);
    sameSize[0] = sameSize[0]! ^ 0xff;
    const hash = verified({}, { artifact: { bytes: sameSize } });
    expect(hash).toMatchObject({ ok: false, code: "artifact_hash_mismatch" });
  });

  it("verifies a supplied artifact hash and size directly", () => {
    const manifest = parseUpdateManifest(signed());
    expect(verifyUpdateArtifact(manifest, ARTIFACT)).toMatchObject({ ok: true, sha256: sha256(ARTIFACT) });
    expect(verifyUpdateArtifact(manifest, ARTIFACT, { sha256: "0".repeat(64) })).toMatchObject({
      ok: false,
      code: "artifact_hash_mismatch",
    });
    expect(verifyUpdateArtifact(manifest, ARTIFACT, { size: ARTIFACT.length + 1 })).toMatchObject({
      ok: false,
      code: "artifact_size_mismatch",
    });
  });

  it("rejects duplicate JSON keys", () => {
    const raw = signed().replace('"version":"0.1.1"', '"version":"0.1.1","version":"0.1.1"');
    expect(() => parseUpdateManifest(raw)).toThrow(UpdateManifestError);
    expect(verifyUpdateManifest(raw, { keyRing: ring(), now: NOW })).toMatchObject({
      ok: false,
      code: "duplicate_key",
    });
  });

  it("rejects duplicate nested JSON keys", () => {
    const raw = signed().replace('"size":', '"size":' + ARTIFACT.length + ',"size":');
    expect(verifyUpdateManifest(raw, { keyRing: ring(), now: NOW })).toMatchObject({
      ok: false,
      code: "duplicate_key",
    });
  });

  it("rejects unknown fields", () => {
    const manifest = JSON.parse(signed()) as Record<string, unknown>;
    manifest.extra = "not part of the schema";
    expect(verifyUpdateManifest(JSON.stringify(manifest), { keyRing: ring(), now: NOW })).toMatchObject({
      ok: false,
      code: "invalid_manifest",
    });
  });

  it("rejects malformed JSON and malformed fields", () => {
    expect(verifyUpdateManifest("{not-json", { keyRing: ring(), now: NOW })).toMatchObject({
      ok: false,
      code: "malformed_json",
    });
    for (const body of [
      { ...unsigned(), version: "1.0" },
      { ...unsigned(), artifact: { url: "ftp://updates.example.test/a.bin", size: 1, sha256: "a".repeat(64) } },
      { ...unsigned(), artifact: { url: "https://user:pass@updates.example.test/a.bin", size: 1, sha256: "a".repeat(64) } },
    ]) {
      expect(verifyUpdateManifest(signedRaw(body), { keyRing: ring(), now: NOW })).toMatchObject({
        ok: false,
        code: "invalid_manifest",
      });
    }
  });

  it("rejects an expiry window that ends before it starts", () => {
    expect(
      verifyUpdateManifest(signedRaw({ ...unsigned(), expiresAt: "2026-12-05T09:00:00.000Z" }), {
        keyRing: ring(),
        now: NOW,
      }),
    ).toMatchObject({ ok: false, code: "invalid_manifest" });
  });

  it("rejects a rollback floor above the manifest version", () => {
    expect(verified({ version: "0.1.1", rollbackFloor: "0.2.0" })).toMatchObject({
      ok: false,
      code: "version_below_floor",
    });
  });

  it("rejects a manifest larger than the supported artifact limit", () => {
    const body = {
      ...unsigned(),
      artifact: { url: "https://updates.example.test/a.bin", size: MAX_UPDATE_ARTIFACT_BYTES + 1, sha256: "a".repeat(64) },
    };
    expect(verifyUpdateManifest(signedRaw(body), { keyRing: ring(), now: NOW })).toMatchObject({
      ok: false,
      code: "invalid_manifest",
    });
  });

  it("compares semantic versions with prerelease precedence", () => {
    expect(compareSemver("1.0.0", "1.0.0")).toBe(0);
    expect(compareSemver("1.10.0", "1.9.9")).toBe(1);
    expect(compareSemver("1.0.0-alpha", "1.0.0")).toBe(-1);
    expect(compareSemver("1.0.0-alpha", "1.0.0-alpha.1")).toBe(-1);
    expect(compareSemver("1.0.0-alpha.1", "1.0.0-alpha.beta")).toBe(-1);
    expect(compareSemver("1.0.0+build.5", "1.0.0+build.9")).toBe(0);
    expect(compareSemver("1.0.0-99999999999999999999", "1.0.0-99999999999999999998")).toBe(1);
    expect(() => compareSemver("01.0.0", "1.0.0")).toThrow();
    expect(() => compareSemver("not-semver", "1.0.0")).toThrow();
  });

  it("signs only the canonical manifest body, not the signature field", () => {
    const manifest = signUpdateManifest(unsigned(), KEY.privatePem);
    expect(canonicalJson(manifest)).not.toBe(updateManifestSigningPayload(manifest));
    expect(updateManifestSigningPayload(manifest)).toBe(updateManifestSigningPayload({ ...manifest, signature: "" }));
  });
});
