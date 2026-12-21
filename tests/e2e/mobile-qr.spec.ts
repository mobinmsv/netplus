import { expect, test, type Page } from "@playwright/test";

test.skip(true, "Retired legacy agent/WGC session or multi-user/handoff product flow; RDP-first portal flows are covered by rdp-ironrdp-page.spec.ts and portal-multi-session.spec.ts.");

/**
 * Mobile-viewport UI proof for the QR handoff. The control plane, auth and
 * redeem endpoint are mocked at the network boundary: this proves the dialog,
 * local QR rendering, fragment stripping and post-login redeem flow. The real
 * security behaviour is covered by tests/integration/mobile-handoff.test.ts;
 * no physical phone is exercised here.
 */

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const USER = {
  id: "00000000-0000-4000-8000-000000000001",
  orgId: "00000000-0000-4000-8000-000000000002",
  email: "handoff@example.test",
  username: "handoff",
  displayName: "کاربر موبایل",
  status: "active",
  mustChangePassword: false,
  totpEnabled: false,
  roleKeys: ["user"],
  permissions: [] as string[],
};

const SESSION = {
  id: "session-1",
  status: "running",
  created_at: "2026-12-07T05:00:00.000Z",
  connected_at: "2026-12-07T05:00:01.000Z",
  ended_at: null,
  end_reason: null,
  metadata: {},
  application_id: "app-1",
  application_name: "Character Map",
  application_icon: "",
  application_category: "E2E",
  application_kind: "application",
  host_name: "HOST-E2E",
};

const TOKEN = `nph1.${"A".repeat(43)}`;

async function mockPortal(page: Page, options: { authenticated: boolean }): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("np.locale", "fa"));
  await page.route("**/api/v1/auth/me", (route) =>
    options.authenticated
      ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: USER }) })
      : route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "UNAUTHORIZED", message: "احراز هویت لازم است" } }),
        }),
  );
  await page.route("**/api/v1/portal/applications", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ applications: [], categories: [], preferences: { locale: "fa", theme: "lapis" }, maintenanceMode: false }),
    }),
  );
  await page.route("**/api/v1/portal/sessions", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: [SESSION] }) }),
  );
  await page.route("**/api/v1/portal/sessions/session-1/display", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ monitors: [], monitorId: null, applicationKind: "application", canSwitch: false }),
    }),
  );
  await page.route("**/api/v1/auth/oidc/status", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ configured: false, providerName: null, startUrl: null }) }),
  );
  await page.route("**/api/v1/auth/directory/status", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ enabled: false, providerName: null }) }),
  );
  await page.route("**/api/v1/public/branding", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        branding: { organizationName: "NetPlus E2E", primaryColor: "#2f6fed", maintenanceMode: false, announcement: "" },
      }),
    }),
  );
}

test("active session shows a locally rendered QR with a 120-second countdown", async ({ page }) => {
  let mintCount = 0;
  await mockPortal(page, { authenticated: true });
  await page.route("**/api/v1/portal/sessions/session-1/handoff", (route) => {
    mintCount += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ url: `http://127.0.0.1:4173/handoff#${TOKEN}`, expiresAt: new Date(Date.now() + 120_000).toISOString() }),
    });
  });

  await page.goto("/");
  const openHandoff = page.getByRole("button", { name: "انتقال به موبایل" });
  await expect(openHandoff).toBeVisible({ timeout: 15_000 });
  await openHandoff.click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const qr = dialog.getByRole("img", { name: "کد QR برای انتقال نشست به موبایل" });
  await expect(qr).toBeVisible();
  const source = await qr.getAttribute("src");
  expect(source?.startsWith("data:image/png;base64,")).toBe(true);

  await expect(dialog.getByText("اعتبار")).toBeVisible();
  await expect(dialog.locator("p").filter({ hasText: "اعتبار" })).toHaveText(/اعتبار [۰-۹]+ ثانیه/);
  // The raw URL and token are never rendered as text.
  await expect(page.getByText("nph1.", { exact: false })).toHaveCount(0);

  expect(mintCount).toBe(1);
  await dialog.getByRole("button", { name: "ساخت کد تازه" }).click();
  await expect.poll(() => mintCount).toBe(2);
  await expect(qr).toBeVisible();
});

test("handoff page strips the fragment, redeems once, and opens the session", async ({ page }) => {
  let redeemBody: unknown = null;
  // The session page may consume/remove np.ws.* when its real WebSocket closes.
  // Record the handoff page's storage write so the assertion does not race it.
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key !== "__npStorageWrites") {
        let writes: { key: string; value: string }[] = [];
        try {
          writes = JSON.parse(sessionStorage.getItem("__npStorageWrites") ?? "[]") as { key: string; value: string }[];
        } catch {
          writes = [];
        }
        writes.push({ key, value });
        original.call(sessionStorage, "__npStorageWrites", JSON.stringify(writes));
      }
      return original.call(this, key, value);
    };
  });
  await mockPortal(page, { authenticated: true });
  await page.route("**/api/v1/portal/handoffs/redeem", async (route) => {
    redeemBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ sessionId: "session-1", wsToken: "np1.header.signature", expiresAt: new Date(Date.now() + 900_000).toISOString() }),
    });
  });

  await page.goto(`/handoff#${TOKEN}`);

  await expect.poll(() => page.url(), { timeout: 15_000 }).toContain("/session/session-1");
  expect(page.url()).not.toContain("nph1.");
  expect(redeemBody).toEqual({ token: TOKEN });
  const storage = await page.evaluate(() => ({
    pending: sessionStorage.getItem("np.handoff.token"),
    writes: JSON.parse(sessionStorage.getItem("__npStorageWrites") ?? "[]") as { key: string; value: string }[],
  }));
  expect(storage.pending).toBeNull();
  expect(storage.writes).toEqual(
    expect.arrayContaining([{ key: "np.ws.session-1", value: "np1.header.signature" }]),
  );
  await expect(page.getByText(TOKEN)).toHaveCount(0);
});

test("signed-out phone keeps the token in sessionStorage and returns to login", async ({ page }) => {
  await mockPortal(page, { authenticated: false });
  await page.goto(`/handoff#${TOKEN}`);

  await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
  expect(page.url()).not.toContain("nph1.");
  await expect(page.getByRole("heading", { name: "ورود به نت پلاس" })).toBeVisible();
  const pending = await page.evaluate(() => sessionStorage.getItem("np.handoff.token"));
  expect(pending).toBe(TOKEN);
});
