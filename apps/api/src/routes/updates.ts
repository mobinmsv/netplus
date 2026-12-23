/**
 * P-016 update release routes.
 *
 * Integration is one line in apps/api/src/app.ts (integrator-owned):
 *
 *   await registerUpdateRoutes(app, { db, config });
 *
 * The admin routes publish/list/revoke signed manifests and audit every
 * mutation. The public check route is intentionally unauthenticated so hosts
 * can resolve their channel without a user session; it never trusts the
 * database blindly and re-verifies the Ed25519 signature on every response.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { assertCsrf, clientIp, requirePermission, userAgent } from "../auth/context.js";
import { badRequest, parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import {
  UPDATE_ARCHES,
  UPDATE_CHANNELS,
  UPDATE_PLATFORMS,
  isValidSemver,
  type UpdateKeyRing,
} from "../../../../packages/shared/src/update-manifest.js";
import {
  UpdateReleasePublishSchema,
  UpdateService,
  type UpdateCheckInput,
} from "../services/updates.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const UpdateCheckQuerySchema = z.strictObject({
  channel: z.enum(UPDATE_CHANNELS),
  platform: z.enum(UPDATE_PLATFORMS),
  arch: z.enum(UPDATE_ARCHES),
  currentVersion: z.string().max(128).refine((value) => isValidSemver(value), "invalid semantic version").optional(),
  clientId: z.string().min(1).max(200).regex(/^[A-Za-z0-9._:-]+$/, "invalid stable client id").optional(),
  org: z.string().max(100).regex(/^[a-z0-9][a-z0-9-]*$/, "invalid organization slug").optional(),
});

const UpdateListQuerySchema = z.strictObject({
  status: z.enum(["draft", "published", "revoked"]).optional(),
  channel: z.enum(UPDATE_CHANNELS).optional(),
  platform: z.enum(UPDATE_PLATFORMS).optional(),
  arch: z.enum(UPDATE_ARCHES).optional(),
});

const UpdateRevokeSchema = z.strictObject({
  reason: z.string().max(500).default(""),
});

export interface UpdateRouteDeps {
  db: Db;
  config?: RuntimeConfig;
  /** Explicit key ring, mainly for tests; otherwise NETPLUS_UPDATE_PUBLIC_KEYS. */
  keyRing?: UpdateKeyRing;
  env?: NodeJS.ProcessEnv;
  allowHttpArtifactUrl?: boolean;
  now?: () => number;
}

export async function registerUpdateRoutes(
  app: FastifyInstance,
  deps: UpdateRouteDeps,
): Promise<UpdateService> {
  const service = new UpdateService(deps.db, {
    keyRing: deps.keyRing,
    env: deps.env,
    allowHttpArtifactUrl:
      deps.allowHttpArtifactUrl ??
      ((deps.env ?? process.env).NETPLUS_UPDATE_ALLOW_HTTP_ARTIFACTS === "true" && deps.config?.NODE_ENV !== "production"),
    now: deps.now,
  });

  app.get("/api/v1/admin/updates", async (req, reply) => {
    const auth = requirePermission(req, "settings.read");
    const query = parseBody(UpdateListQuerySchema, req.query ?? {});
    return reply.send(await service.list(auth.user.orgId, query));
  });

  app.post("/api/v1/admin/updates", async (req, reply) => {
    const auth = requirePermission(req, "settings.write");
    assertCsrf(req);
    const body = parseBody(UpdateReleasePublishSchema, req.body ?? {});
    const release = await service.publish(auth.user.orgId, { id: auth.user.id, label: auth.user.username }, body);
    await recordAudit(deps.db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "update.release_published",
      objectType: "update_release",
      objectId: release.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: {
        version: release.version,
        channel: release.channel,
        platform: release.platform,
        arch: release.arch,
        keyId: release.keyId,
        artifactSize: release.artifact.size,
        artifactSha256: release.artifact.sha256,
        rolloutPercent: release.rolloutPercent,
        artifactContentVerified: Boolean(body.artifactContentBase64),
      },
    });
    return reply.code(201).send({ release });
  });

  app.post("/api/v1/admin/updates/:id/revoke", async (req, reply) => {
    const auth = requirePermission(req, "settings.write");
    assertCsrf(req);
    const params = req.params as { id?: string };
    if (!params.id || !UUID_PATTERN.test(params.id)) throw badRequest("شناسه‌ی نسخه معتبر نیست");
    const body = parseBody(UpdateRevokeSchema, req.body ?? {});
    const result = await service.revoke(auth.user.orgId, params.id, { id: auth.user.id, label: auth.user.username }, body.reason);
    if (result.changed) {
      await recordAudit(deps.db, {
        orgId: auth.user.orgId,
        category: "admin",
        severity: "warning",
        actorType: "user",
        actorId: auth.user.id,
        actorLabel: auth.user.username,
        action: "update.release_revoked",
        objectType: "update_release",
        objectId: result.release.id,
        ip: clientIp(req),
        userAgent: userAgent(req),
        detail: {
          version: result.release.version,
          channel: result.release.channel,
          platform: result.release.platform,
          arch: result.release.arch,
          keyId: result.release.keyId,
          reason: body.reason,
        },
      });
    }
    return reply.send({ release: result.release });
  });

  app.get("/api/v1/updates/check", async (req, reply) => {
    const query = parseBody(UpdateCheckQuerySchema, req.query ?? {});
    const input: UpdateCheckInput = {
      channel: query.channel,
      platform: query.platform,
      arch: query.arch,
      currentVersion: query.currentVersion,
      clientId: query.clientId,
      orgSlug: query.org,
    };
    return reply.send(await service.check(input));
  });

  return service;
}
