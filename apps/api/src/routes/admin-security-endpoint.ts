import type { FastifyInstance } from "fastify";
import { requirePermission } from "../auth/context.js";
import { endpointProtectionProvider } from "../services/endpoint-protection.js";
import { firewallProvider } from "../services/firewall-audit.js";

/**
 * Read-only security posture endpoints. There is deliberately no mutation:
 * Defender/Firewall are never disabled or reconfigured at runtime. The
 * installer/lab firewall script is separate and requires elevation.
 */
export async function registerAdminSecurityEndpointRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/admin/security/endpoint-protection", async (req, reply) => {
    requirePermission(req, "security.read");
    return reply.send(await endpointProtectionProvider.readStatus());
  });

  app.get("/api/v1/admin/security/firewall", async (req, reply) => {
    requirePermission(req, "security.read");
    return reply.send(await firewallProvider.readStatus());
  });
}
