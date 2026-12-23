import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { clientIp, requireAuth, userAgent } from "../auth/context.js";
import { parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { asciiFilename } from "../lib/http-filename.js";
import { previewContentType } from "../lib/preview.js";
import {
  hostFolderGrantToPortalJson,
  listHostFolderEntries,
  listUserHostFolderGrants,
  readHostFolderFile,
  requireUserHostFolderGrant,
} from "../services/host-folders.js";

const ParamsSchema = z.object({ grantId: z.string().uuid() }).strict();

/**
 * Portal-side host-folder browsing. Every request starts from an active grant
 * owned by the authenticated user; the query string only carries a relative
 * path beneath that stored root. Read-only in this slice.
 */
export async function registerPortalHostFolderRoutes(app: FastifyInstance, deps: { db: Db }): Promise<void> {
  const { db } = deps;

  app.get("/api/v1/portal/host-folders", async (req, reply) => {
    const auth = requireAuth(req);
    const grants = await listUserHostFolderGrants(db, auth.user.orgId, auth.user.id);
    return reply.send({ grants: grants.map(hostFolderGrantToPortalJson) });
  });

  app.get("/api/v1/portal/host-folders/:grantId/entries", async (req, reply) => {
    const auth = requireAuth(req);
    const { grantId } = parseBody(ParamsSchema, req.params);
    const grant = await requireUserHostFolderGrant(db, auth.user.orgId, auth.user.id, grantId);
    const path = (req.query as { path?: unknown } | null)?.path;
    const listing = await listHostFolderEntries(grant, path);
    return reply.send(listing);
  });

  app.get(
    "/api/v1/portal/host-folders/:grantId/file",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const auth = requireAuth(req);
      const { grantId } = parseBody(ParamsSchema, req.params);
      const grant = await requireUserHostFolderGrant(db, auth.user.orgId, auth.user.id, grantId);
      const path = (req.query as { path?: unknown } | null)?.path;
      const file = await readHostFolderFile(grant, path);
      await recordAudit(db, {
        orgId: auth.user.orgId,
        category: "file",
        actorType: "user",
        actorId: auth.user.id,
        actorLabel: auth.user.username,
        action: "host_folder.file_read",
        objectType: "host_folder_grant",
        objectId: grant.id,
        ip: clientIp(req),
        userAgent: userAgent(req),
        detail: { path: file.path, sizeBytes: file.size },
      });

      const inlineType = previewContentType(file.name);
      reply.header("content-type", inlineType ?? "application/octet-stream");
      reply.header("content-length", String(file.size));
      reply.header(
        "content-disposition",
        `${inlineType ? "inline" : "attachment"}; filename="${asciiFilename(file.name)}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      );
      reply.header("x-content-type-options", "nosniff");
      // Portal-origin bytes must stay inert even when the type is previewable.
      reply.header("content-security-policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'");
      return reply.send(file.stream);
    },
  );
}
