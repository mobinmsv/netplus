import { expect, test, type Page } from "@playwright/test";

const PORTAL_PASSWORD = "Portal!Pass2026";
const USER = {
  id: "00000000-0000-4000-8000-000000000001",
  orgId: "00000000-0000-4000-8000-000000000002",
  email: "user@example.test",
  username: "npuser",
  displayName: "NetPlus User",
  status: "active",
  mustChangePassword: false,
  totpEnabled: false,
  roleKeys: ["user"],
  permissions: [],
};

function launchResponse(id: string, application: { id: string; name: string; kind: "application" | "desktop" }, credentialHint: { username: string; domain: string; isOwnAccount: boolean }) {
  return {
    launchId: id,
    sessionId: "22222222-2222-4222-8222-222222222222",
    wsToken: "smoke-token",
    ticket: "np6.invalid.ticket",
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
    ticketTtlSeconds: 30,
    protocol: "ironrdp",
    wsPath: "/ws/rdp/cleanpath",
    destination: "127.0.0.1:3389",
    hostName: "LOGIN-HOST",
    mode: application.kind === "desktop" ? "desktop" : "remoteapp",
    remoteApp: application.kind === "application" ? { program: "C:\\Windows\\System32\\charmap.exe", arguments: "", workingDirectory: "" } : undefined,
    credentialHint,
    application: { ...application, icon: "" },
    capabilities: {},
    policy: { audio: false, microphone: false, webcam: false, printing: false, fileTransfer: "disabled", clipboard: "disabled" },
    recording: false,
  };
}

async function setupAuthenticatedRoutes(page: Page) {
  let loggedIn = false;
  let launchCounter = 0;
  await page.context().addInitScript(() => {
    localStorage.setItem("np.locale", "fa");
    localStorage.setItem("np.theme", "lapis");
  });
  await page.context().route("**/api/v1/auth/me", (route) =>
    loggedIn
      ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: USER }) })
      : route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAUTHORIZED", message: "login required" } }) }),
  );
  await page.context().route("**/api/v1/auth/login", (route) => {
    loggedIn = true;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: USER }) });
  });
  await page.context().route("**/api/v1/portal/applications/app-own/launch", (route) => {
    launchCounter += 1;
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(
        launchResponse(`11111111-1111-4111-8111-${String(launchCounter).padStart(12, "0")}`, { id: "app-own", name: "Own App", kind: "application" }, { username: "npuser", domain: "LAB", isOwnAccount: true }),
      ),
    });
  });
  await page.context().route("**/api/v1/portal/applications/app-shared/launch", (route) => {
    launchCounter += 1;
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(
        launchResponse(`33333333-3333-4333-8333-${String(launchCounter).padStart(12, "0")}`, { id: "app-shared", name: "Shared Desktop", kind: "desktop" }, { username: "Administrator", domain: "LAB", isOwnAccount: false }),
      ),
    });
  });
}

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("RAIL auto-connects with the portal password from the same tab and falls back to the form after reload", async ({ page }) => {
  await setupAuthenticatedRoutes(page);
  await page.goto("/app/app-own");
  await page.locator("#identifier").fill("user@example.test");
  await page.locator("#password").fill(PORTAL_PASSWORD);
  await page.locator('button[type="submit"]').first().click();
  // The mocked relay rejects the ticket. Reaching an error inside the
  // credential/error flow proves the attempt used the cached portal password
  // without presenting a password prompt first; the fallback form returns
  // with an empty field and the cached secret cleared.
  await expect(page.getByTestId("rdp-error")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("rdp-credential-form")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("rdp-password")).toHaveValue("");

  // Reload also has no persisted password (memory-only cache).
  await page.reload();
  await expect(page.getByTestId("rdp-credential-form")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("rdp-password")).toHaveValue("");
});

test("shared desktop asks once for the assigned Windows account and then auto-connects on retry", async ({ page }) => {
  await setupAuthenticatedRoutes(page);
  await page.goto("/app/app-shared");
  await expect(page.locator("#identifier")).toBeVisible({ timeout: 10_000 });
  await page.locator("#identifier").fill("user@example.test");
  await page.locator("#password").fill(PORTAL_PASSWORD);
  await page.locator('button[type="submit"]').first().click();
  // First launch uses the assigned account, not the portal account, so it must ask.
  await expect(page.getByTestId("rdp-credential-form")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("rdp-account-summary")).toContainText("LAB\\Administrator");
  await expect(page.getByTestId("rdp-credential-form")).toContainText("حساب ویندوزی تخصیص‌یافته");
  await page.getByTestId("rdp-password").fill("Admin!Pass2026");
  await page.getByTestId("rdp-connect").click();
  await expect(page.getByTestId("rdp-error")).toBeVisible({ timeout: 20_000 });

  // Retrying inside the same tab attempts automatically with the cached
  // Windows password; the rejected relay clears that cache and returns to the
  // form with the error and an empty password field.
  await page.getByTestId("rdp-retry").click();
  await expect(page.getByTestId("rdp-error")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("rdp-credential-form")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("rdp-password")).toHaveValue("");
});
