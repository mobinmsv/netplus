import { expect, test, type Page } from "@playwright/test";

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

async function mockProfile(page: Page) {
  await page.context().addInitScript(() => {
    localStorage.setItem("np.locale", "fa");
    localStorage.setItem("np.theme", "lapis");
  });
  await page.context().route("**/api/v1/auth/me", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: USER }) }),
  );
  await page.context().route("**/api/v1/auth/oidc/identities", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ identities: [], canUnlink: true }) }),
  );
  await page.context().route("**/api/v1/auth/webauthn/credentials", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ credentials: [] }) }),
  );
}

const SETUP = {
  secret: "JBSWY3DPEHPK3PXP",
  otpauthUri: "otpauth://totp/NetPlus:user%40example.test?secret=JBSWY3DPEHPK3PXP&issuer=NetPlus",
};

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("MFA setup shows a scannable QR code and keeps the manual secret", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await mockProfile(page);
  await page.context().route("**/api/v1/auth/mfa/setup", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(SETUP) }),
  );
  await page.goto("/profile");
  await page.getByRole("button", { name: "فعال‌سازی" }).click();
  const qr = page.getByTestId("mfa-qr");
  await expect(qr).toBeVisible({ timeout: 10_000 });
  await expect(qr).toHaveAttribute("alt", "بارکد QR برای اسکن در برنامه‌ی احراز هویت");
  const loaded = await qr.evaluate((img) => (img as HTMLImageElement).naturalWidth);
  expect(loaded).toBeGreaterThan(100);
  const src = await qr.getAttribute("src");
  expect(src?.startsWith("data:image/png;base64,")).toBe(true);
  await expect(page.getByTestId("mfa-secret")).toHaveText(SETUP.secret);
  await expect(page.getByTestId("mfa-otpauth-uri")).toContainText("otpauth://totp/");
  await expect(page.locator("#mfa-enable-code")).toBeVisible();
  expect(errors).toEqual([]);
});
