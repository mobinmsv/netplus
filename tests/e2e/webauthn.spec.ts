import { expect, test } from "@playwright/test";

/**
 * Uses Chromium's CDP virtual authenticator: no real hardware is required, but
 * the browser still produces genuine WebAuthn attestation/assertion responses
 * that the server verifies with @simplewebauthn/server.
 *
 * The dedicated config starts a disposable seeded API on localhost.
 */
const ADMIN_USERNAME = "admin";
const ADMIN_PASSWORD = "E2E!Admin2026";
const USER_PASSWORD = "E2E!Passkey2026";
const PASSKEY_LABEL = "پاسکی تست";

test("adds a passkey with a virtual authenticator and signs in without a password", async (
  { page, request, browserName },
  testInfo,
) => {
  test.skip(testInfo.config.metadata?.webauthn !== true, "Run with: pnpm e2e:webauthn");
  test.skip(browserName !== "chromium", "CDP virtual authenticator requires Chromium");

  const stamp = Date.now();
  const email = `e2e.passkey.${stamp}@netplus.test`;
  const username = `e2e_passkey_${stamp}`;
  let userId: string | undefined;

  const adminLogin = await request.post("/api/v1/auth/login", {
    data: { identifier: ADMIN_USERNAME, password: ADMIN_PASSWORD },
  });
  expect(adminLogin.ok(), await adminLogin.text()).toBeTruthy();
  const adminState = await request.storageState();
  const csrf = adminState.cookies.find((cookie) => cookie.name === "np_csrf")?.value;
  expect(csrf).toBeTruthy();
  const headers = { "x-csrf-token": csrf! };

  try {
    const rolesResponse = await request.get("/api/v1/admin/roles");
    expect(rolesResponse.ok(), await rolesResponse.text()).toBeTruthy();
    const roles = (await rolesResponse.json()) as { roles: { id: string; key: string }[] };
    const userRole = roles.roles.find((role) => role.key === "user");
    expect(userRole).toBeTruthy();

    const userResponse = await request.post("/api/v1/admin/users", {
      headers,
      data: {
        username,
        displayName: "E2E Passkey User",
        password: USER_PASSWORD,
        roleId: userRole!.id,
        groupIds: [],
        status: "active",
        mustChangePassword: false,
      },
    });
    expect(userResponse.ok(), await userResponse.text()).toBeTruthy();
    userId = ((await userResponse.json()) as { id: string }).id;

    // Password login still works and is unchanged.
    await page.goto("/login");
    await page.getByLabel("نام کاربری").fill(username);
    await page.getByLabel("رمز عبور").fill(USER_PASSWORD);
    await page.getByRole("button", { name: "ورود امن" }).click();
    await expect(page.getByRole("heading", { name: "برنامه‌های شما" })).toBeVisible({ timeout: 15_000 });

    // Attach a virtual platform authenticator to this page.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        ctap2Version: "ctap2_1",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    expect(authenticatorId).toBeTruthy();

    await page.goto("/profile");
    await expect(page.getByRole("heading", { name: "ورود بدون رمز با پاسکی" })).toBeVisible();
    await page.getByLabel("نام این پاسکی").fill(PASSKEY_LABEL);
    await page.getByRole("button", { name: "افزودن پاسکی" }).click();

    const credentialItem = page.locator("li").filter({ hasText: PASSKEY_LABEL });
    await expect(credentialItem).toBeVisible({ timeout: 15_000 });

    const listed = await page.evaluate(async () => {
      const response = await fetch("/api/v1/auth/webauthn/credentials", { credentials: "include" });
      return (await response.json()) as { credentials: { label: string }[] };
    });
    expect(listed.credentials).toHaveLength(1);
    expect(listed.credentials[0]!.label).toBe(PASSKEY_LABEL);

    // Sign out, then sign in with the passkey only (no password, no TOTP).
    await page.getByRole("button", { name: "خروج از حساب" }).click();
    await expect(page).toHaveURL(/\/login/);
    // Navigate with a distinct URL so the login page starts with a null
    // location state (a reload of /login can preserve the previous
    // "return to /profile" state).
    await page.goto("/login?e2e=passkey");
    await page.getByLabel("نام کاربری").fill(username);
    await page.getByRole("button", { name: "ورود با پاسکی" }).click();
    await expect(page.getByRole("heading", { name: "برنامه‌های شما" })).toBeVisible({ timeout: 15_000 });

    const passkeyAudit = await request.get("/api/v1/admin/audit?q=auth.passkey_login&pageSize=50");
    expect(passkeyAudit.ok(), await passkeyAudit.text()).toBeTruthy();
    const audit = (await passkeyAudit.json()) as { meta: { total: number } };
    expect(audit.meta.total).toBeGreaterThanOrEqual(1);

    // Remove the passkey from the profile page.
    await page.goto("/profile");
    const removable = page.locator("li").filter({ hasText: PASSKEY_LABEL });
    await removable.getByRole("button", { name: /حذف پاسکی/ }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "حذف پاسکی" }).click();
    await expect(page.locator("li").filter({ hasText: PASSKEY_LABEL })).toHaveCount(0);

    const empty = await page.evaluate(async () => {
      const response = await fetch("/api/v1/auth/webauthn/credentials", { credentials: "include" });
      return (await response.json()) as { credentials: unknown[] };
    });
    expect(empty.credentials).toHaveLength(0);

    const removalAudit = await request.get("/api/v1/admin/audit?q=auth.passkey_removed&pageSize=50");
    expect(((await removalAudit.json()) as { meta: { total: number } }).meta.total).toBeGreaterThanOrEqual(1);

    // The virtual authenticator must have produced a real counter-bearing
    // credential row while it existed; the API no longer exposes it after
    // deletion, so this is asserted through the successful ceremony above.
  } finally {
    if (userId) await request.delete(`/api/v1/admin/users/${userId}`, { headers });
  }
});
