/**
 * Signed update release service (SEC-012 / P-016).
 *
 * The control plane never hosts update bytes. An administrator publishes a
 * manifest that was signed offline with a dedicated Ed25519 update key, the
 * service verifies that signature against a pinned key ring, and the public
 * resolve endpoint re-verifies the stored document before serving it. Anyone
 * who can write the database therefore cannot mint a valid release without the
 * private key.
 *
 * Key ring configuration (environment; no config.ts edit is required):
 *   NETPLUS_UPDATE_PUBLIC_KEYS
 *     JSON object { "<keyId>": "<Ed25519 SPKI PEM>" } or
 *     { "keys": { ... }, "revoked": ["old-key-id"] }
 *   NETPLUS_UPDATE_REVOKED_KEYS
 *     Comma-separated key ids, merged with the structured `revoked` array.
 *
 * With no key configured, publish is denied with 503 and the public endpoint
 * resolves nothing. This is intentionally fail-closed.
 */
import { createPublicKey } from "node:crypto";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { ApiError, badRequest, conflict, notFound, serviceUnavailable } from "../lib/errors.js";
import { sha256Hex } from "../lib/crypto.js";
import {
  UPDATE_ARCHES,
  UPDATE_CHANNELS,
  UPDATE_PLATFORMS,
  UpdateManifestSchema,
  compareSemver,
  isValidSemver,
  verifyUpdateArtifact,
  verifyUpdateManifest,
  type UpdateArch,
  type UpdateChannel,
  type UpdateKeyRing,
  type UpdateManifest,
  type UpdatePlatform,
} from "../../../../packages/shared/src/update-manifest.js";

export type { UpdateKeyRing } from "../../../../packages/shared/src/update-manifest.js";

const KEY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_VERIFY_ARTIFACT_BYTES = 256 * 1024;
const MAX_VERIFY_ARTIFACT_BASE64 = Math.ceil(MAX_VERIFY_ARTIFACT_BYTES / 3) * 4;

export const UpdateReleasePublishSchema = z.strictObject({
  manifest: UpdateManifestSchema,
  rolloutPercent: z.number().int().min(0).max(100).default(100),
  /**
   * Optional small artifact bytes for verification only. They are hashed and
   * discarded, never stored or served. Useful for release-pipeline smoke tests.
   */
  artifactContentBase64: z.string().max(MAX_VERIFY_ARTIFACT_BASE64).optional(),
});

export interface UpdateReleasePublishInput {
  manifest: UpdateManifest;
  rolloutPercent?: number;
  artifactContentBase64?: string;
}

export interface UpdateActor {
  id: string;
  label: string;
}

export interface UpdateKeyRingState {
  keyRing: UpdateKeyRing;
  configured: boolean;
  error?: string;
}

/** Load the pinned update key ring from environment variables. */
export function loadUpdateKeyRing(env: NodeJS.ProcessEnv = process.env): UpdateKeyRingState {
  const revoked = new Set<string>();
  const rawRevoked = env.NETPLUS_UPDATE_REVOKED_KEYS?.trim();
  if (rawRevoked) {
    for (const entry of rawRevoked.split(",")) {
      const id = entry.trim();
      if (id) revoked.add(id);
    }
  }

  const raw = env.NETPLUS_UPDATE_PUBLIC_KEYS?.trim();
  if (!raw) return { keyRing: { keys: {}, revoked: [...revoked] }, configured: false };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      keyRing: { keys: {}, revoked: [...revoked] },
      configured: false,
      error: "NETPLUS_UPDATE_PUBLIC_KEYS is not valid JSON",
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { keyRing: { keys: {}, revoked: [...revoked] }, configured: false, error: "NETPLUS_UPDATE_PUBLIC_KEYS must be a JSON object" };
  }

  let keys: Record<string, string> = {};
  const container = parsed as Record<string, unknown>;
  if (container.keys !== undefined) {
    if (!container.keys || typeof container.keys !== "object" || Array.isArray(container.keys)) {
      return {
        keyRing: { keys: {}, revoked: [...revoked] },
        configured: false,
        error: "NETPLUS_UPDATE_PUBLIC_KEYS.keys must be an object",
      };
    }
    keys = container.keys as Record<string, string>;
    if (Array.isArray(container.revoked)) {
      for (const entry of container.revoked) {
        if (typeof entry === "string" && entry.trim()) revoked.add(entry.trim());
      }
    }
  } else {
    keys = container as Record<string, string>;
  }

  for (const [keyId, pem] of Object.entries(keys)) {
    if (!KEY_ID_PATTERN.test(keyId) || typeof pem !== "string" || !pem.includes("BEGIN PUBLIC KEY")) {
      return {
        keyRing: { keys: {}, revoked: [...revoked] },
        configured: false,
        error: `Update key ${JSON.stringify(keyId)} is not a valid key id/PEM pair`,
      };
    }
    try {
      const key = createPublicKey(pem);
      if (key.asymmetricKeyType !== "ed25519") throw new Error("not Ed25519");
    } catch {
      return {
        keyRing: { keys: {}, revoked: [...revoked] },
        configured: false,
        error: `Update key ${JSON.stringify(keyId)} is not an Ed25519 public key`,
      };
    }
  }

  return { keyRing: { keys, revoked: [...revoked] }, configured: Object.keys(keys).length > 0 };
}

export interface UpdateServiceOptions {
  keyRing?: UpdateKeyRing;
  env?: NodeJS.ProcessEnv;
  /** Lab/dev only: allow a non-loopback plain-HTTP artifact URL. */
  allowHttpArtifactUrl?: boolean;
  now?: () => number;
}

interface UpdateReleaseRow {
  id: string;
  org_id: string;
  manifest: UpdateManifest;
  signature: string;
  key_id: string;
  channel: string;
  version: string;
  platform: string;
  arch: string;
  min_version: string;
  rollback_floor: string;
  artifact_url: string;
  artifact_size: string;
  artifact_sha256: string;
  status: string;
  rollout_percent: number;
  expires_at: Date;
  published_at: Date;
  revoked_at: Date | null;
  revoked_by: string | null;
  revoke_reason: string;
  created_by: string | null;
  created_at: Date;
}

export interface UpdateReleaseView {
  id: string;
  version: string;
  channel: string;
  platform: string;
  arch: string;
  minVersion: string;
  rollbackFloor: string;
  status: string;
  rolloutPercent: number;
  keyId: string;
  signature: string;
  manifest: UpdateManifest;
  artifact: { url: string; size: number; sha256: string };
  publishedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokeReason: string;
  createdBy: string | null;
  createdAt: string;
}

export interface PublicUpdateRelease {
  manifest: UpdateManifest;
  signature: string;
  keyId: string;
  version: string;
  channel: string;
  platform: string;
  arch: string;
  minVersion: string;
  rollbackFloor: string;
  artifact: { url: string; size: number; sha256: string };
  publishedAt: string;
  expiresAt: string;
  rolloutPercent: number;
}

export interface UpdateCheckInput {
  channel: UpdateChannel;
  platform: UpdatePlatform;
  arch: UpdateArch;
  currentVersion?: string;
  clientId?: string;
  orgSlug?: string;
}

export interface UpdateCheckResult {
  update: PublicUpdateRelease | null;
  reason: string | null;
  latestVersion?: string;
}

export interface UpdateReleaseFilters {
  status?: "draft" | "published" | "revoked";
  channel?: UpdateChannel;
  platform?: UpdatePlatform;
  arch?: UpdateArch;
}

export interface UpdateListResult {
  releases: UpdateReleaseView[];
  configuration: {
    configured: boolean;
    keyIds: string[];
    revoked: string[];
    error?: string;
  };
}

export interface UpdateRevokeResult {
  release: UpdateReleaseView;
  changed: boolean;
}

function toView(row: UpdateReleaseRow): UpdateReleaseView {
  return {
    id: row.id,
    version: row.version,
    channel: row.channel,
    platform: row.platform,
    arch: row.arch,
    minVersion: row.min_version,
    rollbackFloor: row.rollback_floor,
    status: row.status,
    rolloutPercent: row.rollout_percent,
    keyId: row.key_id,
    signature: row.signature,
    manifest: row.manifest,
    artifact: {
      url: row.artifact_url,
      size: Number(row.artifact_size),
      sha256: row.artifact_sha256,
    },
    publishedAt: row.published_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    revokeReason: row.revoke_reason,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
  };
}

function toPublicView(row: UpdateReleaseRow): PublicUpdateRelease {
  return {
    manifest: row.manifest,
    signature: row.signature,
    keyId: row.key_id,
    version: row.version,
    channel: row.channel,
    platform: row.platform,
    arch: row.arch,
    minVersion: row.min_version,
    rollbackFloor: row.rollback_floor,
    artifact: {
      url: row.artifact_url,
      size: Number(row.artifact_size),
      sha256: row.artifact_sha256,
    },
    publishedAt: row.published_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    rolloutPercent: row.rollout_percent,
  };
}

function changedSincePublish(row: UpdateReleaseRow): boolean {
  const manifest = row.manifest;
  return (
    !manifest ||
    row.signature !== manifest.signature ||
    row.key_id !== manifest.keyId ||
    row.version !== manifest.version ||
    row.channel !== manifest.channel ||
    row.platform !== manifest.platform ||
    row.arch !== manifest.arch ||
    row.min_version !== manifest.minVersion ||
    row.rollback_floor !== manifest.rollbackFloor ||
    row.artifact_url !== manifest.artifact.url ||
    Number(row.artifact_size) !== manifest.artifact.size ||
    row.artifact_sha256 !== manifest.artifact.sha256 ||
    row.expires_at.getTime() !== Date.parse(manifest.expiresAt)
  );
}

export class UpdateService {
  private readonly db: Db;
  private readonly keyRing: UpdateKeyRing;
  private readonly configured: boolean;
  private readonly configurationError?: string;
  private readonly allowHttpArtifactUrl: boolean;
  private readonly now: () => number;

  constructor(db: Db, options: UpdateServiceOptions = {}) {
    this.db = db;
    this.now = options.now ?? Date.now;
    this.allowHttpArtifactUrl = options.allowHttpArtifactUrl ?? false;
    if (options.keyRing) {
      this.keyRing = options.keyRing;
      this.configured = Object.keys(options.keyRing.keys).length > 0;
      this.configurationError = undefined;
    } else {
      const state = loadUpdateKeyRing(options.env ?? process.env);
      this.keyRing = state.keyRing;
      this.configured = state.configured;
      this.configurationError = state.error;
    }
  }

  status(): UpdateListResult["configuration"] {
    return {
      configured: this.configured,
      keyIds: Object.keys(this.keyRing.keys),
      revoked: [...(this.keyRing.revoked ?? [])],
      ...(this.configurationError ? { error: this.configurationError } : {}),
    };
  }

  private assertConfigured(): void {
    if (this.configurationError) {
      throw serviceUnavailable("پیکربندی کلیدهای امضای به‌روزرسانی نامعتبر است", "UPDATES_CONFIGURATION_INVALID");
    }
    if (!this.configured) {
      throw serviceUnavailable("هیچ کلید امضای به‌روزرسانی پیکربندی نشده است", "UPDATES_NOT_CONFIGURED");
    }
  }

  private assertArtifactUrlAllowed(raw: string): void {
    const url = new URL(raw);
    if (url.protocol !== "http:") return;
    const loopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    if (!this.allowHttpArtifactUrl && !loopback) {
      throw badRequest("نشانی بسته‌ی به‌روزرسانی باید HTTPS باشد", { reason: "artifact_url_requires_https" });
    }
  }

  private decodeArtifactContent(base64: string): Buffer {
    if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
      throw badRequest("محتوای بسته‌ی به‌روزرسانی Base64 معتبر نیست", { reason: "invalid_base64" });
    }
    const bytes = Buffer.from(base64, "base64");
    if (bytes.toString("base64") !== base64) {
      throw badRequest("محتوای بسته‌ی به‌روزرسانی Base64 معتبر نیست", { reason: "invalid_base64" });
    }
    if (bytes.byteLength > MAX_VERIFY_ARTIFACT_BYTES) {
      throw badRequest("برای بررسی، فقط بسته‌های کوچک قابل ارسال‌اند", { reason: "artifact_too_large_to_verify" });
    }
    return bytes;
  }

  async publish(orgId: string, actor: UpdateActor, input: UpdateReleasePublishInput): Promise<UpdateReleaseView> {
    this.assertConfigured();
    const manifest = input.manifest;
    const verification = verifyUpdateManifest(manifest, {
      keyRing: this.keyRing,
      now: this.now(),
      expected: { product: "netplus" },
    });
    if (!verification.ok) {
      throw new ApiError(400, "UPDATE_MANIFEST_INVALID", "مانیفست به‌روزرسانی امضا/سیاست معتبر ندارد", {
        code: verification.code,
        reason: verification.message,
      });
    }
    this.assertArtifactUrlAllowed(manifest.artifact.url);

    if (input.artifactContentBase64) {
      const bytes = this.decodeArtifactContent(input.artifactContentBase64);
      const artifact = verifyUpdateArtifact(manifest, bytes);
      if (!artifact.ok) {
        throw new ApiError(400, "UPDATE_ARTIFACT_INVALID", "هش یا اندازه‌ی بسته با مانیفست امضاشده نمی‌خواند", {
          code: artifact.code,
          reason: artifact.message,
        });
      }
    }

    const publishedAt = new Date(this.now());
    const inserted = await this.db.query<UpdateReleaseRow>(
      `INSERT INTO update_releases
         (org_id, manifest, signature, key_id, channel, version, platform, arch,
          min_version, rollback_floor, artifact_url, artifact_size, artifact_sha256,
          status, rollout_percent, expires_at, published_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'published',$14,$15,$16,$17)
       ON CONFLICT (org_id, channel, platform, arch, version) DO NOTHING
       RETURNING *`,
      [
        orgId,
        JSON.stringify(manifest),
        manifest.signature,
        manifest.keyId,
        manifest.channel,
        manifest.version,
        manifest.platform,
        manifest.arch,
        manifest.minVersion,
        manifest.rollbackFloor,
        manifest.artifact.url,
        manifest.artifact.size,
        manifest.artifact.sha256,
        input.rolloutPercent ?? 100,
        new Date(manifest.expiresAt),
        publishedAt,
        actor.id,
      ],
    );
    const row = inserted.rows[0];
    if (!row) {
      throw conflict("این نسخه برای همین کانال، سکو و معماری قبلاً ثبت شده است", "UPDATE_VERSION_EXISTS");
    }
    return toView(row);
  }

  async list(orgId: string, filters: UpdateReleaseFilters = {}): Promise<UpdateListResult> {
    const clauses = ["org_id=$1"];
    const values: unknown[] = [orgId];
    if (filters.status) {
      values.push(filters.status);
      clauses.push(`status=$${values.length}`);
    }
    if (filters.channel) {
      values.push(filters.channel);
      clauses.push(`channel=$${values.length}`);
    }
    if (filters.platform) {
      values.push(filters.platform);
      clauses.push(`platform=$${values.length}`);
    }
    if (filters.arch) {
      values.push(filters.arch);
      clauses.push(`arch=$${values.length}`);
    }
    const result = await this.db.query<UpdateReleaseRow>(
      `SELECT * FROM update_releases
        WHERE ${clauses.join(" AND ")}
        ORDER BY created_at DESC
        LIMIT 200`,
      values,
    );
    return { releases: result.rows.map(toView), configuration: this.status() };
  }

  async revoke(orgId: string, id: string, actor: UpdateActor, reason: string): Promise<UpdateRevokeResult> {
    const revokedAt = new Date(this.now());
    const updated = await this.db.query<UpdateReleaseRow>(
      `UPDATE update_releases
          SET status='revoked', revoked_at=$3, revoked_by=$4, revoke_reason=$5, updated_at=now()
        WHERE id=$1 AND org_id=$2 AND status <> 'revoked'
        RETURNING *`,
      [id, orgId, revokedAt, actor.id, reason.slice(0, 500)],
    );
    if (updated.rows[0]) return { release: toView(updated.rows[0]), changed: true };

    const existing = await this.db.query<UpdateReleaseRow>(
      "SELECT * FROM update_releases WHERE id=$1 AND org_id=$2",
      [id, orgId],
    );
    if (!existing.rows[0]) throw notFound("نسخه‌ی به‌روزرسانی یافت نشد");
    return { release: toView(existing.rows[0]), changed: false };
  }

  private async resolveOrg(orgSlug?: string): Promise<{ orgId: string } | { reason: string }> {
    if (orgSlug) {
      const org = await this.db.query<{ id: string }>("SELECT id FROM organizations WHERE slug=$1", [orgSlug]);
      return org.rows[0] ? { orgId: org.rows[0].id } : { reason: "unknown_org" };
    }
    const published = await this.db.query<{ org_id: string }>(
      "SELECT DISTINCT org_id FROM update_releases WHERE status='published' LIMIT 2",
    );
    if (published.rows.length === 0) return { reason: "no_release" };
    if (published.rows.length > 1) return { reason: "org_required" };
    return { orgId: published.rows[0]!.org_id };
  }

  async check(input: UpdateCheckInput): Promise<UpdateCheckResult> {
    if (!this.configured) return { update: null, reason: "not_configured" };

    const org = await this.resolveOrg(input.orgSlug);
    if ("reason" in org) return { update: null, reason: org.reason };

    const result = await this.db.query<UpdateReleaseRow>(
      `SELECT * FROM update_releases
        WHERE org_id=$1 AND channel=$2 AND platform=$3 AND arch=$4 AND status='published'
        ORDER BY published_at DESC
        LIMIT 50`,
      [org.orgId, input.channel, input.platform, input.arch],
    );
    if (result.rows.length === 0) return { update: null, reason: "no_release" };

    let rows: UpdateReleaseRow[];
    try {
      rows = [...result.rows].sort((left, right) => {
        const byVersion = compareSemver(right.version, left.version);
        if (byVersion !== 0) return byVersion;
        return right.published_at.getTime() - left.published_at.getTime();
      });
    } catch {
      return { update: null, reason: "release_invalid" };
    }

    // Fail closed on the newest row. Falling back to an older release after a
    // tampered/expired newest row would itself be a rollback.
    const row = rows[0]!;
    const verification = verifyUpdateManifest(row.manifest, {
      keyRing: this.keyRing,
      now: this.now(),
      expected: { channel: input.channel, platform: input.platform, arch: input.arch },
    });
    if (!verification.ok) {
      return {
        update: null,
        reason: verification.code === "expired" ? "release_expired" : "release_invalid",
        latestVersion: row.version,
      };
    }
    if (changedSincePublish(row)) {
      return { update: null, reason: "release_invalid", latestVersion: row.version };
    }

    if (input.currentVersion !== undefined) {
      if (!isValidSemver(input.currentVersion)) throw badRequest("نسخه‌ی فعلی باید نسخه‌ی معنایی معتبر باشد");
      if (compareSemver(row.manifest.version, input.currentVersion) <= 0) {
        return { update: null, reason: "up_to_date", latestVersion: row.version };
      }
      if (compareSemver(input.currentVersion, row.manifest.minVersion) < 0) {
        return { update: null, reason: "below_min_version", latestVersion: row.version };
      }
    }

    if (row.rollout_percent < 100) {
      if (!input.clientId) return { update: null, reason: "rollout_client_id_required", latestVersion: row.version };
      const bucket = Number.parseInt(sha256Hex(`${input.clientId}:${row.manifest.version}`).slice(0, 8), 16) % 100;
      if (bucket >= row.rollout_percent) {
        return { update: null, reason: "rollout_not_selected", latestVersion: row.version };
      }
    }

    return { update: toPublicView(row), reason: null };
  }
}
