/**
 * IronRDP RDCleanPath WebSocket relay for real browser RDP.
 *
 * The same authorization boundary as the legacy guacd route applies: Origin
 * allow-list, portal cookie session, one-time HMAC ticket bound to the auth
 * session/user/application/target/gateway, target assignment re-check and
 * global/per-user caps. After authorization the browser runs IronRDP in WASM;
 * this route only relays RDCleanPath/TLS bytes to the server-configured target.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";

import type { Db } from "../db/index.js";
import { clientIp, SESSION_COOKIE, userAgent, type AuthContext } from "../auth/context.js";
import { registerSessionSocket } from "./session-sockets.js";
import { isRdpGatewayError } from "../transport/rdp-gateway/errors.js";
import type { RdpGatewayRuntime, RdpRouteConfig } from "../transport/rdp-gateway/runtime.js";
import {
  authorizeRdpTarget,
  RdpTargetDeniedError,
  type RdpTargetStore,
} from "../transport/rdp-gateway/targets.js";
import {
  RdcCleanPathRelay,
  type RdcCleanPathRelayOptions,
} from "../transport/rdp/rdcleanpath-relay.js";
import { RDP_CLEANPATH_WS_PATH } from "../../../../packages/shared/src/rdp.js";
import { originAllowed, type RdpAudit } from "./rdp.js";

export interface RdpCleanPathWebSocketDeps {
  readonly db: Db;
  readonly config: RdpRouteConfig;
  readonly targetStore: RdpTargetStore;
  readonly runtime: RdpGatewayRuntime;
  readonly audit: RdpAudit;
  readonly authSessionCheck: (
    db: Db,
    sessionId: string,
    userId: string,
  ) => Promise<boolean>;
  readonly relayFactory?: (options: RdcCleanPathRelayOptions) => RdcCleanPathRelay;
}

const TICKET_MAX_LENGTH = 4096;
const TARGET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;

function close(socket: WebSocket, code: number, reason: string): void {
  try {
    // A paused socket (pre-auth) must resume so the close handshake completes.
    socket.resume();
    socket.close(code, reason);
  } catch {
    /* already closing */
  }
}

function closeCodeFor(code: string): number {
  switch (code) {
    case "rdp_ticket_replayed":
    case "rdp_ticket_invalid":
    case "rdp_ticket_expired":
    case "rdp_target_denied":
    case "rdp_unauthorized":
      return 4003;
    case "rdp_gateway_disabled":
      return 4004;
    case "rdp_session_limit":
      return 4009;
    default:
      return 1011;
  }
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
  targetId: string,
  reason: string,
): Promise<void> {
  await safeAudit(deps, {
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
      const { config } = deps;
      if (!originAllowed(req, config)) {
        close(socket, 4003, "origin_not_allowed");
        return;
      }
      const url = new URL(req.url ?? "/", "http://localhost");
      const ticket = url.searchParams.get("ticket") ?? "";
      const targetId = url.searchParams.get("target") ?? "";
      if (!ticket || ticket.length > TICKET_MAX_LENGTH) {
        close(socket, 4003, "missing_ticket");
        return;
      }
      if (!TARGET_ID_PATTERN.test(targetId)) {
        close(socket, 4003, "missing_target");
        return;
      }
      const auth = req.auth;
      if (!auth || auth.method !== "cookie" || !req.cookies?.[SESSION_COOKIE]) {
        close(socket, 4003, "cookie_session_required");
        return;
      }
      if (!(await deps.authSessionCheck(deps.db, auth.sessionId, auth.user.id))) {
        close(socket, 4003, "auth_session_revoked");
        return;
      }
      if (!config.rdpGateway.enabled) {
        await auditDenial(deps, req, auth, targetId, "gateway_disabled");
        close(socket, 4004, "gateway_disabled");
        return;
      }
      if (!config.rdpGateway.allowedTargetIds.includes(targetId)) {
        await auditDenial(deps, req, auth, targetId, "gateway_target_denied");
        close(socket, 4003, "target_denied");
        return;
      }

      let authorized;
      try {
        authorized = await authorizeRdpTarget({
          store: deps.targetStore,
          orgId: auth.user.orgId,
          userId: auth.user.id,
          sessionId: auth.sessionId,
          targetId,
          gatewayId: config.rdpGateway.gatewayId,
        });
      } catch (error) {
        const reason = error instanceof RdpTargetDeniedError ? error.reason : "target_denied";
        await auditDenial(deps, req, auth, targetId, reason);
        close(socket, 4003, "target_denied");
        return;
      }

      try {
        deps.runtime.signer.verify(
          ticket,
          authorized.binding,
          deps.runtime.tickets,
          deps.runtime.now(),
        );
      } catch (error) {
        const code = isRdpGatewayError(error) ? error.code : "rdp_ticket_invalid";
        await auditDenial(deps, req, auth, targetId, code);
        close(socket, closeCodeFor(code), code);
        return;
      }

      const row = authorized.row;
      if (row.execution_mode === "remoteapp") {
        // RemoteApp targets need the RAIL-capable client build; the relay has
        // no extra wire requirement, but a target without fields must not run.
        await auditDenial(deps, req, auth, targetId, "remoteapp_not_configured");
        close(socket, 4003, "remoteapp_not_configured");
        return;
      }
      if (row.security === "rdp" && !config.rdpGateway.allowLegacySecurity) {
        await auditDenial(deps, req, auth, targetId, "legacy_security_disabled");
        close(socket, 4003, "legacy_security_disabled");
        return;
      }
      if (row.certificate_mode === "tofu" && !config.rdpGateway.allowTofuCertificates) {
        await auditDenial(deps, req, auth, targetId, "tofu_disabled");
        close(socket, 4003, "tofu_disabled");
        return;
      }
      if (
        row.certificate_mode === "pinned" &&
        row.certificate_fingerprints.length === 0
      ) {
        await auditDenial(deps, req, auth, targetId, "fingerprint_required");
        close(socket, 4003, "fingerprint_required");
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
        await auditDenial(deps, req, auth, targetId, code);
        close(socket, closeCodeFor(code), code);
        return;
      }

      let released = false;
      let opened = false;
      let auditedClose = false;
      if (socket.readyState !== socket.OPEN) {
        releaseUser();
        releaseGlobal();
        return;
      }
      let idleTimer: NodeJS.Timeout | null = null;
      let maxTimer: NodeJS.Timeout | null = null;
      let authTimer: NodeJS.Timeout | null = null;
      const clearTimers = (): void => {
        if (idleTimer) clearTimeout(idleTimer);
        if (maxTimer) clearTimeout(maxTimer);
        if (authTimer) clearInterval(authTimer);
        idleTimer = null;
        maxTimer = null;
        authTimer = null;
      };
      const release = (): void => {
        if (released) return;
        released = true;
        clearTimers();
        releaseUser();
        releaseGlobal();
      };
      const auditEvent = (action: string, detail: Record<string, unknown>, severity?: "warning"): void => {
        void safeAudit(deps, {
          orgId: auth.user.orgId,
          category: "session",
          ...(severity ? { severity } : {}),
          actorType: "user",
          actorId: auth.user.id,
          actorLabel: auth.user.email,
          action,
          objectType: "rdp_target",
          objectId: targetId,
          ip: clientIp(req),
          userAgent: userAgent(req),
          detail,
        });
      };
      const relayFactory =
        deps.relayFactory ??
        ((options: RdcCleanPathRelayOptions) => new RdcCleanPathRelay(options));
      const relay = relayFactory({
        target: {
          host: row.rdp_host,
          port: row.rdp_port,
          certificateMode: row.certificate_mode,
          certificateFingerprints: row.certificate_fingerprints,
        },
        expectedProxyAuth: ticket,
        send: (data) => {
          if (socket.readyState === socket.OPEN) socket.send(data);
          resetIdle();
        },
        onEstablished: (serverAddr) => {
          opened = true;
          auditEvent("rdp.session_opened", {
            targetId: row.id,
            applicationId: row.application_id,
            serverAddr,
          });
        },
        onError: (error) => {
          auditEvent(
            "rdp.tunnel_error",
            { targetId: row.id, code: error.code, errorCode: error.errorCode },
            "warning",
          );
        },
        onClose: (reason) => {
          if (opened && !auditedClose) {
            auditedClose = true;
            auditEvent("rdp.session_closed", { targetId: row.id, reason });
          }
          release();
          if (socket.readyState === socket.OPEN) {
            close(socket, 1011, reason);
          }
        },
      });

      const resetIdle = (): void => {
        if (released || !config.rdpGateway.idleMs) return;
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          relay.close("idle_timeout");
          close(socket, 4008, "idle_timeout");
        }, config.rdpGateway.idleMs);
        idleTimer.unref?.();
      };

      registerSessionSocket(auth.sessionId, auth.user.id, socket);
      const recheckAuth = (): void => {
        void deps
          .authSessionCheck(deps.db, auth.sessionId, auth.user.id)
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
        release();
      });
      socket.on("error", () => {
        relay.close("peer_error");
        release();
      });
      socket.resume();
    })().catch(() => {
      close(socket, 1011, "rdp_gateway_error");
    });
  });
}
