import { expect, test } from "@playwright/test";

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@netplus.local";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD;
const USER_PASSWORD = process.env.E2E_USER_PASSWORD ?? "E2E!User2026";

test.skip(!ADMIN_PASSWORD, "Set E2E_ADMIN_PASSWORD to run the browser E2E test against a seeded server.");

test("admin creates an application and a user sees only that assigned app in the portal", async ({ page, request }) => {
  const stamp = Date.now();
  const userEmail = `e2e.user.${stamp}@netplus.local`;
  const appName = `E2E_App_${stamp}`;
  let userId: string | undefined;
  let appId: string | undefined;
  let assignmentId: string | undefined;

  const login = await request.post("/api/v1/auth/login", { data: { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  expect(login.ok(), await login.text()).toBeTruthy();
  const state = await request.storageState();
  const csrf = state.cookies.find((cookie) => cookie.name === "np_csrf")?.value;
  expect(csrf).toBeTruthy();
  const headers = { "x-csrf-token": csrf! };

  try {
    const roles = await request.get("/api/v1/admin/roles");
    expect(roles.ok()).toBeTruthy();
    const roleBody = (await roles.json()) as { roles: { id: string; key: string }[] };
    const userRole = roleBody.roles.find((role) => role.key === "user");
    expect(userRole).toBeTruthy();

    const userResponse = await request.post("/api/v1/admin/users", {
      headers,
      data: {
        email: userEmail,
        username: `e2e_${stamp}`,
        displayName: "E2E Portal User",
        password: USER_PASSWORD,
        roleId: userRole!.id,
        groupIds: [],
        status: "active",
        mustChangePassword: false,
      },
    });
    expect(userResponse.ok(), await userResponse.text()).toBeTruthy();
    userId = ((await userResponse.json()) as { id: string }).id;

    const appResponse = await request.post("/api/v1/admin/applications", {
      headers,
      data: {
        name: appName,
        description: "Created by the Playwright E2E test",
        kind: "application",
        executablePath: "C:\\Windows\\System32\\charmap.exe",
        arguments: "",
        workingDirectory: "",
        environment: {},
        icon: "",
        category: "E2E",
        hostId: null,
        enabled: true,
        instanceLimit: 1,
        sessionTimeoutSeconds: 3600,
        idleTimeoutSeconds: 900,
        reuseSessions: false,
        policy: {},
        schedule: null,
      },
    });
    expect(appResponse.ok(), await appResponse.text()).toBeTruthy();
    appId = ((await appResponse.json()) as { id: string }).id;

    const assignmentResponse = await request.post(`/api/v1/admin/applications/${appId}/assignments`, {
      headers,
      data: { applicationId: appId, principalType: "user", principalId: userId, effect: "allow", policyOverrides: {} },
    });
    expect(assignmentResponse.ok(), await assignmentResponse.text()).toBeTruthy();
    assignmentId = ((await assignmentResponse.json()) as { id: string }).id;

    await page.goto("/login");
    await page.getByLabel("ایمیل یا نام کاربری").fill(userEmail);
    await page.getByLabel("رمز عبور").fill(USER_PASSWORD);
    await page.getByRole("button", { name: "ورود امن" }).click();

    await expect(page.getByRole("heading", { name: "برنامه‌های شما" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("heading", { name: appName })).toBeVisible();
    // The user must not receive an admin surface.
    await expect(page.getByRole("button", { name: "مرکز مدیریت" })).toHaveCount(0);
  } finally {
    if (appId) {
      if (assignmentId) await request.delete(`/api/v1/admin/applications/${appId}/assignments/${assignmentId}`, { headers });
      await request.delete(`/api/v1/admin/applications/${appId}`, { headers });
    }
    if (userId) await request.delete(`/api/v1/admin/users/${userId}`, { headers });
    await request.dispose();
  }
});
