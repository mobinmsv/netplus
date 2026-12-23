import { expect, test, type Page } from "@playwright/test";

/**
 * Application-driven IronRDP page and retired legacy routes (mocked API).
 * Real Windows RDP/RemoteApp acceptance is covered separately against the lab host.
 */

const CAPABILITIES = {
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
};

const APPLICATION = {
  id: "app-1",
  name: "Lab RDP",
  kind: "desktop" as const,
  icon: "",
};

const LAUNCH = {
  launchId: "11111111-1111-4111-8111-111111111111",
  ticket: "np6.ticket.signature",
  expiresAt: new Date(Date.now() + 30_000).toISOString(),
  ticketTtlSeconds: 30,
  protocol: "ironrdp",
  wsPath: "/ws/rdp/cleanpath",
  destination: "127.0.0.2:3389",
  hostName: "LAB-RDP-HOST",
  mode: "desktop",
  credentialHint: { username: "np-user1", domain: "LAB" },
  application: APPLICATION,
  capabilities: CAPABILITIES,
};

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";

async function mockAuth(page: Page, permissions: string[] = []) {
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
          roleKeys: permissions.length ? ["super_admin"] : ["user"],
          permissions,
        },
      }),
    }),
  );
}

async function mockPortalApis(page: Page) {
  await page.context().route("**/api/v1/portal/applications", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ applications: [], categories: [] }),
    }),
  );
  await page.context().route("**/api/v1/portal/sessions", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: [] }) }),
  );
}

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("app route collects Windows credentials before connecting", async ({ page }) => {
  await mockAuth(page);
  await page.context().route("**/api/v1/portal/applications/app-1/launch", (route) =>
    route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(LAUNCH) }),
  );
  await page.goto("/app/app-1");
  await expect(page.getByTestId("rdp-credential-form")).toBeVisible({ timeout: 10_000 });
  // Username/domain are resolved by the server for the selected host; only the password is typed.
  await expect(page.getByTestId("rdp-fixed-username")).toHaveText("LAB\\np-user1");
  await expect(page.getByTestId("rdp-fixed-host")).toHaveText("LAB-RDP-HOST");
  await expect(page.getByTestId("rdp-username")).toHaveCount(0);
  await expect(page.getByTestId("rdp-domain")).toHaveCount(0);
  await expect(page.getByTestId("rdp-password")).toHaveValue("");
  await expect(page.getByTestId("rdp-connect")).toBeDisabled();
  await expect(page.getByTestId("rdp-credential-form")).toContainText("رمز");
  await expect(page.getByTestId("rdp-application-name")).toHaveText("Lab RDP");
  expect(await page.locator('[aria-label="نمایشگر نشست RDP"]').count()).toBe(0);
  await page.getByTestId("rdp-password").fill("lab-secret");
  await expect(page.getByTestId("rdp-connect")).toBeEnabled();
  await expect(page.getByTestId("rdp-disconnect")).toHaveCount(0);
});

test("remoteapp mode shows isolated-app mode, configured program and host wallpaper stage", async ({ page }) => {
  await mockAuth(page);
  await page.context().route("**/api/v1/portal/applications/app-1/launch", (route) =>
    route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        ...LAUNCH,
        mode: "remoteapp",
        remoteApp: { program: "C:\\Windows\\System32\\charmap.exe", arguments: "", workingDirectory: "" },
        wallpaperUrl: `/api/v1/rdp/launches/${LAUNCH.launchId}/wallpaper`,
        application: { ...APPLICATION, name: "Character Map", kind: "application" },
      }),
    }),
  );
  await page.context().route(`**/api/v1/rdp/launches/${LAUNCH.launchId}/wallpaper`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/png",
      headers: { "cache-control": "private, max-age=300" },
      body: Buffer.from(PNG_BASE64, "base64"),
    }),
  );
  await page.goto("/app/app-1");
  await expect(page.getByTestId("rdp-credential-form")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("rdp-connect")).toContainText("برنامه");
  await expect(page.getByTestId("rdp-application-name")).toHaveText("Character Map");
  await expect(page.getByText("RemoteApp · C:\\Windows\\System32\\charmap.exe · 127.0.0.2:3389")).toBeVisible();
  const wallpaper = page.getByTestId("rdp-wallpaper");
  await expect(wallpaper).toBeVisible();
  await expect(wallpaper).toHaveAttribute("src", `/api/v1/rdp/launches/${LAUNCH.launchId}/wallpaper`);
  await expect(page.getByTestId("rdp-rail-toolbar")).toHaveCount(0);
});

test("launch failure shows an honest error with retry", async ({ page }) => {
  await mockAuth(page);
  let calls = 0;
  await page.context().route("**/api/v1/portal/applications/app-1/launch", (route) => {
    calls += 1;
    return route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "WINDOWS_ACCOUNT_NOT_SYNCED", message: "حساب ویندوزی کاربر همگام نیست" } }),
    });
  });
  await page.goto("/app/app-1");
  await expect(page.getByTestId("rdp-error")).toContainText("همگام نیست");
  await expect(page.getByTestId("rdp-retry")).toBeVisible();
  await page.getByTestId("rdp-retry").click();
  await expect.poll(() => calls).toBeGreaterThanOrEqual(2);
});

test("retired /rdp, /session and /handoff routes redirect to the portal", async ({ page }) => {
  await mockAuth(page);
  await mockPortalApis(page);
  for (const retired of ["/rdp/target-1", "/session/00000000-0000-4000-8000-000000000000", "/handoff"]) {
    await page.goto(retired);
    await expect.poll(() => new URL(page.url()).pathname).toBe("/");
    await expect(page.getByText("NetPlus User").first()).toBeVisible();
  }
});

test("admin navigation drops manual RDP targets and legacy multi-user pages", async ({ page }) => {
  await mockAuth(page, ["users.read", "hosts.read", "applications.read", "sessions.read"]);
  await page.context().route("**/api/v1/admin/hosts?**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ hosts: [], meta: { page: 1, pageSize: 100, total: 0 } }) }),
  );
  await page.context().route("**/api/v1/admin/host-pairings", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ pairings: [] }) }),
  );
  await page.goto("/admin/rdp");
  await expect.poll(() => new URL(page.url()).pathname).toBe("/admin/hosts");
  await expect(page.getByRole("link", { name: "میزبان‌ها" }).first()).toBeVisible();
  await expect(page.getByText("اهداف RDP")).toHaveCount(0);
  await expect(page.getByText("مدیریت چند کاربره")).toHaveCount(0);
});

test("users admin shows automatic Windows account sync status per host", async ({ page }) => {
  await mockAuth(page, ["users.read", "users.write"]);
  await page.context().route("**/api/v1/admin/users?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        users: [
          {
            id: "user-1",
            email: "ali@example.test",
            username: "ali",
            displayName: "Ali",
            status: "active",
            mustChangePassword: false,
            totpEnabled: false,
            createdAt: new Date().toISOString(),
            lastLoginAt: null,
            roleIds: ["role-1"],
            roleKeys: ["user"],
            groupIds: [],
            groupNames: [],
            activeSessions: 0,
            windowsPasswordVersion: 2,
            windowsAccounts: [
              {
                hostId: "host-1",
                hostName: "WIN-LAB",
                username: "ali",
                sid: "S-1-5-21-1-2-3-1001",
                domain: "TEST",
                disabledDesired: false,
                syncedPasswordVersion: 2,
                synced: true,
                lastSyncedAt: new Date().toISOString(),
                lastError: null,
              },
              {
                hostId: "host-2",
                hostName: "WIN-OFFLINE",
                username: "ali",
                sid: "S-1-5-21-9-9-9-1002",
                domain: "TEST",
                disabledDesired: false,
                syncedPasswordVersion: 1,
                synced: false,
                lastSyncedAt: null,
                lastError: "HOST_OFFLINE",
              },
            ],
          },
        ],
        meta: { page: 1, pageSize: 25, total: 1 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/roles", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ roles: [{ id: "role-1", key: "user", name: "User", permissions: [], is_system: true }] }) }),
  );
  await page.context().route("**/api/v1/admin/groups", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ groups: [] }) }),
  );
  await page.goto("/admin/users");
  const cell = page.getByTestId("user-windows-ali");
  await expect(cell).toContainText("WIN-LAB: ali");
  await expect(cell).toContainText("همگام");
  await expect(cell).toContainText("WIN-OFFLINE: ali");
  await expect(cell).toContainText("در انتظار همگام‌سازی رمز");
  await expect(cell).toContainText("HOST_OFFLINE");
});

test("users admin links an existing local Windows account to a portal user", async ({ page }) => {
  await mockAuth(page, ["users.read", "users.write", "hosts.read"]);
  let linkBody: unknown = null;
  await page.context().route("**/api/v1/admin/users?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        users: [
          {
            id: "user-1",
            email: "ali@example.test",
            username: "ali",
            displayName: "Ali",
            status: "active",
            mustChangePassword: false,
            totpEnabled: false,
            createdAt: new Date().toISOString(),
            lastLoginAt: null,
            roleIds: ["role-1"],
            roleKeys: ["user"],
            groupIds: [],
            groupNames: [],
            activeSessions: 0,
            windowsPasswordVersion: 1,
            windowsAccounts: [],
          },
        ],
        meta: { page: 1, pageSize: 25, total: 1 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/roles", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ roles: [{ id: "role-1", key: "user", name: "User", permissions: [], is_system: true }] }),
    }),
  );
  await page.context().route("**/api/v1/admin/groups", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ groups: [] }) }),
  );
  await page.context().route("**/api/v1/admin/hosts?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        hosts: [{ id: "host-1", name: "HOST-LAN", hostname: "Mobin", online: true }],
        meta: { page: 1, pageSize: 100, total: 1 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/hosts/host-1/windows-accounts", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        elevated: true,
        accounts: [
          {
            sid: "S-1-5-21-1-2-3-1017",
            username: "demouser",
            domain: "TEST",
            accountType: "local",
            enabled: true,
            description: "NetPlus portal user (Demo User)",
            local: true,
            groups: ["Users", "Remote Desktop Users"],
            administrators: false,
            remoteDesktopUsers: true,
            sessionIds: [],
            sessionStates: [],
            protectedReason: null,
          },
          {
            sid: "S-1-5-21-1-2-3-500",
            username: "Administrator",
            domain: "TEST",
            accountType: "local",
            enabled: false,
            description: "Built-in account",
            local: true,
            groups: ["Administrators"],
            administrators: true,
            remoteDesktopUsers: false,
            sessionIds: [],
            sessionStates: [],
            protectedReason: "BUILTIN_ADMINISTRATOR",
          },
        ],
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/users/user-1/windows-accounts", async (route) => {
    linkBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        account: {
          hostId: "host-1",
          hostName: "HOST-LAN",
          username: "demouser",
          sid: "S-1-5-21-1-2-3-1017",
          domain: "TEST",
          disabledDesired: false,
          syncedPasswordVersion: 0,
          synced: false,
          lastSyncedAt: null,
          lastError: null,
        },
      }),
    });
  });

  await page.goto("/admin/users");
  await page.getByTestId("user-windows-manage-ali").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("حساب ویندوزی کاربر");
  const accountPicker = dialog.locator("#link-windows-account");
  await expect(accountPicker).toBeVisible({ timeout: 10_000 });
  await accountPicker.click();
  await expect(page.getByRole("listbox")).toContainText("demouser");
  await expect(page.getByRole("listbox")).not.toContainText("Administrator");
  await accountPicker.fill("demouser");
  await page.getByRole("option", { name: /demouser/ }).click();
  await expect(accountPicker).toHaveValue("demouser");
  await dialog.getByTestId("user-windows-link-submit").click();
  await expect.poll(() => linkBody).toEqual({ hostId: "host-1", sid: "S-1-5-21-1-2-3-1017" });
  await expect(dialog).toContainText("HOST-LAN: demouser");
  await expect(dialog).toContainText("در انتظار همگام‌سازی رمز");
  await expect(page.getByText("حساب ویندوزی متصل شد")).toBeVisible();
});

test("link dialog marks accounts linked to other portal users and explains why none are free", async ({ page }) => {
  await mockAuth(page, ["users.read", "users.write", "hosts.read"]);
  const windowsAccount = (hostName: string, username: string, sid: string) => ({
    hostId: "host-1",
    hostName,
    username,
    sid,
    domain: "TEST",
    disabledDesired: false,
    syncedPasswordVersion: 1,
    synced: true,
    lastSyncedAt: new Date().toISOString(),
    lastError: null,
  });
  await page.context().route("**/api/v1/admin/users?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        users: [
          {
            id: "user-1",
            email: "ali@example.test",
            username: "ali",
            displayName: "Ali",
            status: "active",
            mustChangePassword: false,
            totpEnabled: false,
            createdAt: new Date().toISOString(),
            lastLoginAt: null,
            roleIds: ["role-1"],
            roleKeys: ["user"],
            groupIds: [],
            groupNames: [],
            activeSessions: 0,
            windowsPasswordVersion: 1,
            windowsAccounts: [windowsAccount("HOST-LAN", "ali", "S-1-5-21-1-2-3-1001")],
          },
        ],
        meta: { page: 1, pageSize: 25, total: 1 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/roles", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ roles: [{ id: "role-1", key: "user", name: "User", permissions: [], is_system: true }] }),
    }),
  );
  await page.context().route("**/api/v1/admin/groups", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ groups: [] }) }),
  );
  await page.context().route("**/api/v1/admin/hosts?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        hosts: [{ id: "host-1", name: "HOST-LAN", hostname: "Mobin", online: true }],
        meta: { page: 1, pageSize: 100, total: 1 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/hosts/host-1/windows-accounts", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        elevated: true,
        accounts: [
          {
            sid: "S-1-5-21-1-2-3-1001",
            username: "ali",
            domain: "TEST",
            accountType: "local",
            enabled: true,
            description: null,
            local: true,
            groups: ["Users"],
            administrators: false,
            remoteDesktopUsers: true,
            sessionIds: [],
            sessionStates: [],
            protectedReason: null,
            linkedUser: { id: "user-1", username: "ali", displayName: "Ali" },
          },
          {
            sid: "S-1-5-21-1-2-3-1002",
            username: "bob",
            domain: "TEST",
            accountType: "local",
            enabled: true,
            description: null,
            local: true,
            groups: ["Users"],
            administrators: false,
            remoteDesktopUsers: true,
            sessionIds: [],
            sessionStates: [],
            protectedReason: null,
            linkedUser: { id: "user-2", username: "bob", displayName: "Bob" },
          },
        ],
      }),
    }),
  );

  await page.goto("/admin/users");
  await page.getByTestId("user-windows-manage-ali").click();
  const dialog = page.getByRole("dialog");
  const accountPicker = dialog.locator("#link-windows-account");
  await expect(accountPicker).toBeVisible({ timeout: 10_000 });
  await accountPicker.click();
  const listbox = page.getByRole("listbox");
  await expect(listbox).toContainText("bob — متصل به Bob");
  await expect(listbox).not.toContainText("ali");
  await expect(page.getByRole("option", { name: /bob/ })).toHaveAttribute("aria-disabled", "true");
  await accountPicker.press("Escape");
  await expect(dialog.getByTestId("user-windows-link-empty")).toContainText("حساب آزادی برای اتصال نیست");
  await expect(dialog.getByTestId("user-windows-link-submit")).toBeDisabled();
});

test("new user form sends explicit opt-in to adopt an existing local Windows account", async ({ page }) => {
  await mockAuth(page, ["users.read", "users.write", "hosts.read"]);
  let createBody: Record<string, unknown> | null = null;
  await page.context().route("**/api/v1/admin/users?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        users: [],
        meta: { page: 1, pageSize: 25, total: 0 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/roles", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ roles: [{ id: "role-1", key: "user", name: "User", permissions: [], is_system: true }] }),
    }),
  );
  await page.context().route("**/api/v1/admin/groups", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ groups: [] }) }),
  );
  await page.context().route("**/api/v1/admin/users", async (route) => {
    if (route.request().method() !== "POST") {
      await route.fallback();
      return;
    }
    createBody = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        id: "user-2",
        windowsAccounts: [{ hostId: "host-1", hostName: "HOST-LAN", username: "demouser", sid: "S-1-5-21-1-2-3-1017" }],
      }),
    });
  });

  await page.goto("/admin/users");
  await page.getByRole("button", { name: /کاربر جدید/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#user-display-name").fill("Demo User");
  await dialog.locator("#user-username").fill("demouser");
  const adopt = dialog.getByRole("checkbox", { name: /اتصال به حساب ویندوزی موجود/ });
  await expect(adopt).toHaveAttribute("aria-checked", "false");
  await adopt.click();
  await expect(adopt).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: "ذخیره" }).click();
  await expect.poll(() => createBody).toMatchObject({
    username: "demouser",
    linkExistingWindowsAccount: true,
  });
});
