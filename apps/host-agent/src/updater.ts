/**
 * Host-agent staged update download (SEC-012 / P-016).
 *
 * This module deliberately stops after a verified artifact and a staged
 * marker are on disk. It never replaces the running agent, restarts a service,
 * executes downloaded bytes or shells out to an installer. Service-safe apply
 * and rollback belong to P-041; Windows Authenticode remains P-022.
 *
 * Order of operations:
 *   1. verify the signed manifest (signature, key ring, expiry, target,
 *      version floor, installed-version arithmetic)
 *   2. refuse plain HTTP unless explicitly allowed
 *   3. stream the artifact to a temp file with a hard size cap
 *   4. hash while streaming; compare the final size and SHA-256
 *   5. rename the verified bytes and write a staged marker atomically
 *
 * Any failure removes the partial file. A stale higher staged version blocks
 * staging a lower version (anti-rollback at the staging layer as well).
 */
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, mkdir, open, readFile, readdir, rename, rm, stat, writeFile, type FileHandle } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  MAX_UPDATE_ARTIFACT_BYTES,
  UPDATE_PRODUCT,
  compareSemver,
  verifyUpdateManifest,
  type UpdateArch,
  type UpdateChannel,
  type UpdateKeyRing,
  type UpdateManifest,
  type UpdatePlatform,
  type UpdateVerifyFailureCode,
} from "../../../packages/shared/src/update-manifest.js";

export type UpdateStageErrorCode =
  | UpdateVerifyFailureCode
  | "unsupported_transport"
  | "unsupported_target"
  | "artifact_too_large"
  | "download_failed"
  | "staged_version_ahead"
  | "io_error";

export class UpdateStageError extends Error {
  constructor(
    public readonly code: UpdateStageErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "UpdateStageError";
  }
}

export interface StagedUpdateMarker {
  schemaVersion: 1;
  product: typeof UPDATE_PRODUCT;
  status: "staged";
  /** Explicit: this build does not apply or restart anything (P-041). */
  apply: "deferred";
  version: string;
  channel: string;
  platform: string;
  arch: string;
  keyId: string;
  signature: string;
  artifactFile: string;
  artifact: { url: string; size: number; sha256: string };
  manifest: UpdateManifest;
  currentVersion: string;
  stagedAt: string;
}

export interface StagedUpdate extends StagedUpdateMarker {
  markerPath: string;
  artifactPath: string;
}

export interface UpdateStagerOptions {
  stageDir: string;
  keyRing: UpdateKeyRing;
  platform?: UpdatePlatform;
  arch?: UpdateArch;
  channel?: UpdateChannel;
  /** Lab/dev only: allow plain HTTP. HTTPS is always preferred. */
  allowHttp?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxBytes?: number;
  downloadTimeoutMs?: number;
}

export interface StageUpdateInput {
  manifest: string | unknown;
  currentVersion: string;
  channel?: UpdateChannel;
}

function supportedPlatform(): UpdatePlatform {
  if (process.platform === "win32" || process.platform === "linux" || process.platform === "darwin") {
    return process.platform;
  }
  throw new UpdateStageError("unsupported_target", `Unsupported update platform: ${process.platform}`);
}

function supportedArch(): UpdateArch {
  if (process.arch === "x64" || process.arch === "arm64") return process.arch;
  throw new UpdateStageError("unsupported_target", `Unsupported update architecture: ${process.arch}`);
}

export function safeVersion(version: string): string {
  return version.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64);
}

export async function hashFile(path: string): Promise<{ size: number; sha256: string }> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    const buffer = chunk as Buffer;
    size += buffer.byteLength;
    hash.update(buffer);
  }
  return { size, sha256: hash.digest("hex") };
}

export function isMarker(value: unknown): value is StagedUpdateMarker {
  if (!value || typeof value !== "object") return false;
  const marker = value as Partial<StagedUpdateMarker>;
  return (
    marker.schemaVersion === 1 &&
    marker.product === UPDATE_PRODUCT &&
    marker.status === "staged" &&
    marker.apply === "deferred" &&
    typeof marker.version === "string" &&
    typeof marker.channel === "string" &&
    typeof marker.platform === "string" &&
    typeof marker.arch === "string" &&
    typeof marker.artifactFile === "string" &&
    typeof marker.manifest === "object" &&
    marker.manifest !== null
  );
}

export function safeArtifactFile(name: string): boolean {
  return basename(name) === name && /^artifact-[A-Za-z0-9._-]+\.bin$/.test(name);
}

export async function readStagedMarkers(
  stageDir: string,
): Promise<Array<{ marker: StagedUpdateMarker; markerPath: string }>> {
  let names: string[];
  try {
    names = await readdir(stageDir);
  } catch {
    return [];
  }
  const markers: Array<{ marker: StagedUpdateMarker; markerPath: string }> = [];
  for (const name of names) {
    if (!name.startsWith("staged-") || !name.endsWith(".json")) continue;
    const markerPath = join(stageDir, name);
    try {
      const parsed = JSON.parse(await readFile(markerPath, "utf8")) as unknown;
      if (isMarker(parsed)) markers.push({ marker: parsed, markerPath });
    } catch {
      // A corrupt marker is ignored; it can never select an artifact.
    }
  }
  return markers;
}

export class UpdateStager {
  private readonly stageDir: string;
  private readonly keyRing: UpdateKeyRing;
  private readonly platform: UpdatePlatform;
  private readonly arch: UpdateArch;
  private readonly channel: UpdateChannel;
  private readonly allowHttp: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly maxBytes: number;
  private readonly downloadTimeoutMs: number;

  constructor(options: UpdateStagerOptions) {
    this.stageDir = options.stageDir;
    this.keyRing = options.keyRing;
    this.platform = options.platform ?? supportedPlatform();
    this.arch = options.arch ?? supportedArch();
    this.channel = options.channel ?? "stable";
    this.allowHttp = options.allowHttp ?? false;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.maxBytes = Math.min(options.maxBytes ?? 1024 * 1024 * 1024, MAX_UPDATE_ARTIFACT_BYTES);
    this.downloadTimeoutMs = options.downloadTimeoutMs ?? 60_000;
  }

  private readMarkers(): Promise<Array<{ marker: StagedUpdateMarker; markerPath: string }>> {
    return readStagedMarkers(this.stageDir);
  }

  private async removeStaged(markerPath: string, marker: StagedUpdateMarker): Promise<void> {
    if (safeArtifactFile(marker.artifactFile)) {
      await rm(join(this.stageDir, marker.artifactFile), { force: true }).catch(() => undefined);
    }
    await rm(markerPath, { force: true }).catch(() => undefined);
  }

  private assertTransport(rawUrl: string): void {
    const url = new URL(rawUrl);
    if (url.protocol === "https:") return;
    if (url.protocol === "http:") {
      const loopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
      if (this.allowHttp || loopback) return;
    }
    throw new UpdateStageError("unsupported_transport", "Update artifacts must be served over HTTPS");
  }

  async stage(input: StageUpdateInput): Promise<StagedUpdate> {
    const verification = verifyUpdateManifest(input.manifest, {
      keyRing: this.keyRing,
      now: this.now(),
      expected: {
        channel: input.channel ?? this.channel,
        platform: this.platform,
        arch: this.arch,
        installedVersion: input.currentVersion,
      },
    });
    if (!verification.ok) throw new UpdateStageError(verification.code, verification.message);
    const manifest = verification.manifest;

    if (manifest.artifact.size > this.maxBytes) {
      throw new UpdateStageError("artifact_too_large", `Artifact is larger than the staging limit (${this.maxBytes} bytes)`);
    }
    this.assertTransport(manifest.artifact.url);

    await mkdir(this.stageDir, { recursive: true, mode: 0o700 }).catch((error: unknown) => {
      throw new UpdateStageError("io_error", `Cannot create the update staging directory: ${(error as Error).message}`);
    });
    await chmod(this.stageDir, 0o700).catch(() => undefined);

    const existing = await this.readMarkers();
    for (const { marker, markerPath } of existing) {
      if (marker.channel !== manifest.channel || marker.platform !== manifest.platform || marker.arch !== manifest.arch) continue;
      let comparison: number;
      try {
        comparison = compareSemver(marker.version, manifest.version);
      } catch {
        continue;
      }
      if (comparison > 0) {
        throw new UpdateStageError(
          "staged_version_ahead",
          `A newer update (${marker.version}) is already staged; refusing to replace it with ${manifest.version}`,
        );
      }
      if (comparison === 0 && marker.signature === manifest.signature && safeArtifactFile(marker.artifactFile)) {
        const artifactPath = join(this.stageDir, marker.artifactFile);
        try {
          const info = await stat(artifactPath);
          const digest = await hashFile(artifactPath);
          if (info.size === manifest.artifact.size && digest.sha256 === manifest.artifact.sha256) {
            return { ...marker, markerPath, artifactPath };
          }
        } catch {
          // Missing/corrupt artifact: replace it below.
        }
      }
      if (comparison === 0) await this.removeStaged(markerPath, marker);
    }

    const artifactFile = `artifact-${safeVersion(manifest.version)}-${manifest.artifact.sha256.slice(0, 12)}.bin`;
    const artifactPath = join(this.stageDir, artifactFile);
    const markerPath = join(
      this.stageDir,
      `staged-${safeVersion(manifest.version)}-${manifest.platform}-${manifest.arch}-${manifest.channel}.json`,
    );
    const tempPath = join(this.stageDir, `.download-${randomBytes(8).toString("hex")}.tmp`);

    let handle: FileHandle | undefined;
    try {
      handle = await open(tempPath, "wx", 0o600);
    } catch (error) {
      throw new UpdateStageError("io_error", `Cannot create the update temp file: ${(error as Error).message}`);
    }
    const file = handle;

    let downloaded = 0;
    const hash = createHash("sha256");
    let cleaned = false;
    const cleanup = async (): Promise<void> => {
      if (cleaned) return;
      cleaned = true;
      await handle?.close().catch(() => undefined);
      await rm(tempPath, { force: true }).catch(() => undefined);
    };

    try {
      let response: Response;
      try {
        response = await this.fetchImpl(manifest.artifact.url, {
          method: "GET",
          redirect: "error",
          headers: { accept: "application/octet-stream" },
          signal: AbortSignal.timeout(this.downloadTimeoutMs),
        });
      } catch (error) {
        throw new UpdateStageError("download_failed", `Update download failed: ${(error as Error).message}`);
      }
      if (!response.ok || !response.body) {
        throw new UpdateStageError("download_failed", `Update download returned HTTP ${response.status}`);
      }
      const declaredLength = response.headers.get("content-length");
      if (declaredLength !== null) {
        const declared = Number(declaredLength);
        if (!Number.isSafeInteger(declared) || declared !== manifest.artifact.size) {
          throw new UpdateStageError(
            "artifact_size_mismatch",
            `Server declared ${declaredLength} bytes but the manifest requires ${manifest.artifact.size}`,
          );
        }
      }

      const reader = response.body.getReader();
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          const value = chunk.value;
          downloaded += value.byteLength;
          if (downloaded > manifest.artifact.size) {
            throw new UpdateStageError(
              "artifact_size_mismatch",
              `Artifact exceeded the signed size of ${manifest.artifact.size} bytes`,
            );
          }
          hash.update(value);
          await file.write(value);
        }
      } catch (error) {
        await reader.cancel().catch(() => undefined);
        if (error instanceof UpdateStageError) throw error;
        throw new UpdateStageError("download_failed", `Update download was interrupted: ${(error as Error).message}`);
      }

      if (downloaded !== manifest.artifact.size) {
        throw new UpdateStageError(
          "artifact_size_mismatch",
          `Downloaded ${downloaded} bytes but the manifest requires ${manifest.artifact.size}`,
        );
      }
      const digest = hash.digest("hex");
      if (digest !== manifest.artifact.sha256) {
        throw new UpdateStageError("artifact_hash_mismatch", "Downloaded artifact SHA-256 does not match the signed manifest");
      }

      await file.sync().catch(() => undefined);
      await file.close();
      handle = undefined;
      await chmod(tempPath, 0o600).catch(() => undefined);
      try {
        await rename(tempPath, artifactPath);
      } catch {
        await rm(artifactPath, { force: true });
        await rename(tempPath, artifactPath);
      }

      const marker: StagedUpdateMarker = {
        schemaVersion: 1,
        product: UPDATE_PRODUCT,
        status: "staged",
        apply: "deferred",
        version: manifest.version,
        channel: manifest.channel,
        platform: manifest.platform,
        arch: manifest.arch,
        keyId: manifest.keyId,
        signature: manifest.signature,
        artifactFile,
        artifact: { ...manifest.artifact },
        manifest,
        currentVersion: input.currentVersion,
        stagedAt: new Date(this.now()).toISOString(),
      };
      const tempMarker = `${markerPath}.${randomBytes(4).toString("hex")}.tmp`;
      try {
        await writeFile(tempMarker, `${JSON.stringify(marker, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
        await chmod(tempMarker, 0o600).catch(() => undefined);
        await rename(tempMarker, markerPath);
      } catch (error) {
        await rm(tempMarker, { force: true }).catch(() => undefined);
        await rm(artifactPath, { force: true }).catch(() => undefined);
        throw new UpdateStageError("io_error", `Cannot write the staged update marker: ${(error as Error).message}`);
      }
      return { ...marker, markerPath, artifactPath };
    } catch (error) {
      await cleanup();
      if (error instanceof UpdateStageError) throw error;
      throw new UpdateStageError("io_error", (error as Error).message);
    }
  }
}
