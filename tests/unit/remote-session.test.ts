import { describe, expect, it } from "vitest";
import { decodeAgentFrame } from "@netplus/shared";
import {
  RemoteWorkerSession,
  mapRemoteInput,
  type RemoteWorkerBridge,
} from "../../apps/host-agent/src/remote-session.js";

const BOB_SID = "S-1-5-21-1-2-3-1001";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);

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

describe("remote session input mapping", () => {
  it("maps normalized pointer coordinates onto physical monitor pixels", () => {
    expect(
      mapRemoteInput({ kind: "mouse", action: "click", x: 0.5, y: 1, button: 2 }, { width: 1920, height: 1080 }),
    ).toEqual({ kind: "mouse", action: "click", x: 960, y: 1079, button: 2 });
    expect(mapRemoteInput({ kind: "mouse", action: "move", x: 0, y: 0 }, { width: 0, height: 0 })).toBeNull();
  });

  it("maps wheel, printable text and named keys", () => {
    expect(mapRemoteInput({ kind: "wheel", x: 0.1, y: 0.2, deltaX: -5, deltaY: 120 }, { width: 1920, height: 1080 })).toEqual({
      kind: "mouse",
      action: "wheel",
      deltaX: -5,
      deltaY: 120,
    });
    expect(
      mapRemoteInput(
        { kind: "key", action: "down", code: "KeyA", text: "a", modifiers: { shift: true } },
        { width: 1920, height: 1080 },
      ),
    ).toEqual({ kind: "text", text: "a" });
    expect(
      mapRemoteInput(
        { kind: "key", action: "down", code: "KeyA", text: "a", modifiers: { ctrl: true } },
        { width: 1920, height: 1080 },
      ),
    ).toEqual({ kind: "key", action: "down", code: "KeyA" });
    expect(mapRemoteInput({ kind: "key", action: "down", code: "Unidentified" }, { width: 1, height: 1 })).toBeNull();
  });
});

describe("remote worker session", () => {
  it("streams worker frames and relays input only after a verified identity", async () => {
    const requests: Array<{ session: number; op: string; args: Record<string, unknown> | undefined }> = [];
    const statuses: Record<string, unknown>[] = [];
    const frames: Uint8Array[] = [];
    let cursorX = 0.5;
    const bridge: RemoteWorkerBridge = {
      waitForWorkerBySid: async (sid) => ({
        worker: {
          windowsSessionId: 3,
          userSid: sid,
          username: "bob",
          domain: "LAB",
          pid: 4321,
          phase: "running",
          tokenSource: "wts-token",
          readyAt: 100,
        },
      }),
      requestWorker: async (windowsSessionId, op, args) => {
        requests.push({ session: windowsSessionId, op, args });
        if (op === "identity") {
          return { pid: 4321, windowsSessionId: 3, userSid: BOB_SID, userName: "bob" };
        }
        if (op === "frame") {
          return {
            windowsSessionId: 3,
            width: 960,
            height: 540,
            sourceWidth: 1920,
            sourceHeight: 1080,
            bytes: JPEG.length,
            source: "wgc-monitor",
            format: "jpeg",
            jpegBase64: JPEG.toString("base64"),
            cursor: { visible: true, x: cursorX, y: 0.25, shape: "arrow" },
          };
        }
        return { ok: true };
      },
    };
    const session = new RemoteWorkerSession({
      sessionId: "session-1",
      windowsSid: BOB_SID,
      limits: { maxSessionSeconds: 0, idleSeconds: 0 },
      bridge,
      sink: {
        send: (message) => statuses.push(message),
        sendFrame: (frame) => frames.push(frame),
      },
      onLimit: () => undefined,
      maxFps: 10,
    });
    try {
      await session.start();
      expect(statuses).toContainEqual({
        type: "session.status",
        sessionId: "session-1",
        status: "running",
        pid: 4321,
        windowTitle: "Windows session 3",
      });
      expect(requests[0]).toMatchObject({ session: 3, op: "identity" });
      await waitFor(() => frames.length > 0);
      const decoded = decodeAgentFrame(frames[0]!);
      expect(decoded?.header).toMatchObject({
        type: "frame",
        sessionId: "session-1",
        width: 960,
        height: 540,
        format: "jpeg",
        channel: "screen",
      });
      expect(Buffer.from(decoded!.image).equals(JPEG)).toBe(true);
      expect(requests.some((request) => request.op === "frame" && request.args?.scale === 1)).toBe(true);
      expect(requests.some((request) => request.op === "frame" && request.args?.quality === 70)).toBe(true);
      expect(statuses).toContainEqual({
        type: "session.cursor",
        sessionId: "session-1",
        visible: true,
        x: 0.5,
        y: 0.25,
        shape: "arrow",
      });
      // Identical JPEG bytes from a static desktop are not re-sent.
      await sleep(200);
      expect(frames).toHaveLength(1);
      session.setQuality({ maxFps: 20, quality: 80, scale: 1, preferredFormat: "jpeg" });
      await waitFor(() => requests.some((request) => request.op === "frame" && request.args?.quality === 80));
      // Cursor movement is still reported while the screen pixels stay identical.
      cursorX = 0.75;
      await waitFor(() =>
        statuses.some((message) => message.type === "session.cursor" && message.x === 0.75),
      );
      expect(frames).toHaveLength(1);

      session.handleInput({ kind: "mouse", action: "move", x: 0.5, y: 0.5 });
      await waitFor(() =>
        requests.some(
          (request) => request.op === "input" && request.args?.kind === "mouse" && request.args?.action === "move",
        ),
      );
      expect(
        requests.filter((request) => request.op === "input").at(-1)?.args,
      ).toEqual({ kind: "mouse", action: "move", x: 960, y: 540 });

      session.handleInput({ kind: "key", action: "down", code: "KeyA", text: "a", modifiers: {} });
      await waitFor(() => requests.some((request) => request.op === "input" && request.args?.kind === "text"));
      session.handleInput({ kind: "key", action: "up", code: "KeyA", modifiers: {} });
      await sleep(30);
      expect(
        requests.some((request) => request.args?.kind === "key" && request.args?.action === "up"),
      ).toBe(false);

      session.handleInput({ kind: "key", action: "down", code: "Enter", key: "Enter" });
      await waitFor(() =>
        requests.some(
          (request) => request.args?.kind === "key" && request.args?.action === "down" && request.args?.code === "Enter",
        ),
      );

      session.handleInput({ kind: "wheel", x: 0.25, y: 0.25, deltaX: 0, deltaY: 120 });
      await waitFor(() => requests.some((request) => request.args?.action === "wheel"));
      expect(
        requests.find((request) => request.args?.action === "wheel")?.args,
      ).toEqual({ kind: "mouse", action: "wheel", deltaX: 0, deltaY: 120 });
    } finally {
      await sleep(40);
      session.stop();
      const count = requests.length;
      await sleep(250);
      expect(requests.length).toBe(count);
    }
  });

  it("rejects a worker whose real identity differs from the requested Windows SID", async () => {
    const bridge: RemoteWorkerBridge = {
      waitForWorkerBySid: async () => ({
        worker: {
          windowsSessionId: 3,
          userSid: BOB_SID,
          username: "bob",
          domain: "LAB",
          pid: 4321,
          phase: "running",
          tokenSource: "wts-token",
          readyAt: 100,
        },
      }),
      requestWorker: async () => ({ pid: 4321, windowsSessionId: 3, userSid: "S-1-5-21-9-9-9-1002" }),
    };
    const session = new RemoteWorkerSession({
      sessionId: "session-2",
      windowsSid: BOB_SID,
      limits: { maxSessionSeconds: 0, idleSeconds: 0 },
      bridge,
      sink: { send: () => undefined, sendFrame: () => undefined },
      onLimit: () => undefined,
    });
    await expect(session.start()).rejects.toThrow("worker_identity_mismatch");
    session.stop();
  });
});
