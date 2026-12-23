import { createHash, generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { UpdateService } from "../../apps/api/src/services/updates.js";
import {
  signUpdateManifest,
  type UpdateManifest,
  type UnsignedUpdateManifest,
} from "../../packages/shared/src/update-manifest.js";

const ARTIFACT = Buffer.from("netplus fake update artifact");
const SUITE_NOW = Date.now();
const PUBLISHED_AT = new Date(SUITE_NOW - 60_000).toISOString();
const EXPIRES_AT = new Date(SUITE_NOW + 24 * 60 * 60 * 1000).toISOString();

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const PRIVATE_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const KEY_ID = "update-integration-1";

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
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
    publishedAt: PUBLISHED_AT,
    expiresAt: EXPIRES_AT,
    artifact: {
      url: "https://updates.example.test/netplus-0.1.1-x64.bin",
      size: ARTIFACT.length,
      sha256: sha256(ARTIFACT),
    },
    keyId: KEY_ID,
    ...overrides,
  };
}

function signed(overrides: Partial<UnsignedUpdateManifest> = {}): UpdateManifest {
  return signUpdateManifest(unsigned(overrides), PRIVATE_PEM);
}

function publishBody(manifest: UpdateManifest, extra: Record<string, unknown> = {}) {
  return { manifest, artifactContentBase64: ARTIFACT.toString("base64"), ...extra };
}

interface ReleaseView {
  id: string;
  version: string;
  channel: string;
  platform: string;
  arch: string;
  status: string;
  rolloutPercent: number;
  keyId: string;
  signature: string;
  manifest: UpdateManifest;
  artifact: { url: string; size: number; sha256: string };
}

interface CheckResponse {
  update: (ReleaseView & { manifest: UpdateManifest }) | null;
  reason: string | null;
}

describe("P-016 signed update releases", () => {
  let server: TestServer;
  let admin: TestClient;
  let stableRelease: ReleaseView;

  beforeAll(async () => {
    server = await createTestServer({}, {
      updateKeyRing: { keys: { [KEY_ID]: PUBLIC_PEM } },
    });
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
  });

  afterAll(async () => {
    await server.close();
  });

  it("denies the admin release list without a session", async () => {
    const anonymous = new TestClient(server.baseUrl);
    expect((await anonymous.get("/api/v1/admin/updates")).status).toBe(401);
  });

  it("publishes a signed release with a verified fake artifact", async () => {
    const response = await admin.post<{ release: ReleaseView }>("/api/v1/admin/updates", publishBody(signed()));
    expect(response.status, JSON.stringify(response.data)).toBe(201);
    stableRelease = response.data.release;
    expect(stableRelease.version).toBe("0.1.1");
    expect(stableRelease.status).toBe("published");
    expect(stableRelease.keyId).toBe(KEY_ID);
    expect(stableRelease.artifact).toEqual({
      url: "https://updates.example.test/netplus-0.1.1-x64.bin",
      size: ARTIFACT.length,
      sha256: sha256(ARTIFACT),
    });

    const audit = await server.db.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE action='update.release_published' AND object_id=$1",
      [stableRelease.id],
    );
    expect(audit.rowCount).toBe(1);
  });

  it("rejects a duplicate version for the same slot", async () => {
    const response = await admin.post<{ error: { code: string } }>("/api/v1/admin/updates", publishBody(signed()));
    expect(response.status).toBe(409);
  });

  it("rejects a manifest tampered after signing", async () => {
    const tampered = signed();
    tampered.version = "0.1.2";
    const response = await admin.post<{ error: { details: { code: string } } }>("/api/v1/admin/updates", {
      manifest: tampered,
    });
    expect(response.status).toBe(400);
    expect(response.data.error.details.code).toBe("bad_signature");
  });

  it("rejects an unknown signing key and an expired manifest", async () => {
    const unknown = signUpdateManifest(unsigned({ keyId: "unknown-update-key" }), PRIVATE_PEM);
    const unknownResponse = await admin.post<{ error: { details: { code: string } } }>("/api/v1/admin/updates", {
      manifest: unknown,
    });
    expect(unknownResponse.status).toBe(400);
    expect(unknownResponse.data.error.details.code).toBe("unknown_key");

    const expired = signed({
      version: "0.1.3",
      publishedAt: new Date(SUITE_NOW - 10 * 60_000).toISOString(),
      expiresAt: new Date(SUITE_NOW - 60_000).toISOString(),
    });
    const expiredResponse = await admin.post<{ error: { details: { code: string } } }>("/api/v1/admin/updates", {
      manifest: expired,
    });
    expect(expiredResponse.status).toBe(400);
    expect(expiredResponse.data.error.details.code).toBe("expired");
  });

  it("rejects an artifact whose supplied bytes do not match the signed hash", async () => {
    const manifest = signed({ version: "0.1.4" });
    const tampered = Buffer.from(ARTIFACT);
    tampered[0] = tampered[0]! ^ 0xff;
    const response = await admin.post<{ error: { details: { code: string } } }>("/api/v1/admin/updates", {
      manifest,
      artifactContentBase64: tampered.toString("base64"),
    });
    expect(response.status).toBe(400);
    expect(response.data.error.details.code).toBe("artifact_hash_mismatch");
  });

  it("resolves the latest update for the matching platform, arch and channel", async () => {
    const response = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=stable&platform=win32&arch=x64&currentVersion=0.1.0",
    );
    expect(response.status, JSON.stringify(response.data)).toBe(200);
    expect(response.data.reason).toBeNull();
    expect(response.data.update?.version).toBe("0.1.1");
    expect(response.data.update?.manifest.signature).toBe(stableRelease.signature);
    expect(response.data.update?.artifact.sha256).toBe(sha256(ARTIFACT));
  });

  it("reports up to date and below-minimum instead of downgrading", async () => {
    const upToDate = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=stable&platform=win32&arch=x64&currentVersion=0.1.1",
    );
    expect(upToDate.data).toMatchObject({ update: null, reason: "up_to_date" });

    const tooOld = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=stable&platform=win32&arch=x64&currentVersion=0.0.5",
    );
    expect(tooOld.data).toMatchObject({ update: null, reason: "below_min_version" });
  });

  it("does not resolve a release for another platform, arch or channel", async () => {
    const platform = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=stable&platform=linux&arch=x64&currentVersion=0.1.0",
    );
    expect(platform.data).toMatchObject({ update: null, reason: "no_release" });

    const arch = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=stable&platform=win32&arch=arm64&currentVersion=0.1.0",
    );
    expect(arch.data).toMatchObject({ update: null, reason: "no_release" });

    const channel = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=beta&platform=win32&arch=x64&currentVersion=0.1.0",
    );
    expect(channel.data).toMatchObject({ update: null, reason: "no_release" });
  });

  it("enforces rollout selection with a stable client id", async () => {
    const beta = await admin.post<{ release: ReleaseView }>("/api/v1/admin/updates", publishBody(
      signed({ channel: "beta", version: "0.2.0" }),
      { rolloutPercent: 0 },
    ));
    expect(beta.status, JSON.stringify(beta.data)).toBe(201);

    const selected = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=beta&platform=win32&arch=x64&currentVersion=0.1.0&clientId=host-1",
    );
    expect(selected.data).toMatchObject({ update: null, reason: "rollout_not_selected" });

    const missingClient = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=beta&platform=win32&arch=x64&currentVersion=0.1.0",
    );
    expect(missingClient.data).toMatchObject({ update: null, reason: "rollout_client_id_required" });
  });

  it("revokes a release and stops serving it", async () => {
    const beta = await admin.get<{ releases: ReleaseView[] }>("/api/v1/admin/updates?channel=beta");
    expect(beta.status).toBe(200);
    const target = beta.data.releases[0]!;
    const revoked = await admin.post<{ release: ReleaseView }>(`/api/v1/admin/updates/${target.id}/revoke`, {
      reason: "rollout aborted after a regression report",
    });
    expect(revoked.status).toBe(200);
    expect(revoked.data.release.status).toBe("revoked");

    const check = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=beta&platform=win32&arch=x64&currentVersion=0.1.0&clientId=host-1",
    );
    expect(check.data).toMatchObject({ update: null, reason: "no_release" });

    const audit = await server.db.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE action='update.release_revoked' AND object_id=$1",
      [target.id],
    );
    expect(audit.rowCount).toBe(1);
  });

  it("refuses to serve a stored release whose manifest was altered in the database", async () => {
    const dev = await admin.post<{ release: ReleaseView }>(
      "/api/v1/admin/updates",
      publishBody(signed({ channel: "dev", version: "0.3.0" })),
    );
    expect(dev.status, JSON.stringify(dev.data)).toBe(201);
    const before = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=dev&platform=win32&arch=x64&currentVersion=0.1.0",
    );
    expect(before.data.update?.version).toBe("0.3.0");

    await server.db.query(
      `UPDATE update_releases SET manifest = jsonb_set(manifest, '{artifact,sha256}', to_jsonb($2::text)) WHERE id=$1`,
      [dev.data.release.id, "0".repeat(64)],
    );
    const after = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=dev&platform=win32&arch=x64&currentVersion=0.1.0",
    );
    expect(after.data).toMatchObject({ update: null, reason: "release_invalid" });
  });

  it("rejects admin publish and list for a user without settings permissions", async () => {
    const role = await server.db.query<{ id: string }>(
      "SELECT id FROM roles WHERE org_id=$1 AND key='user'",
      [server.orgId],
    );
    const email = `upd-${Date.now().toString(36)}@example.test`;
    await createUserViaAdmin(admin, {
      email,
      displayName: "Updates User",
      roleId: role.rows[0]!.id,
      password: "UpdatesUser!2026",
    });
    const user = new TestClient(server.baseUrl);
    expect((await user.login(email, "UpdatesUser!2026")).status).toBe(200);
    expect((await user.get("/api/v1/admin/updates")).status).toBe(403);
    expect((await user.post("/api/v1/admin/updates", publishBody(signed({ version: "0.1.9" })))).status).toBe(403);
  });

  it("denies by default when no update keys are configured", async () => {
    const unconfigured = new UpdateService(server.db, { keyRing: { keys: {} } });
    await expect(unconfigured.publish(server.orgId, { id: "test", label: "test" }, publishBody(signed({ version: "0.1.8" })))).rejects.toMatchObject({
      statusCode: 503,
      code: "UPDATES_NOT_CONFIGURED",
    });
    const check = await unconfigured.check({ channel: "stable", platform: "win32", arch: "x64" });
    expect(check).toMatchObject({ update: null, reason: "not_configured" });
  });

  it("requires an organization slug when more than one organization publishes", async () => {
    const other = await server.db.query<{ id: string }>(
      "INSERT INTO organizations (name, slug) VALUES ('Other Org', 'other-org') RETURNING id",
    );
    const otherOrgId = other.rows[0]!.id;
    const row = stableRelease;
    await server.db.query(
      `INSERT INTO update_releases
        (org_id, manifest, signature, key_id, channel, version, platform, arch,
         min_version, rollback_floor, artifact_url, artifact_size, artifact_sha256,
         status, rollout_percent, expires_at, published_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'published',100,$14,now())`,
      [
        otherOrgId,
        JSON.stringify(row.manifest),
        row.signature,
        row.keyId,
        row.channel,
        row.version,
        row.platform,
        row.arch,
        row.manifest.minVersion,
        row.manifest.rollbackFloor,
        row.artifact.url,
        row.artifact.size,
        row.artifact.sha256,
        row.manifest.expiresAt,
      ],
    );

    const ambiguous = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=stable&platform=win32&arch=x64&currentVersion=0.1.0",
    );
    expect(ambiguous.data).toMatchObject({ update: null, reason: "org_required" });

    const scoped = await admin.get<CheckResponse>(
      "/api/v1/updates/check?channel=stable&platform=win32&arch=x64&currentVersion=0.1.0&org=netplus",
    );
    expect(scoped.status).toBe(200);
    expect(scoped.data.update?.version).toBe("0.1.1");
  });

  it("validates the public check query", async () => {
    expect((await admin.get("/api/v1/updates/check?channel=stable&platform=win32")).status).toBe(400);
    expect((await admin.get("/api/v1/updates/check?channel=stable&platform=win32&arch=x64&currentVersion=banana")).status).toBe(400);
  });

  it("keeps migration 009 idempotent and checksum-stable", async () => {
    const { migrate } = await import("../../apps/api/src/db/migrate.js");
    const second = await migrate(server.db);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toContain("009_update_releases.sql");
  });
});
