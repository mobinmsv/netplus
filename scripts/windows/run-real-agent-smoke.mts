/**
 * Runs the opt-in real Windows agent smoke test against a disposable API and
 * PostgreSQL test database, so it does not need the live development admin
 * credential and never touches the `netplus` database.
 *
 * This is only an orchestration convenience. The actual assertions live in
 * tests/windows/real-agent-smoke.test.ts and require:
 *   - Windows with an interactive desktop
 *   - a reachable PostgreSQL server
 *   - TEST_DATABASE_URL ending in _test (default netplus_test)
 *
 * Usage: pnpm test:windows:disposable
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createTestServer } from "../../tests/helpers/server.js";

const root = process.cwd();
const smokeRoot = join(root, ".data", "real-agent-smoke", "admin-run");
const configPath = join(smokeRoot, "agent.json");
const vitest = join(root, "node_modules", "vitest", "vitest.mjs");

rmSync(smokeRoot, { recursive: true, force: true });
const WEBRTC_BROWSER = process.env.NETPLUS_REAL_WEBRTC_BROWSER === "1";
const browserPort = Number(process.env.NETPLUS_WEBRTC_BROWSER_PORT ?? "34123");
const probePath = join(root, "scripts", "windows", "webrtc-probe.html");
const server = await createTestServer({}, WEBRTC_BROWSER ? {
  listenPort: browserPort,
  beforeListen: async ({ app }) => {
    app.get("/webrtc-probe", async (_req, reply) => {
      reply.header("content-security-policy", "default-src 'none'; script-src 'unsafe-inline'; connect-src ws: wss:; media-src blob:; style-src 'unsafe-inline'");
      return reply.type("text/html").send(readFileSync(probePath, "utf8"));
    });
  },
} : {});
console.log(`[disposable-smoke] disposable API ${server.baseUrl}`);
let exitCode = 1;
try {
  const login = await fetch(server.baseUrl + "/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: server.adminUsername, password: server.adminPassword }),
  });
  if (login.status !== 200) throw new Error(`disposable admin login failed (${login.status})`);
  const cookies = (login.headers.getSetCookie?.() ?? []).map((value) => value.split(";")[0]!);
  const csrf = cookies.find((value) => value.startsWith("np_csrf="))?.split("=")[1] ?? "";
  const tokenResponse = await fetch(server.baseUrl + "/api/v1/admin/hosts/enrollment-tokens", {
    method: "POST",
    headers: { cookie: cookies.join("; "), "x-csrf-token": csrf, "content-type": "application/json" },
    body: JSON.stringify({ expiresMinutes: 15 }),
  });
  if (tokenResponse.status !== 201) throw new Error(`enrollment token creation failed (${tokenResponse.status})`);
  const token = (await tokenResponse.json()) as { token: string };

  const child = spawn(process.execPath, [vitest, "run", "--config", "vitest.windows.config.ts", "tests/windows/real-agent-smoke.test.ts"], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      NETPLUS_REAL_AGENT_TEST: "1",
      NETPLUS_REAL_API_URL: server.baseUrl,
      NETPLUS_REAL_ADMIN_USERNAME: "admin",
      NETPLUS_REAL_ADMIN_PASSWORD: server.adminPassword,
      NETPLUS_REAL_HOST_TOKEN: token.token,
      NETPLUS_REAL_AGENT_CONFIG: configPath,
      NETPLUS_REAL_TEST_EXE: "C:/Windows/System32/wscript.exe",
      NETPLUS_REAL_SMOKE_KEEP: "1",
    },
  });
  exitCode = await new Promise<number>((resolve) => child.once("exit", (code) => resolve(code ?? 1)));
  console.log(`[disposable-smoke] vitest exit=${exitCode}`);
} finally {
  // Kill only an agent child identified by this disposable config path.
  spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*real-agent-smoke*admin-run*agent.json*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
    ],
    { windowsHide: true, stdio: "ignore", timeout: 20_000 },
  );
  await server.close();
  rmSync(smokeRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log("[disposable-smoke] disposable API closed and smoke agent config removed");
}
process.exit(exitCode);
