import { expect, test, type Page } from "@playwright/test";

/**
 * Regression: Dialog focus must not be stolen on every keystroke when the
 * caller passes an inline onOpenChange (the old effect re-ran on each render
 * and moved focus to the first control, i.e. the header X button).
 */

const SESSION = {
  id: "sess-1",
  status: "running",
  created_at: new Date().toISOString(),
  connected_at: new Date().toISOString(),
  ended_at: null,
  last_heartbeat_at: new Date().toISOString(),
  end_reason: null,
  pid: 1234,
  client_ip: "127.0.0.1",
  metadata: {},
  user_name: "alice",
  user_username: "alice",
  application_name: "Notepad",
  application_kind: "application",
  host_name: "DEMO",
};

async function mock(page: Page) {
  await page.context().addInitScript(() => {
    localStorage.setItem("np.locale", "fa");
    localStorage.setItem("np.theme", "lapis");
  });
  await page.context().route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: "00000000-0000-4000-8000-000000000001",
          orgId: "00000000-0000-4000-8000-000000000002",
          email: "admin@example.test",
          username: "admin",
          displayName: "Admin",
          status: "active",
          mustChangePassword: false,
          totpEnabled: false,
          roleKeys: ["super_admin"],
          permissions: ["sessions.read", "sessions.manage"],
        },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/sessions?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ sessions: [SESSION], meta: { page: 1, pageSize: 50, total: 1 } }),
    }),
  );
}

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("typing in a dialog field keeps focus instead of jumping to the close button", async ({ page }) => {
  await mock(page);
  await page.goto("/admin/sessions");
  await page.getByLabel("ارسال پیام").click();
  const textarea = page.locator("#session-message");
  await expect(textarea).toBeVisible();
  // The dialog header X is the first focusable control, so the old effect
  // moved focus there and the rest of the keystrokes were lost.
  await expect(page.getByRole("dialog").getByLabel("بستن")).toBeVisible();
  await textarea.click();
  await page.keyboard.type("hello world", { delay: 25 });
  await expect(textarea).toHaveValue("hello world");
  await expect(textarea).toBeFocused();
});
