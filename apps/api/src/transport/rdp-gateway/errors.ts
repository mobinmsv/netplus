/**
 * Typed, fail-closed errors for the RDP/Guacamole gateway scaffold.
 *
 * Messages are deliberately coarse. They must never contain a Windows
 * password, a reusable ticket, clipboard content, a drive path or an
 * instruction argument from guacd. Callers may audit `code`, but not a raw
 * upstream message.
 */
export type RdpGatewayErrorCode =
  | "rdp_gateway_disabled"
  | "rdp_gateway_misconfigured"
  | "rdp_ticket_invalid"
  | "rdp_ticket_expired"
  | "rdp_ticket_replayed"
  | "rdp_ticket_store_full"
  | "rdp_target_denied"
  | "rdp_policy_denied"
  | "rdp_session_limit"
  | "rdp_guacd_unavailable"
  | "rdp_guacd_timeout"
  | "rdp_guacd_protocol_error"
  | "rdp_guacd_capability_missing"
  | "rdp_protocol_error"
  | "rdp_connect_failed"
  | "rdp_printing_unavailable"
  | "rdp_drive_unavailable";

export interface RdpGatewayErrorOptions {
  /** Guacamole protocol status returned by guacd, if any. Never a message. */
  readonly guacdStatus?: number;
}

export class RdpGatewayError extends Error {
  readonly code: RdpGatewayErrorCode;
  readonly guacdStatus?: number;

  constructor(
    code: RdpGatewayErrorCode,
    message: string,
    options: RdpGatewayErrorOptions = {},
  ) {
    super(message);
    this.name = "RdpGatewayError";
    this.code = code;
    if (options.guacdStatus !== undefined)
      this.guacdStatus = options.guacdStatus;
  }
}

export function isRdpGatewayError(error: unknown): error is RdpGatewayError {
  return error instanceof RdpGatewayError;
}
