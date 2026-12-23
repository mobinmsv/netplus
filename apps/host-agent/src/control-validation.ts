import { z } from "zod";
import {
  WindowsAccountCreateInputSchema,
  WindowsAccountPasswordSchema,
  WindowsAccountSidSchema,
  type QualitySettings,
  type ServerToAgent,
} from "@netplus/shared";

/**
 * Runtime validation for every message arriving on the agent's authenticated
 * control WebSocket. The connection is signed and pinned, but a compromised or
 * buggy control plane (or a bad proxy payload) must never be able to crash the
 * agent with `null`/wrong-typed fields. Rejections are reported by type/path
 * only; raw payloads (which can contain launch tickets) are never logged.
 */

const identifier = z.string().min(1).max(256);
const timestamp = z.number().finite();

const modifiers = z
  .object({
    ctrl: z.boolean().optional(),
    alt: z.boolean().optional(),
    shift: z.boolean().optional(),
    meta: z.boolean().optional(),
  })
  .optional();

export const InputEventSchema = z
  .object({
    kind: z.enum(["mouse", "key", "wheel", "touch"]),
    action: z.enum(["down", "up", "move", "click", "scroll"]).optional(),
    // Normalized coordinates inside the captured surface. Both the web client
    // and the agent clamp to this range; reject obviously hostile values.
    x: z.number().finite().min(0).max(1).optional(),
    y: z.number().finite().min(0).max(1).optional(),
    button: z.number().int().min(0).max(4).optional(),
    code: z.string().min(1).max(64).optional(),
    key: z.string().max(8192).optional(),
    text: z.string().max(16384).optional(),
    modifiers,
    deltaX: z.number().finite().min(-1_000_000).max(1_000_000).optional(),
    deltaY: z.number().finite().min(-1_000_000).max(1_000_000).optional(),
  })
  .superRefine((event, ctx) => {
    if ((event.kind === "mouse" || event.kind === "wheel" || event.kind === "touch") && (event.x === undefined || event.y === undefined)) {
      ctx.addIssue({ code: "custom", path: ["x"], message: "pointer events need normalized x and y" });
    }
    if (event.kind === "key" && !event.code && !event.text) {
      ctx.addIssue({ code: "custom", path: ["code"], message: "key events need a code or text" });
    }
  });

export const QualitySettingsSchema = z.object({
  maxFps: z.number().int().min(1).max(120),
  quality: z.number().int().min(1).max(100),
  scale: z.number().finite().min(0.1).max(1),
  preferredFormat: z.enum(["jpeg", "webp", "h264"]).optional(),
});

const launchPolicy = z
  .object({
    clipboard: z.enum(["disabled", "read", "write", "readwrite"]).default("disabled"),
    fileTransfer: z.enum(["disabled", "upload", "download", "both"]).default("disabled"),
    printing: z.boolean().default(false),
    audio: z.boolean().default(false),
    microphone: z.boolean().default(false),
    webcam: z.boolean().default(false),
    allowedChildProcesses: z.array(z.string().max(512)).max(256).default([]),
    allowedDirectories: z.array(z.string().max(1024)).max(256).default([]),
    allowedExtensions: z.array(z.string().max(32)).max(256).default([]),
    fileSizeLimitMb: z.number().finite().min(0).max(1_000_000).default(0),
    network: z.enum(["allow", "deny"]).default("deny"),
    sessionRecording: z.boolean().default(false),
  })
  .passthrough();

const launchApp = z.object({
  id: identifier,
  name: z.string().min(1).max(300),
  kind: z.enum(["application", "desktop"]),
  executablePath: z.string().max(4096).default(""),
  arguments: z.string().max(16_384).default(""),
  workingDirectory: z.string().max(4096).default(""),
  environment: z.record(z.string().max(200), z.string().max(4096)).default({}),
  captureMode: z.enum(["window", "desktop"]).default("window"),
  policy: launchPolicy,
});

/**
 * Window commands are a nested discriminated union: `resize` must carry
 * bounded integer dimensions and nothing else, while control actions must be
 * exactly one of the four documented values with no dimensions. Unknown
 * actions and mixed payloads are rejected.
 */
const sessionWindow = z.discriminatedUnion("action", [  z.strictObject({
    type: z.literal("session.window"),
    sessionId: identifier,
    action: z.literal("resize"),
    width: z.number().int().min(320).max(3840),
    height: z.number().int().min(240).max(2160),
  }),
  z.strictObject({
    type: z.literal("session.window"),
    sessionId: identifier,
    action: z.enum(["minimize", "maximize", "restore", "close", "focus"]),
  }),
]);

export const ServerToAgentSchema = z.union([
  z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    hostId: identifier,
    serverTime: z.string().max(100),
    controlPublicKey: z.string().min(100).max(16_384),
  }),
  z.object({ type: z.literal("ping"), ts: timestamp }),
  z.object({
    type: z.literal("launch"),
    sessionId: identifier,
    ticket: z.string().min(10).max(32_768),
    app: launchApp,
    monitorId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    windowsSid: z.string().max(256).regex(/^S-1-\d+(-\d+)*$/i).optional(),
    limits: z.object({
      maxSessionSeconds: z.number().finite().min(0).max(31 * 24 * 3600),
      idleSeconds: z.number().finite().min(0).max(31 * 24 * 3600),
    }),
  }),
  z.object({ type: z.literal("terminate"), sessionId: identifier, reason: z.string().max(300) }),
  z.object({ type: z.literal("inventory.request"), requestId: z.string().min(1).max(256) }),
  z.object({
    type: z.literal("host.discovery.request"),
    requestId: z.string().min(1).max(64),
    includeUsers: z.boolean(),
  }),
  z.object({ type: z.literal("session.input"), sessionId: identifier, event: InputEventSchema }),
  z.object({ type: z.literal("session.quality"), sessionId: identifier, quality: QualitySettingsSchema }),
  z.object({ type: z.literal("session.keyframe"), sessionId: identifier }),
  sessionWindow,
  z.object({
    type: z.literal("session.file"),
    sessionId: identifier,
    transferId: z.string().min(1).max(128),
    direction: z.enum(["upload", "download"]),
    path: z.string().min(1).max(4096),
    // Added fields are optional to keep older control planes compatible; the
    // agent fails closed when a required field for the requested action is
    // absent. `url` is a relative path on the pinned control-plane origin.
    url: z.string().min(1).max(8192).optional(),
    filename: z.string().min(1).max(255).optional(),
    sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
    sizeBytes: z.number().int().min(0).max(10 * 1024 * 1024 * 1024).optional(),
    overwrite: z.boolean().optional(),
    expiresAt: z.string().max(100).optional(),
  }),
  z.object({ type: z.literal("session.clipboard"), sessionId: identifier, text: z.string().max(256 * 1024) }),
  z.object({ type: z.literal("session.clipboard.request"), sessionId: identifier }),
  z.object({
    type: z.literal("session.clipboard.files"),
    sessionId: identifier,
    requestId: z.string().min(1).max(128),
    paths: z.array(z.string().min(1).max(4096)).min(1).max(20),
  }),
  z.object({
    type: z.literal("session.clipboard.files.request"),
    sessionId: identifier,
    requestId: z.string().min(1).max(128),
  }),
  z.object({
    type: z.literal("session.display"),
    sessionId: identifier,
    monitorId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  }),
  z.object({
    type: z.literal("session.media"),
    sessionId: identifier,
    channel: z.enum(["webcam", "audio"]),
    action: z.enum(["start", "stop"]),
    maxFps: z.number().int().min(1).max(30).optional(),
  }),
  z.object({
    type: z.literal("session.mic"),
    sessionId: identifier,
    action: z.enum(["start", "stop"]),
  }),
  z.object({
    type: z.literal("session.print"),
    sessionId: identifier,
    printJobId: z.string().min(1).max(128),
    transferId: z.string().min(1).max(128),
    url: z.string().min(1).max(8192),
    title: z.string().min(1).max(200),
    imageBase64: z.string().min(100).max(4_000_000),
    maxPages: z.number().int().min(1).max(100),
    expiresAt: z.string().max(100).optional(),
  }),
  z.object({
    type: z.literal("session.mic.chunk"),
    sessionId: identifier,
    seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    sampleRate: z.number().int().min(8000).max(96000),
    channels: z.number().int().min(1).max(2),
    data: z.string().min(1).max(64 * 1024),
  }),
  z.object({ type: z.literal("pong"), ts: timestamp }),
  ]),
  // Account payloads are strict; a password is bounded and never logged.
  z.strictObject({
    type: z.literal("host.accounts.request"),
    requestId: z.string().min(1).max(64),
    action: z.literal("list"),
    payload: z.strictObject({}),
  }),
  z.strictObject({
    type: z.literal("host.accounts.request"),
    requestId: z.string().min(1).max(64),
    action: z.literal("create"),
    payload: WindowsAccountCreateInputSchema,
  }),
  z.strictObject({
    type: z.literal("host.accounts.request"),
    requestId: z.string().min(1).max(64),
    action: z.literal("delete"),
    payload: z.strictObject({ sid: WindowsAccountSidSchema }),
  }),
  z.strictObject({
    type: z.literal("host.accounts.request"),
    requestId: z.string().min(1).max(64),
    action: z.literal("set-enabled"),
    payload: z.strictObject({ sid: WindowsAccountSidSchema, enabled: z.boolean() }),
  }),
  z.strictObject({
    type: z.literal("host.accounts.request"),
    requestId: z.string().min(1).max(64),
    action: z.literal("set-rdp"),
    payload: z.strictObject({ sid: WindowsAccountSidSchema, rdp: z.boolean() }),
  }),
  z.strictObject({
    type: z.literal("host.accounts.request"),
    requestId: z.string().min(1).max(64),
    action: z.literal("set-password"),
    payload: z.strictObject({ sid: WindowsAccountSidSchema, password: WindowsAccountPasswordSchema }),
  }),
  z.strictObject({
    type: z.literal("host.rdp.request"),
    requestId: z.string().min(1).max(64),
  }),
  z.strictObject({
    type: z.literal("host.folders.request"),
    requestId: z.string().min(1).max(64),
    path: z.string().max(4096).optional(),
  }),
  z.strictObject({
    type: z.literal("host.remoteapp.sync"),
    requestId: z.string().min(1).max(64),
    entries: z
      .array(
        z.strictObject({
          applicationId: z.string().uuid(),
          name: z.string().min(1).max(120),
          executablePath: z.string().min(1).max(1024),
        }),
      )
      .max(512),
  }),
  z.strictObject({
    type: z.literal("host.wallpaper.request"),
    requestId: z.string().min(1).max(64),
    sid: z.string().min(3).max(184).regex(/^S-1-5-\d+(-\d+)*$/i),
    username: z.string().min(1).max(256),
  }),
]);

export type ValidatedServerMessage = z.infer<typeof ServerToAgentSchema>;

export type ControlParseResult =
  | { ok: true; message: ServerToAgent }
  | { ok: false; reason: string };

/**
 * Parses a control message without ever including payload values in the error.
 * The returned reason is a bounded path/code pair suitable for a rate-limited
 * diagnostic log.
 */
export function parseServerToAgent(raw: string): ControlParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "malformed_json" };
  }
  const result = ServerToAgentSchema.safeParse(parsed);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path?.length ? issue.path.join(".") : "message";
    return { ok: false, reason: `${path}:${issue?.code ?? "invalid"}` };
  }
  // The runtime shape is validated; the compile-time shared type is the
  // contract with the control plane.
  return { ok: true, message: result.data as ServerToAgent };
}

/** Clamped quality used by the capture loop after schema validation. */
export function clampQuality(quality: QualitySettings): QualitySettings {
  return {
    maxFps: Math.max(1, Math.min(60, Math.round(quality.maxFps))),
    quality: Math.max(30, Math.min(95, Math.round(quality.quality))),
    scale: Math.max(0.25, Math.min(1, quality.scale)),
    // H.264 is only used when the browser asks for it; JPEG stays the default.
    preferredFormat: quality.preferredFormat === "h264" ? "h264" : "jpeg",
  };
}
