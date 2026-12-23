import { expect, test, type Page } from "@playwright/test";

test.skip(true, "Retired legacy agent/WGC session or multi-user/handoff product flow; RDP-first portal flows are covered by rdp-ironrdp-page.spec.ts and portal-multi-session.spec.ts.");

/**
 * Multi-user dashboard UI tests (mocked API/WS boundary).
 * Proves rendering, search, permission denial and lifecycle confirmation; the
 * real discovery/broker integration is covered by the API tests.
 */

const CAPABILITY = {
  collectedAt: new Date().toISOString(),
  os: { productName: "Windows 11 Pro", edition: "Professional", version: "23H2", build: "22631", ubr: 1, productType: "client", installationType: "Client" },
  rds: { terminalServicesPresent: true, sessionHostRole: "not_installed", licensingMode: "unknown", licensingConfigured: null, installedCalCount: null, gracePeriodDays: null, terminalServicesEnabled: true },
  sessions: { total: 3, active: 1, connected: 0, disconnected: 0, listening: 1, other: 1, currentSessionId: 1 },
  accountDiscovery: true, localUsers: true, domainUsers: false, activeSessions: true, disconnectedSessions: false,
  independentSessionSupport: "no", concurrentSessionCapacity: 1, applicationPublishingSupport: true, fullDesktopSupport: true,
  domainJoined: false, domainName: "WORKGROUP",
  virtualization: { hostIsVm: false, hypervisorPresent: true, hyperVFeature: "enabled" },
  warnings: [],
};

const USERS = [
  { sid: "S-1-5-21-1-2-3-1001", username: "alice", displayName: "Alice", domain: "LAB", accountType: "local", enabled: true, guest: false, service: false, sessionIds: [1], sessionStates: ["active"], logonTypes: ["interactive"], remoteSessionEligible: "unknown", remoteSessionReason: "HOST_SINGLE_SESSION", sources: ["local"] },
  { sid: "S-1-5-21-1-2-3-1002", username: "bob", displayName: "Bob", domain: "LAB", accountType: "local", enabled: false, guest: false, service: false, sessionIds: [], sessionStates: [], logonTypes: [], remoteSessionEligible: "no", remoteSessionReason: "ACCOUNT_DISABLED", sources: ["local"] },
];

async function mock(page: Page, options: { discoverStatus?: number; write?: boolean } = {}) {
  await page.context().addInitScript(() => {
    localStorage.setItem("np.locale", "fa");
    localStorage.setItem("np.theme", "lapis");
  });
  const permissions = [
    "hosts.read",
    "hosts.discover",
    "users.read",
    "assignments.read",
    "applications.read",
    "sessions.read",
    ...(options.write ? ["users.write", "assignments.write"] : []),
  ];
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
  await page.context().route("**/api/v1/admin/hosts?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        hosts: [{ id: "host1", name: "DEMO", hostname: "DEMO", os: "Windows 11 Pro", status: "online", online: true, active_sessions: 1 }],
        meta: { page: 1, pageSize: 100, total: 1 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/hosts/host1/capability", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ capability: CAPABILITY }) }),
  );
  await page.context().route("**/api/v1/admin/hosts/host1/users/discover", (route) =>
    route.fulfill({
      status: options.discoverStatus ?? 200,
      contentType: "application/json",
      body:
        options.discoverStatus === 403
          ? JSON.stringify({ error: { code: "PERMISSION_DENIED", message: "forbidden" } })
          : JSON.stringify({ capability: CAPABILITY, users: USERS, sessions: [{ id: 1, state: "active", stationName: "Console", username: "alice", domain: "LAB", userSid: USERS[0]!.sid, logonType: null, clientName: null, clientAddress: null, current: true, remote: false }], usersTruncated: false, sessionsTruncated: false }),
    }),
  );
  await page.context().route("**/api/v1/portal/windows/sessions", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ sessions: [{ id: "sess1", status: "running", applicationName: "Windows Desktop", applicationKind: "desktop", hostName: "DEMO" }] }),
    }),
  );
  await page.context().route("**/api/v1/portal/windows/sessions/sess1/disconnect", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }),
  );
  await page.context().route("**/api/v1/portal/windows/applications", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        applications: [{
          applicationId: "app1", applicationName: "Notepad", applicationKind: "application",
          publisher: "Microsoft", windowsSid: USERS[0]!.sid, sessionId: "sess1", processId: 4242,
          launchState: "running", lifecycleState: "ready", windowState: null, workerHealth: "active",
          windowRef: "w_sess1",
        }],
      }),
    }),
  );
  await page.context().route("**/api/v1/portal/windows/sessions/sess1/window", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }),
  );
  await page.context().route("**/api/v1/admin/users?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        users: [{ id: "u1", email: "alice@example.test", username: "alice", displayName: "Alice", windowsSid: USERS[0]!.sid }],
        meta: { page: 1, pageSize: 100, total: 1 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/users/u1/effective-applications", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ applications: [{ applicationId: "app1", name: "Notepad", kind: "application", allowed: true, reason: "ALLOWED" }] }) }),
  );
}

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("multi-user dashboard loads host, users and filters by search", async ({ page }) => {
  await mock(page);
  await page.goto("/admin/multi-user");
  await expect(page.getByTestId("multi-user-host-overview")).toContainText("Windows 11 Pro");
  await page.getByTestId("multi-user-scan").click();
  await expect(page.getByTestId("multi-user-user-row")).toHaveCount(2);
  await page.getByTestId("multi-user-user-search").fill("bob");
  await expect(page.getByTestId("multi-user-user-row")).toHaveCount(1);
  await expect(page.getByTestId("multi-user-users")).toContainText("bob");
});

test("permission denial is shown and no user data is rendered", async ({ page }) => {
  await mock(page, { discoverStatus: 403 });
  await page.goto("/admin/multi-user");
  await page.getByTestId("multi-user-scan").click();
  await expect(page.getByRole("alert")).toContainText("دسترسی");
  await expect(page.getByTestId("multi-user-user-row")).toHaveCount(0);
});

test("lifecycle actions require confirmation and refresh backend state", async ({ page }) => {
  await mock(page);
  await page.goto("/admin/multi-user");
  await expect(page.getByTestId("multi-user-sessions")).toContainText("Windows Desktop");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await page.getByTestId("multi-user-disconnect").click();
  // Dismissed confirmation must not send the request; the session row remains.
  await expect(page.getByTestId("multi-user-sessions")).toContainText("Windows Desktop");
});

test("running applications are listed with opaque refs and lifecycle controls", async ({ page }) => {
  await mock(page);
  await page.goto("/admin/multi-user");
  await expect(page.getByTestId("multi-user-running-row")).toHaveCount(1);
  await expect(page.getByTestId("multi-user-running-apps")).toContainText("Notepad");
  await expect(page.getByTestId("multi-user-running-apps")).toContainText("w_sess1");
  await page.getByTestId("multi-user-app-focus").click();
  await expect(page.getByTestId("multi-user-running-row")).toHaveCount(1);
});

test("links a Windows account by creating a NetPlus user and assigning the desktop", async ({ page }) => {
  await mock(page, { write: true });
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  await page.context().route("**/api/v1/admin/roles", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ roles: [{ id: "role-user", key: "user", name: "کاربر" }] }),
    }),
  );
  await page.context().route("**/api/v1/admin/applications?pageSize=100", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        applications: [{ id: "app-desk", name: "دسکتاپ ویندوز", kind: "desktop", enabled: true }],
        meta: { page: 1, pageSize: 100, total: 1 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/users", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    calls.push({ path: "create-user", body: route.request().postDataJSON() as Record<string, unknown> });
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ id: "u-new", temporaryPassword: "TmpPass!23" }),
    });
  });
  await page.context().route("**/api/v1/admin/users/u-new/windows-identity", (route) => {
    calls.push({ path: "link-identity", body: route.request().postDataJSON() as Record<string, unknown> });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  await page.context().route("**/api/v1/admin/applications/app-desk/assignments", (route) => {
    calls.push({ path: "assign-desktop", body: route.request().postDataJSON() as Record<string, unknown> });
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id: "assign-1" }) });
  });

  await page.goto("/admin/multi-user");
  await page.getByTestId("multi-user-scan").click();
  await expect(page.getByTestId("multi-user-user-row")).toHaveCount(2);
  const bobRow = page.getByTestId("multi-user-user-row").filter({ hasText: "bob" });
  await bobRow.getByTestId("multi-user-link").click();
  await expect(page.getByTestId("multi-user-link-email")).toHaveCount(0);
  await page.getByTestId("multi-user-link-submit").click();

  await expect(page.getByTestId("multi-user-created-password")).toHaveText("TmpPass!23");
  expect(calls).toEqual([
    {
      path: "create-user",
      body: {
        username: "bob",
        displayName: "Bob",
        roleId: "role-user",
        groupIds: [],
        status: "active",
      },
    },
    {
      path: "link-identity",
      body: { sid: USERS[1]!.sid, username: "bob", domain: "LAB", disabled: false },
    },
    {
      path: "assign-desktop",
      body: { principalType: "user", principalId: "u-new", effect: "allow", policyOverrides: {} },
    },
  ]);
});
