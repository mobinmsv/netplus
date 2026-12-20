import { generateKeyPairSync, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decodeAgentFrame } from "@netplus/shared";
import { HostAgent } from "../../apps/host-agent/src/agent.js";
import type { AgentConfig } from "../../apps/host-agent/src/config.js";
import { signCompactToken } from "../../apps/host-agent/src/token.js";
import type { RemoteWorkerBridge } from "../../apps/host-agent/src/remote-session.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
const TARGET_SID = "S-1-5-21-9-9-9-1002";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(10);
  }
  throw new Error("test_wait_timeout");
}

function setup() {
  const host = generateKeyPairSync("ed25519");
  const control = generateKeyPairSync("ed25519");
  const config: AgentConfig = {
    server: "http://127.0.0.1:8080",
    hostId: "00000000-0000-4000-8000-000000000001",
    hostname: "remote-test",
    name: "Remote Test",
    privateKeyPem: host.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: host.publicKey.export({ type: "spki", format: "pem" }).toString(),
    controlPublicKeyPem: control.publicKey.export({ type: "spki", format: "pem" }).toString(),
    enrolledAt: new Date().toISOString(),
  };
  const controlPrivate = control.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const agent = new HostAgent(config, { jtiStorePath: null });
  const sent: Record<string, unknown>[] = [];
  const frames: Uint8Array[] = [];
  const internals = agent as unknown as {
    ws: unknown;
    bridge: RemoteWorkerBridge | null;
    bridgeReady: boolean;
    launchSession: (message: unknown) => Promise<void>;
    handleInput: (sessionId: string, event: unknown) => void;
    stopSession: (sessionId: string, reason: string, killProcess: boolean) => Promise<void>;
  };
  internals.ws = {
    readyState: 1,
    bufferedAmount: 0,
    send: (data: string | Buffer) => {
      if (Buffer.isBuffer(data)) frames.push(new Uint8Array(data));
      else sent.push(JSON.parse(data) as Record<string, unknown>);
    },
  };
  const launch = (sessionId: string, appId: string, kind: "desktop" | "application", windowsSid: string) => {
    const jti = randomUUID();
    const ticket = signCompactToken(
      {
        v: 1,
        typ: "launch",
        jti,
        sid: sessionId,
        sub: "user-1",
        app: appId,
        host: config.hostId,
        policy: "sha256:test",
        exp: Math.floor(Date.now() / 1000) + 60,
      },
      controlPrivate,
    );
    return internals.launchSession({
      type: "launch",
      sessionId,
      ticket,
      app: {
        id: appId,
        name: kind === "desktop" ? "Desktop" : "Notepad",
        kind,
        executablePath: "",
        arguments: "",
        workingDirectory: "",
        environment: {},
        captureMode: kind === "desktop" ? "desktop" : "window",
        policy: {},
      },
      windowsSid,
      limits: { maxSessionSeconds: 0, idleSeconds: 0 },
    });
  };
  return {
    agent,
    internals,
    sent,
    frames,
    launch,
    handleInput: (sessionId: string, event: unknown) => internals.handleInput(sessionId, event),
    stopSession: (sessionId: string, reason: string) => internals.stopSession(sessionId, reason, false),
  };
}

describe("host agent remote session routing", () => {
  it("fails closed when a linked Windows SID differs and no supervisor bridge is available", async () => {
    const { sent, launch, frames } = setup();
    await launch("sess-no-bridge", "app-1", "desktop", TARGET_SID);
    expect(sent).toContainEqual({
      type: "session.status",
      sessionId: "sess-no-bridge",
      status: "failed",
      reason: "remote_session_worker_unavailable",
    });
    expect(frames).toHaveLength(0);
  });

  it("rejects published applications for another Windows SID instead of launching locally", async () => {
    const { internals, sent, launch } = setup();
    internals.bridge = fakeBridge([]);
    internals.bridgeReady = true;
    await launch("sess-app", "app-1", "application", TARGET_SID);
    expect(sent).toContainEqual({
      type: "session.status",
      sessionId: "sess-app",
      status: "failed",
      reason: "remote_session_desktop_only",
    });
  });

  it("routes a desktop launch even when the cached bridge health flag is stale", async () => {
    const { internals, sent, launch } = setup();
    internals.bridge = fakeBridge([]);
    internals.bridgeReady = false;
    await launch("sess-stale-flag", "app-1", "desktop", TARGET_SID);
    await waitFor(() => sent.some((message) => message.type === "session.status" && message.status === "running"));
    expect(sent.some((message) => message.type === "session.status" && message.status === "failed")).toBe(false);
  });

  it("routes frames and input for a desktop launch in another Windows session", async () => {
    const { internals, sent, frames, launch, handleInput, stopSession } = setup();
    const requests: Array<{ op: string; args: Record<string, unknown> | undefined }> = [];
    internals.bridge = fakeBridge(requests);
    internals.bridgeReady = true;
    await launch("sess-remote", "app-1", "desktop", TARGET_SID);
    expect(sent).toContainEqual({
      type: "session.status",
      sessionId: "sess-remote",
      status: "launching",
    });
    await waitFor(() => sent.some((message) => message.type === "session.status" && message.status === "running"));
    expect(sent).toContainEqual({
      type: "session.status",
      sessionId: "sess-remote",
      status: "running",
      pid: 7777,
      windowTitle: "Windows session 7",
    });
    expect(requests[0]).toMatchObject({ op: "identity" });
    await waitFor(() => frames.length > 0);
    const decoded = decodeAgentFrame(frames[0]!);
    expect(decoded?.header).toMatchObject({
      sessionId: "sess-remote",
      width: 800,
      height: 450,
      format: "jpeg",
      channel: "screen",
    });
    expect(Buffer.from(decoded!.image).equals(JPEG)).toBe(true);

    handleInput("sess-remote", { kind: "mouse", action: "click", x: 0.5, y: 0.5, button: 0 });
    await waitFor(() => requests.some((request) => request.op === "input"));
    expect(requests.find((request) => request.op === "input")?.args).toEqual({
      kind: "mouse",
      action: "click",
      x: 800,
      y: 450,
      button: 0,
    });

    await sleep(30);
    await stopSession("sess-remote", "user_requested");
    expect(sent).toContainEqual({
      type: "session.status",
      sessionId: "sess-remote",
      status: "ended",
      reason: "user_requested",
    });
    const frameRequests = requests.filter((request) => request.op === "frame").length;
    await sleep(260);
    expect(requests.filter((request) => request.op === "frame").length).toBe(frameRequests);
  });
});

function fakeBridge(requests: Array<{ op: string; args: Record<string, unknown> | undefined }>): RemoteWorkerBridge {
  return {
    waitForWorkerBySid: async (sid) => ({
      worker: {
        windowsSessionId: 7,
        userSid: sid,
        username: "bob",
        domain: "LAB",
        pid: 7777,
        phase: "running",
        tokenSource: "wts-token",
        readyAt: 1,
      },
    }),
    requestWorker: async (_session, op, args) => {
      requests.push({ op, args });
      if (op === "identity") return { pid: 7777, windowsSessionId: 7, userSid: TARGET_SID };
      if (op === "frame") {
        return {
          windowsSessionId: 7,
          width: 800,
          height: 450,
          sourceWidth: 1600,
          sourceHeight: 900,
          bytes: JPEG.length,
          source: "wgc-monitor",
          format: "jpeg",
          jpegBase64: JPEG.toString("base64"),
        };
      }
      return { ok: true };
    },
  };
}
