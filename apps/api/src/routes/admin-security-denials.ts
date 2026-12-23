import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { assertCsrf, requirePermission } from "../auth/context.js";
import { parseBody } from "../lib/errors.js";
import { createIpDenial, deleteIpDenial, listIpDenials } from "../security/denylist.js";
import type { Db } from "../db/index.js";

const CreateSchema = z
  .object({
    ip: z.string().trim().min(1).max(80),
    reason: z.string().trim().max(200).default(""),
    expiresInMinutes: z.number().int().min(1).max(60 * 24 * 30),
  })
  .strict();

const ParamsSchema = z.object({ denialId: z.string().uuid() }).strict();

export async function registerAdminSecurityDenialRoutes(app: FastifyInstance, deps: { db: Db }): Promise<void> {
  const { db } = deps;

  app.get("/api/v1/admin/security/denials", async (req, reply) => {
    const auth = requirePermission(req, "security.read");
    return reply.send({ denials: await listIpDenials(db, auth.user.orgId) });
  });

  app.post("/api/v1/admin/security/denials", async (req, reply) => {
    const auth = requirePermission(req, "security.write");
    assertCsrf(req);
    const body = parseBody(CreateSchema, req.body);
    const denial = await createIpDenial(db, auth.user.orgId, body, { id: auth.user.id, label: auth.user.username });
    return reply.status(201).send({ denial });
  });

  app.delete("/api/v1/admin/security/denials/:denialId", async (req, reply) => {
    const auth = requirePermission(req, "security.write");
    assertCsrf(req);
    const { denialId } = parseBody(ParamsSchema, req.params);
    await deleteIpDenial(db, auth.user.orgId, denialId, { id: auth.user.id, label: auth.user.username });
    return reply.send({ deleted: true });
  });
}
