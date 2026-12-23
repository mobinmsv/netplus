import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { PaginationSchema, TrustedDevicePolicySchema } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { assertCsrf, clientIp, requirePermission, userAgent } from "../auth/context.js";
import {
  listOrgDevices,
  loadTrustedDevicePolicy,
  revokeAllTrustedDevices,
  revokeTrustedDevice,
  saveTrustedDevicePolicy,
} from "../auth/trusted-devices.js";
import { recordAudit } from "../lib/audit.js";
import { ApiError, notFound, parseBody } from "../lib/errors.js";

const DeviceParamsSchema = z.object({ deviceId: z.string().uuid() }).strict();
const UserParamsSchema = z.object({ userId: z.string().uuid() }).strict();

export async function registerAdminSecurityDeviceRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig },
): Promise<void> {
  const { db, config } = deps;

  app.get("/api/v1/admin/security/trusted-devices/policy", async (req, reply) => {
    const auth = requirePermission(req, "security.read");
    return reply.send({
      policy: await loadTrustedDevicePolicy(db, auth.user.orgId),
      // The feature is unavailable on plain-HTTP LAN installs because the
      // bearer cookie would not be Secure.
      available: config.secureCookies,
    });
  });

  app.put("/api/v1/admin/security/trusted-devices/policy", async (req, reply) => {
    const auth = requirePermission(req, "security.write");
    assertCsrf(req);
    const body = parseBody(TrustedDevicePolicySchema, req.body);
    if (body.mode === "optional" && !config.secureCookies) {
      throw new ApiError(
        400,
        "SECURE_COOKIE_REQUIRED",
        "فعال‌سازی دستگاه مورد اعتماد روی HTTP بدون کوکی امن مجاز نیست",
      );
    }
    await saveTrustedDevicePolicy(db, auth.user.orgId, body, auth.user.id);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "security.trusted_device_policy_updated",
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { mode: body.mode, trustDays: body.trustDays },
    });
    return reply.send({ policy: body });
  });

  app.get("/api/v1/admin/security/trusted-devices", async (req, reply) => {
    const auth = requirePermission(req, "security.read");
    const query = parseBody(PaginationSchema, req.query ?? {});
    const { devices, total } = await listOrgDevices(db, auth.user.orgId, query);
    return reply.send({
      devices,
      meta: { page: query.page, pageSize: query.pageSize, total },
    });
  });

  app.delete("/api/v1/admin/security/trusted-devices/:deviceId", async (req, reply) => {
    const auth = requirePermission(req, "security.write");
    assertCsrf(req);
    const { deviceId } = parseBody(DeviceParamsSchema, req.params);
    const revoked = await revokeTrustedDevice(db, {
      orgId: auth.user.orgId,
      deviceId,
      actor: { id: auth.user.id, label: auth.user.username },
      reason: "admin_revoked",
    });
    if (!revoked.found) throw notFound("دستگاه یافت نشد");
    return reply.send({ ok: true, revokedSessions: revoked.revokedSessions });
  });

  app.post("/api/v1/admin/security/trusted-devices/users/:userId/revoke-all", async (req, reply) => {
    const auth = requirePermission(req, "security.write");
    assertCsrf(req);
    const { userId } = parseBody(UserParamsSchema, req.params);
    const revoked = await revokeAllTrustedDevices(db, {
      orgId: auth.user.orgId,
      userId,
      actor: { id: auth.user.id, label: auth.user.username },
      reason: "admin_revoked_all",
    });
    if (!revoked.found) throw notFound("کاربر یافت نشد");
    return reply.send({ ok: true, devices: revoked.devices, revokedSessions: revoked.revokedSessions });
  });
}
