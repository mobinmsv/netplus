import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { assertCsrf, requirePermission, userAgent } from "../auth/context.js";
import { parseBody } from "../lib/errors.js";
import { COUNTRY_POLICIES, NETWORK_MODES } from "../security/policy.js";
import type { NetworkAccessService } from "../security/network-access.js";

const NetworkPolicyUpdateSchema = z
  .object({
    mode: z.enum(NETWORK_MODES),
    cidrs: z.array(z.string().trim().min(1).max(80)).max(200).default([]),
    countryPolicy: z.enum(COUNTRY_POLICIES),
    countryCodes: z.array(z.string().trim().min(1).max(8)).max(250).default([]),
    confirmLockout: z.boolean().default(false),
  })
  .strict();

const NetworkPolicyTestSchema = z
  .object({
    ip: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export async function registerAdminSecurityNetworkRoutes(
  app: FastifyInstance,
  deps: { networkAccess: NetworkAccessService },
): Promise<void> {
  const { networkAccess } = deps;

  app.get("/api/v1/admin/security/network", async (req, reply) => {
    const auth = requirePermission(req, "security.read");
    return reply.send(await networkAccess.view(auth.user.orgId, req));
  });

  app.put("/api/v1/admin/security/network", async (req, reply) => {
    const auth = requirePermission(req, "security.write");
    assertCsrf(req);
    const body = parseBody(NetworkPolicyUpdateSchema, req.body);
    const address = networkAccess.resolveRequestAddress(req);
    const saved = await networkAccess.save(auth.user.orgId, {
      mode: body.mode,
      cidrs: body.cidrs,
      countryPolicy: body.countryPolicy,
      countryCodes: body.countryCodes,
      confirmLockout: body.confirmLockout,
      requestIp: address.ip,
      userAgent: userAgent(req),
      actor: { id: auth.user.id, label: auth.user.username },
    });
    const view = await networkAccess.view(auth.user.orgId, req);
    return reply.send({
      saved: true,
      lockoutWarning: saved.lockoutWarning,
      reason: saved.reason,
      ...view,
    });
  });

  app.post("/api/v1/admin/security/network/test", async (req, reply) => {
    const auth = requirePermission(req, "security.read");
    const body = parseBody(NetworkPolicyTestSchema, req.body ?? {});
    return reply.send(await networkAccess.test(auth.user.orgId, req, body.ip));
  });
}
