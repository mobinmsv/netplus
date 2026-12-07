import { describe, expect, it } from "vitest";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { basename, join } from "node:path";
import WebSocket from "ws";
import { decodeAgentAudio, decodeAgentFrame, type ServerToClient } from "@netplus/shared";
import { TestClient } from "../helpers/http.js";
import {
  forceKillTree,
  listProcesses,
  pidAlive,
  sleep,
  waitFor,
  waitForFile,
  waitForNoProcesses,
  withDescendants,
} from "../helpers/processes.js";
import { loadConfig, saveConfig, type AgentConfig } from "../../apps/host-agent/src/config.js";

/**
 * Opt-in real-host smoke test. It is NOT a CI test and it is NOT an isolation
 * test: it exercises the real Windows agent, the real API and the real
 * authenticated WebSocket frame path on an interactive desktop.
 *
 * Enable with NETPLUS_REAL_AGENT_TEST=1 and the environment documented in
 * docs/WINDOWS_REAL_AGENT_TEST.md. Without the gate the suite is skipped.
 */

const GATED = process.env.NETPLUS_REAL_AGENT_TEST === "1";
const REPO_ROOT = process.cwd();
const AGENT_ENTRY = join(REPO_ROOT, "apps/host-agent/src/index.ts");

const API_URL = (process.env.NETPLUS_REAL_API_URL ?? "http://127.0.0.1:8080").replace(/\/+$/, "");
const ADMIN_EMAIL = process.env.NETPLUS_REAL_ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD = process.env.NETPLUS_REAL_ADMIN_PASSWORD ?? "";
const USER_EMAIL = process.env.NETPLUS_REAL_USER_EMAIL ?? "";
const USER_PASSWORD = process.env.NETPLUS_REAL_USER_PASSWORD ?? "";
const EXISTING_APP_ID = process.env.NETPLUS_REAL_APP_ID ?? "";
const AGENT_CONFIG = process.env.NETPLUS_REAL_AGENT_CONFIG ?? "";
const HOST_TOKEN = process.env.NETPLUS_REAL_HOST_TOKEN ?? "";
const HOST_TOKEN_FILE = process.env.NETPLUS_REAL_HOST_TOKEN_FILE ?? "";
const HOST_NAME = process.env.NETPLUS_REAL_HOST_NAME ?? "";
const REUSE_AGENT = process.env.NETPLUS_REAL_AGENT_REUSE === "1";
const TEST_EXE =
  process.env.NETPLUS_REAL_TEST_EXE ??
  (process.platform === "win32" ? join(process.env.SystemRoot ?? "C:/Windows", "System32", "wscript.exe") : "");
const TEST_ARGS = process.env.NETPLUS_REAL_TEST_ARGS ?? "";
const TEST_SCRIPT = process.env.NETPLUS_REAL_TEST_SCRIPT ?? "";
const INPUT_X = Number(process.env.NETPLUS_REAL_INPUT_X ?? "0.5");
const INPUT_Y = Number(process.env.NETPLUS_REAL_INPUT_Y ?? "0.5");
const EXPECT_INPUT_EFFECT = process.env.NETPLUS_REAL_EXPECT_INPUT_EFFECT === "1";
const KEEP_EVIDENCE = process.env.NETPLUS_REAL_SMOKE_KEEP === "1";
const MEDIA = process.env.NETPLUS_REAL_MEDIA === "1";
const PRINT = process.env.NETPLUS_REAL_PRINT === "1";
const WEBRTC = process.env.NETPLUS_REAL_WEBRTC === "1";
const WEBRTC_BROWSER = process.env.NETPLUS_REAL_WEBRTC_BROWSER === "1";
const ADMIN_MODE = Boolean(ADMIN_EMAIL && ADMIN_PASSWORD);
const USER_MODE = Boolean(USER_EMAIL && USER_PASSWORD && EXISTING_APP_ID);

interface CapturedFrame {
  seq: number;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  receivedAt: number;
  buffer: Buffer;
}

interface SmokeState {
  suffix: string;
  smokeDir: string;
  admin: TestClient | null;
  user: TestClient | null;
  appId: string | null;
  assignmentId: string | null;
  userId: string | null;
  hostId: string | null;
  hostCreated: boolean;
  agentConfigCreated: boolean;
  agentProcess: ChildProcess | null;
  agentLog: string[];
  sessionId: string | null;
  ws: WebSocket | null;
  harnessPath: string | null;
  childPid: number | null;
  treePids: number[];
  frames: CapturedFrame[];
  webcamFrames: CapturedFrame[];
  audioChunks: { bytes: number; rms: number }[];
  mediaPolicy: { webcam?: boolean; audio?: boolean; microphone?: boolean } | null;
  mediaStates: string[];
  webrtcAvailable: boolean;
  webrtcAnswer: string | null;
  webrtcCandidates: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }[];
  webrtcStates: string[];
  webrtcResult: { framesDecoded: number; packetsReceived: number; bytesReceived: number } | null;
  endedReason: string | null;
  checks: string[];
}

function logStep(state: SmokeState, message: string): void {
  state.checks.push(message);
  console.log(`[real-agent-smoke] ${message}`);
}

function redact(text: string): string {
  let out = text.replace(/np1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "np1.<redacted>");
  for (const secret of [ADMIN_PASSWORD, USER_PASSWORD, HOST_TOKEN]) {
    if (secret) out = out.split(secret).join("<redacted>");
  }
  return out;
}

function readHostToken(): string {
  if (HOST_TOKEN) return HOST_TOKEN;
  if (HOST_TOKEN_FILE) {
    if (!existsSync(HOST_TOKEN_FILE)) throw new Error(`NETPLUS_REAL_HOST_TOKEN_FILE does not exist: ${HOST_TOKEN_FILE}`);
    const value = readFileSync(HOST_TOKEN_FILE, "utf8").trim();
    if (value) return value;
  }
  throw new Error("host enrollment token is required (NETPLUS_REAL_HOST_TOKEN or NETPLUS_REAL_HOST_TOKEN_FILE)");
}

function smokeDirFor(suffix: string): string {
  const dir = join(REPO_ROOT, ".data", "real-agent-smoke", suffix);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeHarness(dir: string): string {
  const path = join(dir, "smoke-harness.vbs");
  const lines = [
    "Option Explicit",
    "Dim fso, sh, exec, f, base",
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'Set sh = CreateObject("WScript.Shell")',
    'Set exec = sh.Exec("ping.exe -n 120 127.0.0.1")',
    "base = fso.GetParentFolderName(WScript.ScriptFullName)",
    'Set f = fso.CreateTextFile(fso.BuildPath(base, "child.pid"), True)',
    "f.WriteLine CStr(exec.ProcessID)",
    "f.Close",
    'MsgBox "NetPlus real-agent smoke test. Press Enter (or click OK) to confirm input.", 0, "NetPlus Smoke"',
    'Set f = fso.CreateTextFile(fso.BuildPath(base, "input-ok.flag"), True)',
    'f.WriteLine "ok"',
    "f.Close",
    'MsgBox "Input received. Waiting for the control plane to end this session.", 0, "NetPlus Smoke"',
  ];
  writeFileSync(path, lines.join("\n"), "utf8");
  return path;
}

async function enrollHost(state: SmokeState): Promise<string> {
  if (!AGENT_CONFIG) throw new Error("NETPLUS_REAL_AGENT_CONFIG is required when enrolling a smoke-test agent");
  const token = readHostToken();
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const name = HOST_NAME || `SMOKE-HOST-${state.suffix}`;
  const hostname = `smoke-${state.suffix}`;
  const response = await fetch(`${API_URL}/api/v1/hosts/enroll`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token,
      name,
      hostname,
      os: "win32 smoke-test",
      version: "0.1.0",
      publicKeyPem,
      capabilities: {
        capture: ["window", "desktop"],
        codecs: ["jpeg"],
        maxFps: 60,
        input: true,
        clipboard: false,
        fileTransfer: false,
      },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json().catch(() => ({}))) as { hostId?: string; controlPublicKey?: string; error?: { message?: string } };
  if (!response.ok || !body.hostId || !body.controlPublicKey) {
    throw new Error(`host enrollment failed (${response.status}): ${body.error?.message ?? "invalid response"}`);
  }
  const config: AgentConfig = {
    server: API_URL,
    hostId: body.hostId,
    hostname,
    name,
    privateKeyPem,
    publicKeyPem,
    controlPublicKeyPem: body.controlPublicKey,
    enrolledAt: new Date().toISOString(),
  };
  await saveConfig(AGENT_CONFIG, config);
  state.hostId = config.hostId;
  state.hostCreated = true;
  state.agentConfigCreated = true;
  return config.hostId;
}

function startAgent(state: SmokeState): void {
  if (!AGENT_CONFIG) throw new Error("NETPLUS_REAL_AGENT_CONFIG is required to start the real agent");
  if (!existsSync(AGENT_CONFIG)) throw new Error(`agent config not found: ${AGENT_CONFIG}`);
  // Do not leak smoke-test credentials into the agent (and therefore into the
  // launched application's inherited environment).
  const agentEnv: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "test" };
  for (const key of ["NETPLUS_REAL_ADMIN_PASSWORD", "NETPLUS_REAL_USER_PASSWORD", "NETPLUS_REAL_HOST_TOKEN"]) delete agentEnv[key];
  const child = spawn(process.execPath, ["--import", "tsx", AGENT_ENTRY, "--config", AGENT_CONFIG], {
    cwd: REPO_ROOT,
    windowsHide: true,
    env: agentEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  state.agentProcess = child;
  const append = (chunk: Buffer) => {
    for (const line of chunk.toString("utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      state.agentLog.push(redact(line));
      if (state.agentLog.length > 200) state.agentLog.shift();
    }
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
  child.once("exit", (code) => state.agentLog.push(`[agent process exited ${code ?? "unknown"}]`));
}

async function waitForHostOnline(state: SmokeState, timeoutMs: number): Promise<void> {
  if (!state.admin || !state.hostId) return;
  await waitFor(
    async () => {
      const result = await state.admin!.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts?pageSize=100");
      return result.data.hosts?.some((host) => host.id === state.hostId && host.online);
    },
    timeoutMs,
    500,
    `host ${state.hostId} online`,
  );
}

async function waitForAgentAuthentication(state: SmokeState, timeoutMs: number): Promise<void> {
  if (state.agentProcess) {
    await waitFor(
      () => state.agentLog.some((line) => line.includes("authenticated")),
      timeoutMs,
      250,
      "agent authenticated with the control plane",
    );
  }
  if (state.admin && state.hostId) await waitForHostOnline(state, timeoutMs);
}

async function createAgentForAdminMode(state: SmokeState): Promise<void> {
  if (REUSE_AGENT) {
    if (!AGENT_CONFIG) throw new Error("NETPLUS_REAL_AGENT_CONFIG is required with NETPLUS_REAL_AGENT_REUSE=1");
    const config = await loadConfig(AGENT_CONFIG);
    if (!config) throw new Error(`agent config not found: ${AGENT_CONFIG}`);
    state.hostId = config.hostId;
    await waitForHostOnline(state, 30_000);
    logStep(state, `reusing enrolled host ${state.hostId}`);
    return;
  }
  if (AGENT_CONFIG && existsSync(AGENT_CONFIG)) {
    const config = await loadConfig(AGENT_CONFIG);
    if (!config) throw new Error(`agent config not found: ${AGENT_CONFIG}`);
    state.hostId = config.hostId;
  } else {
    state.hostId = await enrollHost(state);
    logStep(state, `enrolled smoke host ${state.hostId}`);
  }
  startAgent(state);
  await waitForAgentAuthentication(state, 30_000);
  logStep(state, `agent process ${state.agentProcess?.pid ?? "?"} authenticated`);
}

async function createSmokeFixture(state: SmokeState): Promise<void> {
  if (!state.admin) throw new Error("admin client missing");
  const roles = await state.admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
  state.admin.expectOk(roles);
  const userRole = roles.data.roles.find((role) => role.key === "user");
  if (!userRole) throw new Error("the seeded 'user' role was not found");

  const userPassword = `Smoke!Aa1${randomBytes(9).toString("base64url")}`;
  const createdUser = await state.admin.post<{ id: string }>("/api/v1/admin/users", {
    email: `real-smoke-${state.suffix}@netplus.local`,
    username: `real-smoke-${state.suffix}`,
    displayName: `Real Agent Smoke ${state.suffix}`,
    password: userPassword,
    roleId: userRole.id,
    groupIds: [],
    status: "active",
    mustChangePassword: false,
  });
  state.admin.expectOk(createdUser);
  state.userId = createdUser.data.id;

  const useHarness = !TEST_ARGS && !TEST_SCRIPT && basename(TEST_EXE).toLowerCase() === "wscript.exe";
  if (useHarness) state.harnessPath = writeHarness(state.smokeDir);
  const args = TEST_SCRIPT ? `"${TEST_SCRIPT}"` : useHarness ? `"${state.harnessPath!}"` : TEST_ARGS;

  const createdApp = await state.admin.post<{ id: string }>("/api/v1/admin/applications", {
    name: `REAL-SMOKE-${state.suffix}`,
    description: "Opt-in real host-agent smoke test application",
    kind: "application",
    executablePath: TEST_EXE,
    arguments: args,
    workingDirectory: state.smokeDir,
    environment: {},
    icon: "",
    category: "Smoke",
    hostId: state.hostId,
    enabled: true,
    instanceLimit: 1,
    sessionTimeoutSeconds: 300,
    idleTimeoutSeconds: 120,
    reuseSessions: false,
    policy: {
      clipboard: "disabled",
      fileTransfer: "disabled",
      printing: PRINT,
      audio: MEDIA,
      microphone: MEDIA,
      webcam: MEDIA,
      allowedChildProcesses: [],
      allowedDirectories: [],
      allowedExtensions: [],
      fileSizeLimitMb: 10,
      network: "allow",
      captureMode: "window",
      sessionRecording: false,
    },
    schedule: null,
  });
  state.admin.expectOk(createdApp);
  state.appId = createdApp.data.id;
  const appRow = await state.admin.get<{ application: { policy: { webcam?: boolean } } }>(`/api/v1/admin/applications/${state.appId}`);
  logStep(state, `media flag=${MEDIA} stored webcam=${Boolean(appRow.data.application?.policy?.webcam)}`);

  const assignment = await state.admin.post<{ id: string }>(`/api/v1/admin/applications/${state.appId}/assignments`, {
    applicationId: state.appId,
    principalType: "user",
    principalId: state.userId,
    effect: "allow",
    policyOverrides: {},
  });
  state.admin.expectOk(assignment);
  state.assignmentId = assignment.data.id;

  const user = new TestClient(API_URL);
  const login = await user.login(`real-smoke-${state.suffix}@netplus.local`, userPassword);
  if (login.status !== 200) throw new Error(`smoke user login failed (${login.status})`);
  state.user = user;
  logStep(state, `created disposable app ${state.appId} and user ${state.userId}`);
}

async function loginExistingUser(state: SmokeState): Promise<void> {
  const user = new TestClient(API_URL);
  const login = await user.login(USER_EMAIL, USER_PASSWORD);
  if (login.status !== 200) throw new Error(`real smoke user login failed (${login.status})`);
  state.user = user;
  state.appId = EXISTING_APP_ID;
  const catalog = await user.get<{ applications: { id: string; name: string }[] }>("/api/v1/portal/applications");
  user.expectOk(catalog);
  const entry = catalog.data.applications.find((app) => app.id === state.appId);
  if (!entry) throw new Error(`application ${state.appId} is not visible to ${USER_EMAIL}`);
  logStep(state, `reusing existing app ${entry.name} (${state.appId})`);
}

function watchSocket(state: SmokeState, ws: WebSocket): void {
  ws.on("message", (data: WebSocket.RawData, isBinary: boolean) => {
    if (!isBinary) {
      try {
        const message = JSON.parse(data.toString()) as ServerToClient;
        if (message.type === "ready") {
          state.mediaPolicy = message.policy ?? null;
          state.webrtcAvailable = Boolean(message.webrtc?.available);
        } else if (message.type === "webrtc.answer") {
          state.webrtcAnswer = message.sdp;
        } else if (message.type === "webrtc.ice") {
          state.webrtcCandidates.push(message.candidate);
        } else if (message.type === "webrtc.state") {
          state.webrtcStates.push(message.state);
        } else if (message.type === "media.state") {
          state.mediaStates.push(`${message.channel}:${message.state}${message.code ? `:${message.code}` : ""}`);
        } else if (message.type === "status" && (message.status === "ended" || message.status === "failed")) {
          state.endedReason = message.reason ?? message.status;
        } else if (message.type === "error") {
          state.endedReason = `${message.code}: ${message.message}`;
        }
      } catch {
        /* ignore malformed control messages */
      }
      return;
    }
    const buffer = Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(data as ArrayBuffer);
    const decoded = decodeAgentFrame(new Uint8Array(buffer));
    if (!decoded) {
      const audio = decodeAgentAudio(new Uint8Array(buffer));
      if (!audio || audio.header.sessionId !== state.sessionId) return;
      let rms = 0;
      if (audio.header.encoding === "f32") {
        const view = new Float32Array(audio.payload.buffer.slice(audio.payload.byteOffset, audio.payload.byteOffset + audio.payload.byteLength));
        let sum = 0;
        for (const sample of view) sum += sample * sample;
        rms = view.length > 0 ? Math.sqrt(sum / view.length) : 0;
      }
      state.audioChunks.push({ bytes: audio.payload.byteLength, rms });
      if (state.audioChunks.length > 120) state.audioChunks.shift();
      return;
    }
    if (decoded.header.sessionId !== state.sessionId) return;
    if (decoded.header.channel === "webcam") {
      state.webcamFrames.push({
        seq: decoded.header.seq,
        width: decoded.header.width,
        height: decoded.header.height,
        bytes: decoded.image.byteLength,
        sha256: createHash("sha256").update(decoded.image).digest("hex"),
        receivedAt: Date.now(),
        buffer: Buffer.from(decoded.image),
      });
      if (state.webcamFrames.length > 60) state.webcamFrames.shift();
      return;
    }
    state.frames.push({
      seq: decoded.header.seq,
      width: decoded.header.width,
      height: decoded.header.height,
      bytes: decoded.image.byteLength,
      sha256: createHash("sha256").update(decoded.image).digest("hex"),
      receivedAt: Date.now(),
      buffer: Buffer.from(decoded.image),
    });
    if (state.frames.length > 120) state.frames.shift();
  });
  ws.on("close", (code, reason) => {
    if (code !== 1000 && code !== 1001 && !state.endedReason) state.endedReason = `socket closed ${code} ${reason.toString()}`;
  });
  ws.on("error", (error) => {
    if (!state.endedReason) state.endedReason = `socket error: ${error.message}`;
  });
}

async function waitForFrame(state: SmokeState, predicate: (frame: CapturedFrame) => boolean, timeoutMs: number, label: string): Promise<CapturedFrame> {
  return waitFor(() => {
    if (state.endedReason && state.frames.length === 0) throw new Error(`session ended before ${label}: ${state.endedReason}`);
    return state.frames.find(predicate) ?? null;
  }, timeoutMs, 100, label);
}

async function terminateThroughApi(state: SmokeState): Promise<void> {
  if (!state.sessionId) return;
  if (state.user) {
    const result = await state.user.delete(`/api/v1/portal/sessions/${state.sessionId}`);
    if (result.status < 300) return;
  }
  if (state.admin) {
    const result = await state.admin.post(`/api/v1/admin/sessions/${state.sessionId}/terminate`, { reason: "real_agent_smoke_cleanup" });
    if (result.status < 300) return;
  }
  throw new Error("could not terminate the smoke session through the API");
}

async function stopAgent(state: SmokeState): Promise<void> {
  const child = state.agentProcess;
  if (!child || child.exitCode !== null) return;
  child.kill();
  const exited = await waitFor(() => child.exitCode !== null, 5_000, 200, "agent process exit").catch(() => null);
  if (!exited && child.pid) {
    forceKillTree(child.pid);
    await waitFor(() => child.exitCode !== null, 5_000, 200, "agent process forced exit").catch(() => undefined);
  }
}

async function waitForHostOffline(state: SmokeState, timeoutMs: number): Promise<boolean> {
  if (!state.admin || !state.hostId) return true;
  try {
    await waitFor(
      async () => {
        const result = await state.admin!.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts?pageSize=100");
        const host = result.data.hosts?.find((entry) => entry.id === state.hostId);
        return host ? !host.online : true;
      },
      timeoutMs,
      500,
      `host ${state.hostId} offline`,
    );
    return true;
  } catch {
    return false;
  }
}

async function cleanup(state: SmokeState): Promise<void> {
  try {
    if (state.sessionId) await terminateThroughApi(state).catch(() => undefined);
  } catch {
    /* best effort */
  }
  for (const pid of state.treePids) forceKillTree(pid);
  try {
    state.ws?.close();
  } catch {
    /* ignore */
  }
  await stopAgent(state);
  if (state.agentConfigCreated && AGENT_CONFIG) {
    // Only remove a config this test created; never delete an operator-provided agent identity.
    for (const path of [AGENT_CONFIG, `${AGENT_CONFIG}.jti.json`, `${AGENT_CONFIG}.key`]) {
      rmSync(path, { force: true });
    }
  }
  if (state.admin) {
    if (state.assignmentId && state.appId) {
      await state.admin.delete(`/api/v1/admin/applications/${state.appId}/assignments/${state.assignmentId}`).catch(() => undefined);
    }
    if (state.appId) {
      await state.admin.delete(`/api/v1/admin/applications/${state.appId}`).catch(() => undefined);
    }
    if (state.userId) {
      await state.admin.delete(`/api/v1/admin/users/${state.userId}`).catch(() => undefined);
    }
    if (state.hostCreated && state.hostId) {
      const offline = await waitForHostOffline(state, 10_000);
      if (!offline) {
        console.warn(`[real-agent-smoke] host ${state.hostId} is still online; leaving it for manual cleanup`);
      } else {
        const removed = await state.admin.delete(`/api/v1/admin/hosts/${state.hostId}`).catch(() => null);
        if (!removed || removed.status >= 300) {
          // sessions.host_id is ON DELETE RESTRICT for audit/history, so a host
          // that ever launched a session cannot be deleted through the API.
          // Stop it from being selected for new work and leave it visible.
          await state.admin.patch(`/api/v1/admin/hosts/${state.hostId}`, { maintenance: true }).catch(() => undefined);
          console.warn(`[real-agent-smoke] host ${state.hostId} remains as maintenance (historical sessions restrict deletion)`);
        }
      }
    }
  }
  if (state.smokeDir) {
    if (KEEP_EVIDENCE) console.log(`[real-agent-smoke] evidence kept at ${state.smokeDir}`);
    else rmSync(state.smokeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

describe("real Windows host-agent smoke (opt-in)", () => {
  it.skipIf(!GATED)("launches a harmless app, captures a frame, delivers input, and reaps the process tree", async () => {
    if (process.platform !== "win32") throw new Error("NETPLUS_REAL_AGENT_TEST is only supported on Windows");
    const suffix = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const state: SmokeState = {
      suffix,
      smokeDir: smokeDirFor(suffix),
      admin: null,
      user: null,
      appId: null,
      assignmentId: null,
      userId: null,
      hostId: null,
      hostCreated: false,
      agentConfigCreated: false,
      agentProcess: null,
      agentLog: [],
      sessionId: null,
      ws: null,
      harnessPath: null,
      childPid: null,
      treePids: [],
      frames: [],
      webcamFrames: [],
      audioChunks: [],
      mediaPolicy: null,
      mediaStates: [],
      webrtcAvailable: false,
      webrtcAnswer: null,
      webrtcCandidates: [],
      webrtcStates: [],
      webrtcResult: null,
      endedReason: null,
      checks: [],
    };
    const resultPath = join(state.smokeDir, "result.json");

    try {
      if (!ADMIN_MODE && !USER_MODE) {
        throw new Error(
          "configure either NETPLUS_REAL_ADMIN_EMAIL/NETPLUS_REAL_ADMIN_PASSWORD (full disposable fixture) or NETPLUS_REAL_USER_EMAIL/NETPLUS_REAL_USER_PASSWORD/NETPLUS_REAL_APP_ID (existing assigned app)",
        );
      }
      if (ADMIN_MODE) {
        const admin = new TestClient(API_URL);
        const login = await admin.login(ADMIN_EMAIL, ADMIN_PASSWORD);
        if (login.status !== 200) throw new Error(`admin login failed (${login.status}); check NETPLUS_REAL_ADMIN_* credentials`);
        state.admin = admin;
        await createAgentForAdminMode(state);
        await createSmokeFixture(state);
      } else {
        await loginExistingUser(state);
        if (!REUSE_AGENT) {
          throw new Error("NETPLUS_REAL_AGENT_REUSE=1 is required when no admin credentials are provided (the test must not enroll a host)");
        }
      }
      if (!state.user || !state.appId) throw new Error("smoke fixture is incomplete");

      const expectedExeName = basename(TEST_EXE).toLowerCase();
      const beforeProcesses = await listProcesses();
      const beforeMatches = new Set(
        beforeProcesses.filter((process) => process.name.toLowerCase() === expectedExeName).map((process) => process.pid),
      );

      const launch = await state.user.post<{ sessionId: string; wsToken: string; wsTokenExpiresAt: string }>(
        `/api/v1/portal/applications/${state.appId}/launch`,
        {},
      );
      if (launch.status !== 201) throw new Error(`launch failed (${launch.status}): ${JSON.stringify(launch.data)}`);
      state.sessionId = launch.data.sessionId;
      logStep(state, `session ${state.sessionId} requested`);

      const wsUrl = API_URL.replace(/^http/, "ws") + `/ws/session/${state.sessionId}`;
      const ws = new WebSocket(wsUrl, [`npv1.${launch.data.wsToken}`]);
      state.ws = ws;
      watchSocket(state, ws);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("session websocket did not open")), 10_000);
        ws.once("open", () => {
          clearTimeout(timer);
          resolve();
        });
        ws.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });

      const firstFrame = await waitForFrame(state, () => true, 30_000, "first captured frame");

      if (MEDIA) {
        expect(state.mediaPolicy?.webcam, "session policy exposes webcam").toBe(true);
        ws.send(JSON.stringify({ type: "media.start", channel: "webcam", maxFps: 5 }));
        await waitFor(
          () => (state.mediaStates.some((entry) => entry === "webcam:active") ? true : null),
          20_000,
          200,
          "webcam media state active",
        );
        await waitFor(
          () => (state.webcamFrames.length >= 3 ? state.webcamFrames : null),
          20_000,
          150,
          "three real webcam frames",
        );
        const hashes = new Set(state.webcamFrames.map((frame) => frame.sha256));
        expect(hashes.size, "webcam frames are fresh, not a static placeholder").toBeGreaterThan(1);
        expect(state.webcamFrames[0]!.width).toBe(640);
        expect(state.webcamFrames[0]!.height).toBe(480);
        ws.send(JSON.stringify({ type: "media.stop", channel: "webcam" }));
        logStep(state, `real webcam frames=${state.webcamFrames.length}, distinct=${hashes.size}`);

        ws.send(JSON.stringify({ type: "media.start", channel: "audio" }));
        await waitFor(
          () => (state.mediaStates.some((entry) => entry === "audio:active") ? true : null),
          20_000,
          200,
          "audio media state active",
        );
        const player = spawn(
          "powershell.exe",
          ["-NoProfile", "-Command", "(New-Object Media.SoundPlayer 'C:\\Windows\\Media\\Alarm01.wav').PlaySync()"],
          { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
        );

        await waitFor(
          () => (state.audioChunks.length >= 3 ? state.audioChunks : null),
          15_000,
          200,
          "three audio chunks while a host tone plays",
        );
        expect(Math.max(...state.audioChunks.map((chunk) => chunk.rms)), "audio is non-silent").toBeGreaterThan(0.001);
        ws.send(JSON.stringify({ type: "media.stop", channel: "audio" }));
        logStep(state, `audio loopback chunks=${state.audioChunks.length} peakRms=${Math.max(...state.audioChunks.map((chunk) => chunk.rms)).toFixed(4)}`);
      }

      if (PRINT) {
        const request = await state.user!.post<{ printJobId: string; transferId: string }>(
          `/api/v1/portal/sessions/${state.sessionId}/print`,
          { imageBase64: firstFrame.buffer.toString("base64"), title: "NetPlus smoke print" },
        );
        if (request.status !== 202) throw new Error(`print request failed (${request.status})`);
        const job = await waitFor(
          async () => {
            const list = await state.user!.get<{ jobs: { id: string; transferId: string | null; status: string }[] }>(
              `/api/v1/portal/sessions/${state.sessionId}/print`,
            );
            const found = list.data.jobs?.find((entry) => entry.id === request.data.printJobId);
            return found?.status === "completed" && found.transferId ? found : null;
          },
          45_000,
          500,
          "print job completed",
        );
        const pdf = await state.user!.getBytes(`/api/v1/portal/sessions/${state.sessionId}/files/${job.transferId}/content`);
        if (pdf.status !== 200) throw new Error(`print PDF fetch failed (${pdf.status})`);
        if (pdf.bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error("print output is not a PDF");
        if (pdf.bytes.length < 1000) throw new Error("print PDF is implausibly small");
        writeFileSync(join(state.smokeDir, "print.pdf"), pdf.bytes);
        logStep(state, `print PDF bytes=${pdf.bytes.length}`);
      }
      if (WEBRTC) {
        expect(state.webrtcAvailable, "API advertises WebRTC").toBe(true);
        const wrtc = (await import("@roamhq/wrtc")).default as {
          RTCPeerConnection: new (config: { iceServers: unknown[] }) => {
            addTransceiver: (kind: string, init: { direction: "recvonly" }) => void;
            createOffer: () => Promise<{ sdp: string }>;
            setLocalDescription: (description: { type: string; sdp: string }) => Promise<void>;
            setRemoteDescription: (description: { type: string; sdp: string }) => Promise<void>;
            addIceCandidate: (candidate: unknown) => Promise<void>;
            onicecandidate: ((event: { candidate?: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } }) => void) | null;
            getStats: () => Promise<{ forEach: (callback: (report: Record<string, unknown>) => void) => void }>;
            close: () => void;
          };
        };
        const pc = new wrtc.RTCPeerConnection({ iceServers: [] });
        pc.addTransceiver("video", { direction: "recvonly" });
        pc.onicecandidate = (event) => {
          if (event.candidate) ws.send(JSON.stringify({ type: "webrtc.ice", candidate: event.candidate }));
        };
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        ws.send(JSON.stringify({ type: "webrtc.offer", sdp: offer.sdp }));
        const answer = await waitFor(() => state.webrtcAnswer, 15_000, 200, "WebRTC answer");
        await pc.setRemoteDescription({ type: "answer", sdp: answer });
        for (const candidate of state.webrtcCandidates.splice(0)) {
          await pc.addIceCandidate(candidate).catch(() => undefined);
        }
        await waitFor(() => (state.webrtcStates.includes("connected") ? true : null), 20_000, 250, "WebRTC connected");
        await sleep(3_000);
        const stats = await pc.getStats();
        let result = { framesDecoded: 0, packetsReceived: 0, bytesReceived: 0 };
        stats.forEach((report) => {
          if (report.type === "inbound-rtp" && report.kind === "video") {
            result = {
              framesDecoded: Number(report.framesDecoded ?? 0),
              packetsReceived: Number(report.packetsReceived ?? 0),
              bytesReceived: Number(report.bytesReceived ?? 0),
            };
          }
        });
        expect(result.framesDecoded, "real VP8 frames decoded").toBeGreaterThan(0);
        expect(result.bytesReceived, "real RTP bytes").toBeGreaterThan(1000);
        state.webrtcResult = result;
        pc.close();
        logStep(state, `WebRTC VP8 frames=${result.framesDecoded} bytes=${result.bytesReceived}`);
      }

      if (WEBRTC_BROWSER) {
        const reconnect = await state.user!.post<{ wsToken: string }>(`/api/v1/portal/sessions/${state.sessionId}/reconnect`, {});
        if (reconnect.status !== 200) throw new Error(`reconnect token failed (${reconnect.status})`);
        const { chromium } = await import("@playwright/test");
        const browser = await chromium.launch({ headless: true });
        try {
          const page = await browser.newPage();
          await page.goto(`${API_URL}/webrtc-probe?sid=${encodeURIComponent(state.sessionId!)}&token=${encodeURIComponent(reconnect.data.wsToken)}`);
          await page.waitForFunction(
            () => Boolean((window as unknown as { __webrtc?: { framesDecoded?: number } }).__webrtc?.framesDecoded && (window as unknown as { __webrtc?: { framesDecoded?: number } }).__webrtc!.framesDecoded! > 0),
            undefined,
            { timeout: 30_000 },
          );
          const probe = await page.evaluate(() => (window as unknown as { __webrtc?: Record<string, unknown> }).__webrtc ?? {});
          const framesDecoded = Number(probe.framesDecoded ?? 0);
          const bytesReceived = Number(probe.bytesReceived ?? 0);
          const videoWidth = Number(probe.videoWidth ?? 0);
          expect(framesDecoded, "Chromium decoded real VP8 frames").toBeGreaterThan(0);
          expect(bytesReceived, "Chromium received real RTP bytes").toBeGreaterThan(1000);
          expect(videoWidth, "Chromium video element has real width").toBeGreaterThan(10);
          await page.screenshot({ path: join(state.smokeDir, "webrtc-browser.png") });
          state.webrtcResult = { framesDecoded, packetsReceived: Number(probe.packetsReceived ?? 0), bytesReceived };
          logStep(state, `WebRTC Chromium VP8 frames=${framesDecoded} bytes=${bytesReceived} video=${videoWidth}`);
        } finally {
          await browser.close();
        }
      }

      const afterProcesses = await listProcesses();
      const newMatches = afterProcesses.filter(
        (process) => process.name.toLowerCase() === expectedExeName && !beforeMatches.has(process.pid),
      );

      let rootPid: number | null = null;
      if (state.admin) {
        rootPid = await waitFor(
          async () => {
            const row = await state.admin!.get<{ session: { pid: number | null; status: string } }>(`/api/v1/admin/sessions/${state.sessionId}`);
            return row.data.session?.pid || null;
          },
          15_000,
          300,
          "agent-reported session pid",
        );
      }
      if (!rootPid) {
        if (newMatches.length !== 1) {
          throw new Error(
            newMatches.length === 0
              ? `no new ${expectedExeName} process appeared (single-instance app or launch failed); in Mode B set NETPLUS_REAL_TEST_EXE to the assigned application executable`
              : `ambiguous launch: ${newMatches.length} new ${expectedExeName} processes appeared`,
          );
        }
        rootPid = newMatches[0]!.pid;
      }
      if (!pidAlive(rootPid)) throw new Error(`agent-reported pid ${rootPid} is not alive`);
      logStep(state, `real process tree root pid=${rootPid}`);

      const tree = new Set<number>(withDescendants(afterProcesses, rootPid));
      if (state.harnessPath) {
        const childPidFile = join(state.smokeDir, "child.pid");
        await waitForFile(childPidFile, 15_000);
        state.childPid = Number(readFileSync(childPidFile, "utf8").trim());
        if (!Number.isInteger(state.childPid) || !pidAlive(state.childPid)) {
          throw new Error("harness child process is not alive");
        }
        for (const pid of withDescendants(afterProcesses, state.childPid)) tree.add(pid);
        tree.add(state.childPid);
        logStep(state, `harness child pid=${state.childPid} is alive`);
      }
      state.treePids = [...tree];

      // A-03 regression: a portal user can send null quality/event payloads.
      // When this test started its own (hardened) agent, prove those messages
      // are rejected at the agent boundary instead of crashing the process.
      if (state.agentProcess?.pid) {
        ws.send(JSON.stringify({ type: "quality", quality: null }));
        ws.send(JSON.stringify({ type: "input", event: null }));
        await sleep(400);
        expect(pidAlive(state.agentProcess.pid), "agent process survived null control payloads").toBe(true);
        logStep(state, "agent survived null quality/event payloads");
      }

      // Harmless mouse click and one key. In the generated WScript harness the
      // Enter key dismisses the message box and the harness writes a sentinel
      // file, proving real input delivery; elsewhere the test still verifies
      // that the session stays alive and keeps producing frames.
      const baseline = state.frames[state.frames.length - 1]!;
      const keyCode = state.harnessPath ? "Enter" : "Tab";
      ws.send(JSON.stringify({ type: "input", event: { kind: "mouse", action: "click", x: INPUT_X, y: INPUT_Y, button: 0 } }));
      ws.send(JSON.stringify({ type: "input", event: { kind: "key", action: "down", code: keyCode } }));
      ws.send(JSON.stringify({ type: "input", event: { kind: "key", action: "up", code: keyCode } }));
      logStep(state, `sent mouse click (${INPUT_X},${INPUT_Y}) and key ${keyCode}`);

      if (state.harnessPath) {
        await waitForFile(join(state.smokeDir, "input-ok.flag"), 15_000);
        logStep(state, "input sentinel file written by the real application");
      }

      const newer = await waitFor(
        () => {
          const frames = state.frames.filter((frame) => frame.seq > baseline.seq);
          if (EXPECT_INPUT_EFFECT) return frames.find((frame) => frame.sha256 !== baseline.sha256) ?? null;
          return frames[0] ?? null;
        },
        15_000,
        100,
        "frame after input",
      );
      if (EXPECT_INPUT_EFFECT && newer.sha256 === baseline.sha256) throw new Error("input did not change the captured frame");
      writeFileSync(join(state.smokeDir, "frame-first.jpg"), firstFrame.buffer);
      writeFileSync(join(state.smokeDir, "frame-after-input.jpg"), newer.buffer);
      if (state.webcamFrames.length > 0) writeFileSync(join(state.smokeDir, "webcam-frame.jpg"), state.webcamFrames[0]!.buffer);

      expect(firstFrame.width).toBeGreaterThan(10);
      expect(firstFrame.height).toBeGreaterThan(10);
      expect(firstFrame.bytes).toBeGreaterThan(100);
      expect(firstFrame.buffer[0]).toBe(0xff);
      expect(firstFrame.buffer[1]).toBe(0xd8);
      expect(newer.bytes).toBeGreaterThan(100);
      logStep(state, `captured frame seq=${firstFrame.seq} ${firstFrame.width}x${firstFrame.height} ${firstFrame.bytes}B`);
      logStep(state, `post-input frame seq=${newer.seq} sha256=${newer.sha256.slice(0, 12)}`);

      await terminateThroughApi(state);
      logStep(state, "session terminated through the real API");
      await waitFor(
        async () => {
          const sessions = await state.user!.get<{ sessions: { id: string }[] }>("/api/v1/portal/sessions");
          return !sessions.data.sessions?.some((session) => session.id === state.sessionId);
        },
        15_000,
        300,
        "session removed from the active list",
      );
      const survivors = await waitForNoProcesses([...tree], 15_000);
      expect(survivors, `surviving process tree PIDs: ${survivors.join(",")}`).toEqual([]);
      logStep(state, `process tree reaped (${[...tree].join(",")})`);

      const result = {
        ok: true,
        apiUrl: API_URL,
        mode: state.admin ? "admin-fixture" : "existing-app",
        sessionId: state.sessionId,
        applicationId: state.appId,
        hostId: state.hostId,
        rootPid,
        harnessChildPid: state.childPid,
        treePids: [...tree],
        firstFrame: { seq: firstFrame.seq, width: firstFrame.width, height: firstFrame.height, bytes: firstFrame.bytes, sha256: firstFrame.sha256 },
        postInputFrame: { seq: newer.seq, sha256: newer.sha256 },
        input: { kind: "click+key", x: INPUT_X, y: INPUT_Y, key: keyCode, sentinel: Boolean(state.harnessPath), effectAsserted: EXPECT_INPUT_EFFECT },
        ...(PRINT ? { print: { pdf: "print.pdf" } } : {}),
        ...(state.webrtcResult ? { webrtc: state.webrtcResult } : {}),
        ...(state.audioChunks.length > 0
          ? {
              audio: {
                chunks: state.audioChunks.length,
                bytes: state.audioChunks.reduce((sum, chunk) => sum + chunk.bytes, 0),
                peakRms: Math.max(...state.audioChunks.map((chunk) => chunk.rms)),
              },
            }
          : {}),
        ...(state.webcamFrames.length > 0
          ? {
              webcam: {
                frames: state.webcamFrames.length,
                distinct: new Set(state.webcamFrames.map((frame) => frame.sha256)).size,
                width: state.webcamFrames[0]!.width,
                height: state.webcamFrames[0]!.height,
                firstSha256: state.webcamFrames[0]!.sha256,
                lastSha256: state.webcamFrames[state.webcamFrames.length - 1]!.sha256,
              },
            }
          : {}),
        checks: state.checks,
        finishedAt: new Date().toISOString(),
      };
      writeFileSync(resultPath, JSON.stringify(result, null, 2), "utf8");
      console.log(`[real-agent-smoke] PASS (evidence: ${resultPath})`);
    } catch (error) {
      const tail = state.agentLog.slice(-25).map((line) => redact(line));
      if (tail.length) console.error("[real-agent-smoke] agent log tail:", tail.join(" | "));
      throw error;
    } finally {
      await cleanup(state);
    }
  }, 180_000);
});
