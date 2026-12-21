/**
 * One-time RDP gateway tickets.
 *
 * A ticket authorizes exactly one gateway WebSocket connection. It is bound to
 * the portal session, user, application, server-side RDP target and gateway.
 * It is short-lived (5-60 seconds), HMAC-signed, and consumed atomically by an
 * in-process JTI store. It never contains a Windows credential, host address or
 * reusable portal session cookie.
 *
 * The signing key is derived from SESSION_SECRET plus a per-process boot nonce.
 * A restart therefore invalidates every outstanding ticket instead of leaving
 * a ticket valid while its replay store has disappeared. Multi-instance
 * gateways need a shared JTI store before they can be supported.
 */
import {
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import { RdpGatewayError } from "./errors.js";

export interface GatewayTicketBinding {
  readonly sessionId: string;
  readonly userId: string;
  readonly applicationId: string;
  readonly targetId: string;
  readonly gatewayId: string;
}

export interface GatewayTicketPayload extends GatewayTicketBinding {
  readonly v: 1;
  readonly typ: "rdp-gateway";
  readonly jti: string;
  readonly iat: number;
  readonly exp: number;
}

export interface GatewayTicketSignerOptions {
  readonly secret: string;
  readonly ttlSeconds?: number;
  /**
   * Test-only deterministic nonce. Production callers must omit it so a
   * process restart invalidates outstanding tickets.
   */
  readonly bootNonce?: Buffer;
  readonly now?: () => number;
}

const TOKEN_PREFIX = "np6";
const MIN_TTL_SECONDS = 5;
const MAX_TTL_SECONDS = 60;

function deriveKey(secret: string, bootNonce: Buffer): Buffer {
  if (secret.length < 32) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "SESSION_SECRET is too short for gateway tickets",
    );
  }
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(secret, "utf8"),
      bootNonce,
      Buffer.from("netplus:rdp-gateway-ticket:v1", "utf8"),
      32,
    ),
  );
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(payload: Buffer, key: Buffer): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireBindingString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 128) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      `gateway ticket ${label} is invalid`,
    );
  }
  return value;
}

function requireTicketString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 128) {
    throw new RdpGatewayError("rdp_ticket_invalid", `gateway ticket ${label} is invalid`);
  }
  return value;
}

export class GatewayTicketSigner {
  readonly ttlSeconds: number;
  private readonly key: Buffer;
  private readonly now: () => number;

  constructor(options: GatewayTicketSignerOptions) {
    const ttl = options.ttlSeconds ?? 30;
    if (
      !Number.isInteger(ttl) ||
      ttl < MIN_TTL_SECONDS ||
      ttl > MAX_TTL_SECONDS
    ) {
      throw new RdpGatewayError(
        "rdp_gateway_misconfigured",
        `gateway ticket TTL must be between ${MIN_TTL_SECONDS} and ${MAX_TTL_SECONDS} seconds`,
      );
    }
    this.ttlSeconds = ttl;
    this.key = deriveKey(options.secret, options.bootNonce ?? randomBytes(32));
    this.now = options.now ?? (() => Date.now());
  }

  mint(binding: GatewayTicketBinding, nowMs = this.now(), tokenJti?: string): string {
    const iat = Math.floor(nowMs / 1000);
    const jti = tokenJti ?? randomUUID();
    if (typeof jti !== "string" || jti.length === 0 || jti.length > 128) {
      throw new RdpGatewayError(
        "rdp_gateway_misconfigured",
        "gateway ticket jti is invalid",
      );
    }
    const payload: GatewayTicketPayload = {
      v: 1,
      typ: "rdp-gateway",
      jti,
      sessionId: requireBindingString(binding.sessionId, "session id"),
      userId: requireBindingString(binding.userId, "user id"),
      applicationId: requireBindingString(
        binding.applicationId,
        "application id",
      ),
      targetId: requireBindingString(binding.targetId, "target id"),
      gatewayId: requireBindingString(binding.gatewayId, "gateway id"),
      iat,
      exp: iat + this.ttlSeconds,
    };
    // Keep field names short in the token; map back explicitly on verify.
    const wire = {
      v: payload.v,
      typ: payload.typ,
      jti: payload.jti,
      sid: payload.sessionId,
      uid: payload.userId,
      aid: payload.applicationId,
      tid: payload.targetId,
      gw: payload.gatewayId,
      iat: payload.iat,
      exp: payload.exp,
    };
    const encodedPayload = base64url(JSON.stringify(wire));
    const signature = sign(Buffer.from(encodedPayload, "utf8"), this.key);
    return `${TOKEN_PREFIX}.${encodedPayload}.${signature}`;
  }

  /**
   * Verify signature, expiry, binding and single-use state. The JTI is consumed
   * only after every other check passes, so a forged/wrong-user ticket cannot
   * burn an otherwise valid ticket.
   */
  verify(
    token: string,
    expected: GatewayTicketBinding,
    store: OneTimeTicketStore,
    nowMs = this.now(),
  ): GatewayTicketPayload {
    if (typeof token !== "string" || token.length > 4096) {
      throw new RdpGatewayError(
        "rdp_ticket_invalid",
        "gateway ticket is invalid",
      );
    }
    const parts = token.split(".");
    if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
      throw new RdpGatewayError(
        "rdp_ticket_invalid",
        "gateway ticket is invalid",
      );
    }
    const [, encodedPayload, signature] = parts;
    if (!encodedPayload || !signature) {
      throw new RdpGatewayError(
        "rdp_ticket_invalid",
        "gateway ticket is invalid",
      );
    }
    const expectedSignature = sign(
      Buffer.from(encodedPayload, "utf8"),
      this.key,
    );
    if (!safeEqual(signature, expectedSignature)) {
      throw new RdpGatewayError(
        "rdp_ticket_invalid",
        "gateway ticket signature is invalid",
      );
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(
        Buffer.from(encodedPayload, "base64url").toString("utf8"),
      );
    } catch {
      throw new RdpGatewayError(
        "rdp_ticket_invalid",
        "gateway ticket payload is invalid",
      );
    }
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
      throw new RdpGatewayError(
        "rdp_ticket_invalid",
        "gateway ticket payload is invalid",
      );
    }
    const wire = decoded as Record<string, unknown>;
    if (wire.v !== 1 || wire.typ !== "rdp-gateway") {
      throw new RdpGatewayError(
        "rdp_ticket_invalid",
        "gateway ticket type is invalid",
      );
    }
    const payload: GatewayTicketPayload = {
      v: 1,
      typ: "rdp-gateway",
      jti: requireTicketString(wire.jti, "jti"),
      sessionId: requireTicketString(wire.sid, "session id"),
      userId: requireTicketString(wire.uid, "user id"),
      applicationId: requireTicketString(wire.aid, "application id"),
      targetId: requireTicketString(wire.tid, "target id"),
      gatewayId: requireTicketString(wire.gw, "gateway id"),
      iat:
        typeof wire.iat === "number" && Number.isInteger(wire.iat)
          ? wire.iat
          : -1,
      exp:
        typeof wire.exp === "number" && Number.isInteger(wire.exp)
          ? wire.exp
          : -1,
    };
    if (
      payload.iat < 0 ||
      payload.exp <= payload.iat ||
      payload.exp - payload.iat < MIN_TTL_SECONDS ||
      payload.exp - payload.iat > MAX_TTL_SECONDS
    ) {
      throw new RdpGatewayError(
        "rdp_ticket_invalid",
        "gateway ticket timestamps are invalid",
      );
    }

    const nowSeconds = Math.floor(nowMs / 1000);
    if (nowSeconds < payload.iat - 5) {
      throw new RdpGatewayError(
        "rdp_ticket_invalid",
        "gateway ticket is not valid yet",
      );
    }
    if (nowSeconds >= payload.exp) {
      throw new RdpGatewayError(
        "rdp_ticket_expired",
        "gateway ticket has expired",
      );
    }
    if (
      payload.sessionId !==
        requireBindingString(expected.sessionId, "session id") ||
      payload.userId !== requireBindingString(expected.userId, "user id") ||
      payload.applicationId !==
        requireBindingString(expected.applicationId, "application id") ||
      payload.targetId !==
        requireBindingString(expected.targetId, "target id") ||
      payload.gatewayId !==
        requireBindingString(expected.gatewayId, "gateway id")
    ) {
      throw new RdpGatewayError(
        "rdp_ticket_invalid",
        "gateway ticket is bound to a different session",
      );
    }

    store.consume(payload.jti, payload.exp, nowSeconds);
    return payload;
  }
}

/**
 * In-process, single-use JTI store. This is intentionally small and bounded.
 * It is not shared across processes; a multi-instance gateway is unsupported
 * until a transactional shared store exists.
 */
export class OneTimeTicketStore {
  private readonly seen = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(maxEntries = 50_000) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RdpGatewayError(
        "rdp_gateway_misconfigured",
        "ticket store size is invalid",
      );
    }
    this.maxEntries = maxEntries;
  }

  get size(): number {
    return this.seen.size;
  }

  consume(jti: string, expiresAtSeconds: number, nowSeconds: number): void {
    this.prune(nowSeconds);
    if (this.seen.has(jti)) {
      throw new RdpGatewayError(
        "rdp_ticket_replayed",
        "gateway ticket has already been used",
      );
    }
    if (this.seen.size >= this.maxEntries) {
      throw new RdpGatewayError(
        "rdp_ticket_store_full",
        "gateway ticket store is full",
      );
    }
    this.seen.set(jti, expiresAtSeconds);
  }

  prune(nowSeconds: number): void {
    for (const [jti, expiresAt] of this.seen) {
      if (expiresAt <= nowSeconds) this.seen.delete(jti);
    }
  }
}
