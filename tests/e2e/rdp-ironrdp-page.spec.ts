import { expect, test, type Page } from "@playwright/test";

/**
 * Browser RDP product page (mocked API boundary).
 * Verifies the IronRDP credentials flow and honest launch errors; real RDP
 * acceptance is covered separately against the Windows lab host.
 */

const LAUNCH = {
  targetId: "target-1",
  ticket: "np6.ticket.signature",
  expiresAt: new Date(Date.now() + 30_000).toISOString(),
  ticketTtlSeconds: 30,
  protocol: "ironrdp",
  wsPath: "/ws/rdp/cleanpath",
  destination: "127.0.0.2:3389",
  mode: "desktop",
  credentialHint: { username: "np-user1", domain: "LAB" },
  target: {
    id: "target-1",
    name: "Lab RDP",
    hostId: "host-1",
    applicationId: "app-1",
    executionMode: "desktop",
    width: 1280,
    height: 800,
    enabled: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  capabilities: {
    tunnelScaffold: true,
    realGuacdAcceptance: false,
    browserClient: true,
    rdpRendering: true,
    remoteApp: true,
    printing: false,
    audioOutput: false,
    microphone: false,
    driveRedirection: false,
    multiMonitor: false,
    rdsIntegration: false,
    productRoute: true,
    productAvailable: false,
  },
};

async function mockAuth(page: Page) {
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
          email: "user@example.test",
          username: "user",
          displayName: "NetPlus User",
          status: "active",
          mustChangePassword: false,
          totpEnabled: false,
          roleKeys: ["user"],
          permissions: [],
        },
      }),
    }),
  );
}

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("IronRDP page collects Windows credentials before connecting", async ({ page }) => {
  await mockAuth(page);
  await page.context().route("**/api/v1/rdp/targets/target-1/launch", (route) =>
    route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(LAUNCH) }),
  );
  await page.goto("/rdp/target-1");
  await expect(page.getByTestId("rdp-credential-form")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("rdp-username")).toHaveValue("np-user1");
  await expect(page.getByTestId("rdp-domain")).toHaveValue("LAB");
  await expect(page.getByTestId("rdp-password")).toHaveValue("");
  await expect(page.getByTestId("rdp-connect")).toBeDisabled();
  await expect(page.getByTestId("rdp-credential-form")).toContainText("رمز");
  expect(await page.locator('[aria-label="نمایشگر نشست RDP"]').count()).toBe(0);
  await page.getByTestId("rdp-password").fill("lab-secret");
  await expect(page.getByTestId("rdp-connect")).toBeEnabled();
  await expect(page.getByTestId("rdp-disconnect")).toHaveCount(0);
});

test("RemoteApp launch shows isolated-app mode and the configured program", async ({ page }) => {
  await mockAuth(page);
  await page.context().route("**/api/v1/rdp/targets/target-1/launch", (route) =>
    route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        ...LAUNCH,
        mode: "remoteapp",
        remoteApp: { program: "||notepad", arguments: "", workingDirectory: "" },
        target: { ...LAUNCH.target, executionMode: "remoteapp" },
      }),
    }),
  );
  await page.goto("/rdp/target-1");
  await expect(page.getByTestId("rdp-credential-form")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("rdp-connect")).toContainText("برنامه");
  await expect(page.getByText("RemoteApp · ||notepad · 127.0.0.2:3389")).toBeVisible();
  await expect(page.getByTestId("rdp-rail-toolbar")).toHaveCount(0);
});

test("launch failure shows an honest error with retry", async ({ page }) => {
  await mockAuth(page);
  let calls = 0;
  await page.context().route("**/api/v1/rdp/targets/target-1/launch", (route) => {
    calls += 1;
    return route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "RDP_TARGET_DENIED", message: "هدف RDP برای این کاربر در دسترس نیست" } }),
    });
  });
  await page.goto("/rdp/target-1");
  await expect(page.getByTestId("rdp-error")).toContainText("در دسترس نیست");
  await expect(page.getByTestId("rdp-retry")).toBeVisible();
  await page.getByTestId("rdp-retry").click();
  await expect.poll(() => calls).toBeGreaterThanOrEqual(2);
});
