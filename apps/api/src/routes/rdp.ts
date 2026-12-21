/**
 * RDP-first product routes.
 *
 * Portal launch is keyed by application id: the server resolves the host RDP
 * endpoint/pinned certificate from authenticated host-agent reports, the linked
 * Windows account from automatic provisioning, creates a server-side launch
 * record + session and mints a one-time gateway ticket. Manual RDP target
 * administration and the legacy guacd WebSocket route are retired from the
 * product surface.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { Db } from "../db/index.js";
import {
  assertCsrf,
  clientIp,
  requireAuth,
  requirePasswordCurrent,
  userAgent,
} from "../auth/context.js";
import { ApiError, forbidden, notFound, parseBody, serviceUnavailable } from "../lib/errors.js";
import { recordAudit, type AuditInput } from "../lib/audit.js";
import type { AgentHub } from "../services/agent-hub.js";
import { createRdpLaunch } from "../services/rdp-launch.js";
import { loadLaunchWallpaper } from "../services/rdp-wallpaper.js";
import {
  createRdpGatewayRuntime,
  type RdpGatewayRuntime,
  type RdpRouteConfig,
} from "../transport/rdp-gateway/runtime.js";
import type { RdcCleanPathRelay, RdcCleanPathRelayOptions } from "../transport/rdp/rdcleanpath-relay.js";
import { registerRdpCleanPathWebSocket } from "../ws/rdp-cleanpath.js";

export interface RdpRouteDeps {
  readonly db: Db;
  readonly config: RdpRouteConfig;
  readonly hub: AgentHub;
  /** Test/integration seams; all default to the real database/runtime. */
  readonly runtime?: RdpGatewayRuntime;
  readonly audit?: (input: AuditInput) => Promise<void>;
  readonly authSessionCheck?: (
    db: Db,
    sessionId: string,
    userId: string,
  ) => Promise<boolean>;
  readonly relayFactory?: (options: RdcCleanPathRelayOptions) => RdcCleanPathRelay;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LaunchBodySchema = z.object({}).strict();

async function defaultAuthSessionCheck(
  db: Db,
  sessionId: string,
  userId: string,
): Promise<boolean> {
  const result = await db.query(
    "SELECT 1 FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at > now()",
    [sessionId, userId],
  );
  return Boolean(result.rows[0]);
}

export async function registerRdpRoutes(
  app: FastifyInstance,
  deps: RdpRouteDeps,
): Promise<void> {
  const { db, config, hub } = deps;
  const runtime =
    deps.runtime ?? createRdpGatewayRuntime(config.rdpGateway, config.SESSION_SECRET);
  const audit = deps.audit ?? ((input: AuditInput) => recordAudit(db, input));
  const authSessionCheck = deps.authSessionCheck ?? defaultAuthSessionCheck;

  app.post(
    "/api/v1/portal/applications/:id/launch",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const auth = requirePasswordCurrent(req);
      assertCsrf(req);
      if (auth.method !== "cookie") {
        throw forbidden("صدور بلیت RDP فقط با نشست مرورگر انجام می‌شود", "COOKIE_SESSION_REQUIRED");
      }
      const org = (
        await db.query<{ maintenance_mode: boolean }>(
          "SELECT maintenance_mode FROM organizations WHERE id=$1",
          [auth.user.orgId],
        )
      ).rows[0];
      if (org?.maintenance_mode && !auth.user.roleKeys.includes("super_admin")) {
        throw serviceUnavailable(
          "سامانه در حال تعمیرات است؛ اجرای برنامه موقتاً غیرفعال است",
          "MAINTENANCE_MODE",
        );
      }
      if (!config.rdpGateway.enabled) {
        throw serviceUnavailable("دروازه‌ی RDP در این نصب فعال نیست", "RDP_GATEWAY_DISABLED");
      }
      const params = req.params as { id: string };
      if (!UUID_PATTERN.test(params.id)) throw notFound("برنامه یافت نشد");
      if (req.body !== undefined && req.body !== null) {
        parseBody(LaunchBodySchema, req.body);
      }
      const created = await createRdpLaunch(db, config, hub, runtime, {
        orgId: auth.user.orgId,
        userId: auth.user.id,
        userLabel: auth.user.email,
        applicationId: params.id,
        authSessionId: auth.sessionId,
        ip: clientIp(req),
        userAgent: userAgent(req),
      });
      return reply.code(201).send(created.response);
    },
  );

  app.get("/api/v1/rdp/launches/:id/wallpaper", async (req, reply) => {
    const auth = requireAuth(req);
    if (auth.method !== "cookie") {
      throw forbidden("دسترسی به پس‌زمینه فقط با نشست مرورگر امکان‌پذیر است", "COOKIE_SESSION_REQUIRED");
    }
    const params = req.params as { id: string };
    if (!UUID_PATTERN.test(params.id)) {
      throw new ApiError(404, "WALLPAPER_UNAVAILABLE", "تصویر پس‌زمینه میزبان در دسترس نیست");
    }
    const image = await loadLaunchWallpaper(db, hub, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      authSessionId: auth.sessionId,
      launchId: params.id,
    });
    if (!image) {
      throw new ApiError(404, "WALLPAPER_UNAVAILABLE", "تصویر پس‌زمینه میزبان در دسترس نیست");
    }
    reply.header("cache-control", "private, max-age=300");
    reply.header("etag", image.etag);
    const ifNoneMatch = req.headers["if-none-match"];
    if (
      typeof ifNoneMatch === "string" &&
      ifNoneMatch
        .split(",")
        .map((value) => value.trim())
        .includes(image.etag)
    ) {
      return reply.code(304).send();
    }
    return reply.type(image.mimeType).send(image.data);
  });

  registerRdpCleanPathWebSocket(app, {
    db,
    config,
    runtime,
    audit,
    authSessionCheck,
    ...(deps.relayFactory ? { relayFactory: deps.relayFactory } : {}),
  });
}
