import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

test.skip(true, "Retired legacy agent/WGC session or multi-user/handoff product flow; RDP-first portal flows are covered by rdp-ironrdp-page.spec.ts and portal-multi-session.spec.ts.");
import { observeDesktop, waitForDesktop, type ObservedWindow } from "./helpers/win-observer.js";

/**
 * Focused real-host check for published-application window state.
 *
 * The full desktop-interaction suite also covers this, but it is long and can
 * be contended by concurrent host use. This spec proves the windowState
 * contract (real Windows state -> client mirror -> reconnect restoration) in
 * one short session against the real agent.
 */

const RUN =
  process.platform === "win32" &&
  process.env.NETPLUS_E2E_REAL === "1" &&
  Boolean(process.env.E2E_ADMIN_PASSWORD);
const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:8080";
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
const EVIDENCE = process.env.E2E_EVIDENCE_DIR ?? ".data/e2e-desktop-interaction";
const describeReal = RUN ? test.describe : test.describe.skip;

const isCharmap = (window: ObservedWindow): boolean => window.processName === "charmap" && window.width > 100;

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.fill("#identifier", "admin@netplus.local");
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await expect(page).not.toHaveURL(/\/login/, { timeout: 25_000 });
}

async function waitForRemote(page: Page): Promise<void> {
  const canvas = page.getByTestId("remote-canvas");
  await expect(canvas).toHaveClass(/remote-canvas--connected/, { timeout: 30_000 });
  await expect
    .poll(async () => canvas.evaluate((element) => (element as HTMLCanvasElement).width), { timeout: 30_000 })
    .toBeGreaterThan(0);
}


describeReal("published app window state (real host)", () => {
  test.describe.configure({ timeout: 180_000 });

  test("maximize, restore, minimize and reconnect mirror real Windows state", async ({ page }) => {
    mkdirSync(EVIDENCE, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    await login(page);
    await page.goto("/");
    const tile = page.locator(".app-tile").filter({ hasText: "App_A" });
    await expect(tile.first()).toBeVisible({ timeout: 25_000 });
    await tile.first().getByTestId("launch-application").click();
    await expect(page).toHaveURL(/\/session\/[0-9a-f-]{36}/, { timeout: 30_000 });
    await waitForRemote(page);
    const sessionId = page.url().match(/\/session\/([0-9a-f-]{36})/)![1]!;
    await page.waitForTimeout(700);
    try {

    const charmap = observeDesktop().windows.find(isCharmap);
    expect(charmap, "Character Map window must be visible").toBeTruthy();
    const windowElement = page.getByTestId("remoteapp-window");
    const nativeMaximize = page.getByTestId("window-maximize-native");
    const nativeMinimize = page.getByTestId("window-minimize-native");

    // Character Map is a dialog without WS_MAXIMIZEBOX, so a titlebar
    // double-click cannot maximize it. The client's accessible native controls
    // call the real Win32 action and mirror the state Windows reports.
    await nativeMaximize.focus();
    await page.keyboard.press("Enter");
    await waitForDesktop((observation) => {
      const window = observation.windows.find((entry) => entry.hwnd === charmap!.hwnd);
      return Boolean(window?.maximized);
    });
    await expect(windowElement).toHaveAttribute("data-window-state", "maximized", { timeout: 8_000 });
    await page.screenshot({ path: join(EVIDENCE, "app-state-maximized.png") });

    await nativeMaximize.focus();
    await page.keyboard.press("Enter");
    await waitForDesktop((observation) => {
      const window = observation.windows.find((entry) => entry.hwnd === charmap!.hwnd);
      return Boolean(window && !window.maximized);
    });
    await expect(windowElement).toHaveAttribute("data-window-state", "normal", { timeout: 8_000 });

    await nativeMinimize.focus();
    await page.keyboard.press("Enter");
    await waitForDesktop((observation) => {
      const window = observation.windows.find((entry) => entry.hwnd === charmap!.hwnd);
      return Boolean(window?.minimized);
    });
    await expect(page.getByTestId("remote-canvas")).not.toHaveClass(/remote-canvas--connected/);
    await page.getByTestId("remoteapp-taskbar-app").click();
    await waitForDesktop((observation) => {
      const window = observation.windows.find((entry) => entry.hwnd === charmap!.hwnd);
      return Boolean(window && !window.minimized);
    });

    await nativeMaximize.focus();
    await page.keyboard.press("Enter");
    await waitForDesktop((observation) => {
      const window = observation.windows.find((entry) => entry.hwnd === charmap!.hwnd);
      return Boolean(window?.maximized);
    });
    await page.reload();
    await waitForRemote(page);
    await expect(page.getByTestId("remoteapp-window")).toHaveAttribute("data-window-state", "maximized", {
      timeout: 8_000,
    });
    await page.screenshot({ path: join(EVIDENCE, "app-state-reconnect.png") });

      writeFileSync(
        join(EVIDENCE, "app-state.json"),
        JSON.stringify({ sessionId, hwnd: charmap!.hwnd, maximize: true, restore: true, minimize: true, reconnect: true }, null, 2),
      );
    } finally {
      // Always release the instance slot, even when an assertion fails mid-test.
      const csrf = await page.evaluate(() => document.cookie.match(/(?:^|; )np_csrf=([^;]+)/)?.[1] ?? "").catch(() => "");
      if (sessionId && csrf) {
        await page.request
          .delete(`/api/v1/portal/sessions/${sessionId}`, { headers: { "x-csrf-token": csrf } })
          .catch(() => undefined);
      }
    }
  });
});
