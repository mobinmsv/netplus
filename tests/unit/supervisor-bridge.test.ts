import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SupervisorBridgeClient,
  SupervisorBridgeError,
  startSupervisorBridge,
  type SupervisorBridgeTarget,
} from "../../apps/host-agent/src/supervisor-bridge.js";
import type { WorkerSessionInfo } from "../../apps/host-agent/src/session-supervisor.js";
import { currentUserSid } from "../../apps/host-agent/src/wts-session.js";

const HOST_ID = "00000000-0000-4000-8000-000000000001";
const BOB_SID = "S-1-5-21-1-2-3-1001";
const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "netplus-bridge-"));
  dirs.push(dir);
  return dir;
}

function worker(overrides: Partial<WorkerSessionInfo> = {}): WorkerSessionInfo {
  return {
    windowsSessionId: 3,
    userSid: BOB_SID,
    username: "bob",
    domain: "LAB",
    pid: 4321,
    phase: "running",
    tokenSource: "wts-token",
    readyAt: 100,
    ...overrides,
  };
}

function fakeSupervisor(workers: WorkerSessionInfo[]): {
  target: SupervisorBridgeTarget;
  calls: Array<{ op: string; args: Record<string, unknown> | undefined }>;
} {
  const calls: Array<{ op: string; args: Record<string, unknown> | undefined }> = [];
  const target: SupervisorBridgeTarget = {
    getWorkerSessions: () => workers,
    waitForWorkerBySid: async (sid) => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      const found = workers.find((entry) => entry.userSid.toUpperCase() === sid.toUpperCase());
      if (!found) throw new Error("worker_not_available");
      return found;
    },
    requestWorker: async (_session, op, args) => {
      calls.push({ op, args });
      if (op === "frame") {
        return {
          windowsSessionId: 3,
          width: 320,
          height: 200,
          sourceWidth: 1920,
          sourceHeight: 1080,
          bytes: 4,
          source: "wgc-monitor",
          format: "jpeg",
          jpegBase64: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64"),
        };
      }
      if (op === "input" && args?.text === "boom") throw new Error("rate_limited");
      return { echo: op };
    },
  };
  return { target, calls };
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("supervisor bridge", () => {
  it("authenticates, lists workers, waits by SID and forwards allow-listed requests", async () => {
    const dir = await tempDir();
    const file = join(dir, "bridge.json");
    const ownerSid = process.platform === "win32" ? currentUserSid() : null;
    const { target, calls } = fakeSupervisor([worker()]);
    const server = await startSupervisorBridge({ supervisor: target, hostId: HOST_ID, file, ownerSid });
    try {
      const client = new SupervisorBridgeClient(file, HOST_ID);
      expect(await client.available()).toBe(true);
      const listed = await client.listWorkers();
      expect(listed.workers).toHaveLength(1);
      expect(listed.workers[0]?.windowsSessionId).toBe(3);

      const waited = await client.waitForWorkerBySid(BOB_SID, 500);
      expect(waited.worker.pid).toBe(4321);

      const frame = (await client.requestWorker(3, "frame", { scale: 0.5, quality: 55 })) as {
        jpegBase64: string;
      };
      expect(frame.jpegBase64.length).toBeGreaterThan(0);
      expect(calls.find((call) => call.op === "frame")?.args).toEqual({ scale: 0.5, quality: 55 });

      await expect(client.requestWorker(3, "input", { kind: "text", text: "hello" })).resolves.toEqual({
        echo: "input",
      });
      await expect(client.requestWorker(3, "input", { kind: "text", text: "boom" })).rejects.toMatchObject({
        code: "rate_limited",
      });

      await expect(client.requestWorker(3, "shell", { cmd: "x" })).rejects.toMatchObject({ code: "unsupported_worker_op" });
      await expect(client.waitForWorkerBySid("not-a-sid")).rejects.toMatchObject({ code: "invalid_sid" });
      await expect(client.requestWorker(0, "frame")).rejects.toMatchObject({ code: "invalid_windows_session" });

      const wrongHost = new SupervisorBridgeClient(file, "00000000-0000-4000-8000-000000000099");
      await expect(wrongHost.listWorkers()).rejects.toMatchObject({ code: "bridge_host_mismatch" });
    } finally {
      await server.close();
    }
    await expect(new SupervisorBridgeClient(file, HOST_ID).listWorkers()).rejects.toBeInstanceOf(
      SupervisorBridgeError,
    );
  });

  it("rejects a wrong token and reports worker_not_available", async () => {
    const dir = await tempDir();
    const file = join(dir, "bridge.json");
    const ownerSid = process.platform === "win32" ? currentUserSid() : null;
    const { target } = fakeSupervisor([]);
    const server = await startSupervisorBridge({ supervisor: target, hostId: HOST_ID, file, ownerSid });
    try {
      const client = new SupervisorBridgeClient(file, HOST_ID);
      await expect(client.waitForWorkerBySid(BOB_SID, 200)).rejects.toMatchObject({ code: "worker_not_available" });
      const metadata = JSON.parse(await readFile(file, "utf8")) as { token: string };
      expect(metadata.token).toMatch(/^[0-9a-f]{64}$/);
      const forged = join(dir, "forged-bridge.json");
      await writeFile(forged, JSON.stringify({ ...metadata, token: "0".repeat(64) }), "utf8");
      await expect(new SupervisorBridgeClient(forged, HOST_ID).listWorkers()).rejects.toMatchObject({
        code: "unauthorized",
      });
    } finally {
      await server.close();
    }
  });
});
