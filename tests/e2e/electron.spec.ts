import { test, expect, _electron as electron, type ElectronApplication } from "@playwright/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test.skip(process.env.E2E_ELECTRON !== "1", "Set E2E_ELECTRON=1 to launch the Electron client E2E.");
// Electron startup is slower than a browser page and can exceed the global
// timeout when the unit/integration suite is building in parallel.
test.setTimeout(90_000);

const SERVER = process.env.E2E_BASE_URL ?? "http://127.0.0.1:8080";

/** Record the first full URL of every new main frame, before the SPA can redirect. */
async function installNavigationRecorder(app: ElectronApplication) {
  await app.evaluate(({ app: electronApp }) => {
    const state = globalThis as unknown as { __netplusNavUrls?: string[] };
    if (!state.__netplusNavUrls) {
      state.__netplusNavUrls = [];
      electronApp.on("web-contents-created", (_event, contents) => {
        contents.on("did-start-navigation", (_event2, url, _isInPlace, isMainFrame) => {
          if (isMainFrame) state.__netplusNavUrls!.push(url);
        });
      });
    }
  });
}

async function clearNavigationRecorder(app: ElectronApplication) {
  await app.evaluate(() => {
    const state = globalThis as unknown as { __netplusNavUrls?: string[] };
    if (state.__netplusNavUrls) state.__netplusNavUrls.length = 0;
  });
}

async function readNavigationRecorder(app: ElectronApplication) {
  return app.evaluate(() => {
    const state = globalThis as unknown as { __netplusNavUrls?: string[] };
    return [...(state.__netplusNavUrls ?? [])];
  });
}

test("Electron client is sandboxed and can save a server profile then open the portal", async () => {
  const userData = await mkdtemp(join(tmpdir(), "netplus-electron-"));
  const executablePath = process.env.E2E_ELECTRON_EXE;
  const app = await electron.launch({
    ...(executablePath ? { executablePath } : {}),
    args: executablePath ? [`--user-data-dir=${userData}`] : [".", `--user-data-dir=${userData}`],
    cwd: resolve("apps/electron-client"),
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: "true" },
    timeout: 30_000,
  });
  try {
    const setup = await app.firstWindow({ timeout: 30_000 });
    await expect(setup).toHaveTitle(/Server setup/);
    const security = await setup.evaluate(() => ({
      hasApi: typeof (window as unknown as { netplus?: unknown }).netplus === "object",
      hasDesktopApi: typeof (window as unknown as { netplusDesktop?: unknown }).netplusDesktop,
      hasRequire: typeof (window as unknown as { require?: unknown }).require !== "undefined",
      hasProcess: typeof (window as unknown as { process?: unknown }).process !== "undefined",
    }));
    expect(security.hasApi).toBe(true);
    // Config mutation stays on setup.html; the print bridge is portal-only.
    expect(security.hasDesktopApi).toBe("undefined");
    expect(security.hasRequire).toBe(false);
    expect(security.hasProcess).toBe(false);

    await setup.locator("#server").fill(SERVER);
    const newWindow = app.waitForEvent("window", { timeout: 20_000 });
    await setup.locator("#save").click();
    const portal = await newWindow;
    await portal.waitForLoadState("domcontentloaded");
    await expect(portal).toHaveURL(/127\.0\.0\.1:8080/);
    await expect(portal.getByRole("heading", { name: "ورود به نت پلاس" })).toBeVisible({ timeout: 20_000 });
    const remote = await portal.evaluate(() => {
      const desktop = (window as unknown as { netplusDesktop?: Record<string, unknown> }).netplusDesktop;
      return {
        hasApi: typeof (window as unknown as { netplus?: unknown }).netplus !== "undefined",
        hasDesktopApi: typeof desktop,
        desktopKeys: desktop ? Object.keys(desktop).sort() : [],
        hasRequire: typeof (window as unknown as { require?: unknown }).require !== "undefined",
        hasProcess: typeof (window as unknown as { process?: unknown }).process !== "undefined",
      };
    });
    // Remote portal content must never receive the local setup/preload bridge.
    expect(remote.hasApi).toBe(false);
    expect(remote.hasDesktopApi).toBe("object");
    expect(remote.desktopKeys).toEqual(["getPrinters", "print"]);
    expect(remote.hasRequire).toBe(false);
    expect(remote.hasProcess).toBe(false);

    // A same-origin window.open child is allowed, sandboxed and only gets the print bridge.
    const childWindow = app.waitForEvent("window", { timeout: 20_000 });
    await portal.evaluate(() => {
      window.open("/login", "_blank");
    });
    const child = await childWindow;
    await child.waitForLoadState("domcontentloaded").catch(() => undefined);
    const childSecurity = await child.evaluate(() => {
      const desktop = (window as unknown as { netplusDesktop?: Record<string, unknown> }).netplusDesktop;
      return {
        hasApi: typeof (window as unknown as { netplus?: unknown }).netplus !== "undefined",
        hasDesktopApi: typeof desktop,
        desktopKeys: desktop ? Object.keys(desktop).sort() : [],
        hasRequire: typeof (window as unknown as { require?: unknown }).require !== "undefined",
        hasProcess: typeof (window as unknown as { process?: unknown }).process !== "undefined",
      };
    });
    expect(childSecurity.hasApi).toBe(false);
    expect(childSecurity.hasDesktopApi).toBe("object");
    expect(childSecurity.desktopKeys).toEqual(["getPrinters", "print"]);
    expect(childSecurity.hasRequire).toBe(false);
    expect(childSecurity.hasProcess).toBe(false);
  } finally {
    await app.close().catch(() => undefined);
    await rm(userData, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("admin entry and netplus:// deep links resolve only to allowlisted server routes", async () => {
  const userData = await mkdtemp(join(tmpdir(), "netplus-electron-"));
  const executablePath = process.env.E2E_ELECTRON_EXE;
  const app = await electron.launch({
    ...(executablePath ? { executablePath } : {}),
    args: executablePath ? [`--user-data-dir=${userData}`] : [".", `--user-data-dir=${userData}`],
    cwd: resolve("apps/electron-client"),
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: "true" },
    timeout: 30_000,
  });
  const emitSecondInstance = (argv: string[]) =>
    app.evaluate(({ app: electronApp }, args) => {
      electronApp.emit("second-instance", undefined as never, args, process.cwd(), {});
    }, argv);
  try {
    const setup = await app.firstWindow({ timeout: 30_000 });
    await setup.locator("#server").fill(SERVER);
    const newWindow = app.waitForEvent("window", { timeout: 20_000 });
    await setup.locator("#save").click();
    const portal = await newWindow;
    await portal.waitForLoadState("domcontentloaded");
    await installNavigationRecorder(app);

    // The admin menu entry must select /admin, not the normal portal route.
    await clearNavigationRecorder(app);
    const adminWindow = app.waitForEvent("window", { timeout: 20_000 });
    await app.evaluate(({ Menu }) => {
      Menu.getApplicationMenu()?.getMenuItemById("open-admin")?.click();
    });
    await adminWindow;
    await expect.poll(() => readNavigationRecorder(app), { timeout: 20_000 }).toContain(`${SERVER}/admin`);

    // An attacker-controlled deep link is ignored; the configured server route wins.
    await clearNavigationRecorder(app);
    const rejected = app.waitForEvent("window", { timeout: 20_000 });
    await emitSecondInstance(["netplus-client", "netplus://evil.example/steal"]);
    await rejected;
    await expect.poll(() => readNavigationRecorder(app), { timeout: 20_000 }).toContain(`${SERVER}/`);
    expect((await readNavigationRecorder(app)).some((url) => url.includes("evil.example"))).toBe(false);

    // Allowlisted deep links map to the configured server, never to the raw link.
    await clearNavigationRecorder(app);
    const adminDeepLink = app.waitForEvent("window", { timeout: 20_000 });
    await emitSecondInstance(["netplus-client", "netplus://admin"]);
    await adminDeepLink;
    await expect.poll(() => readNavigationRecorder(app), { timeout: 20_000 }).toContain(`${SERVER}/admin`);

    const sessionId = "11111111-1111-4111-8111-111111111111";
    await clearNavigationRecorder(app);
    const sessionDeepLink = app.waitForEvent("window", { timeout: 20_000 });
    await emitSecondInstance(["netplus-client", `netplus://session/${sessionId}`]);
    await sessionDeepLink;
    await expect.poll(() => readNavigationRecorder(app), { timeout: 20_000 }).toContain(`${SERVER}/session/${sessionId}`);
  } finally {
    await app.close().catch(() => undefined);
    await rm(userData, { recursive: true, force: true }).catch(() => undefined);
  }
});

test("cold start honors an allowlisted deep link without repointing the server", async () => {
  const userData = await mkdtemp(join(tmpdir(), "netplus-electron-cold-"));
  await writeFile(
    join(userData, "client.json"),
    JSON.stringify({ server: SERVER, admin: false, savedAt: new Date().toISOString() }),
    "utf8",
  );
  const executablePath = process.env.E2E_ELECTRON_EXE;
  const app = await electron.launch({
    ...(executablePath ? { executablePath } : {}),
    args: executablePath
      ? [`--user-data-dir=${userData}`, "netplus://admin"]
      : [".", `--user-data-dir=${userData}`, "netplus://admin"],
    cwd: resolve("apps/electron-client"),
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: "true" },
    timeout: 30_000,
  });
  try {
    const window = await app.firstWindow({ timeout: 30_000 });
    await expect.poll(() => window.url(), { timeout: 30_000 }).toContain(`${SERVER}/admin`);
    expect(window.url().startsWith(SERVER)).toBe(true);
  } finally {
    await app.close().catch(() => undefined);
    await rm(userData, { recursive: true, force: true }).catch(() => undefined);
  }
});

