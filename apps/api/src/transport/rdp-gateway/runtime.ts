/**
 * Shared RDP product runtime.
 *
 * The HTTP mint endpoint and the WebSocket upgrade must use the *same* signer,
 * one-time JTI store, global session registry and per-user counter. Creating
 * these twice would mint tickets one side cannot verify. `registerRdpRoutes`
 * builds one runtime and passes it to both surfaces.
 */
import type { RdpGatewayConfig } from "./config.js";
import { RdpGatewayError } from "./errors.js";
import { RdpGatewaySessionRegistry } from "./gateway.js";
import { GatewayTicketSigner, OneTimeTicketStore } from "./gateway-ticket.js";

/** The narrow configuration surface the RDP product routes need. */
export interface RdpRouteConfig {
  readonly rdpGateway: RdpGatewayConfig;
  readonly SESSION_SECRET: string;
  readonly PUBLIC_ORIGIN: string;
  readonly isProduction: boolean;
}

export interface RdpGatewayRuntimeOptions {
  /** Test-only deterministic clock. Production must omit it. */
  readonly now?: () => number;
  /** Test-only deterministic ticket boot nonce. Production must omit it. */
  readonly bootNonce?: Buffer;
  readonly ticketStore?: OneTimeTicketStore;
  readonly registry?: RdpGatewaySessionRegistry;
  /** Default 2 concurrent RDP tunnels per portal user. */
  readonly maxConnectionsPerUser?: number;
}

export interface RdpGatewayRuntime {
  readonly signer: GatewayTicketSigner;
  readonly tickets: OneTimeTicketStore;
  readonly registry: RdpGatewaySessionRegistry;
  readonly now: () => number;
  readonly maxConnectionsPerUser: number;
  /** Throws `rdp_session_limit` when the per-user cap is reached. */
  acquireUser(userId: string): () => void;
}

const DEFAULT_MAX_CONNECTIONS_PER_USER = 2;

export function createRdpGatewayRuntime(
  config: RdpGatewayConfig,
  secret: string,
  options: RdpGatewayRuntimeOptions = {},
): RdpGatewayRuntime {
  const now = options.now ?? (() => Date.now());
  const maxPerUser =
    options.maxConnectionsPerUser ?? DEFAULT_MAX_CONNECTIONS_PER_USER;
  if (!Number.isInteger(maxPerUser) || maxPerUser < 1) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP per-user connection limit is invalid",
    );
  }

  const signer = new GatewayTicketSigner({
    secret,
    ttlSeconds: config.ticketTtlSeconds,
    now,
    ...(options.bootNonce ? { bootNonce: options.bootNonce } : {}),
  });
  const tickets = options.ticketStore ?? new OneTimeTicketStore();
  const registry =
    options.registry ?? new RdpGatewaySessionRegistry(config.maxSessions);
  const perUser = new Map<string, number>();

  return {
    signer,
    tickets,
    registry,
    now,
    maxConnectionsPerUser: maxPerUser,
    acquireUser(userId: string): () => void {
      const active = perUser.get(userId) ?? 0;
      if (active >= maxPerUser) {
        throw new RdpGatewayError(
          "rdp_session_limit",
          "RDP per-user connection limit reached",
        );
      }
      perUser.set(userId, active + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const remaining = Math.max(0, (perUser.get(userId) ?? 1) - 1);
        if (remaining === 0) perUser.delete(userId);
        else perUser.set(userId, remaining);
      };
    },
  };
}
