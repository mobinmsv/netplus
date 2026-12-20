/**
 * RDP product routes (P-050 / TR-003 M3).
 *
 * Two surfaces:
 *   - admin target CRUD, authenticated + permission + CSRF protected
 *   - the portal launch mint: a one-time, short-lived, signed ticket bound to
 *     the portal auth session, user, application, server-side target and
 *     gateway. The browser receives the ticket, the authenticated destination
 *     for RDCleanPath and the linked Windows username/domain hint, never a
 *     password or a certificate key.
 *
 * The IronRDP WebSocket upgrade lives in `ws/rdp-cleanpath.ts`; the legacy
 * guacd WebSocket lives in `ws/rdp.ts` and shares the same runtime/auth/audit.
 * Real desktop mode is verified on one Windows lab host; TR-003 stays open
 * (RemoteApp/RAIL, RDS/CALs and multi-user isolation are not accepted).
 */
import type { FastifyInstance } from "fastify";

import type { Db } from "../db/index.js";
import {
  assertCsrf,
  clientIp,
  requireAuth,
  requirePermission,
  userAgent,
  type AuthContext,
} from "../auth/context.js";
import {
  badRequest,
  forbidden,
  notFound,
  parseBody,
  serviceUnavailable,
} from "../lib/errors.js";
import { recordAudit, type AuditInput } from "../lib/audit.js";
import {
  RDP_CLEANPATH_WS_PATH,
  RdpTargetInputSchema,
  type RdpLaunchResponse,
  type RdpTargetInput,
  type RdpTargetSummary,
} from "../../../../packages/shared/src/rdp.js";
import { RDP_GATEWAY_CAPABILITY_TRUTH } from "../transport/rdp-gateway/capabilities.js";
import { normalizeCertificateFingerprints } from "../transport/rdp-gateway/guacd-params.js";
import {
  createRdpGatewayRuntime,
  type RdpGatewayRuntime,
  type RdpRouteConfig,
} from "../transport/rdp-gateway/runtime.js";
import {
  authorizeRdpTarget,
  createDbRdpTargetStore,
  noRdpCredential,
  RDP_TARGET_COLUMNS,
  RdpTargetDeniedError,
  toRdpTargetSummary,
  type RdpCredentialResolver,
  type RdpTargetRow,
  type RdpTargetStore,
} from "../transport/rdp-gateway/targets.js";
import {
  registerRdpWebSocket,
  type RdpAudit,
  type RdpGuacdConnect,
} from "../ws/rdp.js";
import { registerRdpCleanPathWebSocket } from "../ws/rdp-cleanpath.js";

export interface RdpRouteDeps {
  readonly db: Db;
  readonly config: RdpRouteConfig;
  /** Test/integration seams; all default to the real database/runtime. */
  readonly targetStore?: RdpTargetStore;
  readonly runtime?: RdpGatewayRuntime;
  readonly credentialResolver?: RdpCredentialResolver;
  readonly connect?: RdpGuacdConnect;
  readonly audit?: RdpAudit;
  readonly authSessionCheck?: (
    db: Db,
    sessionId: string,
    userId: string,
  ) => Promise<boolean>;
}

interface AdminRdpTarget {
  readonly id: string;
  readonly name: string;
  readonly hostId: string;
  readonly applicationId: string | null;
  readonly rdpHost: string;
  readonly rdpPort: number;
  readonly domain: string;
  readonly username: string;
  readonly security: string;
  readonly certificateMode: string;
  readonly certificateFingerprints: readonly string[];
  readonly executionMode: string;
  readonly remoteAppProgram: string;
  readonly remoteAppArguments: string;
  readonly remoteAppWorkingDirectory: string;
  readonly width: number;
  readonly height: number;
  readonly dpi: number;
  readonly enabled: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

function adminTarget(row: RdpTargetRow): AdminRdpTarget {
  return {
    id: row.id,
    name: row.name,
    hostId: row.host_id,
    applicationId: row.application_id,
    rdpHost: row.rdp_host,
    rdpPort: row.rdp_port,
    domain: row.domain,
    username: row.username,
    security: row.security,
    certificateMode: row.certificate_mode,
    certificateFingerprints: row.certificate_fingerprints,
    executionMode: row.execution_mode,
    remoteAppProgram: row.remote_app_program,
    remoteAppArguments: row.remote_app_arguments,
    remoteAppWorkingDirectory: row.remote_app_working_directory,
    width: row.width,
    height: row.height,
    dpi: row.dpi,
    enabled: row.enabled,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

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

async function normalizeTargetInput(
  db: Db,
  orgId: string,
  input: RdpTargetInput,
): Promise<RdpTargetInput & { applicationId: string | null }> {
  const host = await db.query("SELECT 1 FROM hosts WHERE id=$1 AND org_id=$2", [
    input.hostId,
    orgId,
  ]);
  if (!host.rows[0]) {
    throw badRequest(
      "میزبان انتخاب‌شده در این سازمان یافت نشد",
      "RDP_HOST_NOT_FOUND",
    );
  }
  if (
    [input.remoteAppProgram, input.remoteAppArguments, input.remoteAppWorkingDirectory].some(
      (value) => /[\u0000-\u001f\u007f]/.test(value),
    )
  ) {
    throw badRequest(
      "مشخصات RemoteApp نباید نویسهٔ کنترلی داشته باشد",
      "RDP_REMOTEAPP_INVALID",
    );
  }
  const remoteAppProgram =
    input.executionMode === "remoteapp" ? input.remoteAppProgram.trim() : "";
  if (input.executionMode === "remoteapp" && !remoteAppProgram) {
    throw badRequest(
      "برنامهٔ RemoteApp برای حالت RemoteApp الزامی است",
      "RDP_REMOTEAPP_PROGRAM_REQUIRED",
    );
  }
  const remoteAppArguments =
    input.executionMode === "remoteapp" ? input.remoteAppArguments : "";
  const remoteAppWorkingDirectory =
    input.executionMode === "remoteapp"
      ? input.remoteAppWorkingDirectory.trim()
      : "";
  const applicationId = input.applicationId ?? null;
  if (applicationId) {
    const application = await db.query(
      "SELECT 1 FROM applications WHERE id=$1 AND org_id=$2 AND deleted_at IS NULL",
      [applicationId, orgId],
    );
    if (!application.rows[0]) {
      throw badRequest(
        "برنامه انتخاب‌شده در این سازمان یافت نشد",
        "RDP_APPLICATION_NOT_FOUND",
      );
    }
  }
  let certificateFingerprints: string[];
  try {
    certificateFingerprints = normalizeCertificateFingerprints(
      input.certificateFingerprints,
    );
  } catch {
    throw badRequest(
      "اثر انگشت گواهی باید SHA-256 با ۶۴ رقم هگز باشد",
      "RDP_FINGERPRINT_INVALID",
    );
  }
  if (
    input.certificateMode === "pinned" &&
    certificateFingerprints.length === 0
  ) {
    throw badRequest(
      "حالت pinned به حداقل یک اثر انگشت گواهی نیاز دارد",
      "RDP_FINGERPRINT_REQUIRED",
    );
  }
  return {
    ...input,
    applicationId,
    certificateFingerprints,
    remoteAppProgram,
    remoteAppArguments,
    remoteAppWorkingDirectory,
  };
}

export async function registerRdpRoutes(
  app: FastifyInstance,
  deps: RdpRouteDeps,
): Promise<void> {
  const { db, config } = deps;
  const store = deps.targetStore ?? createDbRdpTargetStore(db);
  const runtime =
    deps.runtime ??
    createRdpGatewayRuntime(config.rdpGateway, config.SESSION_SECRET);
  const credentialResolver = deps.credentialResolver ?? noRdpCredential;
  const audit: RdpAudit =
    deps.audit ?? ((input: AuditInput) => recordAudit(db, input));
  const authSessionCheck = deps.authSessionCheck ?? defaultAuthSessionCheck;

  const auditDenial = async (
    req: Parameters<typeof clientIp>[0],
    auth: AuthContext,
    targetId: string,
    reason: string,
  ): Promise<void> => {
    await audit({
      orgId: auth.user.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "rdp.launch_denied",
      objectType: "rdp_target",
      objectId: targetId,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { reason },
    });
  };

  // -------------------------------------------------------------------------
  // Admin target model. No credentials are accepted or stored.
  // -------------------------------------------------------------------------

  app.get("/api/v1/admin/rdp/targets", async (req, reply) => {
    // Target config exposes internal RDP host/port/username values. Restrict
    // it to operators who can actually change applications, not every reader.
    const auth = requirePermission(req, "applications.write");
    const rows = await db.query<RdpTargetRow>(
      `SELECT ${RDP_TARGET_COLUMNS} FROM rdp_targets WHERE org_id=$1 ORDER BY name`,
      [auth.user.orgId],
    );
    return reply.send({
      targets: rows.rows.map(adminTarget),
      capabilities: RDP_GATEWAY_CAPABILITY_TRUTH,
    });
  });

  app.post("/api/v1/admin/rdp/targets", async (req, reply) => {
    const auth = requirePermission(req, "applications.write");
    assertCsrf(req);
    const input = await normalizeTargetInput(
      db,
      auth.user.orgId,
      parseBody(RdpTargetInputSchema, req.body),
    );
    const inserted = await db.query<RdpTargetRow>(
      `INSERT INTO rdp_targets
         (org_id, host_id, application_id, name, rdp_host, rdp_port, domain,
          username, security, certificate_mode, certificate_fingerprints,
          execution_mode, remote_app_program, remote_app_arguments,
          remote_app_working_directory, width, height, dpi, enabled, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       RETURNING ${RDP_TARGET_COLUMNS}`,
      [
        auth.user.orgId,
        input.hostId,
        input.applicationId,
        input.name,
        input.rdpHost,
        input.rdpPort,
        input.domain,
        input.username,
        input.security,
        input.certificateMode,
        input.certificateFingerprints,
        input.executionMode,
        input.remoteAppProgram,
        input.remoteAppArguments,
        input.remoteAppWorkingDirectory,
        input.width,
        input.height,
        input.dpi,
        input.enabled,
        auth.user.id,
      ],
    );
    const row = inserted.rows[0]!;
    await audit({
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "rdp.target_created",
      objectType: "rdp_target",
      objectId: row.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: {
        hostId: input.hostId,
        applicationId: input.applicationId,
        enabled: input.enabled,
      },
    });
    return reply.code(201).send({ target: adminTarget(row) });
  });

  app.patch("/api/v1/admin/rdp/targets/:id", async (req, reply) => {
    const auth = requirePermission(req, "applications.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const existing = (
      await db.query<RdpTargetRow>(
        `SELECT ${RDP_TARGET_COLUMNS} FROM rdp_targets WHERE id=$1 AND org_id=$2`,
        [params.id, auth.user.orgId],
      )
    ).rows[0];
    if (!existing) throw notFound("هدف RDP یافت نشد");

    const raw = (req.body ?? {}) as Record<string, unknown>;
    const partial = parseBody(RdpTargetInputSchema.partial(), raw);
    const changed = Object.fromEntries(
      Object.entries(partial).filter(([key]) =>
        Object.prototype.hasOwnProperty.call(raw, key),
      ),
    );
    const merged = RdpTargetInputSchema.parse({
      name: existing.name,
      hostId: existing.host_id,
      applicationId: existing.application_id,
      rdpHost: existing.rdp_host,
      rdpPort: existing.rdp_port,
      domain: existing.domain,
      username: existing.username,
      security: existing.security,
      certificateMode: existing.certificate_mode,
      certificateFingerprints: existing.certificate_fingerprints,
      executionMode: existing.execution_mode,
      remoteAppProgram: existing.remote_app_program,
      remoteAppArguments: existing.remote_app_arguments,
      remoteAppWorkingDirectory: existing.remote_app_working_directory,
      width: existing.width,
      height: existing.height,
      dpi: existing.dpi,
      enabled: existing.enabled,
      ...changed,
    });
    const input = await normalizeTargetInput(db, auth.user.orgId, merged);
    const updated = await db.query<RdpTargetRow>(
      `UPDATE rdp_targets SET
         host_id=$3, application_id=$4, name=$5, rdp_host=$6, rdp_port=$7,
         domain=$8, username=$9, security=$10, certificate_mode=$11,
         certificate_fingerprints=$12, execution_mode=$13,
         remote_app_program=$14, remote_app_arguments=$15,
         remote_app_working_directory=$16, width=$17, height=$18, dpi=$19,
         enabled=$20, updated_at=now()
       WHERE id=$1 AND org_id=$2
       RETURNING ${RDP_TARGET_COLUMNS}`,
      [
        params.id,
        auth.user.orgId,
        input.hostId,
        input.applicationId,
        input.name,
        input.rdpHost,
        input.rdpPort,
        input.domain,
        input.username,
        input.security,
        input.certificateMode,
        input.certificateFingerprints,
        input.executionMode,
        input.remoteAppProgram,
        input.remoteAppArguments,
        input.remoteAppWorkingDirectory,
        input.width,
        input.height,
        input.dpi,
        input.enabled,
      ],
    );
    const row = updated.rows[0]!;
    await audit({
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "rdp.target_updated",
      objectType: "rdp_target",
      objectId: row.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { fields: Object.keys(changed) },
    });
    return reply.send({ target: adminTarget(row) });
  });

  app.delete("/api/v1/admin/rdp/targets/:id", async (req, reply) => {
    const auth = requirePermission(req, "applications.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const deleted = await db.query(
      "DELETE FROM rdp_targets WHERE id=$1 AND org_id=$2",
      [params.id, auth.user.orgId],
    );
    if (!deleted.rowCount) throw notFound("هدف RDP یافت نشد");
    await audit({
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "rdp.target_deleted",
      objectType: "rdp_target",
      objectId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.send({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Portal surface: only assigned targets, only a one-time ticket.
  // -------------------------------------------------------------------------

  app.get("/api/v1/rdp/targets", async (req, reply) => {
    const auth = requireAuth(req);
    const rows = await store.listTargets(auth.user.orgId);
    const targets: RdpTargetSummary[] = [];
    for (const row of rows) {
      if (!row.enabled || !row.application_id) continue;
      const decision = await store.evaluateAssignment(
        auth.user.orgId,
        auth.user.id,
        row.application_id,
      );
      if (decision.allowed) targets.push(toRdpTargetSummary(row));
    }
    return reply.send({
      targets,
      capabilities: RDP_GATEWAY_CAPABILITY_TRUTH,
    });
  });

  app.post(
    "/api/v1/rdp/targets/:id/launch",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const auth = requireAuth(req);
      assertCsrf(req);
      if (auth.method !== "cookie") {
        throw forbidden(
          "صدور بلیت RDP فقط با نشست مرورگر انجام می‌شود",
          "COOKIE_SESSION_REQUIRED",
        );
      }
      const params = req.params as { id: string };
      const org = (
        await db.query<{ maintenance_mode: boolean }>(
          "SELECT maintenance_mode FROM organizations WHERE id=$1",
          [auth.user.orgId],
        )
      ).rows[0];
      if (
        org?.maintenance_mode &&
        !auth.user.roleKeys.includes("super_admin")
      ) {
        await auditDenial(req, auth, params.id, "maintenance_mode");
        throw serviceUnavailable(
          "سامانه در حال تعمیرات است؛ اجرای نشست RDP موقتاً غیرفعال است",
          "MAINTENANCE_MODE",
        );
      }
      if (!config.rdpGateway.enabled) {
        await auditDenial(req, auth, params.id, "gateway_disabled");
        throw serviceUnavailable(
          "دروازه‌ی RDP در این نصب فعال نیست",
          "RDP_GATEWAY_DISABLED",
        );
      }

      let authorized;
      try {
        authorized = await authorizeRdpTarget({
          store,
          orgId: auth.user.orgId,
          userId: auth.user.id,
          sessionId: auth.sessionId,
          targetId: params.id,
          gatewayId: config.rdpGateway.gatewayId,
        });
      } catch (error) {
        if (error instanceof RdpTargetDeniedError) {
          await auditDenial(req, auth, params.id, error.reason);
          throw forbidden(
            "هدف RDP برای این کاربر در دسترس نیست",
            "RDP_TARGET_DENIED",
          );
        }
        throw error;
      }

      if (!config.rdpGateway.allowedTargetIds.includes(authorized.config.id)) {
        await auditDenial(req, auth, params.id, "gateway_target_denied");
        throw forbidden(
          "هدف RDP در فهرست مجاز دروازه نیست",
          "RDP_TARGET_DENIED",
        );
      }

      const nowMs = runtime.now();
      const ticket = runtime.signer.mint(authorized.binding, nowMs);
      await audit({
        orgId: auth.user.orgId,
        category: "audit",
        actorType: "user",
        actorId: auth.user.id,
        actorLabel: auth.user.email,
        action: "rdp.ticket_minted",
        objectType: "rdp_target",
        objectId: authorized.row.id,
        ip: clientIp(req),
        userAgent: userAgent(req),
        detail: {
          applicationId: authorized.row.application_id,
          gatewayId: config.rdpGateway.gatewayId,
        },
      });

      const host = authorized.row.rdp_host;
      const destination = `${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${authorized.row.rdp_port}`;
      const response: RdpLaunchResponse = {
        targetId: authorized.row.id,
        ticket,
        expiresAt: new Date(
          nowMs + runtime.signer.ttlSeconds * 1000,
        ).toISOString(),
        ticketTtlSeconds: runtime.signer.ttlSeconds,
        protocol: "ironrdp",
        wsPath: RDP_CLEANPATH_WS_PATH,
        destination,
        mode: authorized.row.execution_mode,
        ...(authorized.row.execution_mode === "remoteapp"
          ? {
              remoteApp: {
                program: authorized.row.remote_app_program,
                arguments: authorized.row.remote_app_arguments,
                workingDirectory: authorized.row.remote_app_working_directory,
              },
            }
          : {}),
        credentialHint: {
          username: authorized.row.username,
          domain: authorized.row.domain,
        },
        target: toRdpTargetSummary(authorized.row),
        capabilities: RDP_GATEWAY_CAPABILITY_TRUTH,
      };
      return reply.code(201).send(response);
    },
  );

  registerRdpWebSocket(app, {
    db,
    config,
    targetStore: store,
    runtime,
    credentialResolver,
    audit,
    authSessionCheck,
    ...(deps.connect ? { connect: deps.connect } : {}),
  });
  registerRdpCleanPathWebSocket(app, {
    db,
    config,
    targetStore: store,
    runtime,
    audit,
    authSessionCheck,
  });
}
