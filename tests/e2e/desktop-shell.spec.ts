import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * Browser-only smoke tests for the RemoteApp desktop shell.
 *
 * The control plane, auth and host agent are mocked at the network/WebSocket
 * boundary: no PostgreSQL, no Windows host and no installed product are used.
 * The binary frames are a real 1×1 JPEG; the canvas adopts the declared frame
 * dimensions, which is what the shell's sizing logic consumes. This proves UI
 * behaviour, not remote input or capture.
 */

test.use({ reducedMotion: "reduce" });

const FRAME_JPEG = readFileSync(new URL("./fixtures/remoteapp-frame.jpg", import.meta.url));

function frameBuffer(width: number, height: number): Buffer {
  const header = Buffer.from(
    JSON.stringify({
      type: "frame",
      seq: 1,
      width,
      height,
      format: "jpeg",
      capturedAt: Date.now(),
      sessionId: "demo",
    }),
  );
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(header.length, 0);
  return Buffer.concat([prefix, header, FRAME_JPEG]);
}

async function mockSession(
  page: Page,
  options: { initial: { width: number; height: number }; echoResize: boolean },
): Promise<{ width: number; height: number }[]> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!localStorage.getItem("np.locale")) localStorage.setItem("np.locale", "en");
    localStorage.setItem("np.theme", "lapis");
    localStorage.setItem("np.quality", "high");
    sessionStorage.setItem("np.ws.demo", "test-token");
  });

  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: "00000000-0000-4000-8000-000000000001",
          orgId: "00000000-0000-4000-8000-000000000002",
          email: "e2e@example.test",
          username: "e2e",
          displayName: "E2E User",
          status: "active",
          mustChangePassword: false,
          totpEnabled: false,
          roleKeys: ["user"],
          permissions: [],
        },
      }),
    }),
  );
  await page.route("**/api/v1/portal/sessions/demo/reconnect", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ wsToken: "test-token" }) }),
  );
  await page.route("**/api/v1/portal/applications/app1", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ application: { id: "app1", name: "Demo App", category: "E2E", icon: "", kind: "application" } }),
    }),
  );

  const resizeRequests: { width: number; height: number }[] = [];
  await page.routeWebSocket(/\/ws\/session\/demo$/, (socket) => {
    socket.onMessage((message) => {
      if (typeof message !== "string") return;
      try {
        const parsed = JSON.parse(message) as { type?: string; ts?: number; width?: number; height?: number };
        if (parsed.type === "resize" && parsed.width && parsed.height) {
          resizeRequests.push({ width: parsed.width, height: parsed.height });
          if (options.echoResize) {
            setTimeout(() => socket.send(frameBuffer(parsed.width!, parsed.height!)), 40);
          }
        }
        if (parsed.type === "ping") socket.send(JSON.stringify({ type: "pong", ts: parsed.ts }));
      } catch {
        /* ignore malformed test messages */
      }
    });
    socket.send(
      JSON.stringify({
        type: "ready",
        sessionId: "demo",
        width: options.initial.width,
        height: options.initial.height,
        transport: "websocket-frames",
      }),
    );
    // The initial frame deliberately differs from the shell request so the
    // "wait for real frame dimensions" path is exercised rather than assumed.
    setTimeout(() => socket.send(frameBuffer(options.initial.width, options.initial.height)), 120);
  });

  return resizeRequests;
}

test("application session renders an accessible RemoteApp desktop with working window controls", async ({ page }) => {
  test.setTimeout(90_000);
  const resizeRequests = await mockSession(page, { initial: { width: 800, height: 600 }, echoResize: true });
  await page.goto("/session/demo?title=Demo%20App&kind=application&app=app1");

  const desktop = page.getByTestId("remoteapp-desktop");
  const window = page.getByTestId("remoteapp-window");
  await expect(desktop).toBeVisible();
  await expect(window).toBeVisible();

  // Real frame decoding: the canvas adopts the actual frame dimensions. The
  // first dozen frames may still be the initial 800×600 capture; once the mock
  // agent echoes the requested resize, canvas and request must agree.
  await expect
    .poll(
      async () => {
        const dims = await page.locator("canvas").evaluate((canvas) => ({
          width: (canvas as HTMLCanvasElement).width,
          height: (canvas as HTMLCanvasElement).height,
        }));
        const last = resizeRequests.at(-1);
        return Boolean(last && dims.width === last.width && dims.height === last.height);
      },
      { timeout: 10_000 },
    )
    .toBe(true);

  // The shell asked the agent for the client-area size instead of guessing.
  await expect.poll(() => resizeRequests.length, { timeout: 10_000 }).toBeGreaterThan(0);

  const stage = page.getByTestId("remoteapp-stage");
  const stageBox = await stage.boundingBox();
  expect(stageBox?.width).toBe(1280);
  expect(stageBox?.height).toBe(752);

  const titlebar = page.getByTestId("remoteapp-titlebar");
  // New sessions start edge-to-edge; double-click restores the normal rectangle.
  await expect(window).toHaveAttribute("data-window-state", "maximized");
  await titlebar.dblclick({ position: { x: 180, y: 18 } });
  await expect(window).toHaveAttribute("data-window-state", "normal");
  await page.getByRole("button", { name: "Maximize window" }).click();
  await expect(window).toHaveAttribute("data-window-state", "maximized");
  await expect(page.getByRole("button", { name: "Restore window size" })).toBeVisible();

  await page.getByRole("button", { name: "Restore window size" }).click();
  await expect(window).toHaveAttribute("data-window-state", "normal");

  // Snap through the accessible layout menu (not only by dragging to an edge).
  await page.getByRole("button", { name: "Window layout" }).click();
  await page.getByRole("menuitem", { name: "Left half" }).click();
  await expect(window).toHaveAttribute("data-window-state", "snapped-left");
  const snappedBox = await window.boundingBox();
  expect(snappedBox?.x).toBe(0);
  expect(Math.abs((snappedBox?.width ?? 0) - 640)).toBeLessThanOrEqual(1);

  // Maximize and restore, then drag the titlebar with the pointer.
  await page.getByRole("button", { name: "Maximize window" }).click();
  await page.getByRole("button", { name: "Restore window size" }).click();
  const beforeDrag = await window.boundingBox();
  const barBox = await titlebar.boundingBox();
  if (!barBox || !beforeDrag) throw new Error("window geometry missing");
  await page.mouse.move(barBox.x + 160, barBox.y + 18);
  await page.mouse.down();
  await page.mouse.move(barBox.x + 240, barBox.y + 58, { steps: 8 });
  await page.mouse.up();
  const afterDrag = await window.boundingBox();
  expect(Math.abs((afterDrag?.x ?? 0) - (beforeDrag.x + 80))).toBeLessThanOrEqual(3);
  expect(Math.abs((afterDrag?.y ?? 0) - (beforeDrag.y + 40))).toBeLessThanOrEqual(3);

  // Resize from the bottom-right handle (the 8 handles include this corner).
  const handle = page.getByRole("separator", { name: "Resize from the bottom-right edge" });
  const handleBox = await handle.boundingBox();
  if (!handleBox) throw new Error("resize handle missing");
  const beforeResize = await window.boundingBox();
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 100, handleBox.y + handleBox.height / 2 + 60, { steps: 8 });
  await page.mouse.up();
  const afterResize = await window.boundingBox();
  expect((afterResize?.width ?? 0) - (beforeResize?.width ?? 0)).toBeGreaterThan(70);
  expect((afterResize?.height ?? 0) - (beforeResize?.height ?? 0)).toBeGreaterThan(40);

  // Keyboard resize is a real alternative to pointer dragging.
  await handle.focus();
  const beforeKeyboardResize = await window.boundingBox();
  await page.keyboard.press("ArrowLeft");
  const afterKeyboardResize = await window.boundingBox();
  expect((beforeKeyboardResize?.width ?? 0) - (afterKeyboardResize?.width ?? 0)).toBe(16);

  // Minimize/restore via the taskbar item and its active/inactive state.
  await page.getByRole("button", { name: "Minimize window" }).click();
  await expect(window).toHaveAttribute("aria-hidden", "true");
  const taskbarApp = page.getByTestId("remoteapp-taskbar-app");
  await expect(taskbarApp).toHaveAttribute("data-state", "minimized");
  await taskbarApp.click();
  await expect(window).toHaveAttribute("aria-hidden", "false");
  await expect(taskbarApp).toHaveAttribute("data-state", "active");

  // Clicking the active taskbar item behaves like Windows: it minimizes, and
  // clicking again restores.
  await taskbarApp.click();
  await expect(window).toHaveAttribute("aria-hidden", "true");
  await taskbarApp.click();
  await expect(window).toHaveAttribute("aria-hidden", "false");

  // Start menu is a real, labelled launcher surface; it is not a fake Explorer.
  await page.getByTestId("remoteapp-start").click();
  await expect(page.getByTestId("remoteapp-start-panel")).toBeVisible();
  await expect(page.getByRole("button", { name: "Application portal" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Image quality" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("remoteapp-start-panel")).toBeHidden();

  // Placement is remembered per published application.
  await page.waitForTimeout(350);
  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem("np.remoteapp.window.v2.app1");
    return raw ? (JSON.parse(raw) as { mode?: string; rect?: { width: number; height: number } }) : null;
  });
  expect(stored?.mode).toBe("normal");
  expect(stored?.rect?.width).toBeGreaterThan(300);
  const storedBox = await window.boundingBox();

  await page.reload();
  await expect(window).toBeVisible();
  await expect(page.getByTestId("remoteapp-titlebar")).toContainText("Demo App");
  await expect.poll(() => page.locator("canvas").evaluate((canvas) => (canvas as HTMLCanvasElement).width)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  const restoredBox = await window.boundingBox();
  expect(Math.abs((restoredBox?.width ?? 0) - (storedBox?.width ?? 1))).toBeLessThanOrEqual(2);
  expect(Math.abs((restoredBox?.height ?? 0) - (storedBox?.height ?? 1))).toBeLessThanOrEqual(2);
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("ltr");

  // Reset to the first-use placement for clean evidence screenshots.
  await page.evaluate(() => localStorage.removeItem("np.remoteapp.window.v2.app1"));
  await page.reload();
  await expect(page.getByTestId("remoteapp-window")).toBeVisible();
  await expect(page.getByTestId("remoteapp-titlebar")).toContainText("Demo App");
  await expect.poll(() => page.locator("canvas").evaluate((canvas) => (canvas as HTMLCanvasElement).width)).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/remoteapp-desktop-shell-en.png", fullPage: false });

  // Persian-first RTL: the shell chrome mirrors logically, remote pixels do not.
  await page.evaluate(() => localStorage.setItem("np.locale", "fa"));
  await page.reload();
  await expect(page.getByTestId("remoteapp-window")).toBeVisible();
  await expect(page.getByTestId("remoteapp-titlebar")).toContainText("Demo App");
  await expect.poll(() => page.locator("canvas").evaluate((canvas) => (canvas as HTMLCanvasElement).width)).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  await expect(page.getByTestId("remoteapp-start")).toBeVisible();
  await page.screenshot({ path: "test-results/remoteapp-desktop-shell-fa.png", fullPage: false });

  // WCAG 2.2 A/AA scan of the new chrome. Gradients are excluded from colour
  // contrast measurement exactly like the existing accessibility suite.
  await page.addStyleTag({ content: "*,*::before,*::after{background-image:none!important;transition:none!important}" });
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const blocking = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
  expect(
    blocking.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`),
  ).toEqual([]);
});

test("fixed-size application fits the shell to the real frame instead of leaving black dead space", async ({ page }) => {
  await mockSession(page, { initial: { width: 640, height: 480 }, echoResize: false });
  await page.goto("/session/demo?title=Fixed%20Dialog&kind=application&app=app1");

  const window = page.getByTestId("remoteapp-window");
  await expect(window).toBeVisible();
  await expect(page.getByText("Fixed size")).toBeVisible({ timeout: 12_000 });

  const contentBox = await page.getByTestId("remoteapp-content").boundingBox();
  expect(Math.abs((contentBox?.width ?? 0) - 640)).toBeLessThanOrEqual(2);
  expect(Math.abs((contentBox?.height ?? 0) - 480)).toBeLessThanOrEqual(2);

  const canvasBox = await page.locator("canvas").boundingBox();
  expect(Math.abs((canvasBox?.width ?? 0) - 640)).toBeLessThanOrEqual(2);
  expect(Math.abs((canvasBox?.height ?? 0) - 480)).toBeLessThanOrEqual(2);

  const windowBox = await window.boundingBox();
  expect(Math.abs((windowBox?.width ?? 0) - 642)).toBeLessThanOrEqual(2);
  expect(Math.abs((windowBox?.height ?? 0) - 518)).toBeLessThanOrEqual(2);
  expect(windowBox?.height ?? 0).toBeLessThan(752);
  await page.screenshot({ path: "test-results/remoteapp-fixed-size.png", fullPage: false });
});
