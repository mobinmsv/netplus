import { createHash, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { UpdateStageError, UpdateStager } from "../../apps/host-agent/src/updater.js";
import { loadVerifiedStagedUpdate } from "../../apps/host-agent/src/update-apply.js";
import {
  signUpdateManifest,
  type UpdateManifestArtifact,
  type UnsignedUpdateManifest,
} from "../../packages/shared/src/update-manifest.js";

const ARTIFACT = Buffer.from("netplus host-agent staged update artifact");
const NOW = Date.now();
const PUBLISHED = new Date(NOW - 60_000).toISOString();
const EXPIRES = new Date(NOW + 24 * 60 * 60 * 1000).toISOString();

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const PRIVATE_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const KEY_ID = "update-agent-test-1";

const tempDirs: string[] = [];
const servers: Array<{ close: () => Promise<void> }> = [];

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function stageDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "netplus-update-stage-"));
  tempDirs.push(dir);
  return dir;
}

async function artifactServer(body: Buffer = ARTIFACT, headers: Record<string, string> = {}): Promise<string> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-length": String(body.length), ...headers });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  servers.push({
    close: () =>
      new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  });
  return `http://127.0.0.1:${port}/artifact.bin`;
}

function unsigned(
  url: string,
  overrides: Partial<UnsignedUpdateManifest> = {},
  artifact: Partial<UpdateManifestArtifact> = {},
): UnsignedUpdateManifest {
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
      url,
      size: ARTIFACT.length,
      sha256: sha256(ARTIFACT),
      ...artifact,
    },
    keyId: KEY_ID,
    ...overrides,
  };
}

function manifest(url: string, overrides: Partial<UnsignedUpdateManifest> = {}, artifact: Partial<UpdateManifestArtifact> = {}) {
  return signUpdateManifest(unsigned(url, overrides, artifact), PRIVATE_PEM);
}

function stager(dir: string, overrides: Partial<ConstructorParameters<typeof UpdateStager>[0]> = {}) {
  return new UpdateStager({
    stageDir: dir,
    keyRing: { keys: { [KEY_ID]: PUBLIC_PEM } },
    platform: "win32",
    arch: "x64",
    channel: "stable",
    allowHttp: true,
    ...overrides,
  });
}

afterAll(async () => {
  await Promise.all(servers.map((server) => server.close().catch(() => undefined)));
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("host-agent staged update download", () => {
  it("downloads, verifies and stages an artifact without applying it", async () => {
    const dir = await stageDir();
    const url = await artifactServer();
    const result = await stager(dir).stage({ manifest: manifest(url), currentVersion: "0.1.0" });

    expect(result.status).toBe("staged");
    expect(result.apply).toBe("deferred");
    expect(result.version).toBe("0.1.1");
    expect(result.keyId).toBe(KEY_ID);
    expect(result.artifactPath.startsWith(dir)).toBe(true);
    expect(await readFile(result.artifactPath)).toEqual(ARTIFACT);

    const marker = JSON.parse(await readFile(result.markerPath, "utf8")) as Record<string, unknown>;
    expect(marker).toMatchObject({ status: "staged", apply: "deferred", version: "0.1.1" });
    expect(marker.artifactFile).toBe(result.artifactFile);
    const names = await readdir(dir);
    expect(names).toContain(result.artifactFile);
    expect(names).toContain(result.markerPath.split(/[\\/]/).pop());
    expect(names.some((name) => name.startsWith(".download-"))).toBe(false);
  });

  it("rejects an artifact whose bytes do not match the signed hash", async () => {
    const dir = await stageDir();
    const tampered = Buffer.from(ARTIFACT);
    tampered[4] = tampered[4]! ^ 0x01;
    const url = await artifactServer(tampered);
    await expect(stager(dir).stage({ manifest: manifest(url), currentVersion: "0.1.0" })).rejects.toMatchObject({
      code: "artifact_hash_mismatch",
    });
    const names = await readdir(dir).catch(() => [] as string[]);
    expect(names.filter((name) => name.startsWith("staged-"))).toEqual([]);
    expect(names.filter((name) => name.startsWith("artifact-"))).toEqual([]);
  });

  it("rejects a truncated or oversized artifact response", async () => {
    const shortDir = await stageDir();
    const shortUrl = await artifactServer(ARTIFACT.subarray(0, ARTIFACT.length - 3));
    await expect(stager(shortDir).stage({ manifest: manifest(shortUrl), currentVersion: "0.1.0" })).rejects.toMatchObject({
      code: "artifact_size_mismatch",
    });

    const longDir = await stageDir();
    const longUrl = await artifactServer(Buffer.concat([ARTIFACT, Buffer.from("extra")]));
    await expect(stager(longDir).stage({ manifest: manifest(longUrl), currentVersion: "0.1.0" })).rejects.toMatchObject({
      code: "artifact_size_mismatch",
    });
    expect((await readdir(longDir).catch(() => [] as string[])).filter((name) => name.startsWith("artifact-"))).toEqual([]);
  });

  it("rejects a wrong signature before making any network request", async () => {
    const dir = await stageDir();
    let requests = 0;
    const server = createServer((_req, res) => {
      requests++;
      res.writeHead(200);
      res.end(ARTIFACT);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    servers.push({
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    });

    const other = generateKeyPairSync("ed25519");
    const forged = signUpdateManifest(
      unsigned(`http://127.0.0.1:${port}/artifact.bin`),
      other.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    );
    await expect(stager(dir).stage({ manifest: forged, currentVersion: "0.1.0" })).rejects.toMatchObject({
      code: "bad_signature",
    });
    expect(requests).toBe(0);
  });

  it("rejects an expired manifest", async () => {
    const dir = await stageDir();
    const url = await artifactServer();
    const expired = signUpdateManifest(
      unsigned(url, {
        version: "0.1.2",
        publishedAt: new Date(NOW - 120_000).toISOString(),
        expiresAt: new Date(NOW - 60_000).toISOString(),
      }),
      PRIVATE_PEM,
    );
    await expect(stager(dir).stage({ manifest: expired, currentVersion: "0.1.0" })).rejects.toMatchObject({
      code: "expired",
    });
  });

  it("refuses to stage an older version over a newer staged one", async () => {
    const dir = await stageDir();
    const url = await artifactServer();
    await stager(dir).stage({
      manifest: manifest(url, { version: "0.2.0" }),
      currentVersion: "0.1.0",
    });
    await expect(
      stager(dir).stage({ manifest: manifest(url, { version: "0.1.1" }), currentVersion: "0.1.0" }),
    ).rejects.toMatchObject({ code: "staged_version_ahead" });
  });

  it("is idempotent for an already verified staged version", async () => {
    const dir = await stageDir();
    const url = await artifactServer();
    const first = await stager(dir).stage({ manifest: manifest(url), currentVersion: "0.1.0" });
    const second = await stager(dir).stage({ manifest: manifest(url), currentVersion: "0.1.0" });
    expect(second.markerPath).toBe(first.markerPath);
    expect(second.artifactPath).toBe(first.artifactPath);
    const artifacts = (await readdir(dir)).filter((name) => name.startsWith("artifact-"));
    expect(artifacts).toHaveLength(1);
  });

  it("refuses plain HTTP to a non-loopback artifact host unless explicitly allowed", async () => {
    const dir = await stageDir();
    const remote = manifest("http://updates.example.test/netplus.bin");
    await expect(stager(dir, { allowHttp: false }).stage({ manifest: remote, currentVersion: "0.1.0" })).rejects.toBeInstanceOf(
      UpdateStageError,
    );
    await expect(stager(dir, { allowHttp: false }).stage({ manifest: remote, currentVersion: "0.1.0" })).rejects.toMatchObject({
      code: "unsupported_transport",
    });
  });

  it("re-loads a staged update by re-verifying the manifest and artifact", async () => {
    const dir = await stageDir();
    const url = await artifactServer();
    await stager(dir).stage({ manifest: manifest(url, { version: "0.1.1" }), currentVersion: "0.1.0" });
    await stager(dir).stage({ manifest: manifest(url, { version: "0.1.2" }), currentVersion: "0.1.0" });

    const loaded = await loadVerifiedStagedUpdate(
      { stageDir: dir, keyRing: { keys: { [KEY_ID]: PUBLIC_PEM } }, platform: "win32", arch: "x64", channel: "stable" },
      { installedVersion: "0.1.0", now: NOW },
    );

    expect(loaded.manifest.version).toBe("0.1.2");
    expect(loaded.stagedFromVersion).toBe("0.1.0");
    expect(await readFile(loaded.artifactPath)).toEqual(ARTIFACT);
  });

  it("quarantines an artifact mutated after staging", async () => {
    const dir = await stageDir();
    const url = await artifactServer();
    const staged = await stager(dir).stage({ manifest: manifest(url), currentVersion: "0.1.0" });
    const bytes = Buffer.from(await readFile(staged.artifactPath));
    bytes[0] = bytes[0]! ^ 0xff;
    await writeFile(staged.artifactPath, bytes);

    await expect(
      loadVerifiedStagedUpdate(
        { stageDir: dir, keyRing: { keys: { [KEY_ID]: PUBLIC_PEM } }, platform: "win32", arch: "x64", channel: "stable" },
        { installedVersion: "0.1.0", now: NOW },
      ),
    ).rejects.toMatchObject({ code: "artifact_hash_mismatch" });

    const quarantined = await readdir(join(dir, "quarantine"));
    expect(quarantined).toHaveLength(1);
    const reason = await readFile(join(dir, "quarantine", quarantined[0]!, "reason.txt"), "utf8");
    expect(reason).toContain("artifact_hash_mismatch");
  });

  it("rejects a revoked update key at load time", async () => {
    const dir = await stageDir();
    const url = await artifactServer();
    await stager(dir).stage({ manifest: manifest(url), currentVersion: "0.1.0" });

    await expect(
      loadVerifiedStagedUpdate(
        {
          stageDir: dir,
          keyRing: { keys: { [KEY_ID]: PUBLIC_PEM }, revoked: [KEY_ID] },
          platform: "win32",
          arch: "x64",
          channel: "stable",
        },
        { installedVersion: "0.1.0", now: NOW },
      ),
    ).rejects.toMatchObject({ code: "revoked_key" });
  });

  it("rejects a rollback target below the manifest floor at load time", async () => {
    const dir = await stageDir();
    const url = await artifactServer();
    await stager(dir).stage({
      manifest: manifest(url, { version: "0.1.2", rollbackFloor: "0.1.1" }),
      currentVersion: "0.1.0",
    });

    await expect(
      loadVerifiedStagedUpdate(
        { stageDir: dir, keyRing: { keys: { [KEY_ID]: PUBLIC_PEM } }, platform: "win32", arch: "x64", channel: "stable" },
        { installedVersion: "0.1.0", now: NOW },
      ),
    ).rejects.toMatchObject({ code: "rollback_target_below_floor" });
  });

  it("does not leave a partial artifact when the download is interrupted", async () => {
    const dir = await stageDir();
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-length": String(ARTIFACT.length) });
      res.write(ARTIFACT.subarray(0, 5));
      res.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    servers.push({ close: () => new Promise<void>((resolve) => server.close(() => resolve())) });
    const interrupted = manifest(`http://127.0.0.1:${port}/artifact.bin`);
    await expect(stager(dir).stage({ manifest: interrupted, currentVersion: "0.1.0" })).rejects.toMatchObject({
      code: "download_failed",
    });
    const names = await readdir(dir).catch(() => [] as string[]);
    expect(names.filter((name) => name.startsWith(".download-"))).toEqual([]);
    expect(names.filter((name) => name.startsWith("artifact-"))).toEqual([]);
  });
});
