import { describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { HostAgent } from "../../apps/host-agent/src/agent.js";
import type { AgentConfig } from "../../apps/host-agent/src/config.js";
import { signCompactToken } from "../../apps/api/src/lib/crypto.js";
import { summarizeIsolationHealth, type AgentLaunchApp, type IsolationHealth } from "@netplus/shared";
import type { AgentToServer } from "@netplus/shared";

function controlKeys() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

function agentConfig(controlPublicKeyPem: string): AgentConfig {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    server: "http://127.0.0.1:8080",
    hostId: "00000000-0000-4000-8000-000000000010",
    hostname: "isolation-gate-host",
    name: "Isolation Gate Host",
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    controlPublicKeyPem,
    enrolledAt: new Date().toISOString(),
  };
}

const app: AgentLaunchApp = {
  id: "00000000-0000-4000-8000-000000000020",
  name: "Notepad",
  kind: "application",
  executablePath: "C:\\__netplus_isolation_test_missing__\\missing.exe",
  arguments: "",
  workingDirectory: "C:\\Windows\\System32",
  environment: {},
  captureMode: "window",
  policy: {
    clipboard: "disabled",
    fileTransfer: "disabled",
    printing: false,
    audio: false,
    microphone: false,
    allowedChildProcesses: [],
    allowedDirectories: [],
    allowedExtensions: [],
    fileSizeLimitMb: 1,
    network: "deny",
    sessionRecording: false,
  },
};

function health(status: IsolationHealth["status"], code: string | null): IsolationHealth {
  return summarizeIsolationHealth({
    mode: "restricted",
    platform: "win32 10.0.26100",
    checks: [
      { id: "restricted-token", ok: status !== "unhealthy", ...(code ? { code } : {}) },
      { id: "job-object", ok: true },
      { id: "session-directory", ok: true },
      { id: "foreground-query", ok: true },
      { id: "appcontainer-boundary", ok: true },
    ],
    privateDesktop: "not-used",
    fileBoundary: "appcontainer",
    fatalCheckIds: ["restricted-token"],
  });
}

function signedTicket(config: AgentConfig, controlPrivateKey: string, sessionId: string): string {
  return signCompactToken(
    {
      v: 1,
      typ: "launch",
      jti: `jti-${sessionId}`,
      sid: sessionId,
      sub: "00000000-0000-4000-8000-000000000030",
      app: app.id,
      host: config.hostId,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 60,
    },
    controlPrivateKey,
  );
}

async function dispatchLaunch(agent: HostAgent, config: AgentConfig, controlPrivateKey: string, sessionId: string): Promise<AgentToServer[]> {
  const send = (agent as unknown as { send(message: AgentToServer): void }).send.bind(agent);
  const captured: AgentToServer[] = [];
  (agent as unknown as { send(message: AgentToServer): void }).send = (message: AgentToServer) => {
    captured.push(message);
    // Preserve the outbox behavior for status messages without opening a socket.
    if (message.type === "session.status") {
      const outbox = (agent as unknown as { outbox: AgentToServer[] }).outbox;
      outbox.push(message);
    }
    void send;
  };
  const dispatch = (agent as unknown as { handleMessage(raw: string): void }).handleMessage.bind(agent);
  dispatch(JSON.stringify({ type: "launch", sessionId, ticket: signedTicket(config, controlPrivateKey, sessionId), app, limits: { maxSessionSeconds: 60, idleSeconds: 60 } }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  return captured;
}

describe("host-agent isolation launch gate", () => {
  it("refuses a restricted launch when measured health is unhealthy", async () => {
    const control = controlKeys();
    const config = agentConfig(control.publicKeyPem);
    const unhealthy = health("unhealthy", "ISOLATION_RESTRICTED_TOKEN_FAILED");
    const agent = new HostAgent(config, {
      jtiStorePath: null,
      isolationHealth: unhealthy,
      isolationRequirement: { mode: "restricted", requireFileBoundary: true },
    });
    const messages = await dispatchLaunch(agent, config, control.privateKeyPem, "session-unhealthy");
    const failed = messages.find((message) => message.type === "session.status" && message.status === "failed");
    expect(failed).toBeTruthy();
    expect(failed && failed.type === "session.status" ? failed.reason : null).toBe("ISOLATION_RESTRICTED_TOKEN_FAILED");
    // The refused launch must not have launched an app or consumed a ticket.
    expect((agent as unknown as { sessions: Map<string, unknown> }).sessions.size).toBe(0);
  });

  it("refuses a restricted launch when the host has no health report", async () => {
    const control = controlKeys();
    const config = agentConfig(control.publicKeyPem);
    const agent = new HostAgent(config, {
      jtiStorePath: null,
      isolationRequirement: { mode: "restricted", requireFileBoundary: true },
    });
    const messages = await dispatchLaunch(agent, config, control.privateKeyPem, "session-unreported");
    const failed = messages.find((message) => message.type === "session.status" && message.status === "failed");
    expect(failed && failed.type === "session.status" ? failed.reason : null).toBe("ISOLATION_HOST_UNREPORTED");
  });

  it("preserves explicit non-isolated demo behavior", async () => {
    const control = controlKeys();
    const config = agentConfig(control.publicKeyPem);
    const agent = new HostAgent(config, {
      jtiStorePath: null,
      isolationRequirement: { mode: "off", requireFileBoundary: false },
    });
    const messages = await dispatchLaunch(agent, config, control.privateKeyPem, "session-demo");
    const failed = messages.find((message) => message.type === "session.status" && message.status === "failed");
    // Demo mode does not fail at the isolation gate. It may fail later for an
    // unrelated launch reason in this headless unit test, but never with an
    // isolation refusal code.
    expect(failed && failed.type === "session.status" ? failed.reason : "").not.toMatch(/^ISOLATION_/);
  });
});
