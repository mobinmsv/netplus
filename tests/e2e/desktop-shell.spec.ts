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

interface MockInput {
  kind?: string;
  action?: string;
  x?: number;
  y?: number;
}

interface MockSessionResult {
  resizeRequests: { width: number; height: number }[];
  inputs: MockInput[];
}

async function mockSession(
  page: Page,
  options: {
    initial: { width: number; height: number };
    echoResize: boolean;
    echoDelayMs?: number;
    /** Send a second frame with this extra height after the echo, simulating a native titlebar/border settle. */
    settleHeightDelta?: number;
    endedAfterMs?: number;
    captureSource?: "wgc" | "composited-screen";
    cursor?: { visible: boolean; x: number; y: number; shape: "arrow" | "ibeam" | "hand" };
  },
): Promise<MockSessionResult> {
  await page.setViewportSize({ width: 1280, height: 800 });
  const context = page.context();
  await context.addInitScript(() => {
    if (!localStorage.getItem("np.locale")) localStorage.setItem("np.locale", "en");
    localStorage.setItem("np.theme", "lapis");
    localStorage.setItem("np.quality", "high");
    sessionStorage.setItem("np.ws.demo", "test-token");
  });

  await context.route("**/api/v1/auth/me", (route) =>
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
  await context.route("**/api/v1/portal/sessions/demo/reconnect", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ wsToken: "test-token" }) }),
  );
  await context.route("**/api/v1/portal/applications/app1", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ application: { id: "app1", name: "Demo App", category: "E2E", icon: "", kind: "application" } }),
    }),
  );

  const resizeRequests: { width: number; height: number }[] = [];
  const inputs: MockInput[] = [];
  await context.routeWebSocket(/\/ws\/session\/demo$/, (socket) => {
    socket.onMessage((message) => {
      if (typeof message !== "string") return;
      try {
        const parsed = JSON.parse(message) as {
          type?: string;
          ts?: number;
          width?: number;
          height?: number;
          event?: MockInput;
        };
        if (parsed.type === "input" && parsed.event) inputs.push(parsed.event);
        if (parsed.type === "resize" && parsed.width && parsed.height) {
          resizeRequests.push({ width: parsed.width, height: parsed.height });
          if (options.echoResize) {
            setTimeout(() => socket.send(frameBuffer(parsed.width!, parsed.height!)), options.echoDelayMs ?? 40);
            if (options.settleHeightDelta) {
              setTimeout(
                () => socket.send(frameBuffer(parsed.width!, parsed.height! + options.settleHeightDelta!)),
                (options.echoDelayMs ?? 40) + 1_200,
              );
            }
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
    if (options.cursor) {
      setTimeout(() => socket.send(JSON.stringify({ type: "cursor", ...options.cursor })), 180);
    }
    if (options.captureSource) {
      setTimeout(
        () =>
          socket.send(
            JSON.stringify({
              type: "metrics",
              fps: 12,
              latencyMs: 1,
              bandwidthBps: 1024,
              width: options.initial.width,
              height: options.initial.height,
              captureSource: options.captureSource,
            }),
          ),
        250,
      );
    }
    if (options.endedAfterMs) {
      setTimeout(() => socket.send(JSON.stringify({ type: "status", status: "ended" })), options.endedAfterMs);
    }
  });

  return { resizeRequests, inputs };
}

async function waitForCanvasFrame(page: Page, expected: { width: number; height: number }): Promise<void> {
  await expect
    .poll(
      async () => {
        const dims = await page.locator("canvas").evaluate((canvas) => ({
          width: (canvas as HTMLCanvasElement).width,
          height: (canvas as HTMLCanvasElement).height,
        }));
        return dims.width === expected.width && dims.height === expected.height;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
}

/**
 * Moves the browser pointer to a normalized point of the visible canvas and
 * returns the outgoing remote input. Edge probes use a 1px inset so they stay
 * inside the remote pixel area but still exercise the outermost remote pixel.
 */
async function probeCanvasPoint(
  page: Page,
  inputs: MockInput[],
  fx: number,
  fy: number,
): Promise<{ target: string; input: MockInput | undefined }> {
  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible();
  // The reduced-motion test stylesheet gives every element a 0.01ms
  // transition-duration; wait for the resulting discrete visibility transition
  // to settle before hit-testing.
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas missing");
  const x = Math.min(box.x + box.width - 1, Math.max(box.x + 1, box.x + box.width * fx));
  const y = Math.min(box.y + box.height - 1, Math.max(box.y + 1, box.y + box.height * fy));
  const target = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.tagName ?? "",
    { x, y },
  );
  const before = inputs.length;
  await page.mouse.move(x, y, { steps: 6 });
  // The final pointer event is delivered on the next animation frame. Wait for
  // the forwarded position to settle on the requested point instead of reading
  // the first intermediate frame.
  await expect
    .poll(
      () => {
        const last = inputs
          .slice(before)
          .filter((input) => input.kind === "mouse" && input.action === "move")
          .at(-1);
        return Boolean(
          last &&
            Math.abs((last.x ?? -1) - fx) <= 0.02 &&
            Math.abs((last.y ?? -1) - fy) <= 0.02,
        );
      },
      { timeout: 3_000 },
    )
    .toBe(true);
  const input = inputs.slice(before).filter((item) => item.kind === "mouse" && item.action === "move").at(-1);
  return { target, input };
}

test("application session renders an accessible RemoteApp desktop with working window controls", async ({ page }) => {
  test.setTimeout(90_000);
  const { resizeRequests } = await mockSession(page, { initial: { width: 800, height: 600 }, echoResize: true });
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
  // First use starts in a normal window; maximize/restore must round-trip.
  await expect(window).toHaveAttribute("data-window-state", "normal");
  await page.getByRole("button", { name: "Maximize window" }).click();
  await expect(window).toHaveAttribute("data-window-state", "maximized");
  await expect(page.getByRole("button", { name: "Restore window size" })).toBeVisible();
  await page.getByRole("button", { name: "Restore window size" }).click();
  await expect(window).toHaveAttribute("data-window-state", "normal");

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
    const key = Object.keys(localStorage).find(
      (entry) => entry.startsWith("np.remoteapp.window.") && entry.endsWith(".app1"),
    );
    const raw = key ? localStorage.getItem(key) : null;
    return { key, value: raw ? (JSON.parse(raw) as { mode?: string; rect?: { width: number; height: number } }) : null };
  });
  expect(stored.key, "window placement is stored under an app-scoped key").toBeTruthy();
  expect(stored.value?.mode).toBe("normal");
  expect(stored.value?.rect?.width).toBeGreaterThan(300);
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
  await page.evaluate(() => {
    for (const entry of Object.keys(localStorage)) {
      if (entry.startsWith("np.remoteapp.window.") && entry.endsWith(".app1")) localStorage.removeItem(entry);
    }
  });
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
  expect(Math.abs((windowBox?.width ?? 0) - 640 - 18)).toBeLessThanOrEqual(2);
  // 36 px titlebar + 1 px borders + 8 px clear frame on all four sides.
  expect(Math.abs((windowBox?.height ?? 0) - 480 - 54)).toBeLessThanOrEqual(2);
  expect(windowBox?.height ?? 0).toBeLessThan(752);
  await page.screenshot({ path: "test-results/remoteapp-fixed-size.png", fullPage: false });
});

async function waitForLastResize(page: Page, resizeRequests: { width: number; height: number }[]): Promise<void> {
  await expect
    .poll(
      async () => {
        const last = resizeRequests.at(-1);
        if (!last) return false;
        const dims = await page.locator("canvas").evaluate((canvas) => ({
          width: (canvas as HTMLCanvasElement).width,
          height: (canvas as HTMLCanvasElement).height,
        }));
        return dims.width === last.width && dims.height === last.height;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
}

test("native window controls keep the shell layout controls available", async ({ page }) => {
  await mockSession(page, {
    initial: { width: 800, height: 600 },
    echoResize: true,
    captureSource: "wgc",
  });
  await page.goto("/session/demo?title=Native%20Controls&kind=application&app=app1");
  const window = page.getByTestId("remoteapp-window");
  await expect(window).toBeVisible();

  // The native frame already offers minimize/close; duplicating those is
  // confusing. The shell's layout controls must stay, because they resize the
  // remote window to the browser stage instead of maximizing to the host
  // screen (which can be larger than the browser).
  await expect(page.getByRole("button", { name: "Window layout", exact: true })).toBeVisible();
  if (await page.getByRole("button", { name: "Restore window size", exact: true }).count()) {
    await page.getByRole("button", { name: "Restore window size", exact: true }).click();
  }
  await expect(page.getByRole("button", { name: "Maximize window", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Maximize window", exact: true }).click();
  await expect(page.getByRole("button", { name: "Restore window size", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Minimize window", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Close application and end session", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Restore window size", exact: true }).click();
  await expect(window).toHaveAttribute("data-window-state", "normal");
  await expect(page.getByRole("button", { name: "Maximize window", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Maximize window", exact: true }).click();
  await expect(window).toHaveAttribute("data-window-state", "maximized");
});

test("a frame that settles at a different aspect ratio is fitted instead of letterboxed", async ({ page }) => {
  const { resizeRequests } = await mockSession(page, {
    initial: { width: 800, height: 600 },
    echoResize: true,
    settleHeightDelta: 40,
  });
  await page.addInitScript(() => {
    localStorage.setItem(
      "np.remoteapp.window.v3.app1",
      JSON.stringify({
        mode: "normal",
        rect: { x: 20, y: 20, width: 420, height: 360 },
        normalRect: { x: 20, y: 20, width: 420, height: 360 },
      }),
    );
  });
  await page.goto("/session/demo?title=Aspect%20Settle&kind=application&app=app1");
  const window = page.getByTestId("remoteapp-window");
  await expect(window).toBeVisible();
  await expect(page.getByText("Fixed size")).toBeVisible({ timeout: 15_000 });

  const contentBox = await page.getByTestId("remoteapp-content").boundingBox();
  const canvasBox = await page.locator("canvas").boundingBox();
  expect(Math.abs((contentBox?.width ?? 0) - (canvasBox?.width ?? 0))).toBeLessThanOrEqual(1.5);
  expect(Math.abs((contentBox?.height ?? 0) - (canvasBox?.height ?? 0))).toBeLessThanOrEqual(1.5);

  const pixels = await page.locator("canvas").evaluate((canvas) => ({
    width: (canvas as HTMLCanvasElement).width,
    height: (canvas as HTMLCanvasElement).height,
  }));
  const contentAspect = (contentBox?.width ?? 1) / (contentBox?.height ?? 1);
  expect(Math.abs(contentAspect - pixels.width / pixels.height)).toBeLessThan(0.01);
});

test("pointer mapping reaches every remote edge in maximized, normal, snapped and resized modes", async ({ page }) => {
  test.setTimeout(90_000);
  const { resizeRequests, inputs } = await mockSession(page, {
    initial: { width: 800, height: 600 },
    echoResize: true,
    cursor: { visible: true, x: 0.5, y: 0.5, shape: "arrow" },
  });
  await page.goto("/session/demo?title=Edge%20Probe&kind=application&app=app1");
  const window = page.getByTestId("remoteapp-window");
  await expect(window).toBeVisible();
  await waitForLastResize(page, resizeRequests);

  const points = [
    [0.002, 0.002],
    [0.998, 0.002],
    [0.002, 0.998],
    [0.998, 0.998],
    [0.5, 0.002],
    [0.5, 0.998],
    [0.002, 0.5],
    [0.998, 0.5],
  ] as const;

  const assertAllEdges = async (label: string) => {
    for (const [fx, fy] of points) {
      const { target, input } = await probeCanvasPoint(page, inputs, fx, fy);
      expect(target, `${label} pointer target at ${fx}/${fy}`).toBe("CANVAS");
      expect(input?.x ?? -1, `${label} x at ${fx}/${fy}`).toBeCloseTo(fx, 1);
      expect(input?.y ?? -1, `${label} y at ${fx}/${fy}`).toBeCloseTo(fy, 1);
    }
  };

  if (await page.getByRole("button", { name: "Restore window size" }).count()) {
    await page.getByRole("button", { name: "Restore window size" }).click();
  }
  await page.getByRole("button", { name: "Maximize window" }).click();
  await expect(window).toHaveAttribute("data-window-state", "maximized");
  await assertAllEdges("maximized");

  await page.getByRole("button", { name: "Restore window size" }).click();
  await expect(window).toHaveAttribute("data-window-state", "normal");
  await waitForLastResize(page, resizeRequests);
  await assertAllEdges("normal");

  await page.getByRole("button", { name: "Window layout" }).click();
  await page.getByRole("menuitem", { name: "Left half" }).click();
  await expect(window).toHaveAttribute("data-window-state", "snapped-left");
  await waitForLastResize(page, resizeRequests);
  await assertAllEdges("snapped");

  await page.getByRole("button", { name: "Maximize window" }).click();
  await expect(window).toHaveAttribute("data-window-state", "maximized");
  await waitForLastResize(page, resizeRequests);

  // Browser/window resize must re-fit the maximized content and keep the same
  // exact pointer mapping, not leave a stale frame or dead strip.
  await page.setViewportSize({ width: 1100, height: 700 });
  await waitForLastResize(page, resizeRequests);
  await assertAllEdges("resized");
});

test("a burst of pointer moves forwards the final position instead of a stale one", async ({ page }) => {
  const { inputs, resizeRequests } = await mockSession(page, {
    initial: { width: 800, height: 600 },
    echoResize: true,
  });
  await page.goto("/session/demo?title=Pointer%20Burst&kind=application&app=app1");
  await expect(page.getByTestId("remoteapp-window")).toBeVisible();
  await waitForLastResize(page, resizeRequests);
  await expect(page.locator("canvas")).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  const before = inputs.length;
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("canvas.remote-canvas");
    if (!canvas) throw new Error("canvas missing");
    const box = canvas.getBoundingClientRect();
    const fire = (fx: number, fy: number) => {
      canvas.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: box.left + box.width * fx,
          clientY: box.top + box.height * fy,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
        }),
      );
    };
    // Both events arrive in the same task, as a real high-polling mouse or a
    // coalesced pointer stream would. The later position must win.
    fire(0.2, 0.2);
    fire(0.9, 0.8);
  });

  await expect
    .poll(() => inputs.slice(before).filter((input) => input.kind === "mouse" && input.action === "move").length, {
      timeout: 2_000,
    })
    .toBeGreaterThan(0);
  await page.waitForTimeout(80);
  const moves = inputs.slice(before).filter((input) => input.kind === "mouse" && input.action === "move");
  expect(moves.at(-1)?.x ?? -1).toBeCloseTo(0.9, 1);
  expect(moves.at(-1)?.y ?? -1).toBeCloseTo(0.8, 1);
});

test("connected canvas hides the local pointer and renders one white Windows-style arrow", async ({ page }) => {
  const { inputs, resizeRequests } = await mockSession(page, {
    initial: { width: 800, height: 600 },
    echoResize: true,
    cursor: { visible: true, x: 0.75, y: 0.6, shape: "arrow" },
    endedAfterMs: 10_000,
  });
  await page.goto("/session/demo?title=Cursor&kind=application&app=app1");
  await expect(page.getByTestId("remoteapp-window")).toBeVisible();
  await waitForLastResize(page, resizeRequests);

  const canvas = page.locator("canvas");
  const cursor = page.getByTestId("remote-cursor");
  await expect(cursor).toBeVisible();
  await expect(cursor).toHaveCount(1);
  expect(await canvas.evaluate((element) => getComputedStyle(element).cursor)).toBe("none");

  // Standard Windows pointer: white fill, dark outline (not the old black arrow).
  const arrow = cursor.locator("path").first();
  expect((await arrow.getAttribute("fill"))?.toLowerCase()).toBe("#ffffff");
  expect((await arrow.getAttribute("stroke"))?.toLowerCase()).toBe("#0b0f18");

  // The overlay uses normalized remote coordinates over the drawn canvas.
  const canvasBox = await canvas.boundingBox();
  const cursorBox = await cursor.boundingBox();
  expect(Math.abs((cursorBox?.x ?? 0) - ((canvasBox?.x ?? 0) + (canvasBox?.width ?? 0) * 0.75))).toBeLessThan(10);
  expect(Math.abs((cursorBox?.y ?? 0) - ((canvasBox?.y ?? 0) + (canvasBox?.height ?? 0) * 0.6))).toBeLessThan(10);

  // A pointer move over the canvas never sends the local pointer shape; the
  // remote overlay is the only cursor the user sees.
  const probe = await probeCanvasPoint(page, inputs, 0.4, 0.4);
  expect(probe.target).toBe("CANVAS");

  // When the host ends the session, the remote cursor disappears and the
  // normal local cursor returns for the error overlay.
  await expect(cursor).toHaveCount(0, { timeout: 12_000 });
  expect(await canvas.evaluate((element) => getComputedStyle(element).cursor)).toBe("default");
});

test("ending a popup session closes the window without waiting for the DELETE", async ({ page }) => {
  test.setTimeout(60_000);
  await mockSession(page, { initial: { width: 800, height: 600 }, echoResize: true });
  await page.goto("/session/demo?title=Popup%20End&kind=application&app=app1");
  await expect(page.locator("canvas")).toBeVisible();

  const popupPromise = page.waitForEvent("popup");
  await page.evaluate(() => window.open(window.location.href, "_blank"));
  const popup = await popupPromise;
  await popup.setViewportSize({ width: 1280, height: 800 });
  const endButton = popup.getByRole("button", { name: "End session", exact: true });
  await expect(endButton).toBeVisible({ timeout: 15_000 });
  expect(await popup.evaluate(() => Boolean(window.opener))).toBe(true);

  const started = Date.now();
  const closed = popup.waitForEvent("close", { timeout: 5_000 });
  // The click closes the page synchronously; Playwright may reject the
  // evaluate after the target disappears, which is the expected outcome.
  await popup
    .evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>("button[aria-label='End session']");
      if (!button) throw new Error("end button missing");
      button.click();
    })
    .catch(() => undefined);
  await closed;
  expect(Date.now() - started).toBeLessThan(5_000);
});

test("end session exits the session view immediately even when the DELETE request hangs", async ({ page }) => {
  await mockSession(page, { initial: { width: 800, height: 600 }, echoResize: true });
  await page.goto("/session/demo?title=Immediate%20End&kind=application&app=app1");
  await expect(page.locator("canvas")).toBeVisible();

  let releaseDelete: (() => void) | null = null;
  const deleteGate = new Promise<void>((resolve) => {
    releaseDelete = resolve;
  });
  await page.route("**/api/v1/portal/sessions/demo", async (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    await deleteGate;
    return route.abort().catch(() => undefined);
  });

  const started = Date.now();
  await page.getByRole("button", { name: "End session", exact: true }).click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 3_000 })
    .toBe("/");
  expect(Date.now() - started).toBeLessThan(3_000);
  releaseDelete?.();
});
