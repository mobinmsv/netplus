import { randomUUID, verify as verifySignature } from "node:crypto";
import { basename } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import {
  CLIPBOARD_FILES_MAX,
  HostCapabilitySchema,
  HostInventorySchema,
  decodeAgentAudio,
  decodeAgentFrame,
  validateRequestedHostPath,
  validateTransferFilename,
  type AgentToServer,
  type ClientToServer,
  type ClipboardFileInfo,
  type InputEvent,
  type QualitySettings,
  type RemoteWindowState,
  type ServerToAgent,
  type ServerToClient,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { reconcileHostOnConnect } from "../services/host-rdp.js";
import { reconcileWindowsAccountsForHost } from "../services/windows-provisioning.js";
import { scanHostInventory } from "../services/host-inventory.js";
import { getSession, terminateSession } from "../services/sessions.js";
import { approveTicketUse } from "../services/session-policy.js";
import { loadSessionPolicy } from "../services/session-policy.js";
import {
  applyAgentFileResult,
  getTransfer,
  resolveTransferPolicy,
  transferModeAllows,
} from "../services/file-transfer.js";
import {
  auditClipboardFiles,
  resolveClipboardPaste,
  type ClipboardTransferRow,
} from "../services/clipboard-files.js";
import { monitorsFromCapabilities, parseMonitorList } from "../services/display.js";
import { recordFrame } from "../services/recording.js";
import { recordAudit, recordSessionEvent } from "../lib/audit.js";
import { verifyCompactToken } from "../lib/crypto.js";
import { registerSessionSocket } from "./session-sockets.js";
import { addWebRtcIce, ingestWebRtcFrame, startWebRtc, stopWebRtc, webRtcAvailability } from "../transport/webrtc/registry.js";
import { nextRung, rungQuality } from "../services/adaptive-quality.js";
import { clientIp, userAgent } from "../auth/context.js";
import {
  approveObserverConsent,
  checkObserverTicket,
  clearObserverConsentTimer,
  endObserver,
  endObserversForSession,
  getLiveObserverSocket,
  getPendingObserver,
  markObserverConnected,
  recordObserverConnected,
  registerObserverConsentTimer,
  registerObserverSocket,
  unregisterObserverSocket,
} from "../services/session-observer.js";

interface AgentQuery {
  hostId?: string;
  ts?: string;
  nonce?: string;
  sig?: string;
}

interface HostRow {
  id: string;
  org_id: string;
  hostname: string;
  public_key_pem: string;
  capabilities: Record<string, unknown>;
  inventory: unknown;
  maintenance: boolean;
}

function sendJson(socket: WebSocket, message: ServerToClient | ServerToAgent | AgentToServer | Record<string, unknown>): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function inRange(value: unknown, min: number, max: number): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function isValidInputEvent(value: unknown): value is InputEvent {
  if (!isRecord(value)) return false;
  const kind = value.kind;
  if (kind !== "mouse" && kind !== "key" && kind !== "wheel" && kind !== "touch") return false;
  if (kind !== "key" && (!inRange(value.x, 0, 1) || !inRange(value.y, 0, 1))) return false;
  if (value.button !== undefined && !(Number.isInteger(value.button) && (value.button as number) >= 0 && (value.button as number) <= 4)) return false;
  if (value.deltaX !== undefined && !inRange(value.deltaX, -100_000, 100_000)) return false;
  if (value.deltaY !== undefined && !inRange(value.deltaY, -100_000, 100_000)) return false;
  if (value.code !== undefined && (typeof value.code !== "string" || value.code.length > 64)) return false;
  if (value.key !== undefined && (typeof value.key !== "string" || value.key.length > 64)) return false;
  if (value.text !== undefined && (typeof value.text !== "string" || value.text.length > 4096)) return false;
  if (value.modifiers !== undefined) {
    if (!isRecord(value.modifiers)) return false;
    for (const key of ["ctrl", "alt", "shift", "meta"] as const) {
      if (value.modifiers[key] !== undefined && typeof value.modifiers[key] !== "boolean") return false;
    }
  }
  return true;
}

function isValidQuality(value: unknown): value is QualitySettings {
  if (!isRecord(value)) return false;
  if (!Number.isInteger(value.maxFps) || (value.maxFps as number) < 1 || (value.maxFps as number) > 120) return false;
  if (!Number.isInteger(value.quality) || (value.quality as number) < 1 || (value.quality as number) > 100) return false;
  if (!inRange(value.scale, 0.1, 1)) return false;
  return value.preferredFormat === "jpeg" || value.preferredFormat === "webp" || value.preferredFormat === "h264";
}

const CURSOR_SHAPES = new Set(["arrow", "ibeam", "hand", "sizeall", "sizenesw", "sizens", "sizewe", "wait", "cross", "help", "no"]);

function isValidCursor(value: Record<string, unknown>): boolean {
  return (
    typeof value.visible === "boolean" &&
    inRange(value.x, 0, 1) &&
    inRange(value.y, 0, 1) &&
    typeof value.shape === "string" &&
    CURSOR_SHAPES.has(value.shape)
  );
}

const WINDOW_STATES = new Set<string>(["normal", "maximized", "minimized", "closed"]);

function isValidWindowState(value: unknown): value is RemoteWindowState {
  return typeof value === "string" && WINDOW_STATES.has(value);
}

function verifyAgentSignature(host: HostRow, query: AgentQuery): string | null {
  if (!query.hostId || !query.ts || !query.nonce || !query.sig) return "missing_credentials";
  const ts = Number(query.ts);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 180_000) return "stale_timestamp";
  try {
    const message = Buffer.from(`${query.hostId}.${query.ts}.${query.nonce}`);
    const ok = verifySignature(null, message, host.public_key_pem, Buffer.from(query.sig, "base64url"));
    return ok ? null : "bad_signature";
  } catch {
    return "bad_signature";
  }
}

export async function registerGateway(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, config, hub } = deps;
  const sessionPolicyCache = new Map<string, { hostId: string; status: string; recording: boolean; webcam: boolean; audio: boolean; checkedAt: number }>();
  /**
   * Adaptive quality state per session: the browser's preset is the ceiling,
   * and `applied` is what the agent was last told to encode.
   */
  const adaptive = new Map<string, { ceiling: QualitySettings; rung: number; cleanWindows: number; applied: QualitySettings }>();
  // Cursor and window-state metadata are high-frequency but must still be
  // scoped to the host that owns the session. Cache that ownership without
  // touching the recording/policy cache, which would otherwise suppress frame
  // recording.
  const sessionMetaCache = new Map<string, { hostId: string; status: string; checkedAt: number }>();
  /**
   * In-flight browser-requested clipboard file operations. Only a result that
   * echoes a request the control plane made for this session is accepted, so an
   * agent cannot push an unsolicited file list into a browser socket.
   */
  const clipboardFileRequests = new Map<
    string,
    { sessionId: string; kind: "paste" | "read"; canDownload: boolean; createdAt: number }
  >();
  const pruneClipboardRequests = (): void => {
    const cutoff = Date.now() - 60_000;
    for (const [requestId, entry] of clipboardFileRequests) {
      if (entry.createdAt < cutoff) clipboardFileRequests.delete(requestId);
    }
  };

  app.get("/ws/agent", { websocket: true }, (socket, req: FastifyRequest) => {
    void (async () => {
      // The agent sends its `hello` (including monitors and isolation health)
      // as soon as the socket opens. Socket setup does database work below, so
      // pause the stream until the message listener is attached; otherwise the
      // first hello can be emitted before anyone is listening and the host
      // permanently loses its monitor/capability report.
      try {
        (socket as unknown as { pause?: () => void }).pause?.();
      } catch {
        /* older ws build: proceed without pause */
      }
      const query = req.query as AgentQuery;
      if (!query.hostId) {
        socket.close(4003, "missing_host");
        return;
      }
      const host = (await db.query<HostRow>("SELECT id, org_id, hostname, public_key_pem, capabilities, inventory, maintenance FROM hosts WHERE id=$1", [query.hostId])).rows[0];
      if (!host) {
        socket.close(4004, "unknown_host");
        return;
      }
      const problem = verifyAgentSignature(host, query);
      if (problem) {
        await recordAudit(db, {
          orgId: host.org_id,
          category: "security",
          severity: "warning",
          actorType: "agent",
          actorId: host.id,
          actorLabel: query.hostId,
          action: "host.ws_auth_failed",
          ip: req.ip,
          detail: { reason: problem },
        });
        socket.close(4003, "unauthorized");
        return;
      }
      if (!hub.useNonce(host.id, query.nonce!)) {
        socket.close(4008, "nonce_replay");
        return;
      }
      hub.register(host.id, host.org_id, socket, req.socket.remoteAddress ?? req.ip);
      await db.query("UPDATE hosts SET status=CASE WHEN maintenance THEN 'maintenance' ELSE 'online' END, last_seen_at=now(), connected_at=now() WHERE id=$1", [host.id]);
      sendJson(socket, {
        type: "hello",
        hostId: host.id,
        serverTime: new Date().toISOString(),
        controlPublicKey: config.controlKeys.publicKeyPem,
      });
      await recordAudit(db, {
        orgId: host.org_id,
        category: "audit",
        actorType: "agent",
        actorId: host.id,
        actorLabel: query.hostId,
        action: "host.connected",
        ip: req.ip,
      });

      // Per-session cap so a compromised/buggy agent cannot flood browser
      // clients with cursor messages. 60/s is above the agent's 30 Hz rate.
      const cursorBudget = new Map<string, { at: number; count: number }>();
      // Window state is polled by the agent at 2 Hz; 5/s leaves headroom for a
      // control action immediately after a poll.
      const windowStateBudget = new Map<string, { at: number; count: number }>();

      socket.on("message", (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
        void (async () => {
          try {
            if (isBinary) {
              const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
              const frame = decodeAgentFrame(bytes);
              if (frame) {
                let cached = sessionPolicyCache.get(frame.header.sessionId);
                if (!cached || Date.now() - cached.checkedAt > 30_000) {
                  const session = await getSession(db, frame.header.sessionId);
                  if (!session) return;
                  const policy = await loadSessionPolicy(db, frame.header.sessionId);
                  cached = {
                    hostId: session.host_id,
                    status: session.status,
                    recording: Boolean(policy?.sessionRecording),
                    webcam: Boolean(policy?.webcam),
                    audio: Boolean(policy?.audio),
                    checkedAt: Date.now(),
                  };
                  sessionPolicyCache.set(frame.header.sessionId, cached);
                }
                if (cached.hostId !== host.id || !["launching", "running", "disconnected"].includes(cached.status)) return;
                if (frame.header.channel === "webcam") {
                  // Host camera preview: owner-only, never recorded, and it does
                  // not keep a dead screen session alive.
                  if (!cached.webcam) return;
                  hub.sendBinaryToSessionOwners(frame.header.sessionId, bytes);
                  return;
                }
                const partial = frame.header.partial === true;
                // A partial crop is not a complete still: never write it to a
                // recording or feed it to the server WebRTC bridge. The agent
                // already avoids partials for those paths; this is defence in
                // depth for a mid-session policy/transport change.
                if (cached.recording && !partial) {
                  void recordFrame(config, frame.header, frame.image).catch((error) => {
                    console.warn("[recording] frame write failed:", (error as Error).message);
                  });
                }
                hub.sendBinaryToSessionClients(frame.header.sessionId, bytes);
                // The WebRTC bridge decodes JPEG; H.264 frames already have a
                // browser decoder and must not be fed to it.
                if (!partial && frame.header.format !== "h264") ingestWebRtcFrame(frame.header.sessionId, frame.image);
                // Heartbeat at most every five seconds per session.
                if (Date.now() - cached.checkedAt > 5_000) {
                  cached.checkedAt = Date.now();
                  void db.query("UPDATE sessions SET last_heartbeat_at=now() WHERE id=$1", [frame.header.sessionId]).catch(() => undefined);
                }
                return;
              }
              const audio = decodeAgentAudio(bytes);
              if (!audio) return;
              let audioCached = sessionPolicyCache.get(audio.header.sessionId);
              if (!audioCached || Date.now() - audioCached.checkedAt > 30_000) {
                const session = await getSession(db, audio.header.sessionId);
                if (!session) return;
                const policy = await loadSessionPolicy(db, audio.header.sessionId);
                audioCached = {
                  hostId: session.host_id,
                  status: session.status,
                  recording: Boolean(policy?.sessionRecording),
                  webcam: Boolean(policy?.webcam),
                  audio: Boolean(policy?.audio),
                  checkedAt: Date.now(),
                };
                sessionPolicyCache.set(audio.header.sessionId, audioCached);
              }
              if (audioCached.hostId !== host.id || !["launching", "running", "disconnected"].includes(audioCached.status)) return;
              // Audio is owner-only and never recorded; it must not be a
              // heartbeat for a dead screen either.
              if (!audioCached.audio) return;
              hub.sendBinaryToSessionOwners(audio.header.sessionId, bytes);
              return;
            }
            const raw = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
            // Wallpaper responses are bounded by the host agent's 8 MiB image
            // cap and travel as base64 JSON; other control messages stay <= 2 MiB.
            const controlLimit = raw.startsWith('{"type":"host.wallpaper.result"')
              ? 12 * 1024 * 1024
              : 2 * 1024 * 1024;
            if (raw.length > controlLimit) {
              socket.close(1009, "message too large");
              return;
            }
            const message = JSON.parse(raw) as AgentToServer;
            if (!message || typeof message.type !== "string") return;
            await db.query("UPDATE hosts SET last_seen_at=now() WHERE id=$1", [host.id]);
            switch (message.type) {
              case "hello": {
                await db.query("UPDATE hosts SET version=$2, capabilities=$3, status=CASE WHEN maintenance THEN 'maintenance' ELSE 'online' END WHERE id=$1", [
                  host.id,
                  message.version,
                  JSON.stringify({
                    ...host.capabilities,
                    reported: message.capabilities,
                    // The signed hello is the only source of monitor geometry.
                    // Store a bounded normalized copy for launch validation.
                    monitors: parseMonitorList(message.monitors),
                    reportedIsolation: message.isolation ?? null,
                    ...(message.hostCapability
                      ? (() => {
                          const parsed = HostCapabilitySchema.safeParse(message.hostCapability);
                          return parsed.success ? { hostCapability: parsed.data } : {};
                        })()
                      : {}),
                  }),
                ]);
                void reconcileHostOnConnect(db, hub, host.id, host.org_id)
                  .then(() => reconcileWindowsAccountsForHost(db, hub, host.id, host.org_id))
                  .then(() =>
                    scanHostInventory(db, hub, {
                      hostId: host.id,
                      orgId: host.org_id,
                      trigger: "host_connected",
                      actor: { type: "agent", id: host.id, label: host.hostname ?? host.id },
                    }),
                  )
                  .catch(() => undefined);
                break;
              }
              case "host.discovery.result": {
                hub.resolveDiscovery(host.id, message);
                break;
              }
              case "host.rdp.result": {
                hub.resolveHostRdpInfo(host.id, message);
                break;
              }
              case "host.folders.result": {
                hub.resolveHostFolders(host.id, message);
                break;
              }
              case "host.remoteapp.sync.result": {
                hub.resolveRemoteAppSync(host.id, message);
                break;
              }
              case "host.wallpaper.result": {
                hub.resolveHostWallpaper(host.id, message);
                break;
              }
              case "host.accounts.result": {
                hub.resolveWindowsAccounts(host.id, message);
                break;
              }
              case "inventory.result": {
                const parsed = HostInventorySchema.safeParse({ apps: message.apps, scannedAt: message.scannedAt });
                if (parsed.success) {
                  await db.query("UPDATE hosts SET inventory=$2 WHERE id=$1", [host.id, JSON.stringify(parsed.data)]);
                  hub.resolveInventory(host.id, message);
                }
                break;
              }
              case "session.status": {
                if (!message.sessionId) return;
                const session = await getSession(db, message.sessionId);
                if (!session || session.host_id !== host.id) return;
                const status = message.status;
                if (status === "running") {
                  await db.query(
                    `UPDATE sessions SET status='running', pid=$2, connected_at=coalesce(connected_at, now()), last_heartbeat_at=now(),
                       metadata = metadata || $3::jsonb WHERE id=$1 AND status IN ('requested','launching','running','disconnected')`,
                    [session.id, message.pid ?? null, JSON.stringify({ windowTitle: message.windowTitle ?? "" })],
                  );
                  await approveTicketUse(db, session.id);
                  await recordSessionEvent(db, session.id, "agent_running", { pid: message.pid ?? null });
                  hub.sendToSessionClients(session.id, { type: "status", status: "running" });
                } else if (status === "failed" || status === "ended") {
                  await db.query(
                    "UPDATE sessions SET status='failed', ended_at=now(), end_reason=$2 WHERE id=$1 AND status NOT IN ('ended','failed')",
                    [session.id, message.reason ?? "agent_failure"],
                  );
                  await recordSessionEvent(db, session.id, status, { reason: message.reason ?? null });
                  hub.sendToSessionClients(session.id, { type: "status", status: "ended", reason: message.reason ?? "failed" });
                  hub.closeSessionClients(session.id, 4000, message.reason ?? "failed");
                  adaptive.delete(session.id);
                  await recordAudit(db, {
                    orgId: host.org_id,
                    category: "session",
                    severity: "warning",
                    actorType: "agent",
                    actorId: host.id,
                    action: "session.agent_failed",
                    objectType: "session",
                    objectId: session.id,
                    detail: { reason: message.reason ?? null },
                  });
                } else if (status === "disconnected") {
                  await db.query("UPDATE sessions SET status='disconnected', last_heartbeat_at=now() WHERE id=$1 AND status='running'", [session.id]);
                  hub.sendToSessionClients(session.id, { type: "status", status: "disconnected", reason: message.reason });
                }
                break;
              }
              case "session.metrics": {
                const session = await getSession(db, message.sessionId);
                if (!session || session.host_id !== host.id) return;
                // One decision per agent metrics window (5 s): the agent's own
                // socket is a LAN hop, so the browser's queue is the real signal.
                const stats = hub.takeSessionDeliveryStats(session.id);
                const state = adaptive.get(session.id);
                if (state) {
                  const decided = nextRung({
                    rung: state.rung,
                    sent: stats.sent,
                    dropped: stats.dropped,
                    cleanWindows: state.cleanWindows,
                  });
                  state.cleanWindows = decided.cleanWindows;
                  if (decided.rung !== state.rung) {
                    state.rung = decided.rung;
                    state.applied = rungQuality(state.ceiling, decided.rung);
                    hub.sendToAgent(session.host_id, {
                      type: "session.quality",
                      sessionId: session.id,
                      quality: state.applied,
                    });
                    console.info(
                      `[gateway] session ${session.id}: adaptive quality rung ${decided.rung} (${state.applied.maxFps}fps/q${state.applied.quality}/x${state.applied.scale})`,
                    );
                  }
                }
                await db.query("UPDATE sessions SET last_heartbeat_at=now(), metadata = metadata || $2::jsonb WHERE id=$1", [
                  session.id,
                  JSON.stringify({ fps: message.fps, encodeMs: message.encodeMs, width: message.width, height: message.height, bytesPerSecond: message.bytesPerSecond, captureSource: message.captureSource ?? null, codec: message.codec ?? "jpeg" }),
                ]);
                hub.sendToSessionClients(session.id, {
                  type: "metrics",
                  fps: message.fps,
                  latencyMs: 0,
                  bandwidthBps: message.bytesPerSecond,
                  width: message.width,
                  height: message.height,
                  captureSource: message.captureSource,
                  codec: message.codec,
                  quality: state?.applied,
                  auto: (state?.rung ?? 0) > 0,
                });
                break;
              }
              case "session.cursor": {
                if (typeof message.sessionId !== "string" || !isValidCursor(message as unknown as Record<string, unknown>)) return;
                let cached = sessionMetaCache.get(message.sessionId);
                if (!cached || Date.now() - cached.checkedAt > 30_000) {
                  const session = await getSession(db, message.sessionId);
                  if (!session) return;
                  cached = { hostId: session.host_id, status: session.status, checkedAt: Date.now() };
                  sessionMetaCache.set(message.sessionId, cached);
                }
                if (cached.hostId !== host.id || !["launching", "running", "disconnected"].includes(cached.status)) return;
                const now = Date.now();
                const budget = cursorBudget.get(message.sessionId);
                if (!budget || now - budget.at > 1000) {
                  cursorBudget.set(message.sessionId, { at: now, count: 1 });
                } else {
                  if (budget.count >= 60) return;
                  budget.count++;
                }
                hub.sendToSessionClients(message.sessionId, {
                  type: "cursor",
                  visible: message.visible,
                  x: message.x,
                  y: message.y,
                  shape: message.shape,
                });
                break;
              }
              case "session.windowState": {
                if (typeof message.sessionId !== "string" || !isValidWindowState(message.state)) return;
                let cached = sessionMetaCache.get(message.sessionId);
                if (!cached || Date.now() - cached.checkedAt > 30_000) {
                  const session = await getSession(db, message.sessionId);
                  if (!session) return;
                  cached = { hostId: session.host_id, status: session.status, checkedAt: Date.now() };
                  sessionMetaCache.set(message.sessionId, cached);
                }
                if (cached.hostId !== host.id || !["launching", "running", "disconnected"].includes(cached.status)) return;
                const now = Date.now();
                const budget = windowStateBudget.get(message.sessionId);
                if (!budget || now - budget.at > 1000) {
                  windowStateBudget.set(message.sessionId, { at: now, count: 1 });
                } else {
                  if (budget.count >= 5) return;
                  budget.count++;
                }
                // Forward only the coarse state: the browser never receives an
                // HWND, flags, or any other host detail.
                hub.sendToSessionClients(message.sessionId, { type: "windowState", state: message.state });
                break;
              }
              case "session.clipboard": {
                const session = await getSession(db, message.sessionId);
                if (!session || session.host_id !== host.id) return;
                const policy = await loadSessionPolicy(db, message.sessionId);
                if (policy && policy.clipboard !== "disabled" && policy.clipboard !== "write") {
                  hub.sendToSessionClients(message.sessionId, { type: "clipboard", text: message.text });
                }
                break;
              }
              case "session.clipboard.files": {
                const session = await getSession(db, message.sessionId);
                if (!session || session.host_id !== host.id) return;
                const pending = clipboardFileRequests.get(message.requestId);
                if (!pending || pending.sessionId !== message.sessionId || pending.kind !== "read") return;
                clipboardFileRequests.delete(message.requestId);
                const policy = await loadSessionPolicy(db, message.sessionId);
                if (!policy || (policy.clipboard !== "read" && policy.clipboard !== "readwrite")) {
                  hub.sendToSessionClients(message.sessionId, {
                    type: "error",
                    code: "CLIPBOARD_DENIED",
                    message: "خواندن کلیپ‌بورد برای این برنامه مجاز نیست",
                  } satisfies ServerToClient);
                  await auditClipboardFiles(db, {
                    orgId: session.org_id,
                    sessionId: session.id,
                    userId: session.user_id,
                    userLabel: "",
                    action: "clipboard.files_denied",
                    severity: "warning",
                    detail: { direction: "read", code: "CLIPBOARD_DENIED" },
                  });
                  return;
                }
                const files: ClipboardFileInfo[] = [];
                if (Array.isArray(message.files)) {
                  for (const entry of message.files.slice(0, CLIPBOARD_FILES_MAX)) {
                    if (!entry || typeof entry.path !== "string") continue;
                    const shape = validateRequestedHostPath(entry.path);
                    if (!shape.ok) continue;
                    const name = validateTransferFilename(basename(shape.path));
                    if (!name.ok) continue;
                    const sizeBytes =
                      typeof entry.sizeBytes === "number" && Number.isInteger(entry.sizeBytes) && entry.sizeBytes >= 0
                        ? entry.sizeBytes
                        : 0;
                    files.push({ name: name.filename, path: shape.path, sizeBytes });
                  }
                }
                hub.sendToSessionClients(message.sessionId, {
                  type: "clipboard.files",
                  files,
                  canDownload: pending.canDownload,
                } satisfies ServerToClient);
                await auditClipboardFiles(db, {
                  orgId: session.org_id,
                  sessionId: session.id,
                  userId: session.user_id,
                  userLabel: "",
                  action: "clipboard.files_read",
                  detail: { count: files.length, canDownload: pending.canDownload },
                });
                break;
              }
              case "session.clipboard.files.result": {
                const session = await getSession(db, message.sessionId);
                if (!session || session.host_id !== host.id) return;
                const pending = clipboardFileRequests.get(message.requestId);
                if (!pending || pending.sessionId !== message.sessionId) return;
                clipboardFileRequests.delete(message.requestId);
                const error =
                  typeof message.error === "string" && /^[A-Za-z0-9_:.-]{1,120}$/.test(message.error)
                    ? message.error
                    : message.ok
                      ? undefined
                      : "CLIPBOARD_FILES_FAILED";
                if (pending.kind === "read") {
                  hub.sendToSessionClients(message.sessionId, {
                    type: "error",
                    code: error ?? "CLIPBOARD_FILES_FAILED",
                    message: "خواندن فایل‌های کلیپ‌بورد نشست ناموفق بود",
                  } satisfies ServerToClient);
                  await auditClipboardFiles(db, {
                    orgId: session.org_id,
                    sessionId: session.id,
                    userId: session.user_id,
                    userLabel: "",
                    action: "clipboard.files_read",
                    severity: "warning",
                    detail: { ok: false, ...(error ? { code: error } : {}) },
                  });
                  return;
                }
                const count =
                  typeof message.count === "number" && Number.isInteger(message.count) && message.count >= 0 && message.count <= CLIPBOARD_FILES_MAX
                    ? message.count
                    : undefined;
                hub.sendToSessionClients(message.sessionId, {
                  type: "clipboard.files.result",
                  ok: message.ok === true,
                  ...(count !== undefined ? { count } : {}),
                  ...(error ? { error } : {}),
                } satisfies ServerToClient);
                await auditClipboardFiles(db, {
                  orgId: session.org_id,
                  sessionId: session.id,
                  userId: session.user_id,
                  userLabel: "",
                  action: "clipboard.files_paste",
                  severity: message.ok ? "info" : "warning",
                  detail: { ok: message.ok === true, count: count ?? 0, ...(error ? { code: error } : {}) },
                });
                break;
              }
              case "session.display.result": {
                if (!Number.isInteger(message.monitorId) || message.monitorId < 0) return;
                const session = await getSession(db, message.sessionId);
                if (!session || session.host_id !== host.id) return;
                if (session.status !== "running" && session.status !== "disconnected") return;
                const application = (
                  await db.query<{ kind: string }>("SELECT kind FROM applications WHERE id=$1 AND org_id=$2", [
                    session.application_id,
                    session.org_id,
                  ])
                ).rows[0];
                if (application?.kind !== "desktop") return;
                if (message.ok !== true) {
                  hub.sendToSessionClients(message.sessionId, {
                    type: "error",
                    code: typeof message.error === "string" ? message.error.slice(0, 120) : "DISPLAY_SWITCH_FAILED",
                    message: "تغییر نمایشگر نشست ناموفق بود",
                  } satisfies ServerToClient);
                  await recordAudit(db, {
                    orgId: session.org_id,
                    category: "session",
                    severity: "warning",
                    actorType: "agent",
                    actorId: host.id,
                    action: "session.display_switch_failed",
                    objectType: "session",
                    objectId: session.id,
                    detail: { reason: typeof message.error === "string" ? message.error.slice(0, 120) : "unknown" },
                  });
                  return;
                }
                const hostRow = (await db.query<{ capabilities: unknown }>("SELECT capabilities FROM hosts WHERE id=$1", [host.id])).rows[0];
                const monitors = monitorsFromCapabilities(hostRow?.capabilities);
                if (!monitors.some((monitor) => monitor.id === message.monitorId)) return;
                await db.query("UPDATE sessions SET metadata = metadata || $2::jsonb WHERE id=$1", [
                  session.id,
                  JSON.stringify({ monitorId: message.monitorId }),
                ]);
                hub.sendToSessionClients(session.id, {
                  type: "display",
                  monitorId: message.monitorId,
                  monitors,
                } satisfies ServerToClient);
                await recordSessionEvent(db, session.id, "display_changed", { monitorId: message.monitorId });
                await recordAudit(db, {
                  orgId: session.org_id,
                  category: "session",
                  actorType: "user",
                  actorId: session.user_id,
                  action: "session.display_changed",
                  objectType: "session",
                  objectId: session.id,
                  detail: { monitorId: message.monitorId },
                });
                break;
              }
              case "session.media.result": {
                if (message.channel !== "webcam" && message.channel !== "audio") return;
                if (message.state !== "active" && message.state !== "stopped" && message.state !== "failed") return;
                const session = await getSession(db, message.sessionId);
                if (!session || session.host_id !== host.id) return;
                if (session.status !== "running" && session.status !== "disconnected") return;
                const code = typeof message.code === "string" && /^[A-Za-z0-9_:.-]{1,120}$/.test(message.code) ? message.code : undefined;
                hub.sendToSessionOwners(session.id, {
                  type: "media.state",
                  channel: message.channel,
                  state: message.state,
                  ...(typeof message.device === "string" ? { device: message.device.slice(0, 120) } : {}),
                  ...(typeof message.width === "number" ? { width: message.width } : {}),
                  ...(typeof message.height === "number" ? { height: message.height } : {}),
                  ...(typeof message.sampleRate === "number" ? { sampleRate: message.sampleRate } : {}),
                  ...(typeof message.channels === "number" ? { channels: message.channels } : {}),
                  ...(code ? { code } : {}),
                } satisfies ServerToClient);
                if (message.state === "active") {
                  await recordAudit(db, {
                    orgId: session.org_id,
                    category: "session",
                    actorType: "agent",
                    actorId: host.id,
                    action: message.channel === "webcam" ? "session.webcam_started" : "session.audio_started",
                    objectType: "session",
                    objectId: session.id,
                    detail: { channel: message.channel, device: typeof message.device === "string" ? message.device.slice(0, 120) : undefined },
                  });
                }
                break;
              }
              case "session.mic.result": {
                if (message.state !== "active" && message.state !== "stopped" && message.state !== "failed") return;
                const session = await getSession(db, message.sessionId);
                if (!session || session.host_id !== host.id) return;
                if (session.status !== "running" && session.status !== "disconnected" && session.status !== "launching") return;
                const code = typeof message.code === "string" && /^[A-Za-z0-9_:.-]{1,120}$/.test(message.code) ? message.code : undefined;
                hub.sendToSessionOwners(session.id, {
                  type: "mic.state",
                  state: message.state,
                  ...(code ? { code } : {}),
                } satisfies ServerToClient);
                break;
              }
              case "session.file.result": {
                if (typeof message.transferId !== "string" || typeof message.ok !== "boolean") return;
                if (message.error !== undefined && (typeof message.error !== "string" || message.error.length > 200)) return;
                if (message.path !== undefined && typeof message.path !== "string") return;
                if (message.sha256 !== undefined && typeof message.sha256 !== "string") return;
                if (message.sizeBytes !== undefined && (!Number.isInteger(message.sizeBytes) || message.sizeBytes < 0)) return;
                await applyAgentFileResult(db, config, host.id, message);
                break;
              }
              case "log": {
                if (message.level === "error") console.warn(`[agent ${host.id}]`, message.message);
                else console.info(`[agent ${host.id}]`, message.message);
                break;
              }
              case "pong":
                await db.query("UPDATE hosts SET last_seen_at=now() WHERE id=$1", [host.id]);
                break;
            }
          } catch (error) {
            console.warn("[ws/agent] message ignored:", (error as Error).message);
          }
        })();
      });
      try {
        (socket as unknown as { resume?: () => void }).resume?.();
      } catch {
        /* older ws build: proceed without resume */
      }

      socket.on("close", () => {
        void (async () => {
          try {
            hub.unregister(host.id, socket);
            if (hub.isOnline(host.id)) return;
            await db.query("UPDATE hosts SET status='offline' WHERE id=$1", [host.id]);
            const active = await db.query<{ id: string }>(
              "SELECT id FROM sessions WHERE host_id=$1 AND status IN ('launching','running')",
              [host.id],
            );
            for (const row of active.rows) {
              await db.query("UPDATE sessions SET status='disconnected', last_heartbeat_at=now() WHERE id=$1 AND status IN ('launching','running')", [row.id]);
              hub.sendToSessionClients(row.id, { type: "status", status: "disconnected", reason: "host_disconnected" });
              await recordSessionEvent(db, row.id, "host_disconnected");
            }
            await recordAudit(db, {
              orgId: host.org_id,
              category: "audit",
              actorType: "agent",
              actorId: host.id,
              action: "host.disconnected",
            });
          } catch (error) {
            // The app may already be shutting down (pool ended) or the host row
            // may have been removed; a disconnect notification must never become
            // an unhandled rejection.
            console.warn("[ws/agent] disconnect cleanup skipped:", (error as Error).message);
          }
        })();
      });
    })().catch((error) => {
      // Setup failed after the stream was paused so the first hello would not
      // be lost. Close instead of leaving a paused, authenticated-looking
      // socket open when host lookup, auditing or listener setup throws.
      console.warn("[ws/agent] connection setup failed:", (error as Error).message);
      try {
        socket.close(1011, "agent_setup_failed");
      } catch {
        /* already closed */
      }
    });
  });

  const pingTimer = setInterval(() => {
    for (const hostId of hub.onlineHostIds()) {
      hub.sendToAgent(hostId, { type: "ping", ts: Date.now() });
    }
  }, 25_000);
  pingTimer.unref();
  app.addHook("onClose", async () => clearInterval(pingTimer));

  app.get("/ws/session/:sessionId", { websocket: true }, (socket, req: FastifyRequest) => {
    void (async () => {
      const params = req.params as { sessionId: string };
      const origin = req.headers.origin;
      if (origin) {
        const sameOrigin = `${req.protocol}://${req.headers.host}`;
        const allowed = new Set([config.PUBLIC_ORIGIN, sameOrigin]);
        if (!config.isProduction) {
          allowed.add("http://localhost:5173");
          allowed.add("http://127.0.0.1:5173");
        }
        if (!allowed.has(origin)) {
          socket.close(4003, "origin_not_allowed");
          return;
        }
      }
      const protocols = String(req.headers["sec-websocket-protocol"] ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      const token = protocols.find((value) => value.startsWith("npv1."))?.slice("npv1.".length);
      if (!token) {
        socket.close(4003, "missing_token");
        return;
      }
      const verified = verifyCompactToken(token, config.controlKeys.publicKeyPem);
      if (!verified.valid || verified.payload.sid !== params.sessionId) {
        socket.close(4003, "invalid_token");
        return;
      }
      if (verified.payload.typ === "observer") {
        const checked = checkObserverTicket(token, config.controlKeys.publicKeyPem, params.sessionId);
        if (!checked.ok) {
          socket.close(4003, checked.code === "expired" ? "observer_ticket_expired" : "invalid_token");
          return;
        }
        const claims = checked.claims;
        const observerAuth = await db.query(
          "SELECT 1 FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at > now()",
          [claims.asid, claims.sub],
        );
        if (!observerAuth.rows[0]) {
          socket.close(4003, "auth_session_revoked");
          return;
        }
        const observed = await getSession(db, params.sessionId);
        // Never reveal a session from another organization.
        if (!observed || observed.org_id !== claims.org) {
          socket.close(4004, "not_found");
          return;
        }
        if (!["launching", "running", "disconnected"].includes(observed.status)) {
          socket.close(4008, "session_not_active");
          return;
        }
        if (!hub.isOnline(observed.host_id)) {
          socket.close(4009, "host_offline");
          return;
        }
        // Single-use: a replayed ticket finds connected_at already set.
        const row = await markObserverConnected(db, {
          observerId: claims.jti,
          sessionId: observed.id,
          observerUserId: claims.sub,
          orgId: claims.org,
        });
        if (!row) {
          socket.close(4008, "observer_ticket_used");
          return;
        }
        const observerUser = await db.query<{ display_name: string; username: string }>(
          "SELECT display_name, username FROM users WHERE id=$1",
          [claims.sub],
        );
        const label = (observerUser.rows[0]?.display_name || observerUser.rows[0]?.username || "").slice(0, 120);
        registerObserverSocket({
          id: row.id,
          sessionId: observed.id,
          orgId: observed.org_id,
          observerUserId: claims.sub,
          expiresAt: row.expires_at.getTime(),
          socket,
        });
        // Explicit owner consent: the socket is connected but receives no
        // ready/status/frame until the owner approves. The owner has 60 seconds.
        hub.sendToSessionOwners(observed.id, {
          type: "shadow.request",
          observerId: row.id,
          observerLabel: label,
          expiresAt: row.expires_at.toISOString(),
        } satisfies ServerToClient);
        let inputDenied = false;
        let endReason = "observer_closed";
        const consentTimer = setTimeout(() => {
          endReason = "consent_timeout";
          socket.close(4008, "observer_consent_timeout");
        }, 60_000);
        consentTimer.unref();
        registerObserverConsentTimer(row.id, consentTimer);
        const expiryTimer = setTimeout(() => {
          endReason = "observer_expired";
          socket.close(4008, "observer_expired");
        }, Math.max(1000, row.expires_at.getTime() - Date.now()));
        expiryTimer.unref();
        const observerAuthTimer = setInterval(() => {
          void db
            .query(
              "SELECT 1 FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at > now()",
              [claims.asid, claims.sub],
            )
            .then((result) => {
              if (!result.rows[0]) socket.close(4003, "auth_session_revoked");
            })
            .catch(() => undefined);
        }, 30_000);
        observerAuthTimer.unref();
        socket.on("message", (data: Buffer) => {
          // Observers are read-only: ping keeps the socket alive, everything
          // else is refused and the first attempt is audited.
          try {
            if (data.byteLength > 64 * 1024) return;
            const raw = JSON.parse(data.toString("utf8")) as unknown;
            if (!isRecord(raw)) return;
            if (raw.type === "ping") {
              if (typeof raw.ts === "number" && Number.isFinite(raw.ts)) {
                sendJson(socket, { type: "pong", ts: raw.ts } satisfies ServerToClient);
              }
              return;
            }
            sendJson(socket, {
              type: "error",
              code: "OBSERVER_READ_ONLY",
              message: "این اتصال فقط مشاهده است؛ ورودی و کنترل ارسال نمی‌شود",
            } satisfies ServerToClient);
            if (!inputDenied) {
              inputDenied = true;
              void recordAudit(db, {
                orgId: observed.org_id,
                category: "security",
                severity: "warning",
                actorType: "user",
                actorId: claims.sub,
                actorLabel: label,
                action: "session.shadow_input_denied",
                objectType: "session",
                objectId: observed.id,
                ip: clientIp(req),
                userAgent: userAgent(req),
                detail: { observerId: row.id, messageType: typeof raw.type === "string" ? raw.type : null },
              }).catch(() => undefined);
            }
          } catch {
            /* ignore malformed observer messages */
          }
        });
        socket.on("close", () => {
          clearInterval(observerAuthTimer);
          clearTimeout(expiryTimer);
          clearObserverConsentTimer(row.id);
          unregisterObserverSocket(row.id, socket);
          void endObserver(db, row.id, endReason);
          hub.sendToSessionOwners(observed.id, {
            type: "notice",
            kind: "observer",
            observing: false,
            message: "مشاهده‌ی نشست پایان یافت",
          });
        });
        return;
      }
      if (verified.payload.typ !== "session") {
        socket.close(4003, "invalid_token");
        return;
      }
      const userId = String(verified.payload.sub ?? "");
      const authSessionId = String(verified.payload.asid ?? "");
      if (!authSessionId) {
        socket.close(4003, "missing_auth_session");
        return;
      }
      const authSession = await db.query(
        "SELECT 1 FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at > now()",
        [authSessionId, userId],
      );
      if (!authSession.rows[0]) {
        socket.close(4003, "auth_session_revoked");
        return;
      }
      const session = await getSession(db, params.sessionId);
      if (!session || session.user_id !== userId) {
        socket.close(4004, "not_found");
        return;
      }
      if (!["launching", "running", "disconnected"].includes(session.status)) {
        sendJson(socket, {
          type: "error",
          code: "SESSION_NOT_ACTIVE",
          message: session.end_reason ?? "session_not_active",
        } satisfies ServerToClient);
        socket.close(4008, "session_not_active");
        return;
      }
      if (!hub.isOnline(session.host_id)) {
        sendJson(socket, { type: "error", code: "HOST_OFFLINE", message: "میزبان این نشست آفلاین است" } satisfies ServerToClient);
        socket.close(4009, "host_offline");
        return;
      }
      const policy = await loadSessionPolicy(db, session.id);
      registerSessionSocket(authSessionId, userId, socket);
      hub.attachSessionClient(session.id, session.host_id, socket);
      // A reconnecting/new owner needs a fresh IDR rather than waiting up to a
      // full GOP. The agent restarts its H.264 encoder from the last frame.
      hub.sendToAgent(session.host_id, { type: "session.keyframe", sessionId: session.id });
      const metadata = session.metadata as { width?: number; height?: number };
      const webrtcAvailability = webRtcAvailability();
      sendJson(socket, {
        type: "ready",
        sessionId: session.id,
        width: metadata.width ?? 1280,
        height: metadata.height ?? 720,
        transport: "websocket-frames",
        policy: {
          printing: Boolean(policy?.printing),
          audio: Boolean(policy?.audio),
          microphone: Boolean(policy?.microphone),
          webcam: Boolean(policy?.webcam),
          recording: Boolean(policy?.sessionRecording),
        },
        ...(webrtcAvailability ? { webrtc: webrtcAvailability } : {}),
      } satisfies ServerToClient);
      sendJson(socket, { type: "status", status: session.status } satisfies ServerToClient);
      let inputBudget = 0;
      let qualityBudget = 0;
      let windowControlBudget = 0;
      let clipboardBudget = 0;
      let displayBudget = 0;
      let mediaBudget = 0;
      let micBudget = 0;
      let clipboardFileBudget = 0;
      let clipboardFileWindowStart = Date.now();
      const allowClipboardFileRequest = (): boolean => {
        const now = Date.now();
        if (now - clipboardFileWindowStart > 60_000) {
          clipboardFileWindowStart = now;
          clipboardFileBudget = 0;
        }
        if (clipboardFileBudget >= 10) return false;
        clipboardFileBudget++;
        return true;
      };
      const budgetTimer = setInterval(() => {
        inputBudget = 0;
        qualityBudget = 0;
        windowControlBudget = 0;
        clipboardBudget = 0;
        displayBudget = 0;
        mediaBudget = 0;
        micBudget = 0;
      }, 1000);
      budgetTimer.unref();
      // Re-check the HTTP auth session while the socket is open. Logout and
      // password change already close sockets eagerly; this also handles natural
      // session expiry without waiting for the next reconnect.
      const authTimer = setInterval(() => {
        void db
          .query(
            "SELECT 1 FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at > now()",
            [authSessionId, userId],
          )
          .then((result) => {
            if (!result.rows[0]) socket.close(4003, "auth_session_revoked");
          })
          .catch(() => undefined);
      }, 30_000);
      authTimer.unref();
      socket.on("message", (data: Buffer) => {
        void (async () => {
          try {
            if (data.byteLength > 64 * 1024) return;
            const raw = JSON.parse(data.toString("utf8")) as unknown;
            if (!isRecord(raw)) return;
            const message = raw as ClientToServer;
            if (message.type === "input") {
              if (!isValidInputEvent(message.event)) return;
              inputBudget++;
              if (inputBudget > 500) return;
              hub.sendToAgent(session.host_id, { type: "session.input", sessionId: session.id, event: message.event });
            } else if (message.type === "quality") {
              if (!isValidQuality(message.quality)) return;
              qualityBudget++;
              if (qualityBudget > 30) return;
              // A human preset resets the ladder and becomes the new ceiling.
              adaptive.set(session.id, { ceiling: message.quality, rung: 0, cleanWindows: 0, applied: message.quality });
              hub.sendToAgent(session.host_id, { type: "session.quality", sessionId: session.id, quality: message.quality });
            } else if (message.type === "resize") {
              if (
                !Number.isInteger(message.width) ||
                !Number.isInteger(message.height) ||
                message.width < 320 ||
                message.width > 3840 ||
                message.height < 240 ||
                message.height > 2160
              ) {
                return;
              }
              qualityBudget++;
              if (qualityBudget > 30) return;
              hub.sendToAgent(session.host_id, {
                type: "session.window",
                sessionId: session.id,
                action: "resize",
                width: message.width,
                height: message.height,
              });
            } else if (message.type === "window") {
              const action = message.action;
              if (
                action !== "minimize" &&
                action !== "maximize" &&
                action !== "restore" &&
                action !== "close" &&
                action !== "state"
              ) {
                return;
              }
              windowControlBudget++;
              if (windowControlBudget > 5) return;
              hub.sendToAgent(session.host_id, {
                type: "session.window",
                sessionId: session.id,
                action,
              });
            } else if (message.type === "media.start") {
              if (message.channel !== "webcam" && message.channel !== "audio") return;
              mediaBudget++;
              if (mediaBudget > 5) return;
              const allowed = message.channel === "webcam" ? Boolean(policy?.webcam) : Boolean(policy?.audio);
              if (!allowed) {
                sendJson(socket, {
                  type: "error",
                  code: message.channel === "webcam" ? "WEBCAM_DENIED" : "AUDIO_DENIED",
                  message: message.channel === "webcam" ? "دوربین میزبان برای این برنامه مجاز نیست" : "صدای میزبان برای این برنامه مجاز نیست",
                } satisfies ServerToClient);
                return;
              }
              const maxFps = typeof message.maxFps === "number" && Number.isFinite(message.maxFps)
                ? Math.max(1, Math.min(15, Math.round(message.maxFps)))
                : undefined;
              const device = message.channel === "webcam" &&
                typeof message.device === "number" &&
                Number.isInteger(message.device) &&
                message.device >= 0 &&
                message.device <= 9
                ? message.device
                : undefined;
              const sent = hub.sendToAgent(session.host_id, {
                type: "session.media",
                sessionId: session.id,
                channel: message.channel,
                action: "start",
                ...(maxFps !== undefined ? { maxFps } : {}),
                ...(device !== undefined ? { device } : {}),
              });
              if (!sent) {
                sendJson(socket, { type: "error", code: "HOST_OFFLINE", message: "میزبان این نشست آفلاین است" } satisfies ServerToClient);
                return;
              }
              sendJson(socket, { type: "media.state", channel: message.channel, state: "starting" } satisfies ServerToClient);
            } else if (message.type === "media.stop") {
              if (message.channel !== "webcam" && message.channel !== "audio") return;
              mediaBudget++;
              if (mediaBudget > 5) return;
              hub.sendToAgent(session.host_id, {
                type: "session.media",
                sessionId: session.id,
                channel: message.channel,
                action: "stop",
              });
              sendJson(socket, { type: "media.state", channel: message.channel, state: "stopped" } satisfies ServerToClient);
            } else if (message.type === "mic.start") {
              mediaBudget++;
              if (mediaBudget > 5) return;
              if (!policy?.microphone) {
                sendJson(socket, { type: "error", code: "MIC_DENIED", message: "میکروفون برای این برنامه مجاز نیست" } satisfies ServerToClient);
                return;
              }
              const sent = hub.sendToAgent(session.host_id, { type: "session.mic", sessionId: session.id, action: "start" });
              if (!sent) {
                sendJson(socket, { type: "error", code: "HOST_OFFLINE", message: "میزبان این نشست آفلاین است" } satisfies ServerToClient);
                return;
              }
              sendJson(socket, { type: "mic.state", state: "starting" } satisfies ServerToClient);
            } else if (message.type === "mic.stop") {
              mediaBudget++;
              if (mediaBudget > 5) return;
              hub.sendToAgent(session.host_id, { type: "session.mic", sessionId: session.id, action: "stop" });
              sendJson(socket, { type: "mic.state", state: "stopped" } satisfies ServerToClient);
            } else if (message.type === "mic.chunk") {
              if (!policy?.microphone) return;
              if (!Number.isInteger(message.seq) || message.seq < 0) return;
              if (message.sampleRate !== 48_000 || (message.channels !== 1 && message.channels !== 2)) return;
              if (typeof message.data !== "string" || message.data.length === 0 || message.data.length > 64 * 1024) return;
              micBudget++;
              if (micBudget > 30) return;
              hub.sendToAgent(session.host_id, {
                type: "session.mic.chunk",
                sessionId: session.id,
                seq: message.seq,
                sampleRate: 48_000,
                channels: message.channels,
                data: message.data,
              });
            } else if (message.type === "webrtc.offer") {
              if (typeof message.sdp !== "string" || message.sdp.length < 10 || message.sdp.length > 32_768) return;
              mediaBudget++;
              if (mediaBudget > 5) return;
              const sent = await startWebRtc(session.id, message.sdp, (payload) => {
                sendJson(socket, payload as ServerToClient);
              });
              if (!sent) {
                sendJson(socket, { type: "webrtc.state", state: "failed", reason: "WEBRTC_UNAVAILABLE" } satisfies ServerToClient);
              }
            } else if (message.type === "webrtc.ice") {
              if (!message.candidate || typeof message.candidate.candidate !== "string" || message.candidate.candidate.length > 1024) return;
              addWebRtcIce(session.id, message.candidate);
            } else if (message.type === "webrtc.stop") {
              stopWebRtc(session.id);
              sendJson(socket, { type: "webrtc.state", state: "closed" } satisfies ServerToClient);
            } else if (message.type === "clipboard.set") {
              if (typeof message.text !== "string") return;
              clipboardBudget++;
              if (clipboardBudget > 10) return;
              if (!policy || (policy.clipboard !== "readwrite" && policy.clipboard !== "write")) {
                sendJson(socket, { type: "error", code: "CLIPBOARD_DENIED", message: "دسترسی کلیپ‌بورد برای این برنامه مجاز نیست" } satisfies ServerToClient);
                return;
              }
              hub.sendToAgent(session.host_id, { type: "session.clipboard", sessionId: session.id, text: message.text.slice(0, 256 * 1024) });
            } else if (message.type === "clipboard.read") {
              clipboardBudget++;
              if (clipboardBudget > 10) return;
              if (!policy || (policy.clipboard !== "readwrite" && policy.clipboard !== "read")) {
                sendJson(socket, { type: "error", code: "CLIPBOARD_DENIED", message: "خواندن کلیپ‌بورد برای این برنامه مجاز نیست" } satisfies ServerToClient);
                return;
              }
              hub.sendToAgent(session.host_id, { type: "session.clipboard.request", sessionId: session.id });
            } else if (message.type === "clipboard.files.paste") {
              if (!allowClipboardFileRequest()) return;
              if (
                !Array.isArray(message.transferIds) ||
                message.transferIds.length === 0 ||
                message.transferIds.length > CLIPBOARD_FILES_MAX
              ) {
                return;
              }
              if (!policy || (policy.clipboard !== "readwrite" && policy.clipboard !== "write")) {
                sendJson(socket, {
                  type: "error",
                  code: "CLIPBOARD_DENIED",
                  message: "نوشتن کلیپ‌بورد برای این برنامه مجاز نیست",
                } satisfies ServerToClient);
                return;
              }
              if (session.status !== "running" || !hub.isOnline(session.host_id)) {
                sendJson(socket, {
                  type: "error",
                  code: "SESSION_NOT_ACTIVE",
                  message: "نشست فعال نیست؛ چسباندن فایل ممکن نیست",
                } satisfies ServerToClient);
                return;
              }
              const decision = await resolveTransferPolicy(db, config, session);
              if (!decision.allowed || !transferModeAllows(decision.policy.mode, "upload")) {
                await auditClipboardFiles(db, {
                  orgId: session.org_id,
                  sessionId: session.id,
                  userId,
                  userLabel: "",
                  action: "clipboard.files_denied",
                  severity: "warning",
                  detail: { direction: "paste", code: decision.allowed ? "FILE_TRANSFER_DIRECTION_DENIED" : decision.code },
                });
                sendJson(socket, {
                  type: "error",
                  code: decision.allowed ? "FILE_TRANSFER_DIRECTION_DENIED" : decision.code,
                  message: "ارسال فایل برای این برنامه مجاز نیست",
                } satisfies ServerToClient);
                return;
              }
              const rows = await Promise.all(message.transferIds.map((transferId) => getTransfer(db, transferId)));
              const resolution = resolveClipboardPaste({
                sessionId: session.id,
                userId,
                hostId: session.host_id,
                transferIds: message.transferIds,
                rows: rows as (ClipboardTransferRow | null)[],
                allowedExtensions: decision.policy.allowedExtensions,
              });
              if (!resolution.ok) {
                await auditClipboardFiles(db, {
                  orgId: session.org_id,
                  sessionId: session.id,
                  userId,
                  userLabel: "",
                  action: "clipboard.files_denied",
                  severity: "warning",
                  detail: { direction: "paste", code: resolution.code, reason: resolution.reason },
                });
                sendJson(socket, {
                  type: "error",
                  code: resolution.code,
                  message: "فایل‌های انتخاب‌شده برای چسباندن معتبر یا آماده نیستند",
                } satisfies ServerToClient);
                return;
              }
              const requestId = randomUUID();
              pruneClipboardRequests();
              clipboardFileRequests.set(requestId, {
                sessionId: session.id,
                kind: "paste",
                canDownload: false,
                createdAt: Date.now(),
              });
              const sent = hub.sendToAgent(session.host_id, {
                type: "session.clipboard.files",
                sessionId: session.id,
                requestId,
                paths: resolution.files.map((file) => file.path),
              });
              if (!sent) {
                clipboardFileRequests.delete(requestId);
                sendJson(socket, {
                  type: "error",
                  code: "HOST_OFFLINE",
                  message: "میزبان این نشست آفلاین است",
                } satisfies ServerToClient);
              }
            } else if (message.type === "clipboard.files.read") {
              if (!allowClipboardFileRequest()) return;
              if (!policy || (policy.clipboard !== "readwrite" && policy.clipboard !== "read")) {
                sendJson(socket, {
                  type: "error",
                  code: "CLIPBOARD_DENIED",
                  message: "خواندن کلیپ‌بورد برای این برنامه مجاز نیست",
                } satisfies ServerToClient);
                return;
              }
              if (session.status !== "running" || !hub.isOnline(session.host_id)) {
                sendJson(socket, {
                  type: "error",
                  code: "SESSION_NOT_ACTIVE",
                  message: "نشست فعال نیست؛ خواندن کلیپ‌بورد ممکن نیست",
                } satisfies ServerToClient);
                return;
              }
              const readDecision = await resolveTransferPolicy(db, config, session);
              const canDownload =
                readDecision.allowed && transferModeAllows(readDecision.policy.mode, "download") && hub.isOnline(session.host_id);
              const requestId = randomUUID();
              pruneClipboardRequests();
              clipboardFileRequests.set(requestId, {
                sessionId: session.id,
                kind: "read",
                canDownload,
                createdAt: Date.now(),
              });
              const sent = hub.sendToAgent(session.host_id, {
                type: "session.clipboard.files.request",
                sessionId: session.id,
                requestId,
              });
              if (!sent) {
                clipboardFileRequests.delete(requestId);
                sendJson(socket, {
                  type: "error",
                  code: "HOST_OFFLINE",
                  message: "میزبان این نشست آفلاین است",
                } satisfies ServerToClient);
              }
            } else if (message.type === "display.set") {
              if (!Number.isInteger(message.monitorId) || message.monitorId < 0 || message.monitorId > Number.MAX_SAFE_INTEGER) return;
              displayBudget++;
              if (displayBudget > 5) return;
              if (session.status !== "running") {
                sendJson(socket, {
                  type: "error",
                  code: "SESSION_NOT_ACTIVE",
                  message: "نشست فعال نیست؛ تغییر نمایشگر ممکن نیست",
                } satisfies ServerToClient);
                return;
              }
              const application = (
                await db.query<{ kind: string }>("SELECT kind FROM applications WHERE id=$1 AND org_id=$2", [
                  session.application_id,
                  session.org_id,
                ])
              ).rows[0];
              if (application?.kind !== "desktop") {
                sendJson(socket, {
                  type: "error",
                  code: "DISPLAY_NOT_DESKTOP",
                  message: "تغییر نمایشگر فقط برای نشست دسکتاپ مجاز است",
                } satisfies ServerToClient);
                return;
              }
              const hostRow = (await db.query<{ capabilities: unknown }>("SELECT capabilities FROM hosts WHERE id=$1", [session.host_id])).rows[0];
              const monitors = monitorsFromCapabilities(hostRow?.capabilities);
              if (!monitors.some((monitor) => monitor.id === message.monitorId)) {
                sendJson(socket, {
                  type: "error",
                  code: "DISPLAY_MONITOR_NOT_FOUND",
                  message: "نمایشگر انتخاب‌شده برای این میزبان شناخته‌شده نیست",
                } satisfies ServerToClient);
                return;
              }
              const sent = hub.sendToAgent(session.host_id, {
                type: "session.display",
                sessionId: session.id,
                monitorId: message.monitorId,
              });
              if (!sent) {
                sendJson(socket, {
                  type: "error",
                  code: "HOST_OFFLINE",
                  message: "میزبان این نشست آفلاین است",
                } satisfies ServerToClient);
              }
            } else if (message.type === "shadow.stop") {
              // The owner always keeps the last word: stop every observer now.
              const ended = await endObserversForSession(db, session.id, "owner_denied");
              if (ended > 0) {
                await recordAudit(db, {
                  orgId: session.org_id,
                  category: "security",
                  severity: "warning",
                  actorType: "user",
                  actorId: userId,
                  actorLabel: "",
                  action: "session.shadow_stopped_by_owner",
                  objectType: "session",
                  objectId: session.id,
                  ip: clientIp(req),
                  userAgent: userAgent(req),
                  detail: { count: ended },
                });
              }
            } else if (message.type === "shadow.consent") {
              if (
                typeof message.observerId !== "string" ||
                !/^[0-9a-f-]{36}$/i.test(message.observerId) ||
                typeof message.approve !== "boolean"
              ) {
                return;
              }
              const pending = await getPendingObserver(db, message.observerId, session.id);
              if (!pending) {
                sendJson(socket, {
                  type: "error",
                  code: "SHADOW_REQUEST_NOT_FOUND",
                  message: "درخواست مشاهده در انتظار تأیید نیست",
                } satisfies ServerToClient);
                return;
              }
              if (!message.approve) {
                await endObserver(db, pending.id, "owner_denied", {
                  type: "user",
                  id: userId,
                  label: "",
                });
                clearObserverConsentTimer(pending.id);
                const observerSocket = getLiveObserverSocket(pending.id);
                try {
                  observerSocket?.close(4008, "observer_denied");
                } catch {
                  /* already closing */
                }
                await recordAudit(db, {
                  orgId: session.org_id,
                  category: "security",
                  severity: "warning",
                  actorType: "user",
                  actorId: userId,
                  actorLabel: "",
                  action: "session.shadow_denied",
                  objectType: "session",
                  objectId: session.id,
                  ip: clientIp(req),
                  userAgent: userAgent(req),
                  detail: { observerId: pending.id },
                });
                hub.sendToSessionOwners(session.id, {
                  type: "notice",
                  kind: "observer",
                  observing: false,
                  message: "درخواست مشاهده رد شد",
                });
                return;
              }
              const approved = await approveObserverConsent(db, {
                observerId: pending.id,
                sessionId: session.id,
                ownerUserId: userId,
              });
              if (!approved) {
                sendJson(socket, {
                  type: "error",
                  code: "SHADOW_CONSENT_FAILED",
                  message: "درخواست مشاهده دیگر در انتظار تأیید نیست",
                } satisfies ServerToClient);
                return;
              }
              clearObserverConsentTimer(approved.id);
              const observerSocket = getLiveObserverSocket(approved.id);
              if (!observerSocket) {
                await endObserver(db, approved.id, "observer_closed");
                sendJson(socket, {
                  type: "error",
                  code: "SHADOW_REQUEST_EXPIRED",
                  message: "اتصال ناظر پیش از تأیید بسته شد",
                } satisfies ServerToClient);
                return;
              }
              hub.attachSessionClient(session.id, session.host_id, observerSocket);
              const metadata = session.metadata as { width?: number; height?: number };
              sendJson(observerSocket, {
                type: "ready",
                sessionId: session.id,
                width: metadata.width ?? 1280,
                height: metadata.height ?? 720,
                transport: "websocket-frames",
                observer: true,
                expiresAt: approved.expires_at.toISOString(),
              } satisfies ServerToClient);
              sendJson(observerSocket, { type: "status", status: session.status } satisfies ServerToClient);
              const observerUser = await db.query<{ display_name: string; username: string }>(
                "SELECT display_name, username FROM users WHERE id=$1",
                [approved.observer_user_id],
              );
              const observerLabel = (observerUser.rows[0]?.display_name || observerUser.rows[0]?.username || "").slice(0, 120);
              await recordObserverConnected(db, approved, observerLabel);
              hub.sendToSessionOwners(session.id, {
                type: "notice",
                kind: "observer",
                observing: true,
                message: observerLabel
                  ? `${observerLabel} در حال مشاهده‌ی این نشست است`
                  : "یک ناظر در حال مشاهده‌ی این نشست است",
                observerLabel,
              });
            } else if (message.type === "ping") {
              if (!Number.isFinite(message.ts)) return;
              sendJson(socket, { type: "pong", ts: message.ts } satisfies ServerToClient);
            }
          } catch {
            /* ignore malformed client messages */
          }
        })();
      });
      socket.on("close", () => {
        clearInterval(budgetTimer);
        clearInterval(authTimer);
        hub.detachSessionClient(session.id, socket);
        stopWebRtc(session.id);
        if (session.transport === "rdp" && hub.isOnline(session.host_id)) {
          hub.sendToAgent(session.host_id, { type: "session.mic", sessionId: session.id, action: "stop" });
        }
        if (hub.ownerClientCount(session.id) === 0) {
          adaptive.delete(session.id);
          // No hidden monitoring: nobody may keep watching an unattended session.
          void endObserversForSession(db, session.id, "owner_disconnected");
        }
      });
    })();
  });
}
