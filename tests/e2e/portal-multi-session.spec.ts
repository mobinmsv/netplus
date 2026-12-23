import { expect, test, type Page } from "@playwright/test";

/**
 * Portal launch UX (mocked API). Application cards navigate directly to the
 * RDP-first /app/:applicationId route; the portal no longer calls legacy
 * agent/broker/handoff launch endpoints.
 */

const DESKTOP_APP = {
  id: "app-desk",
  name: "دسکتاپ ویندوز",
  description: "دسکتاپ کامل ویندوز",
  category: "دسکتاپ",
  kind: "desktop",
  icon: "",
  hostId: null,
  favorite: false,
  policy: {
    clipboard: "readwrite",
    fileTransfer: "both",
    printing: false,
    audio: false,
    microphone: false,
    webcam: false,
    captureMode: "desktop",
    sessionRecording: false,
    network: "deny",
  },
};

async function mockPortal(page: Page, sessions: unknown[] = []) {
  const launchRequests: string[] = [];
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
          username: "npuser",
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
  await page.context().route("**/api/v1/portal/applications", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ applications: [DESKTOP_APP], categories: ["دسکتاپ"] }),
    }),
  );
  await page.context().route("**/api/v1/portal/sessions", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions }) }),
  );
  await page.context().route("**/api/v1/portal/applications/app-desk/launch", (route) => {
    launchRequests.push(route.request().url());
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        launchId: "11111111-1111-4111-8111-111111111111",
        ticket: "np6.ticket.signature",
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
        ticketTtlSeconds: 30,
        protocol: "ironrdp",
        wsPath: "/ws/rdp/cleanpath",
        destination: "127.0.0.2:3389",
        hostName: "WIN-LAB",
        mode: "desktop",
        credentialHint: { username: "npuser", domain: "LAB" },
        application: { id: DESKTOP_APP.id, name: DESKTOP_APP.name, kind: "desktop" },
        capabilities: {},
      }),
    });
  });
  return { launchRequests };
}

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("desktop tile opens the RDP application route directly", async ({ page }) => {
  const { launchRequests } = await mockPortal(page);
  await page.goto("/");
  await expect(page.getByTestId("portal-desktop-note")).toContainText("RDP");
  await expect(page.getByTestId("portal-windows-identity")).toHaveCount(0);
  await page.getByTestId("launch-desktop").click();
  await expect(page).toHaveURL(/\/app\/app-desk$/, { timeout: 10_000 });
  await expect(page.getByTestId("rdp-credential-form")).toBeVisible({ timeout: 10_000 });
  expect(launchRequests).toHaveLength(1);
});

test("active RDP session reconnect reopens the application route", async ({ page }) => {
  await mockPortal(page, [
    {
      id: "session-1",
      application_id: "app-desk",
      application_name: "دسکتاپ ویندوز",
      application_kind: "desktop",
      application_icon: "",
      application_category: "دسکتاپ",
      host_name: "WIN-LAB",
      status: "running",
      transport: "rdp",
      created_at: new Date().toISOString(),
    },
  ]);
  await page.goto("/");
  await expect(page.getByText("RDP", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /اتصال دوباره/ }).click();
  await expect(page).toHaveURL(/\/app\/app-desk$/, { timeout: 10_000 });
});
