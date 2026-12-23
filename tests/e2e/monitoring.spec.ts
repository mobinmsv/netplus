import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("monitoring page loads health and authenticated metrics without errors", async ({ page }) => {
  const NOW = new Date().toISOString();
  const permissions = ["users.read", "settings.read", "backups.read"];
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
          permissions,
        },
      }),
    }),
  );
  await page.context().route("**/api/v1/health", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ok",
        version: "0.1.0",
        uptimeSeconds: 7200,
        database: "ok",
        agentsOnline: 1,
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/overview", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        counts: {
          users: 2,
          applications: 3,
          groups: 1,
          hosts: 1,
          hostsOnline: 1,
          hostsMaintenance: 0,
          activeSessions: 0,
          failedLogins24h: 0,
          criticalEvents24h: 0,
        },
        sessionsByStatus: [],
        recentAudit: [],
        recentSessions: [],
        topApplications: [],
        hosts: [{ id: "host-1", name: "LAB-HOST", status: "online", maintenance: false, online: true }],
        serverTime: NOW,
        version: "0.1.0",
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/capabilities", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ capabilities: { websocketFrameTransport: true }, notes: {} }),
    }),
  );
  let metricsRequested = false;
  let legacyMetricsRequested = false;
  await page.context().route("**/metrics", (route) => {
    legacyMetricsRequested = true;
    return route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "FORBIDDEN", message: "metrics are restricted to loopback" } }),
    });
  });
  await page.context().route("**/api/v1/admin/monitoring/metrics", (route) => {
    metricsRequested = true;
    return route.fulfill({
      status: 200,
      contentType: "text/plain; version=0.0.4; charset=utf-8",
      body: "# HELP netplus_up Process is serving requests.\n# TYPE netplus_up gauge\nnetplus_up 1\n",
    });
  });

  await page.goto("/admin/monitoring");
  await expect(page.getByRole("heading", { name: "پایش سامانه" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("سالم").first()).toBeVisible();
  await expect(page.getByText("netplus_up 1")).toBeVisible();
  await expect(page.getByText("metrics are restricted to loopback")).toHaveCount(0);
  expect(metricsRequested).toBe(true);
  expect(legacyMetricsRequested).toBe(false);
});
