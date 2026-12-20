import { createHash, timingSafeEqual } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import {
  RdcCleanPathCodecError,
  decodeRdcCleanPathRequest,
  encodeRdcCleanPathError,
  encodeRdcCleanPathResponse,
} from "./rdcleanpath.js";

export interface RdcCleanPathRelayTarget {
  host: string;
  port: number;
  certificateMode: "pinned" | "tofu";
  certificateFingerprints: readonly string[];
}

export interface RdcCleanPathRelayOptions {
  target: RdcCleanPathRelayTarget;
  expectedProxyAuth: string;
  send: (data: Buffer) => void;
  onClose?: (reason: string) => void;
  onError?: (error: RdcCleanPathRelayError) => void;
  onEstablished?: (serverAddr: string) => void;
  connectTimeoutMs?: number;
  handshakeTimeoutMs?: number;
  maxHandshakeBytes?: number;
}

export interface RdcCleanPathRelayErrorDetails {
  code: string;
  errorCode: number;
  wsaError?: number;
  httpStatusCode?: number;
}

export class RdcCleanPathRelayError extends Error {
  readonly code: string;
  readonly errorCode: number;
  readonly wsaError?: number;
  readonly httpStatusCode?: number;

  constructor(details: RdcCleanPathRelayErrorDetails) {
    super(details.code);
    this.name = "RdcCleanPathRelayError";
    this.code = details.code;
    this.errorCode = details.errorCode;
    this.wsaError = details.wsaError;
    this.httpStatusCode = details.httpStatusCode;
  }
}

export const RDCLEANPATH_ERR_CODE = {
  TARGET_UNREACHABLE: 103,
  TLS_HANDSHAKE_FAILED: 105,
  PROXY_AUTH_INVALID: 16384,
  DESTINATION_DENIED: 16385,
  CERT_PIN_MISMATCH: 16386,
  REQUEST_INVALID: 16387,
} as const;

const MAX_HANDSHAKE_BYTES = 64 * 1024;
const DEFAULT_CONNECT_TIMEOUT_MS = 5_000;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 10_000;
const MAX_X224_BYTES = 4_096;
const MAX_CERT_CHAIN = 10;

export function fingerprintDer(der: Buffer): string {
  return createHash("sha256").update(der).digest("hex");
}

function normalizeFingerprint(value: string): string {
  return value.replace(/:/g, "").trim().toLowerCase();
}

function expectedDestination(target: RdcCleanPathRelayTarget): string {
  const host = target.host.includes(":") && !target.host.startsWith("[") ? `[${target.host}]` : target.host;
  return `${host}:${target.port}`;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function wsaErrorFor(error: unknown): number | undefined {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  switch (code) {
    case "ECONNREFUSED":
      return 10061;
    case "ETIMEDOUT":
      return 10060;
    case "ENOTFOUND":
      return 11001;
    case "EHOSTUNREACH":
      return 10065;
    case "ENETUNREACH":
      return 10051;
    default:
      return undefined;
  }
}

function x224FromBuffer(buffer: Buffer): { pdu: Buffer; rest: Buffer } | null {
  if (buffer.length < 4) return null;
  if (buffer[0] !== 0x03) throw new Error("X.224 response is not TPKT v3");
  const length = buffer.readUInt16BE(2);
  if (length < 4 || length > MAX_X224_BYTES) throw new Error("invalid X.224 response length");
  if (buffer.length < length) return null;
  return { pdu: buffer.subarray(0, length), rest: buffer.subarray(length) };
}

export class RdcCleanPathRelay {
  private readonly target: RdcCleanPathRelayTarget;
  private readonly expectedProxyAuth: string;
  private readonly sendFn: (data: Buffer) => void;
  private readonly onClose?: (reason: string) => void;
  private readonly onError?: (error: RdcCleanPathRelayError) => void;
  private readonly onEstablished?: (serverAddr: string) => void;
  private readonly connectTimeoutMs: number;
  private readonly handshakeTimeoutMs: number;
  private readonly maxHandshakeBytes: number;
  private socket: net.Socket | null = null;
  private tlsSocket: tls.TLSSocket | null = null;
  private _established = false;
  private closed = false;
  private handshake: Promise<void> | null = null;
  private closeNotified = false;

  constructor(options: RdcCleanPathRelayOptions) {
    this.target = options.target;
    this.expectedProxyAuth = options.expectedProxyAuth;
    this.sendFn = options.send;
    this.onClose = options.onClose;
    this.onError = options.onError;
    this.onEstablished = options.onEstablished;
    this.connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    this.maxHandshakeBytes = options.maxHandshakeBytes ?? MAX_HANDSHAKE_BYTES;
  }

  get established(): boolean {
    return this._established;
  }

  get closedState(): boolean {
    return this.closed;
  }

  async handleClientMessage(data: Buffer): Promise<void> {
    if (this.closed) return;
    if (!this._established) {
      if (this.handshake) {
        this.fail(this.error("unexpected_early_message", RDCLEANPATH_ERR_CODE.REQUEST_INVALID));
        return;
      }
      if (data.length > this.maxHandshakeBytes) {
        await this.failAndSend(this.error("handshake_oversized", RDCLEANPATH_ERR_CODE.REQUEST_INVALID));
        return;
      }
      this.handshake = this.handshakeAndConnect(data);
      await this.handshake;
      return;
    }
    if (!this.tlsSocket || this.tlsSocket.destroyed) {
      this.close("transport_gone");
      return;
    }
    this.tlsSocket.write(data);
  }

  close(reason = "closed"): void {
    if (this.closed) return;
    this.closed = true;
    this._established = false;
    const tlsSocket = this.tlsSocket;
    this.tlsSocket = null;
    if (tlsSocket) {
      try {
        tlsSocket.destroy();
      } catch {
        /* already closed */
      }
    }
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      try {
        socket.destroy();
      } catch {
        /* already closed */
      }
    }
    if (!this.closeNotified) {
      this.closeNotified = true;
      this.onClose?.(reason);
    }
  }

  private error(
    code: string,
    errorCode: number,
    extra: { wsaError?: number; httpStatusCode?: number } = {},
  ): RdcCleanPathRelayError {
    return new RdcCleanPathRelayError({ code, errorCode, ...extra });
  }

  private fail(error: RdcCleanPathRelayError): void {
    if (this.closed) return;
    this.onError?.(error);
    this.close(error.code);
  }

  private async failAndSend(error: RdcCleanPathRelayError): Promise<void> {
    if (this.closed) return;
    try {
      this.sendFn(
        encodeRdcCleanPathError({
          errorCode: error.errorCode,
          ...(error.wsaError !== undefined ? { wsaError: error.wsaError } : {}),
          ...(error.httpStatusCode !== undefined ? { httpStatusCode: error.httpStatusCode } : {}),
        }),
      );
    } catch {
      /* socket may already be gone */
    }
    this.fail(error);
  }

  private async handshakeAndConnect(data: Buffer): Promise<void> {
    let request: ReturnType<typeof decodeRdcCleanPathRequest>;
    try {
      request = decodeRdcCleanPathRequest(data);
    } catch (error) {
      const code = error instanceof RdcCleanPathCodecError ? error.code : "rdcleanpath_malformed";
      await this.failAndSend(this.error(code, RDCLEANPATH_ERR_CODE.REQUEST_INVALID, { httpStatusCode: 400 }));
      return;
    }

    if (!safeEqual(request.proxyAuth, this.expectedProxyAuth)) {
      await this.failAndSend(
        this.error("proxy_auth_invalid", RDCLEANPATH_ERR_CODE.PROXY_AUTH_INVALID, { httpStatusCode: 401 }),
      );
      return;
    }
    if (request.destination !== expectedDestination(this.target)) {
      await this.failAndSend(
        this.error("destination_denied", RDCLEANPATH_ERR_CODE.DESTINATION_DENIED, { httpStatusCode: 403 }),
      );
      return;
    }
    if (
      this.target.certificateMode === "pinned" &&
      this.target.certificateFingerprints.length === 0
    ) {
      await this.failAndSend(this.error("cert_pin_misconfigured", RDCLEANPATH_ERR_CODE.CERT_PIN_MISMATCH));
      return;
    }

    const socket = net.connect({ host: this.target.host, port: this.target.port });
    this.socket = socket;
    socket.setNoDelay(true);
    socket.on("error", () => {
      /* handled by awaited operations */
    });

    try {
      await this.waitForConnect(socket);
    } catch (error) {
      await this.failAndSend(
        this.error("target_unreachable", RDCLEANPATH_ERR_CODE.TARGET_UNREACHABLE, {
          ...(wsaErrorFor(error) !== undefined ? { wsaError: wsaErrorFor(error) } : {}),
          httpStatusCode: 502,
        }),
      );
      return;
    }
    if (this.closed) return;

    let x224Promise: Promise<{ pdu: Buffer; rest: Buffer }>;
    try {
      x224Promise = this.readX224(socket);
      socket.write(request.x224);
    } catch (error) {
      await this.failAndSend(
        this.error("x224_write_failed", RDCLEANPATH_ERR_CODE.TARGET_UNREACHABLE, {
          ...(wsaErrorFor(error) !== undefined ? { wsaError: wsaErrorFor(error) } : {}),
        }),
      );
      return;
    }

    let x224Response: Buffer;
    try {
      const parsed = await x224Promise;
      x224Response = parsed.pdu;
      if (parsed.rest.length > 0) socket.unshift(parsed.rest);
      socket.pause();
    } catch (error) {
      await this.failAndSend(
        this.error("x224_failed", RDCLEANPATH_ERR_CODE.TARGET_UNREACHABLE, {
          ...(wsaErrorFor(error) !== undefined ? { wsaError: wsaErrorFor(error) } : {}),
        }),
      );
      return;
    }
    if (this.closed) return;

    let tlsSocket: tls.TLSSocket;
    try {
      tlsSocket = await this.upgradeTls(socket);
    } catch (error) {
      const failure = error instanceof RdcCleanPathRelayError
        ? error
        : this.error("tls_handshake_failed", RDCLEANPATH_ERR_CODE.TLS_HANDSHAKE_FAILED, { httpStatusCode: 502 });
      await this.failAndSend(failure);
      return;
    }
    if (this.closed) {
      tlsSocket.destroy();
      return;
    }
    this.tlsSocket = tlsSocket;

    let certChain: Buffer[];
    try {
      certChain = this.captureCertChain(tlsSocket);
    } catch {
      await this.failAndSend(this.error("tls_no_certificate", RDCLEANPATH_ERR_CODE.TLS_HANDSHAKE_FAILED));
      return;
    }
    if (!this.certificateAllowed(certChain[0]!)) {
      await this.failAndSend(this.error("cert_pin_mismatch", RDCLEANPATH_ERR_CODE.CERT_PIN_MISMATCH));
      return;
    }

    const remoteAddress = tlsSocket.remoteAddress ?? socket.remoteAddress ?? this.target.host;
    const serverAddr = remoteAddress.startsWith("::ffff:") ? remoteAddress.slice(7) : remoteAddress;

    tlsSocket.on("data", (chunk: Buffer) => {
      if (this.closed) return;
      try {
        this.sendFn(chunk);
      } catch {
        this.close("browser_send_failed");
      }
    });
    tlsSocket.on("error", (error) => {
      if (this.closed) return;
      this.fail(this.error("tls_transport_error", RDCLEANPATH_ERR_CODE.TLS_HANDSHAKE_FAILED, error.code ? { wsaError: wsaErrorFor(error) } : {}));
    });
    tlsSocket.on("close", () => {
      if (!this.closed) this.close("transport_closed");
    });

    this._established = true;
    this.onEstablished?.(serverAddr);
    try {
      this.sendFn(
        encodeRdcCleanPathResponse({
          x224: x224Response,
          certChain,
          serverAddr,
        }),
      );
    } catch {
      this.close("browser_send_failed");
    }
  }

  private waitForConnect(socket: net.Socket): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(Object.assign(new Error("connect timeout"), { code: "ETIMEDOUT" }));
      }, this.connectTimeoutMs);
      const onConnect = (): void => {
        cleanup();
        resolve();
      };
      const onError = (error: Error): void => {
        cleanup();
        reject(error);
      };
      const cleanup = (): void => {
        clearTimeout(timer);
        socket.off("connect", onConnect);
        socket.off("error", onError);
      };
      socket.once("connect", onConnect);
      socket.once("error", onError);
    });
  }

  private readX224(socket: net.Socket): Promise<{ pdu: Buffer; rest: Buffer }> {
    return new Promise((resolve, reject) => {
      let buffer = Buffer.alloc(0);
      const timer = setTimeout(() => {
        cleanup();
        reject(Object.assign(new Error("X.224 response timeout"), { code: "ETIMEDOUT" }));
      }, this.handshakeTimeoutMs);
      const cleanup = (): void => {
        clearTimeout(timer);
        socket.off("data", onData);
        socket.off("error", onError);
        socket.off("close", onClose);
      };
      const onData = (chunk: Buffer): void => {
        buffer = Buffer.concat([buffer, chunk]);
        if (buffer.length > MAX_X224_BYTES) {
          cleanup();
          reject(new Error("X.224 response too large"));
          return;
        }
        try {
          const parsed = x224FromBuffer(buffer);
          if (!parsed) return;
          cleanup();
          resolve(parsed);
        } catch (error) {
          cleanup();
          reject(error);
        }
      };
      const onError = (error: Error): void => {
        cleanup();
        reject(error);
      };
      const onClose = (): void => {
        cleanup();
        reject(new Error("target closed before X.224 response"));
      };
      socket.on("data", onData);
      socket.once("error", onError);
      socket.once("close", onClose);
    });
  }

  private upgradeTls(socket: net.Socket): Promise<tls.TLSSocket> {
    return new Promise<tls.TLSSocket>((resolve, reject) => {
      const host = this.target.host;
      const servername = net.isIP(host) === 0 ? host : undefined;
      const tlsSocket = tls.connect({
        socket,
        rejectUnauthorized: false,
        ...(servername ? { servername } : {}),
      });
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        tlsSocket.destroy();
        reject(new Error("TLS handshake timeout"));
      }, this.handshakeTimeoutMs);
      const cleanup = (): void => {
        clearTimeout(timer);
        tlsSocket.off("secureConnect", onSecure);
        tlsSocket.off("error", onError);
      };
      const onSecure = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(tlsSocket);
      };
      const onError = (error: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      tlsSocket.once("secureConnect", onSecure);
      tlsSocket.once("error", onError);
    });
  }

  private captureCertChain(tlsSocket: tls.TLSSocket): Buffer[] {
    const peer = tlsSocket.getPeerCertificate(true);
    if (!peer || !Buffer.isBuffer(peer.raw) || peer.raw.length === 0) {
      throw new Error("TLS peer certificate missing");
    }
    const chain: Buffer[] = [];
    const seen = new Set<string>();
    let current: tls.DetailedPeerCertificate | undefined = peer;
    while (current && Buffer.isBuffer(current.raw) && chain.length < MAX_CERT_CHAIN) {
      const hash = fingerprintDer(current.raw);
      if (seen.has(hash)) break;
      seen.add(hash);
      chain.push(current.raw);
      const issuer: tls.DetailedPeerCertificate | undefined = current.issuerCertificate;
      if (!issuer || issuer === current) break;
      current = issuer;
    }
    if (chain.length === 0) throw new Error("TLS certificate chain empty");
    return chain;
  }

  private certificateAllowed(leaf: Buffer): boolean {
    if (this.target.certificateMode === "tofu") return true;
    const actual = fingerprintDer(leaf);
    return this.target.certificateFingerprints.some(
      (value) => normalizeFingerprint(value) === actual,
    );
  }
}
