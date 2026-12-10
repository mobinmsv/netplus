import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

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
/** Bumped when the post-handshake secure framing/request set changes. */
export const IPC_PROTOCOL_VERSION = 2;
export const SECURE_FRAME_HEADER_BYTES = 4 + 4 + 32;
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
  /**
   * Sensitive operations are denied unless the supervisor explicitly enables
   * them for an authorized session. Absent means deny.
   */
  capabilities?: {
    /** Full-desktop frame capture; not app-only. */
    capture: boolean;
    /** Keyboard/mouse/window operations. */
    input: boolean;
  };
}

export type WorkerRole = "supervisor" | "worker";

const HEX_256 = /^[0-9a-f]{64}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SID = /^S-1-(?:[0-9]+-){1,14}[0-9]+$/i;
const NAMED_PIPE = /^\\\\.\\pipe\\netplus-worker-[0-9]+-[0-9a-f]{16,32}$/i;

/**
 * The only accepted worker endpoint is the guarded named pipe. The native
 * pipe guard owns the ACL; the AF_UNIX experiment was removed because Node's
 * AF_UNIX bind failed with EACCES on this host.
 */
export function isWorkerEndpoint(value: string): boolean {
  return value.length <= 260 && NAMED_PIPE.test(value);
}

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
    isWorkerEndpoint(context.pipeName) &&
    isString(context.workerSecret, 128) &&
    HEX_256.test(context.workerSecret) &&
    isString(context.challenge, 128) &&
    HEX_256.test(context.challenge) &&
    isStringArray(context.isolationRoots, 32, 4096) &&
    (context.capabilities === undefined ||
      (typeof context.capabilities === "object" &&
        context.capabilities !== null &&
        typeof (context.capabilities as Record<string, unknown>).capture === "boolean" &&
        typeof (context.capabilities as Record<string, unknown>).input === "boolean"))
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

/**
 * Parses exactly one plain frame. The supervisor/worker switch to secure
 * framing immediately after hello-ok; parsing the whole buffer at once could
 * dispatch a plain frame that followed hello-ok before the switch.
 */
export function decodeWorkerFrame(buffer: Buffer): { message: unknown; rest: Buffer } | null {
  if (buffer.length < 4) return null;
  const length = buffer.readUInt32BE(0);
  if (length < 2 || length > MAX_WORKER_FRAME_BYTES) throw new Error("worker frame length out of bounds");
  if (buffer.length < 4 + length) return null;
  const body = buffer.subarray(4, 4 + length);
  return { message: JSON.parse(body.toString("utf8")), rest: buffer.subarray(4 + length) };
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


/** Session key derived from the per-spawn secret and the hello challenge. */
export function deriveSessionKey(workerSecretHex: string, challengeHex: string): Buffer {
  if (!HEX_256.test(workerSecretHex) || !HEX_256.test(challengeHex)) throw new Error("invalid session key material");
  return createHmac("sha256", Buffer.from(workerSecretHex, "hex"))
    .update("netplus-ipc-session-v2")
    .update(Buffer.from(challengeHex, "hex"))
    .digest();
}

export interface SecureParseState {
  lastSeq: number;
}

/**
 * Authenticated, ordered frame: 4-byte body length, 4-byte sequence,
 * 32-byte HMAC-SHA256, JSON body. A replayed or out-of-order frame is
 * rejected. The plain frame format is used only for hello/hello-ok.
 */
export function sealWorkerMessage(key: Buffer, seq: number, message: unknown): Buffer {
  if (!Number.isInteger(seq) || seq <= 0 || seq > 0xffffffff) throw new Error("invalid frame sequence");
  const body = Buffer.from(JSON.stringify(message), "utf8");
  if (body.length < 2 || body.length > MAX_WORKER_FRAME_BYTES) throw new Error("worker frame size out of bounds");
  const header = Buffer.alloc(4 + 4);
  header.writeUInt32BE(body.length, 0);
  header.writeUInt32BE(seq, 4);
  const mac = createHmac("sha256", key).update(header).update(body).digest();
  return Buffer.concat([header, mac, body]);
}

export function openWorkerMessages(
  key: Buffer,
  state: SecureParseState,
  buffer: Buffer,
  maxMessages = Number.POSITIVE_INFINITY,
): { messages: unknown[]; rest: Buffer } {
  const messages: unknown[] = [];
  let offset = 0;
  while (buffer.length - offset >= SECURE_FRAME_HEADER_BYTES) {
    // Bound the work per drain so a compromised worker cannot force an
    // unbounded parse burst before the per-second rate cap closes the socket.
    if (messages.length >= maxMessages) break;
    const length = buffer.readUInt32BE(offset);
    const seq = buffer.readUInt32BE(offset + 4);
    if (length < 2 || length > MAX_WORKER_FRAME_BYTES) throw new Error("worker frame length out of bounds");
    if (buffer.length - offset < SECURE_FRAME_HEADER_BYTES + length) break;
    if (seq <= state.lastSeq) throw new Error("replayed or out-of-order worker frame");
    const mac = buffer.subarray(offset + 8, offset + 40);
    const body = buffer.subarray(offset + 40, offset + 40 + length);
    const expected = createHmac("sha256", key).update(buffer.subarray(offset, offset + 8)).update(body).digest();
    if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) {
      throw new Error("worker frame authentication failed");
    }
    messages.push(JSON.parse(body.toString("utf8")));
    state.lastSeq = seq;
    offset += SECURE_FRAME_HEADER_BYTES + length;
  }
  return { messages, rest: buffer.subarray(offset) };
}


// ---------------------------------------------------------------------------
// IPC v3: nonce-bound handshake and domain-separated directional keys
// ---------------------------------------------------------------------------

export const IPC_PROTOCOL_VERSION_V3 = 3;
export type IpcDirection = "s2w" | "w2s";

/** Fresh 256-bit connection nonce, hex encoded. */
export function generateConnectionNonce(): string {
  return randomBytes(32).toString("hex");
}

/**
 * Supervisor hello proof. The worker has no nonce to bind yet, so this proof
 * covers the supervisor's fresh nonce and the claimed identity; the worker
 * answers with workerHandshakeProofV3 once it has its own nonce.
 */
export function supervisorHelloProofV3(input: {
  secretHex: string;
  challengeHex: string;
  nonceHex: string;
  pid: number;
  windowsSessionId: number;
  sessionId: string;
  userSid: string;
}): string {
  if (!HEX_256.test(input.secretHex) || !HEX_256.test(input.challengeHex)) throw new Error("invalid handshake secret/challenge");
  if (!HEX_256.test(input.nonceHex)) throw new Error("invalid connection nonce");
  if (!Number.isInteger(input.pid) || input.pid <= 0) throw new Error("invalid PID");
  if (!Number.isInteger(input.windowsSessionId) || input.windowsSessionId <= 0) throw new Error("invalid Windows session");
  return createHmac("sha256", Buffer.from(input.secretHex, "hex"))
    .update(
      [
        "netplus-worker-v3",
        "supervisor",
        "hello",
        input.challengeHex.toLowerCase(),
        input.nonceHex.toLowerCase(),
        String(input.pid),
        String(input.windowsSessionId),
        input.sessionId,
        input.userSid,
      ].join("\n"),
    )
    .digest("hex");
}

/**
 * HKDF-SHA256(salt=spawn challenge, ikm=per-spawn secret) with a transcript of
 * both connection nonces. The two directions get different labels, so a frame
 * sealed in one direction can never verify in the other.
 */
export function deriveDirectionalKeys(
  workerSecretHex: string,
  challengeHex: string,
  supervisorNonceHex: string,
  workerNonceHex: string,
): Record<IpcDirection, Buffer> {
  if (!HEX_256.test(workerSecretHex) || !HEX_256.test(challengeHex)) throw new Error("invalid key material");
  if (!HEX_256.test(supervisorNonceHex) || !HEX_256.test(workerNonceHex)) throw new Error("invalid connection nonce");
  if (supervisorNonceHex.toLowerCase() === workerNonceHex.toLowerCase()) throw new Error("connection nonces must differ");
  const ikm = Buffer.from(workerSecretHex, "hex");
  const salt = Buffer.from(challengeHex, "hex");
  const transcript = `netplus-ipc/v3|${challengeHex.toLowerCase()}|${supervisorNonceHex.toLowerCase()}|${workerNonceHex.toLowerCase()}`;
  return {
    s2w: Buffer.from(hkdfSync("sha256", ikm, salt, `${transcript}|netplus-ipc/v3/s2w`, 32)),
    w2s: Buffer.from(hkdfSync("sha256", ikm, salt, `${transcript}|netplus-ipc/v3/w2s`, 32)),
  };
}

/** v3 proof binds the version, roles, both nonces and the peer identity. */
export function workerHandshakeProofV3(input: {
  secretHex: string;
  challengeHex: string;
  role: WorkerRole;
  peerRole: WorkerRole;
  pid: number;
  windowsSessionId: number;
  sessionId: string;
  userSid: string;
  supervisorNonceHex: string;
  workerNonceHex: string;
}): string {
  if (!HEX_256.test(input.secretHex) || !HEX_256.test(input.challengeHex)) throw new Error("invalid handshake secret/challenge");
  if (!HEX_256.test(input.supervisorNonceHex) || !HEX_256.test(input.workerNonceHex)) throw new Error("invalid connection nonce");
  if (!Number.isInteger(input.pid) || input.pid <= 0) throw new Error("invalid PID");
  if (!Number.isInteger(input.windowsSessionId) || input.windowsSessionId <= 0) throw new Error("invalid Windows session");
  return createHmac("sha256", Buffer.from(input.secretHex, "hex"))
    .update(
      [
        "netplus-worker-v3",
        input.role,
        input.peerRole,
        input.challengeHex.toLowerCase(),
        input.supervisorNonceHex.toLowerCase(),
        input.workerNonceHex.toLowerCase(),
        String(input.pid),
        String(input.windowsSessionId),
        input.sessionId,
        input.userSid,
      ].join("\n"),
    )
    .digest("hex");
}

/** Direction-bound secure frame (same wire layout as v2). */
export function sealWorkerMessageV3(
  key: Buffer,
  seq: number,
  message: unknown,
  direction: IpcDirection,
): Buffer {
  if (direction !== "s2w" && direction !== "w2s") throw new Error("invalid direction");
  if (!Number.isInteger(seq) || seq <= 0 || seq > 0xffffffff) throw new Error("invalid frame sequence");
  const body = Buffer.from(JSON.stringify(message), "utf8");
  if (body.length < 2 || body.length > MAX_WORKER_FRAME_BYTES) throw new Error("worker frame size out of bounds");
  const header = Buffer.alloc(4 + 4);
  header.writeUInt32BE(body.length, 0);
  header.writeUInt32BE(seq, 4);
  const tag = Buffer.from(direction === "s2w" ? "S" : "W");
  const mac = createHmac("sha256", key).update(tag).update(header).update(body).digest();
  return Buffer.concat([header, mac, body]);
}

export function openWorkerMessagesV3(
  key: Buffer,
  state: SecureParseState,
  buffer: Buffer,
  direction: IpcDirection,
  maxMessages = Number.POSITIVE_INFINITY,
): { messages: unknown[]; rest: Buffer } {
  if (direction !== "s2w" && direction !== "w2s") throw new Error("invalid direction");
  const messages: unknown[] = [];
  let offset = 0;
  const tag = Buffer.from(direction === "s2w" ? "S" : "W");
  while (buffer.length - offset >= SECURE_FRAME_HEADER_BYTES) {
    if (messages.length >= maxMessages) break;
    const length = buffer.readUInt32BE(offset);
    const seq = buffer.readUInt32BE(offset + 4);
    if (length < 2 || length > MAX_WORKER_FRAME_BYTES) throw new Error("worker frame length out of bounds");
    if (buffer.length - offset < SECURE_FRAME_HEADER_BYTES + length) break;
    if (seq <= state.lastSeq) throw new Error("replayed or out-of-order worker frame");
    const mac = buffer.subarray(offset + 8, offset + 40);
    const body = buffer.subarray(offset + 40, offset + 40 + length);
    const expected = createHmac("sha256", key).update(tag).update(buffer.subarray(offset, offset + 8)).update(body).digest();
    if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) throw new Error("worker frame authentication failed");
    messages.push(JSON.parse(body.toString("utf8")));
    state.lastSeq = seq;
    offset += SECURE_FRAME_HEADER_BYTES + length;
  }
  return { messages, rest: buffer.subarray(offset) };
}
