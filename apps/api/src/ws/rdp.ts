/**
 * Guacamole WebSocket endpoint for the RDP product slice.
 *
 * Security boundary:
 *   - strict Origin allow-list; a missing Origin is rejected
 *   - the portal HttpOnly cookie session must still be active
 *   - the one-time ticket is bound to that auth session, user, application,
 *     server-side target and gateway
 *   - the target and its application assignment are re-checked at upgrade
 *   - global and per-user connection caps fail closed
 *   - the server owns the guacd handshake; the browser can never inject
 *     select/args/connect/ready/error/argv/USB instructions
 *
 * This route is not a raw TCP proxy and never returns a pixel, frame or
 * credential. Guacd traffic is the bounded Guacamole instruction bridge.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";

import type { Db } from "../db/index.js";
import type { AuditInput } from "../lib/audit.js";
import { clientIp, SESSION_COOKIE, userAgent } from "../auth/context.js";
import { registerSessionSocket } from "./session-sockets.js";
import {
  isRdpGatewayError,
  type RdpGatewayErrorCode,
} from "../transport/rdp-gateway/errors.js";
import type {
  GuacdConnectOptions,
  GuacdConnection,
} from "../transport/rdp-gateway/guacd-client.js";
import { openRdpGatewayTunnel } from "../transport/rdp-gateway/gateway.js";
import type {
  GuacamoleTunnelHandle,
  TunnelEvent,
} from "../transport/rdp-gateway/session-bridge.js";
import type {
  RdpGatewayRuntime,
  RdpRouteConfig,
} from "../transport/rdp-gateway/runtime.js";
import {
  authorizeRdpTarget,
  RdpTargetDeniedError,
  type AuthorizedRdpTarget,
  type RdpCredentialResolver,
  type RdpTargetStore,
} from "../transport/rdp-gateway/targets.js";
import {
  RDP_GUACAMOLE_SUBPROTOCOL,
  RDP_TICKET_PROTOCOL_PREFIX,
  RDP_WS_PATH,
} from "../../../../packages/shared/src/rdp.js";

export type RdpAudit = (input: AuditInput) => Promise<void>;
export type RdpGuacdConnect = (
  options: GuacdConnectOptions,
) => Promise<GuacdConnection>;

export interface RdpWebSocketDeps {
  readonly db: Db;
  readonly config: RdpRouteConfig;
  readonly targetStore: RdpTargetStore;
  readonly runtime: RdpGatewayRuntime;
  readonly credentialResolver: RdpCredentialResolver;
  readonly audit: RdpAudit;
  readonly authSessionCheck: (
    db: Db,
    sessionId: string,
    userId: string,
  ) => Promise<boolean>;
  readonly connect?: RdpGuacdConnect;
}

const TICKET_MAX_LENGTH = 4096;
const TARGET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

function close(socket: WebSocket, code: number, reason: string): void {
  try {
    socket.close(code, reason);
  } catch {
    // The socket may already be closing.
  }
}

export function originAllowed(req: FastifyRequest, config: RdpRouteConfig): boolean {
  const origin = req.headers.origin;
  if (!origin) return false;
  const allowed = new Set<string>([config.PUBLIC_ORIGIN]);
  // Support direct same-origin installs (and reverse proxies whose public
  // origin differs from the upstream Host header) without weakening the
  // browser Origin guarantee: a page cannot forge this header.
  allowed.add(`${req.protocol}://${req.headers.host ?? ""}`);
  if (!config.isProduction) {
    allowed.add("http://localhost:5173");
    allowed.add("http://127.0.0.1:5173");
  }
  return allowed.has(origin);
}

function extractProtocolTicket(header: string | string[] | undefined): {
  ticket: string | null;
  invalid: boolean;
} {
  const raw = Array.isArray(header) ? header.join(",") : (header ?? "");
  const protocols = raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  let ticket: string | null = null;
  for (const protocol of protocols) {
    if (protocol === RDP_GUACAMOLE_SUBPROTOCOL) continue;
    if (protocol.startsWith(RDP_TICKET_PROTOCOL_PREFIX)) {
      const value = protocol.slice(RDP_TICKET_PROTOCOL_PREFIX.length);
      if (!value || value.length > TICKET_MAX_LENGTH) {
        return { ticket: null, invalid: true };
      }
      if (ticket && ticket !== value) return { ticket: null, invalid: true };
      ticket = value;
      continue;
    }
    return { ticket: null, invalid: true };
  }
  return { ticket, invalid: false };
}

function closeCodeFor(code: RdpGatewayErrorCode): number {
  switch (code) {
    case "rdp_ticket_replayed":
    case "rdp_ticket_invalid":
    case "rdp_ticket_expired":
    case "rdp_target_denied":
      return 4003;
    case "rdp_gateway_disabled":
      return 4004;
    case "rdp_session_limit":
      return 4009;
    default:
      return 1011;
  }
}

async function safeAudit(
  deps: RdpWebSocketDeps,
  input: AuditInput,
): Promise<void> {
  try {
    await deps.audit(input);
  } catch {
    // Auditing must not become an unhandled rejection during shutdown.
  }
}

async function auditDenial(
  deps: RdpWebSocketDeps,
  req: FastifyRequest,
  auth: { user: { orgId: string; id: string; username: string } },
  targetId: string,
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
    objectType: "rdp_target",
    objectId: targetId,
    ip: clientIp(req),
    userAgent: userAgent(req),
    detail: { reason },
  });
}

async function handleTunnelEvent(
  deps: RdpWebSocketDeps,
  req: FastifyRequest,
  authorized: AuthorizedRdpTarget,
  event: TunnelEvent,
): Promise<void> {
  const base = {
    orgId: authorized.row.org_id,
    category: "session" as const,
    actorType: "user" as const,
    ip: clientIp(req),
    userAgent: userAgent(req),
    objectType: "rdp_target",
    objectId: authorized.row.id,
  };
  switch (event.type) {
    case "tunnel_opened":
      await safeAudit(deps, {
        ...base,
        action: "rdp.session_opened",
        detail: {
          targetId: authorized.row.id,
          applicationId: authorized.row.application_id,
        },
      });
      return;
    case "tunnel_closed":
      await safeAudit(deps, {
        ...base,
        action: "rdp.session_closed",
        detail: { reason: event.reason },
      });
      return;
    case "tunnel_protocol_violation":
      await safeAudit(deps, {
        ...base,
        severity: "warning",
        action: "rdp.tunnel_violation",
        detail: { reason: event.detail },
      });
      return;
    case "tunnel_instruction_too_large":
    case "tunnel_rate_limited":
    case "tunnel_backpressure":
    case "tunnel_idle_timeout":
    case "tunnel_max_duration":
      await safeAudit(deps, {
        ...base,
        severity: "warning",
        action: "rdp.tunnel_limited",
        detail: { reason: event.type },
      });
      return;
  }
}

export function registerRdpWebSocket(
  app: FastifyInstance,
  deps: RdpWebSocketDeps,
): void {
  app.get(RDP_WS_PATH, { websocket: true }, (socket, req) => {
    void (async () => {
      const { config } = deps;
      if (!originAllowed(req, config)) {
        close(socket, 4003, "origin_not_allowed");
        return;
      }

      const url = new URL(req.url ?? "/", "http://localhost");
      const queryTicket = url.searchParams.get("ticket");
      const targetId = url.searchParams.get("target") ?? "";
      const protocol = extractProtocolTicket(
        req.headers["sec-websocket-protocol"],
      );
      if (protocol.invalid) {
        close(socket, 4003, "protocol_not_allowed");
        return;
      }
      if (queryTicket && queryTicket.length > TICKET_MAX_LENGTH) {
        close(socket, 4003, "ticket_invalid");
        return;
      }
      if (protocol.ticket && queryTicket && protocol.ticket !== queryTicket) {
        close(socket, 4003, "ticket_conflict");
        return;
      }
      const ticket = queryTicket ?? protocol.ticket;
      if (!ticket) {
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
      if (
        !(await deps.authSessionCheck(deps.db, auth.sessionId, auth.user.id))
      ) {
        close(socket, 4003, "auth_session_revoked");
        return;
      }

      if (!config.rdpGateway.enabled) {
        await auditDenial(deps, req, auth, targetId, "gateway_disabled");
        close(socket, 4004, "gateway_disabled");
        return;
      }

      let authorized: AuthorizedRdpTarget;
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
        const reason =
          error instanceof RdpTargetDeniedError
            ? error.reason
            : "target_denied";
        await auditDenial(deps, req, auth, targetId, reason);
        close(socket, 4003, "target_denied");
        return;
      }

      const credential = await deps.credentialResolver(authorized.config);
      if (!credential) {
        await auditDenial(deps, req, auth, targetId, "credential_unavailable");
        close(socket, 4004, "credential_unavailable");
        return;
      }

      let releaseUser: () => void;
      try {
        releaseUser = deps.runtime.acquireUser(auth.user.id);
      } catch (error) {
        const reason = isRdpGatewayError(error) ? error.code : "session_limit";
        await auditDenial(deps, req, auth, targetId, reason);
        close(socket, 4009, "session_limit");
        return;
      }

      const peer = {
        send(data: string): void {
          if (socket.readyState === socket.OPEN) socket.send(data);
        },
        close(code: number, reason: string): void {
          close(socket, code, reason);
        },
        get bufferedAmount(): number {
          return socket.bufferedAmount;
        },
      };

      let tunnel: GuacamoleTunnelHandle;
      try {
        const opened = await openRdpGatewayTunnel(
          peer,
          {
            config: config.rdpGateway,
            signer: deps.runtime.signer,
            tickets: deps.runtime.tickets,
            ticket,
            expected: authorized.binding,
            target: authorized.config,
            credential,
            policy: authorized.policy,
            sessionId: auth.sessionId,
            nowMs: deps.runtime.now(),
            registry: deps.runtime.registry,
            ...(deps.connect ? { connect: deps.connect } : {}),
          },
          {
            idleMs: config.rdpGateway.idleMs,
            maxMs: config.rdpGateway.maxMs,
            maxMessageBytes: config.rdpGateway.maxInstructionBytes,
            onEvent: (event) => {
              void handleTunnelEvent(deps, req, authorized, event);
            },
          },
        );
        tunnel = opened.tunnel;
      } catch (error) {
        releaseUser();
        const code = isRdpGatewayError(error)
          ? error.code
          : ("rdp_protocol_error" as const);
        await auditDenial(deps, req, auth, targetId, code);
        close(socket, closeCodeFor(code), code);
        return;
      }

      // Logout, password change and administrative suspension must close an
      // open RDP tunnel immediately, exactly like an agent session socket.
      registerSessionSocket(auth.sessionId, auth.user.id, socket);
      const recheckAuth = (): void => {
        void deps
          .authSessionCheck(deps.db, auth.sessionId, auth.user.id)
          .then((valid) => {
            if (!valid) tunnel.close(4003, "auth_session_revoked");
          })
          .catch(() => undefined);
      };
      // Cover natural expiry as well as a logout that happened while the
      // guacd handshake was still in flight.
      recheckAuth();
      const authTimer = setInterval(recheckAuth, 30_000);
      authTimer.unref?.();

      socket.on("message", (data: Buffer, isBinary: boolean) => {
        if (isBinary) {
          tunnel.close(1003, "binary_not_supported");
          return;
        }
        tunnel.handleBrowserMessage(data);
      });
      socket.on("close", () => {
        clearInterval(authTimer);
        releaseUser();
        tunnel.close(1000, "peer_closed");
      });
      socket.on("error", () => {
        clearInterval(authTimer);
        releaseUser();
        tunnel.close(1011, "peer_error");
      });
    })().catch(() => {
      // A setup failure must never leave an authenticated-looking socket
      // open. The close reason stays generic so no internal detail leaks.
      close(socket, 1011, "rdp_gateway_error");
    });
  });
}
