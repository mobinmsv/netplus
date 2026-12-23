import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { LdapSettingsInputSchema } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { assertCsrf, clientIp, requirePermission, userAgent } from "../auth/context.js";
import {
  loadLdapProvider,
  saveLdapSettings,
  testLdapConnection,
  toAdminLdapSettings,
  type DirectoryLoginOptions,
} from "../auth/directory/ldap.js";
import { badRequest, parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";

const EmptySchema = z.object({}).strict();

/**
 * LDAP/AD administration. Reads require `settings.read`; changing or testing
 * the provider requires `settings.write` and CSRF. The bind password is
 * write-only: every response exposes only `hasBindPassword`.
 */
export async function registerAdminDirectoryRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig } & DirectoryLoginOptions,
): Promise<void> {
  const { db, config } = deps;
  const base = "/api/v1/admin/directory/ldap";

  app.get(base, async (req, reply) => {
    const auth = requirePermission(req, "settings.read");
    const row = await loadLdapProvider(db, auth.user.orgId);
    return reply.send({ ldap: toAdminLdapSettings(row) });
  });

  app.put(base, async (req, reply) => {
    const auth = requirePermission(req, "settings.write");
    assertCsrf(req);
    const input = parseBody(LdapSettingsInputSchema, req.body);
    const previous = await loadLdapProvider(db, auth.user.orgId);
    const row = await saveLdapSettings(db, config, auth.user.orgId, input, auth.user);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "admin.directory_settings_updated",
      objectType: "directory_provider",
      objectId: row.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: {
        configuredBefore: Boolean(previous),
        enabled: input.enabled,
        jitProvisioning: input.jitProvisioning,
        mappingCount: input.groupRoleMap.length,
        bindPasswordChanged: Boolean(input.bindPassword),
        startTls: input.startTls,
        tlsVerify: input.tlsVerify,
        // No URL, DN, filter or password is copied into audit detail.
      },
    });
    return reply.send({ ok: true, ldap: toAdminLdapSettings(row) });
  });

  app.post(`${base}/test`, async (req, reply) => {
    const auth = requirePermission(req, "settings.write");
    assertCsrf(req);
    parseBody(EmptySchema, req.body ?? {});
    const row = await loadLdapProvider(db, auth.user.orgId);
    if (!row) {
      throw badRequest("ابتدا پیکربندی دایرکتوری را ذخیره کنید", { code: "DIRECTORY_NOT_CONFIGURED" });
    }
    const result = await testLdapConnection(db, config, row, deps.adapterFactory);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: result.ok ? "info" : "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "admin.directory_test",
      objectType: "directory_provider",
      objectId: row.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { ok: result.ok, code: result.code, elapsedMs: result.elapsedMs },
    });
    return reply.send({ result });
  });
}
