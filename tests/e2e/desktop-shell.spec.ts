import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

test.skip(true, "Retired legacy agent/WGC session or multi-user/handoff product flow; RDP-first portal flows are covered by rdp-ironrdp-page.spec.ts and portal-multi-session.spec.ts.");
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

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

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
  code?: string;
  key?: string;
  text?: string;
  button?: number;
  modifiers?: { ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean };
  x?: number;
  y?: number;
}

interface MockSessionResult {
  resizeRequests: { width: number; height: number }[];
  inputs: MockInput[];
  windowActions: string[];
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
    endedReason?: string;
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
  await context.route("**/api/v1/portal/applications", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        applications: [{ id: "app1", name: "Demo App", category: "E2E", icon: "", kind: "application" }],
        categories: [],
      }),
    }),
  );
  await context.route("**/api/v1/portal/sessions/demo/display", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        monitorId: 0,
        monitors: [
          { id: 0, name: "Primary", x: 0, y: 0, width: 1600, height: 900, primary: true, scaleFactor: 1 },
        ],
      }),
    }),
  );
  await context.route("**/api/v1/portal/sessions", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: [] }) }),
  );

  const resizeRequests: { width: number; height: number }[] = [];
  const inputs: MockInput[] = [];
  const windowActions: string[] = [];
  await context.routeWebSocket(/\/ws\/session\/demo$/, (socket) => {
    socket.onMessage((message) => {
      if (typeof message !== "string") return;
      try {
        const parsed = JSON.parse(message) as {
          type?: string;
          ts?: number;
          width?: number;
          height?: number;
          action?: string;
          event?: MockInput;
        };
        if (parsed.type === "input" && parsed.event) inputs.push(parsed.event);
        if (parsed.type === "window" && parsed.action) windowActions.push(parsed.action);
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
      setTimeout(
        () =>
          socket.send(
            JSON.stringify({
              type: "status",
              status: "ended",
              ...(options.endedReason ? { reason: options.endedReason } : {}),
            }),
          ),
        options.endedAfterMs,
      );
    }
  });

  return { resizeRequests, inputs, windowActions };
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

/** Desktop sessions negotiate their own frame size, so any painted frame wins. */
async function waitForAnyCanvas(page: Page): Promise<void> {
  await expect
    .poll(async () => page.locator("canvas").evaluate((canvas) => (canvas as HTMLCanvasElement).width), {
      timeout: 10_000,
    })
    .toBeGreaterThan(0);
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

  // Native application chrome: the captured Windows titlebar is the only
  // visible titlebar. The shell exposes a screen-reader/keyboard-only native
  // control group instead of a duplicate visible titlebar.
  await expect(page.getByTestId("remoteapp-titlebar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Window layout", exact: true })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Window title bar" })).toBeAttached();
  await expect(page.getByRole("button", { name: "Minimize window", exact: true })).toBeAttached();
  await expect(page.getByRole("button", { name: "Close application and end session", exact: true })).toBeAttached();
  await expect(page.getByRole("button", { name: /^(Maximize window|Restore window size)$/ })).toBeAttached();

  // The taskbar stays as the browser-side shell navigation.
  const taskbarApp = page.getByTestId("remoteapp-taskbar-app");
  await expect(taskbarApp).toHaveAttribute("data-state", "active");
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

  // Native window placement is OS-owned; reloading the browser must restore a
  // live frame without bringing back the duplicate browser titlebar.
  await page.reload();
  await expect(window).toBeVisible();
  await expect(page.getByTestId("remoteapp-titlebar")).toHaveCount(0);
  await expect.poll(() => page.locator("canvas").evaluate((canvas) => (canvas as HTMLCanvasElement).width)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: "test-results/remoteapp-desktop-shell-en.png", fullPage: false });

  // Persian-first RTL: the shell chrome mirrors logically, remote pixels do not.
  await page.evaluate(() => localStorage.setItem("np.locale", "fa"));
  await page.reload();
  await expect(page.getByTestId("remoteapp-window")).toBeVisible();
  await expect(page.getByTestId("remoteapp-titlebar")).toHaveCount(0);
  await expect(page.getByTestId("remoteapp-taskbar-app")).toContainText("Demo App");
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

test("fixed-size application keeps its real 640x480 frame in the native stage", async ({ page }) => {
  await mockSession(page, { initial: { width: 640, height: 480 }, echoResize: false });
  await page.goto("/session/demo?title=Fixed%20Dialog&kind=application&app=app1");

  const window = page.getByTestId("remoteapp-window");
  await expect(window).toBeVisible();
  await expect.poll(() => page.locator("canvas").evaluate((canvas) => (canvas as HTMLCanvasElement).width)).toBe(640);

  const pixels = await page.locator("canvas").evaluate((canvas) => ({
    width: (canvas as HTMLCanvasElement).width,
    height: (canvas as HTMLCanvasElement).height,
  }));
  expect(pixels.width).toBe(640);
  expect(pixels.height).toBe(480);
  const canvasBox = await page.locator("canvas").boundingBox();
  expect(canvasBox?.width ?? 0).toBeGreaterThan(0);
  const windowBox = await window.boundingBox();
  expect(windowBox?.width ?? 0).toBeGreaterThanOrEqual(640 - 2);
  expect(windowBox?.height ?? 0).toBeGreaterThanOrEqual(480 - 2);
  await expect(page.getByTestId("remoteapp-titlebar")).toHaveCount(0);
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

test("native chrome hides the duplicate titlebar and keeps keyboard window actions", async ({ page }) => {
  const { windowActions } = await mockSession(page, {
    initial: { width: 800, height: 600 },
    echoResize: true,
    captureSource: "wgc",
  });
  await page.goto("/session/demo?title=Native%20Controls&kind=application&app=app1");
  const window = page.getByTestId("remoteapp-window");
  await expect(window).toBeVisible();
  await expect(page.getByTestId("remoteapp-titlebar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Window layout", exact: true })).toHaveCount(0);

  await expect(page.getByRole("group", { name: "Window title bar" })).toBeAttached();
  const minimize = page.getByRole("button", { name: "Minimize window", exact: true });
  const close = page.getByRole("button", { name: "Close application and end session", exact: true });
  const maximizeOrRestore = page.getByRole("button", { name: /^(Maximize window|Restore window size)$/ });
  await expect(minimize).toBeAttached();
  await expect(close).toBeAttached();
  await expect(maximizeOrRestore).toBeAttached();

  // The screen-reader controls are real: activating one sends the native
  // Windows window action over the authenticated session socket.
  await minimize.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => windowActions.length, { timeout: 5_000 }).toBeGreaterThan(0);
  expect(windowActions.at(-1)).toBe("minimize");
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
  await expect.poll(() => page.locator("canvas").evaluate((canvas) => (canvas as HTMLCanvasElement).width)).toBeGreaterThan(0);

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

test("pointer mapping reaches every remote edge in maximized and browser-resized modes", async ({ page }) => {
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

  await expect(window).toHaveAttribute("data-window-state", "maximized");
  await assertAllEdges("maximized");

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

test("desktop toolbar sends real Win and Alt+Tab key sequences", async ({ page }) => {
  const captured = await mockSession(page, { initial: { width: 1280, height: 720 }, echoResize: true });
  await page.goto("/session/demo?title=Windows&kind=desktop&app=app1");
  await waitForAnyCanvas(page);

  await page.getByTestId("session-win-key").click();
  await page.getByTestId("session-alt-tab").click();

  const keys = captured.inputs.filter((input) => input.kind === "key");
  expect(keys.some((key) => key.code === "MetaLeft" && key.action === "down")).toBe(true);
  expect(keys.some((key) => key.code === "MetaLeft" && key.action === "up")).toBe(true);
  expect(keys.some((key) => key.code === "AltLeft" && key.action === "down")).toBe(true);
  expect(keys.some((key) => key.code === "Tab" && key.action === "down" && key.modifiers?.alt === true)).toBe(true);
  expect(keys.some((key) => key.code === "Tab" && key.action === "up")).toBe(true);
  expect(keys.some((key) => key.code === "AltLeft" && key.action === "up")).toBe(true);
});

test("browser keys outside the remote canvas are never forwarded to Windows", async ({ page }) => {
  const captured = await mockSession(page, { initial: { width: 1280, height: 720 }, echoResize: true });
  await page.goto("/session/demo?title=Leak%20Guard&kind=desktop&app=app1");
  await waitForAnyCanvas(page);

  const keyCount = () => captured.inputs.filter((input) => input.kind === "key").length;
  const before = keyCount();
  // Typing while a browser control owns focus must not reach the host.
  await page.getByTestId("session-win-key").focus();
  await page.keyboard.type("leak?");
  expect(keyCount()).toBe(before);

  // The remote canvas forwards keys while it owns focus.
  await page.getByTestId("remote-canvas").focus();
  await page.keyboard.press("a");
  expect(captured.inputs.some((input) => input.kind === "key" && input.code === "KeyA" && input.action === "down")).toBe(
    true,
  );

  // Escape releases the keyboard so the surrounding page controls work again.
  const afterTyping = keyCount();
  await page.keyboard.press("Escape");
  await page.keyboard.press("b");
  expect(keyCount()).toBe(afterTyping);
});

test("desktop pointer drag forwards a real mouse down/move/up sequence", async ({ page }) => {
  const captured = await mockSession(page, { initial: { width: 1280, height: 720 }, echoResize: true });
  await page.goto("/session/demo?title=Drag&kind=desktop&app=app1");
  await waitForAnyCanvas(page);

  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas missing");
  const startX = box.x + box.width * 0.35;
  const startY = box.y + box.height * 0.35;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 120, startY + 70, { steps: 8 });
  await page.mouse.up();

  const mouse = captured.inputs.filter((input) => input.kind === "mouse");
  expect(mouse.some((input) => input.action === "down" && input.button === 0)).toBe(true);
  expect(mouse.some((input) => input.action === "up" && input.button === 0)).toBe(true);
  expect(mouse.filter((input) => input.action === "move").length).toBeGreaterThan(2);
});

test("failed dedicated desktop explains that the linked Windows RDP session must stay active", async ({ page }) => {
  await mockSession(page, {
    initial: { width: 800, height: 600 },
    echoResize: false,
    endedAfterMs: 400,
    endedReason: "windows_session_not_active",
  });
  await page.goto("/session/demo?title=Windows&kind=desktop&app=app1");
  const main = page.getByRole("main", { name: "نشست ریموت" });
  await expect(main.getByText("نشست ویندوزی این حساب فعال نیست", { exact: false })).toBeVisible({ timeout: 10_000 });
  await expect(main.getByRole("button", { name: /اجرای دوباره از پرتال/ })).toBeVisible();
});
