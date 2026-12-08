import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Pure worker/supervisor IPC foundation for the Session-0 design in
 * docs/SESSION_WORKER_ARCHITECTURE.md.
 *
 * This module deliberately has no Windows API, no pipe, no network and no
 * HostAgent import. It defines the authenticated context, handshake proof and
 * length-prefixed message framing so the native service/worker adapter can be
 * wired and tested without weakening the existing agent.
 */

export const WORKER_CONTEXT_VERSION = 1;
export const MAX_WORKER_FRAME_BYTES = 1024 * 1024;

export interface WorkerContext {
  version: typeof WORKER_CONTEXT_VERSION;
  hostId: string;
  server: string;
  /** Public control-plane key only; the host private key never leaves Session 0. */
  controlPublicKeyPem: string;
  sessionId: string;
  userSid: string;
  allowedPortalUserIds: string[];
  pipeName: string;
  /** 256-bit per-spawn secret, hex encoded. */
  workerSecret: string;
  /** Random challenge for the mutual handshake, hex encoded. */
  challenge: string;
  isolationRoots: string[];
}

export type WorkerRole = "supervisor" | "worker";

const HEX_256 = /^[0-9a-f]{64}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SID = /^S-1-(?:[0-9]+-){1,14}[0-9]+$/i;
const PIPE = /^\\\\.\\pipe\\netplus-worker-[0-9]+-[0-9a-f]{32}$/i;

function isString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isStringArray(value: unknown, maxItems: number, maxLength: number): value is string[] {
  return Array.isArray(value) && value.length <= maxItems && value.every((item) => isString(item, maxLength));
}

/** Encodes only after validating; the context contains a per-spawn secret. */
export function encodeWorkerContext(context: WorkerContext): string {
  if (!isWorkerContext(context)) throw new Error("invalid worker context");
  return JSON.stringify(context);
}

export function decodeWorkerContext(raw: string | undefined): WorkerContext | null {
  if (!raw || raw.length > 64 * 1024) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isWorkerContext(value) ? value : null;
  } catch {
    return null;
  }
}

export function isWorkerContext(value: unknown): value is WorkerContext {
  if (!value || typeof value !== "object") return false;
  const context = value as Record<string, unknown>;
  return (
    context.version === WORKER_CONTEXT_VERSION &&
    isString(context.hostId, 80) &&
    UUID.test(context.hostId) &&
    isString(context.server, 2048) &&
    /^https?:\/\//i.test(context.server) &&
    isString(context.controlPublicKeyPem, 16_384) &&
    context.controlPublicKeyPem.includes("BEGIN PUBLIC KEY") &&
    isString(context.sessionId, 80) &&
    UUID.test(context.sessionId) &&
    isString(context.userSid, 256) &&
    SID.test(context.userSid) &&
    isStringArray(context.allowedPortalUserIds, 100, 80) &&
    isString(context.pipeName, 256) &&
    PIPE.test(context.pipeName) &&
    isString(context.workerSecret, 128) &&
    HEX_256.test(context.workerSecret) &&
    isString(context.challenge, 128) &&
    HEX_256.test(context.challenge) &&
    isStringArray(context.isolationRoots, 32, 4096)
  );
}

/** Canonical proof binds role, PID, Windows session, remote session and user SID. */
export function workerHandshakeProof(input: {
  secretHex: string;
  challengeHex: string;
  role: WorkerRole;
  pid: number;
  windowsSessionId: number;
  sessionId: string;
  userSid: string;
}): string {
  if (!HEX_256.test(input.secretHex) || !HEX_256.test(input.challengeHex)) throw new Error("invalid handshake secret/challenge");
  if (!Number.isInteger(input.pid) || input.pid <= 0) throw new Error("invalid PID");
  if (!Number.isInteger(input.windowsSessionId) || input.windowsSessionId <= 0) throw new Error("invalid Windows session");
  return createHmac("sha256", Buffer.from(input.secretHex, "hex"))
    .update(
      [
        "netplus-worker-v1",
        input.role,
        input.challengeHex.toLowerCase(),
        String(input.pid),
        String(input.windowsSessionId),
        input.sessionId,
        input.userSid,
      ].join("\n"),
    )
    .digest("hex");
}

export function verifyWorkerHandshake(expected: string, actual: string): boolean {
  if (!HEX_256.test(expected) || !HEX_256.test(actual)) return false;
  const left = Buffer.from(expected, "hex");
  const right = Buffer.from(actual, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Length-prefixed JSON frames; a single connection can split or coalesce them. */
export function encodeWorkerFrame(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  if (body.length < 2 || body.length > MAX_WORKER_FRAME_BYTES) throw new Error("worker frame size out of bounds");
  const frame = Buffer.allocUnsafe(4 + body.length);
  frame.writeUInt32BE(body.length, 0);
  body.copy(frame, 4);
  return frame;
}

export function decodeWorkerFrames(buffer: Buffer): { messages: unknown[]; rest: Buffer } {
  const messages: unknown[] = [];
  let offset = 0;
  while (buffer.length - offset >= 4) {
    const length = buffer.readUInt32BE(offset);
    if (length < 2 || length > MAX_WORKER_FRAME_BYTES) throw new Error("worker frame length out of bounds");
    if (buffer.length - offset - 4 < length) break;
    const body = buffer.subarray(offset + 4, offset + 4 + length);
    messages.push(JSON.parse(body.toString("utf8")));
    offset += 4 + length;
  }
  return { messages, rest: buffer.subarray(offset) };
}
