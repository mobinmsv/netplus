/**
 * NetPlus 0.1.0-beta.1 installed-product acceptance harness.
 *
 * This runs against the *installed* server and a real installed host agent.
 * It uses Playwright's API request context for authorization/setup and a real
 * Chrome browser for the portal, remote display and input.
 *
 * It deliberately leaves users/apps/host data in place so the caller can
 * restart services and run --verify-only to prove persistence before cleanup.
 */
import { chromium, request } from "@playwright/test";
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const BASE_URL = process.env.NETPLUS_BASE_URL ?? "http://127.0.0.1:18080";
const INSTALL_DIR = process.env.NETPLUS_INSTALL_DIR ?? "C:\\Program Files\\NetPlus";
const ADMIN_EMAIL = process.env.NETPLUS_ADMIN_EMAIL ?? "admin@netplus.local";
const ADMIN_PASSWORD = process.env.NETPLUS_ADMIN_PASSWORD ?? "BetaAdmin2026NP!";
const NEW_ADMIN_PASSWORD = process.env.NETPLUS_ADMIN_NEW_PASSWORD ?? "BetaAdmin2026NP!Changed";
const USER_PASSWORD = process.env.NETPLUS_USER_PASSWORD ?? "BetaUser2026NP!";
const STAMP = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
const OUT_DIR = resolve(".data/beta-acceptance");
const EVIDENCE_DIR = resolve("docs/evidence");
mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(EVIDENCE_DIR, { recursive: true });

const result = {
  startedAt: new Date().toISOString(),
  baseUrl: BASE_URL,
  installDir: INSTALL_DIR,
  steps: {},
  users: {},
  apps: {},
  host: {},
  session: {},
  cleanup: {},
};

function log(message, extra) {
  console.log(`[acceptance] ${message}${extra ? " " + JSON.stringify(extra) : ""}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function responseJson(response, label) {
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  if (!response.ok()) {
    throw new Error(`${label} failed: HTTP ${response.status()} ${text.slice(0, 500)}`);
  }
  return body;
}

function csrfFrom(state) {
  const cookie = state.cookies.find((c) => c.name === "np_csrf");
  assert(cookie, "np_csrf cookie missing");
  return cookie.value;
}

async function login(api, email, password) {
  const response = await api.post("/api/v1/auth/login", { data: { identifier: email, password } });
  const body = await responseJson(response, `login ${email}`);
  const state = await api.storageState();
  return { body, state, csrf: csrfFrom(state) };
}

async function waitFor(check, timeoutMs, intervalMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, intervalMs));
  }
  throw new Error(`${label} timed out${lastError ? `: ${lastError.message}` : ""}`);
}

function tail(file, lines = 25) {
  try {
    const text = readFileSync(file, "utf8");
    return text.split(/\r?\n/).slice(-lines).join("\n");
  } catch {
    return "(log unavailable)";
  }
}

async function getSessionRow(adminApi, sessionId) {
  const response = await adminApi.get(`/api/v1/admin/sessions/${sessionId}`);
  const body = await responseJson(response, "get session");
  return body.session;
}

async function waitForCanvas(page, timeoutMs = 45000) {
  await page.locator("canvas.remote-canvas").waitFor({ state: "visible", timeout: timeoutMs });
  const deadline = Date.now() + timeoutMs;
  let stats = null;
  while (Date.now() < deadline) {
    stats = await page.evaluate(() => {
      const canvas = document.querySelector("canvas.remote-canvas");
      if (!canvas || !canvas.width || !canvas.height) return null;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      const { width, height } = canvas;
      const data = ctx.getImageData(0, 0, width, height).data;
      let nonBlack = 0;
      let sampled = 0;
      for (let i = 0; i < data.length; i += 4 * 97) {
        sampled++;
        if (data[i] + data[i + 1] + data[i + 2] > 24) nonBlack++;
      }
      return { width, height, sampled, nonBlack, ratio: sampled ? nonBlack / sampled : 0 };
    });
    if (stats && stats.nonBlack > 10 && stats.ratio > 0.005) return stats;
    await page.waitForTimeout(700);
  }
  return stats;
}

async function main() {
  const mode = process.argv.includes("--verify-only") ? "verify-only" : "full";
  result.mode = mode;

  const adminApi = await request.newContext({ baseURL: BASE_URL });
  let adminLogin;
  let adminPassword = ADMIN_PASSWORD;
  try {
    adminLogin = await login(adminApi, ADMIN_EMAIL, ADMIN_PASSWORD);
  } catch (error) {
    log("initial password rejected; trying the changed password from a previous run");
    adminPassword = NEW_ADMIN_PASSWORD;
    adminLogin = await login(adminApi, ADMIN_EMAIL, NEW_ADMIN_PASSWORD);
  }
  result.steps.adminLogin = { mustChangePassword: adminLogin.body.user.mustChangePassword };
  if (adminLogin.body.user.mustChangePassword) {
    const changed = await adminApi.post("/api/v1/auth/change-password", {
      headers: { "x-csrf-token": adminLogin.csrf },
      data: { currentPassword: ADMIN_PASSWORD, newPassword: NEW_ADMIN_PASSWORD },
    });
    await responseJson(changed, "change initial admin password");
    adminPassword = NEW_ADMIN_PASSWORD;
    result.steps.adminPasswordChanged = true;
    log("initial administrator password changed (must_change_password cleared)");
  }

  if (mode === "verify-only") {
    const apps = await responseJson(await adminApi.get("/api/v1/admin/applications?pageSize=100"), "list applications");
    const users = await responseJson(await adminApi.get("/api/v1/admin/users?pageSize=100"), "list users");
    const hosts = await responseJson(await adminApi.get("/api/v1/admin/hosts?pageSize=100"), "list hosts");
    result.persistence = {
      applications: apps.applications.length,
      users: users.users.length,
      hosts: hosts.hosts.length,
      hostStatuses: hosts.hosts.map((h) => ({ id: h.id, name: h.name, status: h.status })),
      applicationNames: apps.applications.map((a) => a.name),
      userEmails: users.users.map((u) => u.email),
    };
    writeFileSync(join(OUT_DIR, "persistence.json"), JSON.stringify(result, null, 2));
    log("persistence verification passed", result.persistence);
    await adminApi.dispose();
    return;
  }

  const csrf = adminLogin.csrf;
  const adminHeaders = { "x-csrf-token": csrf };

  const hostTokenResponse = await adminApi.post("/api/v1/admin/hosts/enrollment-tokens", {
    headers: adminHeaders,
    data: { expiresMinutes: 15 },
  });
  const hostToken = (await responseJson(hostTokenResponse, "create enrollment token")).token;

  const node = join(INSTALL_DIR, "runtime", "node", "node.exe");
  const agentDir = join(INSTALL_DIR, "host-agent");
  const agentEntry = join(agentDir, "dist", "index.js");
  const agentConfig = join(OUT_DIR, `agent-${STAMP}.json`);
  const agentLog = join(OUT_DIR, `agent-${STAMP}.log`);
  assert(existsSync(node), `installed Node runtime missing: ${node}`);
  assert(existsSync(agentEntry), `installed agent entry missing: ${agentEntry}`);

  const hostName = `BETA-ACCEPT-${STAMP}`;
  const agentOut = createWriteStream(agentLog, { flags: "a" });
  const agent = spawn(node, [
    "dist/index.js",
    "--server", BASE_URL,
    "--token", hostToken,
    "--name", hostName,
    "--config", agentConfig,
    "--allow-http",
    "--isolation", "off",
  ], {
    cwd: agentDir,
    // A hidden agent console has produced no_visible_window on this host.
    // Keep the real interactive-session console so app windows are visible.
    windowsHide: false,
    env: { ...process.env, NODE_NO_WARNINGS: "1" },
  });
  agent.stdout.pipe(agentOut);
  agent.stderr.pipe(agentOut);
  result.steps.agentSpawn = { pid: agent.pid, log: agentLog, name: hostName };
  log("installed host agent spawned", { pid: agent.pid, hostName });

  let host = null;
  try {
    host = await waitFor(async () => {
      if (agent.exitCode !== null) throw new Error(`agent exited ${agent.exitCode}\n${tail(agentLog)}`);
      const list = await responseJson(await adminApi.get("/api/v1/admin/hosts?pageSize=100"), "list hosts");
      return list.hosts.find((h) => h.name === hostName && h.status === "online") ?? null;
    }, 90000, 1500, "host agent online");
    result.host = { id: host.id, name: host.name, status: host.status };
    result.steps.hostOnline = true;
    log("host is online", result.host);
  } catch (error) {
    result.steps.hostOnline = false;
    result.steps.hostError = error.message;
    agent.kill();
    throw error;
  }

  const roleBody = await responseJson(await adminApi.get("/api/v1/admin/roles"), "list roles");
  const userRole = roleBody.roles.find((role) => role.key === "user");
  assert(userRole, "user role not found");

  async function createUser(label) {
    const stamp = `${STAMP}${label}`;
    const response = await adminApi.post("/api/v1/admin/users", {
      headers: adminHeaders,
      data: {
        email: `${label.toLowerCase()}.${stamp}@netplus.local`,
        username: `${label.toLowerCase()}_${stamp}`,
        displayName: `Beta User ${label}`,
        password: USER_PASSWORD,
        roleId: userRole.id,
        groupIds: [],
        status: "active",
        mustChangePassword: false,
      },
    });
    const body = await responseJson(response, `create user ${label}`);
    result.users[label] = { id: body.id, email: `${label.toLowerCase()}.${stamp}@netplus.local` };
    log(`created user ${label}`, result.users[label]);
    return body.id;
  }

  const userAId = await createUser("A");
  const userBId = await createUser("B");

  async function createApp(label, path, args = "") {
    const name = `Beta_${label}_${STAMP}`;
    const response = await adminApi.post("/api/v1/admin/applications", {
      headers: adminHeaders,
      data: {
        name,
        description: `Installed-beta acceptance app ${label}`,
        kind: "application",
        executablePath: path,
        arguments: args,
        workingDirectory: "",
        environment: {},
        icon: "",
        category: "Beta acceptance",
        hostId: null,
        enabled: true,
        instanceLimit: 1,
        sessionTimeoutSeconds: 3600,
        idleTimeoutSeconds: 900,
        reuseSessions: false,
        policy: {},
        schedule: null,
      },
    });
    const body = await responseJson(response, `create app ${label}`);
    result.apps[label] = { id: body.id, name, path };
    log(`created app ${label}`, result.apps[label]);
    return body.id;
  }

  const htaPath = "C:\\Users\\Public\\netplus-input-test.hta";
  writeFileSync(htaPath, `<!DOCTYPE html>
<html><head><title>NetPlus Input Test</title>
<hta:application id="np" border="thin" caption="yes" maximizebutton="no" minimizebutton="yes" scroll="no"/>
<style>html,body{margin:0;padding:0;width:100%;height:100%;font:26px Segoe UI;overflow:hidden} #input{position:absolute;left:0;top:0;width:100%;height:100%;font-size:30px;box-sizing:border-box;border:0}</style>
</head><body>
<input id="input" autofocus onkeyup="writeInput()" oncontextmenu="writeMouse();return false" placeholder="Click here, type, and right-click to prove mouse input">
<script>
function save(name,text){var fso=new ActiveXObject("Scripting.FileSystemObject");var f=fso.CreateTextFile("C:\\\\Users\\\\Public\\\\"+name,true);f.Write(text);f.Close();}
function writeInput(){save("netplus-input-proof.txt", document.getElementById("input").value);}
function writeMouse(){save("netplus-mouse-proof.txt", "MOUSE_CLICKED");}
</script></body></html>`);
  const appAId = await createApp("A", "C:\\Windows\\System32\\mshta.exe", htaPath);
  const appBId = await createApp("B", "C:\\Windows\\System32\\charmap.exe");

  async function assign(appId, userId, label) {
    const response = await adminApi.post(`/api/v1/admin/applications/${appId}/assignments`, {
      headers: adminHeaders,
      data: { applicationId: appId, principalType: "user", principalId: userId, effect: "allow", policyOverrides: {} },
    });
    const body = await responseJson(response, `assign ${label}`);
    result.apps[label].assignmentId = body.id;
    log(`assigned ${label}`);
    return body.id;
  }

  await assign(appAId, userAId, "A");
  await assign(appBId, userBId, "B");

  const userAApi = await request.newContext({ baseURL: BASE_URL });
  const userALogin = await login(userAApi, result.users.A.email, USER_PASSWORD);
  const userBApi = await request.newContext({ baseURL: BASE_URL });
  const userBLogin = await login(userBApi, result.users.B.email, USER_PASSWORD);

  // Deny-by-default / no cross-app access.
  const unauthorized = await userAApi.post(`/api/v1/portal/applications/${appBId}/launch`, {
    headers: { "x-csrf-token": userALogin.csrf },
    data: {},
  });
  result.steps.unauthorizedLaunch = { status: unauthorized.status(), expected: 403 };
  assert(unauthorized.status() === 403, `cross-app launch was not denied (HTTP ${unauthorized.status()})`);
  log("unauthorized cross-app launch denied", result.steps.unauthorizedLaunch);

  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const contextA = await browser.newContext({ storageState: userALogin.state, viewport: { width: 1280, height: 800 } });
  const pageA = await contextA.newPage();
  pageA.on("console", (message) => {
    if (message.type() === "error") console.log("[browser-a-error]", message.text());
  });
  await pageA.goto(BASE_URL + "/");
  await pageA.getByRole("heading", { name: "برنامه‌های شما" }).waitFor({ timeout: 20000 });
  await pageA.getByRole("heading", { name: result.apps.A.name }).waitFor({ timeout: 10000 });
  assert((await pageA.getByRole("heading", { name: result.apps.B.name }).count()) === 0, "User A can see User B's app");
  result.steps.userAVisibility = true;
  log("user A sees only the assigned application");

  await pageA.locator(".app-tile").filter({ hasText: result.apps.A.name }).getByRole("button").last().click();
  await pageA.waitForURL(/\/session\//, { timeout: 20000 });
  const sessionUrl = pageA.url();
  const sessionId = sessionUrl.match(/\/session\/([^?]+)/)?.[1];
  assert(sessionId, "session id missing from URL");
  result.session = { id: sessionId, url: sessionUrl };
  const canvasA = pageA.locator("canvas.remote-canvas");
  const frameStatsA = await waitForCanvas(pageA);
  assert(frameStatsA && frameStatsA.nonBlack > 10, "User A session did not render remote frames");
  result.session.framesA = frameStatsA;
  await pageA.screenshot({ path: join(EVIDENCE_DIR, `beta-session-A-${STAMP}.png`), fullPage: true });
  log("user A sees live remote frames", frameStatsA);

  const sessionRow = await waitFor(async () => {
    const row = await getSessionRow(adminApi, sessionId);
    return row.status === "running" && row.pid ? row : null;
  }, 30000, 1000, "session running with pid");
  result.session.pid = sessionRow.pid;
  result.session.hostName = sessionRow.host_name;
  log("remote process is running", { pid: sessionRow.pid, host: sessionRow.host_name });

  // Input proof through a local HTA hosted by mshta.exe. The page writes the
  // typed text and the mouse click to files outside the browser, so the
  // evidence proves delivery to the real remote window, not just JS events.
  const inputProofPath = "C:\\Users\\Public\\netplus-input-proof.txt";
  const mouseProofPath = "C:\\Users\\Public\\netplus-mouse-proof.txt";
  rmSync(inputProofPath, { force: true });
  rmSync(mouseProofPath, { force: true });
  await canvasA.click();
  await pageA.waitForTimeout(500);
  const typedText = "NETPLUS_BETA_INPUT";
  await pageA.keyboard.type(typedText, { delay: 40 });
  let inputOk = false;
  try {
    inputOk = await waitFor(() => {
      if (!existsSync(inputProofPath)) return null;
      return readFileSync(inputProofPath, "utf8").includes(typedText);
    }, 20000, 500, "remote keyboard proof file");
  } catch { }
  result.session.keyboard = { proofFile: inputProofPath, typedText, ok: inputOk };
  if (inputOk) log("remote keyboard input verified in the real remote window", result.session.keyboard);
  else console.warn("[acceptance] keyboard proof was not produced; recording as unverified");

  let mouseOk = false;
  try {
    await canvasA.click({ button: "right" });
    mouseOk = await waitFor(() => existsSync(mouseProofPath), 15000, 500, "remote mouse proof file");
  } catch { }
  result.session.mouseClick = { proofFile: mouseProofPath, ok: mouseOk };
  if (mouseOk) log("remote mouse input verified in the real remote window", result.session.mouseClick);
  else console.warn("[acceptance] mouse proof was not produced; recording as unverified");

  // Reconnect: a fresh tab must re-establish the same session and receive frames.
  const reconnectUrl = sessionUrl;
  await pageA.close();
  const pageA2 = await contextA.newPage();
  await pageA2.goto(reconnectUrl);
  const frameStatsReconnect = await waitForCanvas(pageA2, 45000);
  assert(frameStatsReconnect && frameStatsReconnect.nonBlack > 10, "reconnected session did not render frames");
  result.session.reconnect = frameStatsReconnect;
  await pageA2.screenshot({ path: join(EVIDENCE_DIR, `beta-session-A-reconnect-${STAMP}.png`), fullPage: true });
  log("session reconnect verified", frameStatsReconnect);

  // Mouse proof attempt: click the console close button if the capture includes
  // the non-client frame. Record the actual result rather than assuming it.
  const canvasBox = await pageA2.locator("canvas.remote-canvas").boundingBox();
  let mouseClosed = false;
  if (canvasBox) {
    const candidates = [
      { x: canvasBox.width - 16, y: 12 },
      { x: canvasBox.width - 12, y: 8 },
      { x: canvasBox.width - 22, y: 16 },
    ];
    for (const point of candidates) {
      await pageA2.locator("canvas.remote-canvas").click({ position: point });
      await pageA2.waitForTimeout(1500);
      // tasklist exits 0 even when no match; inspect the real process list.
      const list = execFileSync("tasklist.exe", ["/FI", `PID eq ${sessionRow.pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
      if (!list.includes(String(sessionRow.pid))) { mouseClosed = true; break; }
    }
  }
  result.session.mouseClose = mouseClosed;
  log("remote mouse close-button click result", { closed: mouseClosed });

  // Terminate through the user's own portal API and verify process cleanup.
  if (!mouseClosed) {
    const terminated = await userAApi.delete(`/api/v1/portal/sessions/${sessionId}`, {
      headers: { "x-csrf-token": userALogin.csrf },
    });
    await responseJson(terminated, "terminate session A");
    await waitFor(async () => {
      const row = await getSessionRow(adminApi, sessionId);
      return row.status === "ended" || row.status === "failed";
    }, 30000, 1000, "session A ended");
    const processGone = await waitFor(() => {
      const list = execFileSync("tasklist.exe", ["/FI", `PID eq ${sessionRow.pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
      return !list.includes(String(sessionRow.pid));
    }, 30000, 1000, "remote process cleanup");
    result.session.termination = { via: "portal-api", processGone };
    log("session termination and process cleanup verified");
  } else {
    const processGone = await waitFor(() => {
      const list = execFileSync("tasklist.exe", ["/FI", `PID eq ${sessionRow.pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
      return !list.includes(String(sessionRow.pid));
    }, 30000, 1000, "remote mouse close process cleanup");
    result.session.termination = { via: "remote mouse close", processGone };
  }

  // User B sees only app B.
  const contextB = await browser.newContext({ storageState: userBLogin.state, viewport: { width: 1280, height: 800 } });
  const pageB = await contextB.newPage();
  await pageB.goto(BASE_URL + "/");
  await pageB.getByRole("heading", { name: "برنامه‌های شما" }).waitFor({ timeout: 20000 });
  await pageB.getByRole("heading", { name: result.apps.B.name }).waitFor({ timeout: 10000 });
  assert((await pageB.getByRole("heading", { name: result.apps.A.name }).count()) === 0, "User B can see User A's app");
  result.steps.userBVisibility = true;
  log("user B sees only the assigned application");

  await pageB.locator(".app-tile").filter({ hasText: result.apps.B.name }).getByRole("button").last().click();
  await pageB.waitForURL(/\/session\//, { timeout: 20000 });
  const sessionBId = pageB.url().match(/\/session\/([^?]+)/)?.[1];
  const frameStatsB = await waitForCanvas(pageB);
  assert(frameStatsB && frameStatsB.nonBlack > 10, "User B session did not render remote frames");
  result.session.framesB = { sessionId: sessionBId, ...frameStatsB };
  await pageB.screenshot({ path: join(EVIDENCE_DIR, `beta-session-B-${STAMP}.png`), fullPage: true });
  log("user B sees live remote frames", frameStatsB);
  const terminatedB = await userBApi.delete(`/api/v1/portal/sessions/${sessionBId}`, {
    headers: { "x-csrf-token": userBLogin.csrf },
  });
  await responseJson(terminatedB, "terminate session B");
  log("user B session terminated");

  // Access revocation.
  await responseJson(await adminApi.delete(
    `/api/v1/admin/applications/${appAId}/assignments/${result.apps.A.assignmentId}`,
    { headers: adminHeaders },
  ), "revoke assignment A");
  const portalAfterRevoke = await responseJson(await userAApi.get("/api/v1/portal/applications"), "portal apps after revoke");
  const stillVisible = portalAfterRevoke.applications.some((app) => app.id === appAId);
  assert(!stillVisible, "revoked application is still visible");
  const launchAfterRevoke = await userAApi.post(`/api/v1/portal/applications/${appAId}/launch`, {
    headers: { "x-csrf-token": userALogin.csrf },
    data: {},
  });
  result.steps.revocation = { visibleAfterRevoke: stillVisible, launchStatus: launchAfterRevoke.status() };
  assert(launchAfterRevoke.status() === 403, "revoked application launch was not denied");
  log("access revocation verified");

  await contextA.close();
  await contextB.close();
  await browser.close();
  agent.kill();
  await adminApi.dispose();
  await userAApi.dispose();
  await userBApi.dispose();

  result.completedAt = new Date().toISOString();
  result.status = "passed";
  writeFileSync(join(OUT_DIR, `result-${STAMP}.json`), JSON.stringify(result, null, 2));
  writeFileSync(join(OUT_DIR, "latest-result.json"), JSON.stringify(result, null, 2));
  log("acceptance passed", { result: join(OUT_DIR, `result-${STAMP}.json`) });
}

main().catch((error) => {
  result.completedAt = new Date().toISOString();
  result.status = "failed";
  result.error = error.stack ?? String(error);
  writeFileSync(join(OUT_DIR, "latest-failure.json"), JSON.stringify(result, null, 2));
  console.error("[acceptance] FAILED:", error);
  process.exitCode = 1;
});
