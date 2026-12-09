/**
 * RDP gateway orchestration: authorize one launch, consume one ticket, open one
 * guacd session and account for it.
 *
 * There is deliberately no Fastify route, database target table or browser
 * component in this increment. The module is the server-side authorization and
 * transport boundary a route can call once the admin target model, browser
 * client and lab acceptance exist. Calling it with the default configuration
 * fails closed with `rdp_gateway_disabled`.
 */
import { RdpGatewayError } from "./errors.js";
import {
  buildRdpConnectionParameters,
  type RdpConnectionParameters,
  type RdpCredential,
  type RdpTargetConfig,
} from "./guacd-params.js";
import {
  connectToGuacd,
  type GuacdConnection,
  type GuacdConnectOptions,
} from "./guacd-client.js";
import {
  GatewayTicketSigner,
  type GatewayTicketBinding,
  type GatewayTicketPayload,
} from "./gateway-ticket.js";
import { OneTimeTicketStore } from "./gateway-ticket.js";
import {
  attachGuacamoleTunnel,
  type GuacamoleTunnelHandle,
  type TunnelOptions,
  type TunnelPeer,
} from "./session-bridge.js";
import type { RdpGatewayConfig } from "./config.js";

export interface RdpLaunchAuthorizationInput {
  readonly config: RdpGatewayConfig;
  readonly signer: GatewayTicketSigner;
  readonly tickets: OneTimeTicketStore;
  readonly ticket: string;
  readonly expected: GatewayTicketBinding;
  readonly target: RdpTargetConfig;
  readonly credential: RdpCredential;
  readonly policy: unknown;
  readonly sessionId: string;
  readonly nowMs?: number;
}

export interface RdpLaunchAuthorization {
  readonly ticket: GatewayTicketPayload;
  readonly targetId: string;
  readonly connection: RdpConnectionParameters;
  readonly audit: {
    readonly targetId: string;
    readonly mode: string;
    readonly security: string;
    readonly channels: RdpConnectionParameters["channels"];
  };
}

/**
 * Ordered, fail-closed checks. The ticket is consumed only after the gateway is
 * enabled, the target is allow-listed and policy/parameters validate. A
 * browser-controlled value cannot influence any check.
 */
export function authorizeRdpLaunch(
  input: RdpLaunchAuthorizationInput,
): RdpLaunchAuthorization {
  const { config } = input;
  if (!config.enabled) {
    throw new RdpGatewayError(
      "rdp_gateway_disabled",
      "RDP gateway is disabled",
    );
  }
  if (config.allowedTargetIds.length === 0) {
    throw new RdpGatewayError(
      "rdp_target_denied",
      "no RDP target is allow-listed",
    );
  }

  const ticket = input.signer.verify(
    input.ticket,
    input.expected,
    input.tickets,
    input.nowMs,
  );
  if (!config.allowedTargetIds.includes(input.target.id)) {
    throw new RdpGatewayError(
      "rdp_target_denied",
      "RDP target is not allow-listed",
    );
  }
  if (ticket.targetId !== input.target.id) {
    throw new RdpGatewayError(
      "rdp_ticket_invalid",
      "gateway ticket target does not match",
    );
  }

  const connection = buildRdpConnectionParameters({
    target: input.target,
    credential: input.credential,
    policy: input.policy,
    config: {
      printing: config.printing,
      audioEnabled: config.audioEnabled,
      microphoneEnabled: config.microphoneEnabled,
      drive: config.drive,
      allowLegacySecurity: config.allowLegacySecurity,
      allowTofuCertificates: config.allowTofuCertificates,
      timezone: config.timezone,
    },
    sessionId: input.sessionId,
  });

  return {
    ticket,
    targetId: input.target.id,
    connection,
    audit: {
      targetId: input.target.id,
      mode: connection.audit.mode,
      security: connection.audit.security,
      channels: connection.channels,
    },
  };
}

export class RdpGatewaySessionRegistry {
  private active = 0;
  private readonly max: number;

  constructor(max: number) {
    if (!Number.isInteger(max) || max < 1) {
      throw new RdpGatewayError(
        "rdp_gateway_misconfigured",
        "RDP gateway session limit is invalid",
      );
    }
    this.max = max;
  }

  get activeCount(): number {
    return this.active;
  }

  acquire(): () => void {
    if (this.active >= this.max) {
      throw new RdpGatewayError(
        "rdp_session_limit",
        "RDP gateway session limit reached",
      );
    }
    this.active += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = Math.max(0, this.active - 1);
    };
  }
}

export interface OpenRdpGatewayInput extends RdpLaunchAuthorizationInput {
  readonly registry: RdpGatewaySessionRegistry;
  readonly connect?: (options: GuacdConnectOptions) => Promise<GuacdConnection>;
}

export interface OpenRdpGatewayResult {
  readonly authorization: RdpLaunchAuthorization;
  readonly connection: GuacdConnection;
  readonly release: () => void;
}

/**
 * Authorize and open the guacd TCP connection. The caller must attach a tunnel
 * and close the connection when the browser leaves. The session slot is
 * released on connection close or on any failure to connect.
 */
export async function openRdpGateway(
  input: OpenRdpGatewayInput,
): Promise<OpenRdpGatewayResult> {
  const authorization = authorizeRdpLaunch(input);
  const release = input.registry.acquire();

  const connect = input.connect ?? connectToGuacd;
  let connection: GuacdConnection;
  try {
    connection = await connect({
      host: input.config.guacdHost,
      port: input.config.guacdPort,
      parameters: authorization.connection.parameters,
      channels: authorization.connection.channels,
      handshake: {
        width: authorization.connection.audit.width,
        height: authorization.connection.audit.height,
        dpi: authorization.connection.audit.dpi,
      },
      ...(input.config.timezone ? { timezone: input.config.timezone } : {}),
      maxInstructionBytes: input.config.maxInstructionBytes,
      connectTimeoutMs: 10_000,
      requiredArgumentNames:
        input.target.certificateMode === "pinned" ? ["cert-fingerprints"] : ["cert-tofu"],
    });
  } catch (error) {
    release();
    throw error;
  }

  let released = false;
  const safeRelease = (): void => {
    if (released) return;
    released = true;
    release();
  };
  connection.onClose(() => safeRelease());

  return { authorization, connection, release: safeRelease };
}

/**
 * Convenience composition used by the future route. The caller supplies the
 * already-created WebSocket peer and receives the tunnel handle; it remains
 * responsible for Origin/auth checks and for calling `handle.close()` when the
 * peer closes.
 */
export function openRdpGatewayTunnel(
  peer: TunnelPeer,
  input: OpenRdpGatewayInput,
  tunnelOptions: TunnelOptions = {},
): Promise<{ result: OpenRdpGatewayResult; tunnel: GuacamoleTunnelHandle }> {
  return openRdpGateway(input).then((result) => {
    try {
      return {
        result,
        tunnel: attachGuacamoleTunnel(peer, result.connection, {
          ...tunnelOptions,
          idleMs: tunnelOptions.idleMs ?? input.config.idleMs,
          maxMs: tunnelOptions.maxMs ?? input.config.maxMs,
          maxMessageBytes:
            tunnelOptions.maxMessageBytes ?? input.config.maxInstructionBytes,
        }),
      };
    } catch (error) {
      result.release();
      void result.connection.close().catch(() => undefined);
      throw error;
    }
  });
}
