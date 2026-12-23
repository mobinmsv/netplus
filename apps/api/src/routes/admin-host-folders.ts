import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { assertCsrf, clientIp, requirePermission, userAgent } from "../auth/context.js";
import { parseBody } from "../lib/errors.js";
import { recordAudit, type AuditInput } from "../lib/audit.js";
import {
  createHostFolderGrant,
  hostFolderGrantToAdminJson,
  listAdminHostFolderGrants,
  revokeHostFolderGrant,
} from "../services/host-folders.js";

const CreateSchema = z
  .object({
    userId: z.string().uuid(),
    label: z.string().trim().min(1).max(120),
    rootPath: z.string().min(3).max(4096),
    access: z.enum(["read", "write"]),
  })
  .strict();

const ParamsSchema = z.object({ grantId: z.string().uuid() }).strict();

type Auth = ReturnType<typeof requirePermission>;

function auditBase(req: FastifyRequest, auth: Auth): Omit<AuditInput, "action"> {
  return {
    orgId: auth.user.orgId,
    category: "file",
    actorType: "user",
    actorId: auth.user.id,
    actorLabel: auth.user.username,
    ip: clientIp(req),
    userAgent: userAgent(req),
  };
}

export async function registerAdminHostFolderRoutes(app: FastifyInstance, deps: { db: Db }): Promise<void> {
  const { db } = deps;

  app.get("/api/v1/admin/host-folders", async (req, reply) => {
    const auth = requirePermission(req, "files.read");
    const grants = await listAdminHostFolderGrants(db, auth.user.orgId);
    return reply.send({ grants: grants.map(hostFolderGrantToAdminJson) });
  });

  app.post(
    "/api/v1/admin/host-folders",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } }, bodyLimit: 16 * 1024 },
    async (req, reply) => {
      const auth = requirePermission(req, "files.manage");
      assertCsrf(req);
      const body = parseBody(CreateSchema, req.body ?? {});
      const created = await createHostFolderGrant(db, {
        orgId: auth.user.orgId,
        userId: body.userId,
        label: body.label,
        rootPath: body.rootPath,
        access: body.access,
        createdBy: auth.user.id,
      });
      await recordAudit(db, {
        ...auditBase(req, auth),
        action: "host_folder.granted",
        objectType: "host_folder_grant",
        objectId: created.id,
        detail: { userId: created.user_id, label: created.label, access: created.access, rootPath: created.root_path },
      });
      return reply.code(201).send({ grant: hostFolderGrantToAdminJson(created) });
    },
  );

  app.delete("/api/v1/admin/host-folders/:grantId", async (req, reply) => {
    const auth = requirePermission(req, "files.manage");
    assertCsrf(req);
    const { grantId } = parseBody(ParamsSchema, req.params);
    const grant = await revokeHostFolderGrant(db, auth.user.orgId, grantId);
    await recordAudit(db, {
      ...auditBase(req, auth),
      severity: "warning",
      action: "host_folder.revoked",
      objectType: "host_folder_grant",
      objectId: grant.id,
      detail: { userId: grant.user_id, label: grant.label },
    });
    return reply.send({ revoked: true });
  });
}
