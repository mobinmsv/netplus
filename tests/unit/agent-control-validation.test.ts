import { describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { parseServerToAgent, clampQuality } from "../../apps/host-agent/src/control-validation.js";
import { HostAgent } from "../../apps/host-agent/src/agent.js";
import { windowStateFromFlags } from "../../apps/host-agent/src/win32.js";
import type { AgentConfig } from "../../apps/host-agent/src/config.js";

function agentConfig(): AgentConfig {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    server: "http://127.0.0.1:8080",
    hostId: "00000000-0000-4000-8000-000000000001",
    hostname: "validation-host",
    name: "Validation Host",
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    controlPublicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    enrolledAt: new Date().toISOString(),
  };
}

const validQuality = { maxFps: 30, quality: 70, scale: 0.85, preferredFormat: "jpeg" };

describe("host-agent control message runtime validation", () => {
  it("accepts realistic input and quality messages", () => {
    const messages = [
      { type: "session.quality", sessionId: "session-1", quality: validQuality },
      { type: "session.quality", sessionId: "session-1", quality: { ...validQuality, preferredFormat: "h264" } },
      { type: "session.keyframe", sessionId: "session-1" },
      { type: "session.input", sessionId: "session-1", event: { kind: "mouse", action: "move", x: 0.5, y: 0.5 } },
      { type: "session.input", sessionId: "session-1", event: { kind: "mouse", action: "down", button: 0, x: 0, y: 1 } },
      { type: "session.input", sessionId: "session-1", event: { kind: "wheel", x: 0.2, y: 0.3, deltaX: -5, deltaY: 120 } },
      { type: "session.input", sessionId: "session-1", event: { kind: "key", action: "down", code: "Enter", key: "Enter", modifiers: { shift: false } } },
      { type: "session.input", sessionId: "session-1", event: { kind: "key", action: "down", code: "Unidentified", key: "z", text: "z" } },
      { type: "session.window", sessionId: "session-1", action: "resize", width: 1024, height: 768 },
      { type: "session.window", sessionId: "session-1", action: "minimize" },
      { type: "session.window", sessionId: "session-1", action: "maximize" },
      { type: "session.window", sessionId: "session-1", action: "restore" },
      { type: "session.window", sessionId: "session-1", action: "close" },
      { type: "ping", ts: Date.now() },
      { type: "inventory.request", requestId: "request-1" },
      { type: "terminate", sessionId: "session-1", reason: "user_requested" },
      {
        type: "session.clipboard.files",
        sessionId: "session-1",
        requestId: "clipboard-1",
        paths: ["C:\\Transfers\\session-1\\note.txt"],
      },
      { type: "session.clipboard.files.request", sessionId: "session-1", requestId: "clipboard-2" },
      { type: "session.display", sessionId: "session-1", monitorId: 65537 },
    ];
    for (const message of messages) {
      const result = parseServerToAgent(JSON.stringify(message));
      expect(result.ok, JSON.stringify(message)).toBe(true);
    }
  });

  it("accepts a launch bound to a linked Windows SID and rejects malformed SIDs", () => {
    const base = {
      type: "launch",
      sessionId: "session-1",
      ticket: "0123456789",
      app: { id: "app-1", name: "Desktop", kind: "desktop", captureMode: "desktop", policy: {} },
      limits: { maxSessionSeconds: 60, idleSeconds: 60 },
    };
    const accepted = parseServerToAgent(
      JSON.stringify({ ...base, windowsSid: "S-1-5-21-1-2-3-1001" }),
    );
    expect(accepted.ok).toBe(true);
    if (accepted.ok && accepted.message.type === "launch") {
      expect(accepted.message.windowsSid).toBe("S-1-5-21-1-2-3-1001");
    }
    expect(parseServerToAgent(JSON.stringify({ ...base, windowsSid: "not-a-sid" })).ok).toBe(false);
    expect(parseServerToAgent(JSON.stringify({ ...base, windowsSid: "" })).ok).toBe(false);
  });

  it("rejects the audit A-03 null/empty quality and event payloads without throwing", () => {
    const payloads = [
      JSON.stringify({ type: "session.quality", sessionId: "s", quality: null }),
      JSON.stringify({ type: "session.quality", sessionId: "s", quality: [] }),
      JSON.stringify({ type: "session.quality", sessionId: "s", quality: {} }),
      JSON.stringify({ type: "session.quality", sessionId: "s", quality: { maxFps: 0, quality: 70, scale: 1 } }),
      JSON.stringify({ type: "session.quality", sessionId: "s", quality: { maxFps: 121, quality: 70, scale: 1 } }),
      JSON.stringify({ type: "session.quality", sessionId: "s", quality: { maxFps: 30, quality: 0, scale: 1 } }),
      JSON.stringify({ type: "session.quality", sessionId: "s", quality: { maxFps: 30, quality: 101, scale: 1 } }),
      JSON.stringify({ type: "session.quality", sessionId: "s", quality: { maxFps: 30, quality: 70, scale: 0.05 } }),
      JSON.stringify({ type: "session.quality", sessionId: "s", quality: { maxFps: "30", quality: 70, scale: 1 } }),
      JSON.stringify({ type: "session.input", sessionId: "s", event: null }),
      JSON.stringify({ type: "session.input", sessionId: "s", event: [] }),
      JSON.stringify({ type: "session.input", sessionId: "s", event: {} }),
      JSON.stringify({ type: "session.input", sessionId: "s", event: { kind: "key" } }),
      JSON.stringify({ type: "session.input", sessionId: "s", event: { kind: "mouse", action: "click", x: "0.5", y: 0.5 } }),
      JSON.stringify({ type: "session.input", sessionId: "s", event: { kind: "mouse", action: "click", x: 1.5, y: 0.5 } }),
      JSON.stringify({ type: "session.input", sessionId: "s", event: { kind: "mouse", action: "click" } }),
      JSON.stringify({ type: "session.window", sessionId: "s", action: "resize", width: 319, height: 768 }),
      JSON.stringify({ type: "session.window", sessionId: "s", action: "resize", width: 1024, height: 239 }),
      JSON.stringify({ type: "session.window", sessionId: "s", action: "resize", width: 1024 }),
      JSON.stringify({ type: "session.window", sessionId: "s", action: "maximize", width: 1024, height: 768 }),
      JSON.stringify({ type: "session.window", sessionId: "s", action: "minimize", width: 800 }),
      JSON.stringify({ type: "session.window", sessionId: "s", action: "restore", height: 600 }),
      JSON.stringify({ type: "session.window", sessionId: "s", action: "resize", width: 1024.5, height: 768 }),
      JSON.stringify({ type: "session.window", sessionId: "s", action: "snap" }),
      JSON.stringify({ type: "session.window", sessionId: "s", action: null }),
      JSON.stringify({ type: "session.window", sessionId: "s" }),
      JSON.stringify({ type: "session.window", sessionId: "s", action: "close", force: true }),
      JSON.stringify({ type: "launch", sessionId: "s", ticket: "np1.secret-ticket-material.signature", app: null }),
      JSON.stringify({ type: "terminate", sessionId: "s" }),
      JSON.stringify({ type: "terminate", reason: "x" }),
      JSON.stringify({ type: "ping", ts: "now" }),
      JSON.stringify({ type: "inventory.request" }),
      JSON.stringify({ type: "hello", hostId: "h" }),
      JSON.stringify({ type: "unknown.type" }),
      JSON.stringify({ type: "session.clipboard", sessionId: "s", text: null }),
      JSON.stringify({ type: "session.clipboard.files", sessionId: "s", requestId: "r", paths: [] }),
      JSON.stringify({ type: "session.clipboard.files", sessionId: "s", requestId: "r", paths: [null] }),
      JSON.stringify({
        type: "session.clipboard.files",
        sessionId: "s",
        requestId: "r",
        paths: Array.from({ length: 21 }, (_, index) => `C:\\x\\${index}.txt`),
      }),
      JSON.stringify({ type: "session.clipboard.files.request", sessionId: "s" }),
      JSON.stringify({ type: "session.clipboard.files.request", sessionId: "s", requestId: 7 }),
      JSON.stringify({ type: "session.display", sessionId: "s" }),
      JSON.stringify({ type: "session.display", sessionId: "s", monitorId: -1 }),
      JSON.stringify({ type: "session.display", sessionId: "s", monitorId: 1.5 }),
      JSON.stringify({ type: "session.display", sessionId: "s", monitorId: "65537" }),
      "null",
      "[]",
      "not json",
      "",
    ];
    for (const raw of payloads) {
      let result: ReturnType<typeof parseServerToAgent> | null = null;
      expect(() => {
        result = parseServerToAgent(raw);
      }, raw.slice(0, 80)).not.toThrow();
      expect(result && !result.ok, raw.slice(0, 80)).toBe(true);
      if (result && !result.ok) {
        // Diagnostics must not echo ticket material or arbitrary values.
        expect(result.reason).not.toContain("secret-ticket-material");
      }
    }
  });

  it("keeps the agent alive when the private dispatcher receives malformed messages", () => {
    const agent = new HostAgent(agentConfig(), { jtiStorePath: null });
    const dispatch = (agent as unknown as { handleMessage(raw: string): void }).handleMessage.bind(agent);
    const hostile = [
      JSON.stringify({ type: "session.quality", sessionId: "s", quality: null }),
      JSON.stringify({ type: "session.input", sessionId: "s", event: null }),
      JSON.stringify({ type: "session.input", sessionId: "s", event: {} }),
      JSON.stringify({ type: "launch", sessionId: "s", ticket: "x", app: null }),
      JSON.stringify({ type: "terminate", sessionId: null, reason: null }),
      "not json",
    ];
    for (const raw of hostile) {
      expect(() => dispatch(raw), raw).not.toThrow();
    }
    // A valid but session-less quality message is ignored, not applied.
    expect(() => dispatch(JSON.stringify({ type: "session.quality", sessionId: "missing", quality: validQuality }))).not.toThrow();
    // Valid control actions for an unknown session are ignored too.
    expect(() => dispatch(JSON.stringify({ type: "session.window", sessionId: "missing", action: "minimize" }))).not.toThrow();
    expect(() => dispatch(JSON.stringify({ type: "session.window", sessionId: "missing", action: "close" }))).not.toThrow();
    // A valid ping still works (no socket is open in this unit test).
    expect(() => dispatch(JSON.stringify({ type: "ping", ts: 1 }))).not.toThrow();
  });

  it("clamps accepted quality settings to the agent's capture bounds", () => {
    expect(clampQuality({ maxFps: 120, quality: 100, scale: 0.1, preferredFormat: "webp" })).toEqual({
      maxFps: 60,
      quality: 95,
      scale: 0.25,
      preferredFormat: "jpeg",
    });
    expect(clampQuality({ maxFps: 1, quality: 1, scale: 1, preferredFormat: "jpeg" })).toEqual({
      maxFps: 1,
      quality: 30,
      scale: 1,
      preferredFormat: "jpeg",
    });
    expect(clampQuality({ maxFps: 30, quality: 65, scale: 1, preferredFormat: "h264" })).toEqual({
      maxFps: 30,
      quality: 65,
      scale: 1,
      preferredFormat: "h264",
    });
  });
});

describe("host-agent native window state mapping", () => {
  it("maps Win32 existence/minimized/maximized flags to protocol states", () => {
    expect(windowStateFromFlags({ exists: false, minimized: false, maximized: false })).toBe("closed");
    expect(windowStateFromFlags({ exists: false, minimized: true, maximized: true })).toBe("closed");
    expect(windowStateFromFlags({ exists: true, minimized: true, maximized: false })).toBe("minimized");
    // An iconic window can retain the maximized bit; minimized must win.
    expect(windowStateFromFlags({ exists: true, minimized: true, maximized: true })).toBe("minimized");
    expect(windowStateFromFlags({ exists: true, minimized: false, maximized: true })).toBe("maximized");
    expect(windowStateFromFlags({ exists: true, minimized: false, maximized: false })).toBe("normal");
  });
});
