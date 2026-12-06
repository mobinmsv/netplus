import type { FastifyInstance } from "fastify";
import { DirectoryLoginSchema } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { clientIp, userAgent } from "../auth/context.js";
import {
  authenticateDirectoryLogin,
  loadLdapProvider,
  resolveDirectoryOrgId,
  type DirectoryLoginOptions,
} from "../auth/directory/ldap.js";
import { parseBody } from "../lib/errors.js";
import { setSessionCookies } from "./auth.js";

/**
 * Public LDAP / Active Directory login.
 *
 * The endpoint is unauthenticated like `/auth/login`; it is rate-limited with
 * the same budget and has no CSRF token because there is no session yet. The
 * response is deliberately generic. A mounted account with TOTP enabled gets
 * a 403 `DIRECTORY_MFA_REQUIRED` and no cookies until directory step-up is
 * implemented; this is safer than issuing a partial or full session.
 */
export async function registerDirectoryAuthRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig } & DirectoryLoginOptions,
): Promise<void> {
  const { db, config } = deps;

  // Public capability probe so the login page only offers the option when an
  // administrator has actually enabled a provider. No URL, DN or filter leaks.
  app.get("/api/v1/auth/directory/status", async (_req, reply) => {
    const orgId = await resolveDirectoryOrgId(db);
    const provider = orgId ? await loadLdapProvider(db, orgId) : null;
    return reply.send({
      configured: Boolean(provider?.bind_password_encrypted),
      enabled: Boolean(provider?.enabled),
      providerName: provider?.name ?? null,
    });
  });

  app.post(
    "/api/v1/auth/directory/login",
    { config: { rateLimit: { max: config.LOGIN_RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const input = parseBody(DirectoryLoginSchema, req.body);
      const { result } = await authenticateDirectoryLogin(
        db,
        config,
        input,
        { ip: clientIp(req), userAgent: userAgent(req) },
        { adapterFactory: deps.adapterFactory },
      );
      setSessionCookies(reply, config, result.sessionToken, result.csrfToken, result.expiresAt);
      return reply.send({
        user: result.user,
        csrfToken: result.csrfToken,
        expiresAt: result.expiresAt.toISOString(),
        method: "directory",
      });
    },
  );
}
