import { test, expect, _electron as electron } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test.skip(process.env.E2E_ELECTRON !== "1", "Set E2E_ELECTRON=1 to launch the Electron client E2E.");
// Electron startup is slower than a browser page and can exceed the global
// timeout when the unit/integration suite is building in parallel.
test.setTimeout(90_000);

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
    const setup = await app.firstWindow({ timeout: 20_000 });
    await expect(setup).toHaveTitle(/Server setup/);
    const security = await setup.evaluate(() => ({
      hasApi: typeof window.netplus === "object",
      hasRequire: typeof window.require !== "undefined",
      hasProcess: typeof window.process !== "undefined",
    }));
    expect(security.hasApi).toBe(true);
    expect(security.hasRequire).toBe(false);
    expect(security.hasProcess).toBe(false);

    await setup.locator("#server").fill(process.env.E2E_BASE_URL ?? "http://127.0.0.1:8080");
    const newWindow = app.waitForEvent("window", { timeout: 20_000 });
    await setup.locator("#save").click();
    const portal = await newWindow;
    await portal.waitForLoadState("domcontentloaded");
    await expect(portal).toHaveURL(/127\.0\.0\.1:8080/);
    await expect(portal.getByRole("heading", { name: "ورود به نت پلاس" })).toBeVisible({ timeout: 20_000 });
    const remote = await portal.evaluate(() => ({
      hasApi: typeof window.netplus !== "undefined",
      hasRequire: typeof window.require !== "undefined",
      hasProcess: typeof window.process !== "undefined",
    }));
    // Remote portal content must never receive the local setup/preload bridge.
    expect(remote.hasApi).toBe(false);
    expect(remote.hasRequire).toBe(false);
    expect(remote.hasProcess).toBe(false);
  } finally {
    await app.close().catch(() => undefined);
    await rm(userData, { recursive: true, force: true }).catch(() => undefined);
  }
});
