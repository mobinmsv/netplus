/**
 * IronRDP RDCleanPath WebSocket relay for real browser RDP.
 *
 * Authorization is bound to a server-created `rdp_launches` record: Origin
 * allow-list, portal cookie session, one-time HMAC gateway ticket bound to the
 * launch id/session/user/application/gateway and its DB JTI, then an atomic
 * DB consume. The relay dials only the stored host/port, verifies the pinned
 * leaf certificate SHA-256 and relays RDCleanPath/TLS bytes. Session lifecycle
 * is recorded on `sessions`, and active relay sockets are closed when a session,
 * auth session or assignment is revoked.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";

import type { Db } from "../db/index.js";
import { clientIp, SESSION_COOKIE, userAgent, type AuthContext } from "../auth/context.js";
import { recordSessionEvent } from "../lib/audit.js";
import { registerSessionSocket } from "./session-sockets.js";
import { registerRdpSessionSocket } from "../services/rdp-session-sockets.js";
import { isRdpGatewayError } from "../transport/rdp-gateway/errors.js";
import type { RdpGatewayRuntime, RdpRouteConfig } from "../transport/rdp-gateway/runtime.js";
import {
  RdcCleanPathRelay,
  type RdcCleanPathRelayOptions,
} from "../transport/rdp/rdcleanpath-relay.js";
import { RDP_CLEANPATH_WS_PATH } from "../../../../packages/shared/src/rdp.js";
import { originAllowed, type RdpAudit } from "./rdp.js";

export interface RdpCleanPathWebSocketDeps {
  readonly db: Db;
  readonly config: RdpRouteConfig;
  readonly runtime: RdpGatewayRuntime;
  readonly audit: RdpAudit;
  readonly authSessionCheck: (
    db: Db,
    sessionId: string,
    userId: string,
  ) => Promise<boolean>;
  readonly relayFactory?: (options: RdcCleanPathRelayOptions) => RdcCleanPathRelay;
}

interface LaunchRelayRow {
  id: string;
  org_id: string;
  user_id: string;
  auth_session_id: string;
  application_id: string;
  host_id: string;
  session_id: string;
  jti: string;
  mode: "desktop" | "remoteapp";
  rdp_host: string;
  rdp_port: number;
  certificate_sha256: string;
  remote_app_program: string;
  remote_app_arguments: string;
  remote_app_working_directory: string;
  windows_username: string;
  domain: string;
  expires_at: Date;
  consumed_at: Date | null;
  session_status: string;
}

const TICKET_MAX_LENGTH = 4096;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CERT_SHA256_PATTERN = /^[A-Fa-f0-9]{64}$/;
const HOST_PATTERN = /^[A-Za-z0-9:.[\]_-]{1,64}$/;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const HEARTBEAT_INTERVAL_MS = 30_000;

function close(socket: WebSocket, code: number, reason: string): void {
  try {
    // A paused socket (pre-auth) must resume so the close handshake completes.
    socket.resume();
    socket.close(code, reason.slice(0, 120));
  } catch {
    /* already closing */
  }
}

function closeCodeFor(code: string): number {
  switch (code) {
    case "rdp_ticket_replayed":
    case "rdp_ticket_invalid":
    case "rdp_ticket_expired":
    case "rdp_launch_denied":
    case "rdp_unauthorized":
    case "rdp_remoteapp_not_configured":
      return 4003;
    case "rdp_gateway_disabled":
      return 4004;
    case "rdp_session_limit":
      return 4009;
    default:
      return 1011;
  }
}

function closeCodeForRelayReason(reason: string): number {
  if (reason === "idle_timeout" || reason === "max_duration") return 4008;
  if (reason === "auth_session_revoked") return 4003;
  if (
    [
      "session_terminated",
      "admin_requested",
      "user_requested",
      "access_revoked",
      "password_reset",
      "user_suspended",
      "user_disabled",
      "membership_changed",
    ].includes(reason)
  ) {
    return 4000;
  }
  return 1011;
}

async function safeAudit(deps: RdpCleanPathWebSocketDeps, input: Parameters<RdpAudit>[0]): Promise<void> {
  try {
    await deps.audit(input);
  } catch {
    /* auditing must not take down the relay */
  }
}

async function auditDenial(
  deps: RdpCleanPathWebSocketDeps,
  req: FastifyRequest,
  auth: AuthContext,
  launchId: string,
  reason: string,
): Promise<void> {
  await safeAudit(deps, {
    orgId: auth.user.orgId,
    category: "security",
    severity: "warning",
    actorType: "user",
    actorId: auth.user.id,
    actorLabel: auth.user.username,
    action: "rdp.launch_denied",
    objectType: "rdp_launch",
    objectId: launchId.slice(0, 128),
    ip: clientIp(req),
    userAgent: userAgent(req),
    detail: { reason },
  });
}

export function registerRdpCleanPathWebSocket(
  app: FastifyInstance,
  deps: RdpCleanPathWebSocketDeps,
): void {
  app.get(RDP_CLEANPATH_WS_PATH, { websocket: true }, (socket, req) => {
    // The client sends its first RDCleanPath PDU immediately after the WS
    // opens; hold incoming frames until auth and the relay listeners exist.
    socket.pause();
    socket.on("error", () => undefined);
    void (async () => {
      const { config, db } = deps;
      if (!originAllowed(req, config)) {
        close(socket, 4003, "origin_not_allowed");
        return;
      }
      const url = new URL(req.url ?? "/", "http://localhost");
      const ticket = url.searchParams.get("ticket") ?? "";
      const launchId = url.searchParams.get("launch") ?? "";
      if (!ticket || ticket.length > TICKET_MAX_LENGTH) {
        close(socket, 4003, "missing_ticket");
        return;
      }
      if (!UUID_PATTERN.test(launchId)) {
        close(socket, 4003, "missing_launch");
        return;
      }
      const auth = req.auth;
      if (!auth || auth.method !== "cookie" || !req.cookies?.[SESSION_COOKIE]) {
        close(socket, 4003, "cookie_session_required");
        return;
      }
      if (!(await deps.authSessionCheck(db, auth.sessionId, auth.user.id))) {
        close(socket, 4003, "auth_session_revoked");
        return;
      }
      if (!config.rdpGateway.enabled) {
        await auditDenial(deps, req, auth, launchId, "gateway_disabled");
        close(socket, 4004, "gateway_disabled");
        return;
      }

      const launchResult = await db.query<LaunchRelayRow>(
        `SELECT l.id, l.org_id, l.user_id, l.auth_session_id, l.application_id, l.host_id,
                l.session_id, l.jti, l.mode, l.rdp_host, l.rdp_port, l.certificate_sha256,
                l.remote_app_program, l.remote_app_arguments, l.remote_app_working_directory,
                l.windows_username, l.domain, l.expires_at, l.consumed_at,
                s.status AS session_status
           FROM rdp_launches l
           JOIN sessions s ON s.id = l.session_id
          WHERE l.id=$1 AND l.org_id=$2`,
        [launchId, auth.user.orgId],
      );
      const row = launchResult.rows[0];
      if (
        !row ||
        row.user_id !== auth.user.id ||
        row.auth_session_id !== auth.sessionId
      ) {
        await auditDenial(deps, req, auth, launchId, "launch_not_found");
        close(socket, 4003, "launch_denied");
        return;
      }
      if (!["launching", "running", "disconnected"].includes(row.session_status)) {
        await auditDenial(deps, req, auth, launchId, "session_not_active");
        close(socket, 4003, "session_not_active");
        return;
      }
      if (row.consumed_at) {
        await auditDenial(deps, req, auth, launchId, "rdp_ticket_replayed");
        close(socket, 4003, "rdp_ticket_replayed");
        return;
      }
      if (
        !HOST_PATTERN.test(row.rdp_host) ||
        !Number.isInteger(row.rdp_port) ||
        row.rdp_port < 1 ||
        row.rdp_port > 65535 ||
        !CERT_SHA256_PATTERN.test(row.certificate_sha256)
      ) {
        await auditDenial(deps, req, auth, launchId, "launch_invalid");
        close(socket, 4003, "launch_invalid");
        return;
      }
      if (row.mode === "remoteapp" && !row.remote_app_program.trim()) {
        await auditDenial(deps, req, auth, launchId, "remoteapp_not_configured");
        close(socket, 4003, "remoteapp_not_configured");
        return;
      }

      let verifiedJti: string;
      try {
        const payload = deps.runtime.signer.verify(
          ticket,
          {
            sessionId: row.session_id,
            userId: row.user_id,
            applicationId: row.application_id,
            targetId: row.id,
            gatewayId: config.rdpGateway.gatewayId,
          },
          deps.runtime.tickets,
          deps.runtime.now(),
        );
        verifiedJti = payload.jti;
      } catch (error) {
        const code = isRdpGatewayError(error) ? error.code : "rdp_ticket_invalid";
        await auditDenial(deps, req, auth, launchId, code);
        close(socket, closeCodeFor(code), code);
        return;
      }
      if (verifiedJti !== row.jti) {
        await auditDenial(deps, req, auth, launchId, "rdp_ticket_invalid");
        close(socket, 4003, "rdp_ticket_invalid");
        return;
      }

      const consumed = await db.query<{ id: string }>(
        `UPDATE rdp_launches SET consumed_at=now()
          WHERE id=$1 AND jti=$2 AND consumed_at IS NULL AND expires_at > now()
          RETURNING id`,
        [row.id, row.jti],
      );
      if (!consumed.rowCount) {
        const latest = await db.query<{ consumed_at: Date | null; expired: boolean }>(
          "SELECT consumed_at, expires_at <= now() AS expired FROM rdp_launches WHERE id=$1",
          [row.id],
        );
        const code = latest.rows[0]?.consumed_at
          ? "rdp_ticket_replayed"
          : latest.rows[0]?.expired
            ? "rdp_ticket_expired"
            : "rdp_ticket_invalid";
        await auditDenial(deps, req, auth, launchId, code);
        close(socket, closeCodeFor(code), code);
        return;
      }

      let releaseUser: () => void;
      let releaseGlobal: () => void;
      try {
        releaseUser = deps.runtime.acquireUser(auth.user.id);
        try {
          releaseGlobal = deps.runtime.registry.acquire();
        } catch (error) {
          releaseUser();
          throw error;
        }
      } catch (error) {
        const code = isRdpGatewayError(error) ? error.code : "rdp_session_limit";
        await auditDenial(deps, req, auth, launchId, code);
        close(socket, closeCodeFor(code), code);
        return;
      }

      if (socket.readyState !== socket.OPEN) {
        releaseUser();
        releaseGlobal();
        return;
      }

      let released = false;
      let finalized = false;
      let opened = false;
      let lastRelayError: string | null = null;
      let idleTimer: NodeJS.Timeout | null = null;
      let maxTimer: NodeJS.Timeout | null = null;
      let authTimer: NodeJS.Timeout | null = null;
      let heartbeatTimer: NodeJS.Timeout | null = null;
      let unregisterRdpSocket: (() => void) | null = null;
      const clearTimers = (): void => {
        if (idleTimer) clearTimeout(idleTimer);
        if (maxTimer) clearTimeout(maxTimer);
        if (authTimer) clearInterval(authTimer);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        idleTimer = null;
        maxTimer = null;
        authTimer = null;
        heartbeatTimer = null;
      };
      const release = (): void => {
        if (released) return;
        released = true;
        clearTimers();
        unregisterRdpSocket?.();
        unregisterRdpSocket = null;
        releaseUser();
        releaseGlobal();
      };
      const auditEvent = (
        action: string,
        detail: Record<string, unknown>,
        severity?: "warning",
      ): void => {
        void safeAudit(deps, {
          orgId: auth.user.orgId,
          category: "session",
          ...(severity ? { severity } : {}),
          actorType: "user",
          actorId: auth.user.id,
          actorLabel: auth.user.username,
          action,
          objectType: "rdp_launch",
          objectId: row.id,
          ip: clientIp(req),
          userAgent: userAgent(req),
          detail: { launchId: row.id, sessionId: row.session_id, ...detail },
        });
      };
      const finish = (reason: string): void => {
        if (finalized) return;
        finalized = true;
        const endReason = lastRelayError && !opened ? `rdp_error:${lastRelayError}` : reason;
        release();
        void (async () => {
          try {
            const ended = await db.query<{ id: string }>(
              `UPDATE sessions SET status='ended', ended_at=now(), end_reason=$2
                WHERE id=$1 AND status NOT IN ('ended','failed') RETURNING id`,
              [row.session_id, endReason.slice(0, 120)],
            );
            if (ended.rowCount) {
              await recordSessionEvent(db, row.session_id, "rdp_tunnel_closed", {
                launchId: row.id,
                reason: endReason,
                opened,
              });
            }
            if (opened || lastRelayError) {
              auditEvent("rdp.session_closed", {
                applicationId: row.application_id,
                hostId: row.host_id,
                mode: row.mode,
                reason: endReason,
                opened,
              });
            }
          } catch {
            /* closing must still release caps */
          }
        })();
      };

      const relayFactory =
        deps.relayFactory ??
        ((options: RdcCleanPathRelayOptions) => new RdcCleanPathRelay(options));
      let relay: RdcCleanPathRelay;
      const resetIdle = (): void => {
        if (released || !config.rdpGateway.idleMs) return;
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          relay.close("idle_timeout");
          close(socket, 4008, "idle_timeout");
        }, config.rdpGateway.idleMs);
        idleTimer.unref?.();
      };
      relay = relayFactory({
        target: {
          host: row.rdp_host,
          port: row.rdp_port,
          certificateMode: "pinned",
          certificateFingerprints: [row.certificate_sha256],
        },
        expectedProxyAuth: ticket,
        send: (data) => {
          if (socket.readyState === socket.OPEN) socket.send(data);
          resetIdle();
        },
        onEstablished: (serverAddr) => {
          opened = true;
          void (async () => {
            const updated = await db
              .query<{ id: string }>(
                `UPDATE sessions
                    SET status='running', connected_at=coalesce(connected_at, now()), last_heartbeat_at=now()
                  WHERE id=$1 AND status NOT IN ('ended','failed') RETURNING id`,
                [row.session_id],
              )
              .catch(() => ({ rowCount: 0, rows: [] as { id: string }[] }));
            if (!updated.rowCount) {
              relay.close("session_terminated");
              close(socket, 4000, "session_terminated");
              return;
            }
            await recordSessionEvent(db, row.session_id, "rdp_tunnel_established", {
              launchId: row.id,
              hostId: row.host_id,
              applicationId: row.application_id,
              mode: row.mode,
              serverAddr,
            }).catch(() => undefined);
            auditEvent("rdp.session_opened", {
              applicationId: row.application_id,
              hostId: row.host_id,
              mode: row.mode,
              serverAddr,
            });
          })();
          if (!heartbeatTimer) {
            heartbeatTimer = setInterval(() => {
              void db
                .query("UPDATE sessions SET last_heartbeat_at=now() WHERE id=$1 AND status='running'", [
                  row.session_id,
                ])
                .catch(() => undefined);
            }, HEARTBEAT_INTERVAL_MS);
            heartbeatTimer.unref?.();
          }
        },
        onError: (error) => {
          lastRelayError = error.code;
          auditEvent(
            "rdp.tunnel_error",
            {
              applicationId: row.application_id,
              hostId: row.host_id,
              mode: row.mode,
              code: error.code,
              errorCode: error.errorCode,
            },
            "warning",
          );
        },
        onClose: (reason) => {
          finish(reason);
          if (socket.readyState === socket.OPEN && reason !== "peer_closed" && reason !== "peer_error") {
            close(socket, closeCodeForRelayReason(reason), reason);
          }
        },
      });

      unregisterRdpSocket = registerRdpSessionSocket(row.session_id, (reason) => {
        relay.close(reason);
        close(socket, closeCodeForRelayReason(reason), reason);
      });

      registerSessionSocket(auth.sessionId, auth.user.id, socket);
      const recheckAuth = (): void => {
        void deps
          .authSessionCheck(db, auth.sessionId, auth.user.id)
          .then((valid) => {
            if (!valid) {
              relay.close("auth_session_revoked");
              close(socket, 4003, "auth_session_revoked");
            }
          })
          .catch(() => undefined);
      };
      recheckAuth();
      authTimer = setInterval(recheckAuth, 30_000);
      authTimer.unref?.();
      resetIdle();
      maxTimer = setTimeout(() => {
        relay.close("max_duration");
        close(socket, 4008, "max_duration");
      }, config.rdpGateway.maxMs);
      maxTimer.unref?.();

      socket.on("message", (data: Buffer, isBinary: boolean) => {
        resetIdle();
        if (!isBinary) {
          relay.close("binary_required");
          close(socket, 1003, "binary_required");
          return;
        }
        const payload = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        if (payload.length > MAX_FRAME_BYTES) {
          relay.close("frame_too_large");
          close(socket, 1009, "frame_too_large");
          return;
        }
        void relay.handleClientMessage(payload).catch(() => {
          relay.close("relay_failed");
          close(socket, 1011, "relay_failed");
        });
      });
      socket.on("close", () => {
        relay.close("peer_closed");
        finish("peer_closed");
      });
      socket.on("error", () => {
        relay.close("peer_error");
        finish("peer_error");
      });
      socket.resume();
    })().catch(() => {
      close(socket, 1011, "rdp_gateway_error");
    });
  });
}
