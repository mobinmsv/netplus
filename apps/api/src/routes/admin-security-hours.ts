import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { assertCsrf, requirePermission } from "../auth/context.js";
import { parseBody } from "../lib/errors.js";
import {
  createWorkingWindow,
  deleteWorkingWindow,
  listWorkingWindows,
  updateWorkingWindow,
} from "../services/working-hours.js";

const WindowSchema = z
  .object({
    principalType: z.enum(["organization", "user", "group"]),
    principalId: z.string().uuid().nullable().default(null),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    timezone: z.string().trim().min(1).max(64),
    enabled: z.boolean().default(true),
  })
  .strict();

const WindowIdSchema = z.object({ windowId: z.string().uuid() }).strict();

export async function registerAdminSecurityHoursRoutes(app: FastifyInstance, deps: { db: import("../db/index.js").Db }): Promise<void> {
  const { db } = deps;

  app.get("/api/v1/admin/security/working-hours", async (req, reply) => {
    const auth = requirePermission(req, "security.read");
    return reply.send({ windows: await listWorkingWindows(db, auth.user.orgId) });
  });

  app.post("/api/v1/admin/security/working-hours", async (req, reply) => {
    const auth = requirePermission(req, "security.write");
    assertCsrf(req);
    const body = parseBody(WindowSchema, req.body);
    const window = await createWorkingWindow(db, auth.user.orgId, body, { id: auth.user.id, label: auth.user.username });
    return reply.status(201).send({ window });
  });

  app.put("/api/v1/admin/security/working-hours/:windowId", async (req, reply) => {
    const auth = requirePermission(req, "security.write");
    assertCsrf(req);
    const { windowId } = parseBody(WindowIdSchema, req.params);
    const body = parseBody(WindowSchema, req.body);
    const window = await updateWorkingWindow(db, auth.user.orgId, windowId, body, {
      id: auth.user.id,
      label: auth.user.username,
    });
    return reply.send({ window });
  });

  app.delete("/api/v1/admin/security/working-hours/:windowId", async (req, reply) => {
    const auth = requirePermission(req, "security.write");
    assertCsrf(req);
    const { windowId } = parseBody(WindowIdSchema, req.params);
    await deleteWorkingWindow(db, auth.user.orgId, windowId, { id: auth.user.id, label: auth.user.username });
    return reply.send({ deleted: true });
  });
}
