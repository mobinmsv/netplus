import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * WCAG 2.2 A/AA audit against the real built web app and the real control plane.
 *
 * The suite is intentionally gated, never faked:
 * - without an admin password it skips;
 * - if the API is not reachable it skips with an explicit reason.
 *
 * Run:
 *   pnpm --filter @netplus/web build
 *   pnpm exec playwright test tests/e2e/accessibility.spec.ts --reporter=list
 *
 * Set E2E_ADMIN_PASSWORD to override the local `.env` seed password; the value
 * is never printed.
 */

const WCAG_22_A_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

function envValue(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  try {
    const line = readFileSync(join(process.cwd(), ".env"), "utf8")
      .split(/\r?\n/)
      .find((entry) => entry.trim().startsWith(`${key}=`));
    return line?.slice(line.indexOf("=") + 1).trim();
  } catch {
    return undefined;
  }
}

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? envValue("SEED_ADMIN_USERNAME") ?? "admin";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? envValue("SEED_ADMIN_PASSWORD");

const FRAME_JPEG = readFileSync(join(process.cwd(), "tests/e2e/fixtures/remoteapp-frame.jpg"));

function frameBuffer(width: number, height: number): Buffer {
  const header = Buffer.from(
    JSON.stringify({
      type: "frame",
      seq: 1,
      width,
      height,
      format: "jpeg",
      capturedAt: Date.now(),
      sessionId: "a11y-probe",
    }),
  );
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(header.length, 0);
  return Buffer.concat([prefix, header, FRAME_JPEG]);
}

test.skip(!ADMIN_PASSWORD, "Set E2E_ADMIN_PASSWORD (or a local .env SEED_ADMIN_PASSWORD) to run the accessibility E2E against a seeded API.");
// Axe scans are CPU-heavy and screenshots/JSON attachments already preserve
// failure evidence; skip traces so the long route sweep does not race its own
// artifact writer on slow Windows hosts.
test.use({ trace: "off", reducedMotion: "reduce" });

async function requireApi(request: APIRequestContext): Promise<void> {
  const response = await request.get("/api/v1/public/branding").catch(() => null);
  test.skip(!response?.ok(), "Control plane API is not reachable; the accessibility E2E is gated and did not run.");
}

/**
 * Axe cannot resolve colours over the subtle repeating-gradient backdrop
 * (`--backdrop`). The gradient only composites a 2.5% white line over the
 * token surface, so removing background images for the measurement is a
 * conservative way to let axe evaluate the actual token contrast instead of
 * suppressing color-contrast. This is documented in docs/ACCESSIBILITY_AUDIT.md.
 */
async function audit(page: Page, label: string) {
  // A build serving the SPA can briefly swap hashed assets; measuring an
  // unstyled page would produce meaningless contrast noise. Wait for the
  // design tokens to be live before injecting the measurement stylesheet.
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--background").trim().length > 0, undefined, { timeout: 10_000 });
  // Gradients make axe report color-contrast as "incomplete"; the backdrop
  // only composites a 2.5% white line. Animations/transitions can be sampled
  // mid-frame, so both are disabled for the measurement. The suite also runs
  // with prefers-reduced-motion: reduce.
  await page.addStyleTag({ content: "*,*::before,*::after{background-image:none!important;animation:none!important;transition:none!important}" });
  const results = await new AxeBuilder({ page }).withTags(WCAG_22_A_AA).analyze();
  const blocking = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");

  await test.info().attach(`axe-${label}.json`, {
    body: JSON.stringify({ url: page.url(), violations: results.violations, incomplete: results.incomplete }, null, 2),
    contentType: "application/json",
  });

  console.log(`[a11y] ${label}: ${results.violations.length} violations (${blocking.length} serious/critical), ${results.incomplete.length} incomplete`);
  for (const incomplete of results.incomplete) {
    console.log(`[a11y] ${label} incomplete ${incomplete.id}: ${incomplete.nodes.map((node) => node.target.join(" ")).join(", ")}`);
  }

  expect(
    blocking.map((violation) => `${violation.id} (${violation.impact}): ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`),
    `Axe found serious/critical WCAG 2.2 A/AA violations on ${label}`,
  ).toEqual([]);
}

async function loginAsAdmin(page: Page): Promise<void> {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "ورود به نت پلاس" })).toBeVisible();
  await page.getByLabel("نام کاربری").fill(ADMIN_USERNAME);
  await page.getByLabel("رمز عبور").fill(ADMIN_PASSWORD!);
  await page.getByRole("button", { name: "ورود امن" }).click();
  await expect(page).toHaveURL(/\/admin/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "نمای کلی" })).toBeVisible();
  await expect(page).toHaveTitle(/نمای کلی/);
}

async function activeElement(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    return {
      tag: element?.tagName ?? null,
      id: element?.id ?? null,
      name: element?.getAttribute("aria-label") || element?.textContent?.trim().replace(/\s+/g, " ").slice(0, 80) || null,
    };
  });
}

async function expectFocusVisible(page: Page, locator: import("@playwright/test").Locator, label: string): Promise<void> {
  // Buttons transition box-shadow for 120ms; wait for the indicator to settle.
  await page.waitForTimeout(250);
  const style = await locator.evaluate((element) => {
    const computed = getComputedStyle(element);
    return {
      focusVisible: element.matches(":focus-visible"),
      boxShadow: computed.boxShadow,
      outlineStyle: computed.outlineStyle,
      outlineWidth: computed.outlineWidth,
    };
  });
  const outlineVisible = style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0;
  expect(style.focusVisible, `${label} must match :focus-visible`).toBe(true);
  expect(style.boxShadow !== "none" || outlineVisible, `${label} must render a visible focus indicator`).toBe(true);
}

async function focusInsideDialog(page: Page): Promise<boolean> {
  return page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
}

test("login page has no serious/critical WCAG 2.2 A/AA violations and can be submitted with the keyboard", async ({ page, request }) => {
  await requireApi(request);
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "ورود به نت پلاس" })).toBeVisible();
  await expect(page).toHaveTitle(/ورود به نت پلاس/);
  await audit(page, "login");

  const identifier = page.locator("#identifier");
  const password = page.locator("#password");
  const showPassword = page.getByRole("button", { name: "نمایش رمز" });
  const submit = page.getByRole("button", { name: "ورود امن" });

  // The identifier is the documented autofocus target. Focus the password
  // field and Shift+Tab back: that proves the identifier is directly before it
  // in the tab order without relying on browser focus heuristics.
  await expect(identifier).toBeFocused();
  await password.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(identifier).toBeFocused();
  await expectFocusVisible(page, identifier, "Identifier field");

  await page.keyboard.type(ADMIN_USERNAME);
  await page.keyboard.press("Tab");
  await expect(password).toBeFocused();
  await expectFocusVisible(page, password, "Password field");
  await page.keyboard.type(ADMIN_PASSWORD!);

  // Tab reaches the password visibility toggle, then the submit button;
  // two Shift+Tabs return to the password field.
  await page.keyboard.press("Tab");
  await expect(showPassword).toBeFocused();
  await expectFocusVisible(page, showPassword, "Password visibility toggle");
  await page.keyboard.press("Tab");
  await expect(submit).toBeFocused();
  await expectFocusVisible(page, submit, "Submit button");
  await page.keyboard.press("Shift+Tab");
  await expect(showPassword).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(password).toBeFocused();

  // Enter from the password field submits the login form (no mouse involved).
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/admin/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "نمای کلی" })).toBeVisible();
});

test("admin overview and portal have no serious/critical WCAG 2.2 A/AA violations", async ({ page, request }) => {
  await requireApi(request);
  await loginAsAdmin(page);

  await audit(page, "admin-overview-dark");

  // The skip link must become visible on keyboard focus and move focus to <main>.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Tab");
  const skipLink = page.getByRole("link", { name: "رفتن به محتوای اصلی" });
  await expect(skipLink).toBeFocused();
  const skipBox = await skipLink.boundingBox();
  expect(skipBox?.width ?? 0, "Skip link must be visible while focused").toBeGreaterThan(80);
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page).toHaveTitle(/پرتال برنامه‌ها/);
  await audit(page, "portal-dark");

  // Same pages in the light theme; tokens differ, so audit them again.
  await page.evaluate(() => localStorage.setItem("np.theme", "light"));
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "نمای کلی" })).toBeVisible();
  await audit(page, "admin-overview-light");

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await audit(page, "portal-light");
});

test("modal dialogs trap focus and restore it to the opener", async ({ page, request }) => {
  await requireApi(request);
  await loginAsAdmin(page);
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "کاربران" })).toBeVisible();

  const trigger = page.getByRole("button", { name: "کاربر جدید" });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  expect(await focusInsideDialog(page), "Focus must move inside the dialog on open").toBe(true);

  let escaped = false;
  for (let index = 0; index < 25; index += 1) {
    await page.keyboard.press("Tab");
    if (!(await focusInsideDialog(page))) escaped = true;
  }
  expect(escaped, "Tab must not leave the modal dialog").toBe(false);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("session keyboard capture is limited to the focused canvas and Escape releases it", async ({ page, request }) => {
  test.skip(true, "Legacy /session agent/WGC page is retired; RDP-first canvas behavior is covered by tests/e2e/rdp-ironrdp-page.spec.ts and real RDP acceptance.");
  await requireApi(request);
  await loginAsAdmin(page);

  // Record global keydown listeners before the session page boots. The remote
  // canvas must own its own key handler; a document/window listener would steal
  // Tab from the header controls.
  await page.addInitScript(() => {
    const state = window as unknown as { __npGlobalKeydown: number };
    state.__npGlobalKeydown = 0;
    const windowAdd = window.addEventListener.bind(window);
    window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type === "keydown") state.__npGlobalKeydown += 1;
      return windowAdd(type, listener, options);
    }) as typeof window.addEventListener;
    const documentAdd = Document.prototype.addEventListener;
    Document.prototype.addEventListener = function (this: Document, type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) {
      if (type === "keydown") state.__npGlobalKeydown += 1;
      return documentAdd.call(this, type, listener, options);
    } as typeof Document.prototype.addEventListener;
  });

  // A syntactically valid but unknown session id renders the real SessionPage
  // shell. The canvas stays hidden until a real frame arrives, so this probe
  // supplies an authenticated mock WebSocket that emits a real 1x1 JPEG frame;
  // all keyboard assertions below stay unchanged.
  const sessionId = "00000000-0000-4000-8000-000000000000";
  await page.context().route(`**/api/v1/portal/sessions/${sessionId}/reconnect`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ wsToken: "a11y-token" }) }),
  );
  await page.context().routeWebSocket(new RegExp(`/ws/session/${sessionId}$`), (socket) => {
    socket.send(
      JSON.stringify({
        type: "ready",
        sessionId,
        width: 800,
        height: 600,
        transport: "websocket-frames",
      }),
    );
    setTimeout(() => socket.send(frameBuffer(800, 600)), 80);
  });
  await page.goto(`/session/${sessionId}?title=A11y%20probe&kind=application`);
  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible();
  await expect(page.getByTestId("remoteapp-desktop")).toBeVisible();
  await expect(page.getByTestId("remoteapp-start")).toBeVisible();
  await audit(page, "session");

  expect(await page.evaluate(() => (window as unknown as { __npGlobalKeydown: number }).__npGlobalKeydown), "The session page must not register a document/window keydown listener").toBe(0);

  // Start at the document body and Tab through: every shell control must come
  // before the canvas and be reachable without entering remote input capture.
  await page.evaluate(() => {
    document.body.tabIndex = -1;
    document.body.focus();
  });
  const reached: string[] = [];
  let canvasReachedByTab = false;
  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press("Tab");
    const current = await activeElement(page);
    if (current.tag === "CANVAS") {
      canvasReachedByTab = true;
      break;
    }
    if (current.name) reached.push(current.name);
  }
  // Application sessions use the real Windows titlebar in the captured frame;
  // the browser shell exposes a screen-reader/keyboard-only native control group
  // instead of a duplicate visible titlebar. OS snapping is not a browser menu.
  for (const name of ["نوار عنوان پنجره", "کوچک کردن پنجره", "بستن برنامه و پایان نشست"]) {
    expect(reached, `Window control «${name}» must be reachable by Tab`).toContain(name);
  }
  // New sessions open edge-to-edge, so the same button is labelled "restore";
  // it must still be reachable and expose the maximize/restore action.
  expect(
    reached.includes("بزرگ کردن پنجره") || reached.includes("بازگردانی اندازه‌ی پنجره"),
    "The maximize/restore control must be reachable by Tab",
  ).toBe(true);
  expect(canvasReachedByTab, "Tab eventually reaches the remote canvas").toBe(true);
  await expect(canvas).toBeFocused();
  await expectFocusVisible(page, canvas, "Remote canvas");
  await expect(page.getByText("کیبورد به نشست متصل است")).toBeVisible();

  // While the canvas is focused it intentionally captures keys for the remote
  // session; Escape is the documented release. (We do not inject a remote Tab
  // here: the point of the regression is that Escape releases the canvas.)
  await page.keyboard.press("a");
  await expect(canvas).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(canvas).not.toBeFocused();
  await expect(page.getByText("کیبورد به نشست متصل است")).toBeHidden();

  // After Escape, Tab must reach the shell again. If sequential focus happens
  // to pass through the canvas, Escape releases it instead of trapping.
  let shellReached = false;
  for (let index = 0; index < 16; index += 1) {
    await page.keyboard.press("Tab");
    const current = await activeElement(page);
    if (current.tag === "CANVAS") {
      await page.keyboard.press("Escape");
      continue;
    }
    if (current.name === "نوار عنوان پنجره" || current.name?.includes("منوی برنامه‌ها")) {
      shellReached = true;
      break;
    }
  }
  expect(shellReached, "Tab returns to the session shell after Escape").toBe(true);

  // A key pressed on a shell control must not activate canvas capture.
  const clipboard = page.getByRole("button", { name: "کلیپ‌بورد" });
  await clipboard.focus();
  await page.keyboard.press("x");
  await expect(clipboard).toBeFocused();
  await expect(page.getByText("کیبورد به نشست متصل است")).toBeHidden();
  expect(await page.evaluate(() => (window as unknown as { __npGlobalKeydown: number }).__npGlobalKeydown)).toBe(0);
});

test.describe("mobile viewport", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("login, admin overview and portal are accessible and the mobile menu traps focus", async ({ page, request }) => {
    await requireApi(request);
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "ورود به نت پلاس" })).toBeVisible();
    await audit(page, "login-mobile");

    await loginAsAdmin(page);
    await audit(page, "admin-overview-mobile");

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await audit(page, "portal-mobile");

    const menu = page.getByRole("button", { name: "منو" }).first();
    await menu.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(550);
    expect(await focusInsideDialog(page), "Focus must move inside the mobile sheet").toBe(true);

    let escaped = false;
    for (let index = 0; index < 15; index += 1) {
      await page.keyboard.press("Tab");
      if (!(await focusInsideDialog(page))) escaped = true;
    }
    expect(escaped, "Tab must not leave the mobile sheet").toBe(false);

    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(menu).toBeFocused();
  });
});

test("supplemental: every admin route has no serious/critical WCAG 2.2 A/AA violations", async ({ page, request }) => {
  test.skip(process.env.E2E_A11Y_FULL !== "1", "Set E2E_A11Y_FULL=1 to scan every admin route (slower, uses the seeded API).");
  test.setTimeout(240_000);
  await requireApi(request);
  await loginAsAdmin(page);

  for (const route of [
    "/admin/users",
    "/admin/groups",
    "/admin/roles",
    "/admin/applications",
    "/admin/applications/new",
    "/admin/hosts",
    "/admin/windows-accounts",
    "/admin/sessions",
    "/admin/audit",
    "/admin/security",
    "/admin/reports",
    "/admin/settings",
    "/admin/monitoring",
    "/computers",
    "/sessions",
    "/profile",
    "/admin/sessions/00000000-0000-4000-8000-000000000000/observe",
  ]) {
    await page.goto(route);
    await page.waitForTimeout(500);
    await audit(page, `route-${route.replaceAll("/", "-").replace(/^-/, "")}`);
  }
});
