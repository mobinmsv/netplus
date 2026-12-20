import { expect, test, type Page } from "@playwright/test";

/**
 * Portal multi-session launch UX (mocked API/WebSocket boundary).
 * A linked Windows identity routes desktop launches through the per-user
 * broker; an unlinked user keeps the legacy shared-console launch path.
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

async function mockPortal(page: Page, options: { linked?: boolean } = {}) {
  const identityRequests: string[] = [];
  const launches: { path: string; body: Record<string, unknown> }[] = [];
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
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: [] }) }),
  );
  await page.context().route("**/api/v1/portal/windows/identity", (route) => {
    identityRequests.push(route.request().url());
    if (!options.linked) {
      return route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "NOT_FOUND", message: "not linked" } }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        identity: {
          sid: "S-1-5-21-1-2-3-1002",
          username: "test",
          domain: "MOBIN",
          provider: "windows-logon",
          disabled: false,
        },
      }),
    });
  });
  await page.context().route("**/api/v1/portal/applications/app-desk/displays", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ monitors: [], defaultMonitorId: null, canSelect: false }),
    }),
  );
  await page.context().route("**/api/v1/portal/windows/sessions", (route) => {
    launches.push({ path: "broker", body: route.request().postDataJSON() as Record<string, unknown> });
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        sessionId: "sess-broker",
        status: "launching",
        wsToken: "tok-broker",
        wsTokenExpiresAt: new Date().toISOString(),
        reused: false,
        windowsSid: "S-1-5-21-1-2-3-1002",
        application: { id: DESKTOP_APP.id, name: DESKTOP_APP.name, kind: "desktop" },
      }),
    });
  });
  await page.context().route("**/api/v1/portal/applications/app-desk/launch", (route) => {
    launches.push({ path: "legacy", body: route.request().postDataJSON() as Record<string, unknown> });
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        sessionId: "sess-legacy",
        status: "launching",
        wsToken: "tok-legacy",
        wsTokenExpiresAt: new Date().toISOString(),
        application: { id: DESKTOP_APP.id, name: DESKTOP_APP.name, kind: "desktop" },
      }),
    });
  });
  await page.context().routeWebSocket(/\/ws\/session\//, () => {
    // The session shell is covered elsewhere; the launch request is the subject here.
  });
  return { identityRequests, launches };
}

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("a linked Windows identity launches the desktop through the per-user broker", async ({ page }) => {
  const { identityRequests, launches } = await mockPortal(page, { linked: true });
  await page.goto("/");
  await expect(page.getByTestId("portal-windows-identity")).toContainText("MOBIN\\test");
  await expect(page.getByTestId("portal-desktop-note")).toContainText("MOBIN\\test");
  await page.getByTestId("launch-desktop").click();
  await expect(page).toHaveURL(/\/session\/sess-broker/, { timeout: 10_000 });
  expect(identityRequests.length).toBeGreaterThan(0);
  expect(launches).toEqual([{ path: "broker", body: { applicationId: DESKTOP_APP.id } }]);
  expect(await page.evaluate(() => sessionStorage.getItem("np.ws.sess-broker"))).toBe("tok-broker");
});

test("an unlinked user keeps the shared-console launch path", async ({ page }) => {
  const { launches } = await mockPortal(page);
  await page.goto("/");
  await expect(page.getByTestId("portal-windows-identity")).toHaveCount(0);
  await expect(page.getByTestId("portal-desktop-note")).toContainText("نشست مشترک");
  await page.getByTestId("launch-desktop").click();
  await expect(page).toHaveURL(/\/session\/sess-legacy/, { timeout: 10_000 });
  expect(launches).toEqual([{ path: "legacy", body: {} }]);
  expect(await page.evaluate(() => sessionStorage.getItem("np.ws.sess-legacy"))).toBe("tok-legacy");
});
