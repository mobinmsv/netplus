import { expect, test, type Page } from "@playwright/test";

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

const BRANDING = {
  organizationName: "NetPlus",
  logoUrl: "",
  primaryColor: "#3b82f6",
  theme: "lapis",
  defaultLocale: "fa",
  announcement: "",
  maintenanceMode: false,
  footerText: "NetPlus",
  footerUrl: "",
  footerLogoUrl: "",
  loginTitle: "",
  loginSubtitle: "",
  bootTitle: "",
  bootSubtitle: "",
  copyrightText: "",
};

async function mockPublic(page: Page) {
  await page.context().addInitScript(() => {
    localStorage.setItem("np.locale", "fa");
    localStorage.setItem("np.theme", "lapis");
  });
  await page.context().route("**/api/v1/public/branding", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ branding: BRANDING }) }),
  );
  await page.context().route("**/api/v1/auth/oidc/status", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ configured: false }) }),
  );
  await page.context().route("**/api/v1/auth/directory/status", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ enabled: false, providerName: null }) }),
  );
}

test("login page explains the product in plain language and lets users reveal the password", async ({ page }) => {
  await mockPublic(page);
  await page.context().route("**/api/v1/auth/me", (route) =>
    route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAUTHORIZED" } }) }),
  );
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "ورود به نت پلاس" })).toBeVisible();
  await expect(page.getByText("رایانه و برنامه‌های سازمان، همیشه در دسترس شما")).toBeVisible();
  const password = page.locator("#password");
  await password.fill("sample-password");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "نمایش رمز" }).click();
  await expect(password).toHaveAttribute("type", "text");
  const hide = page.getByRole("button", { name: "پنهان‌کردن رمز" });
  await expect(hide).toHaveAttribute("aria-pressed", "true");
  await hide.click();
  await expect(password).toHaveAttribute("type", "password");
});

test("portal shows a plain-language quick guide and clear empty state", async ({ page }) => {
  await mockPublic(page);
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
          displayName: "سارا احمدی",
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
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ applications: [], categories: [] }) }),
  );
  await page.context().route("**/api/v1/portal/sessions", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: [] }) }),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "برنامه‌های شما" })).toBeVisible();
  await expect(page.getByText("راهنمای سریع استفاده")).toBeVisible();
  await page.getByText("راهنمای سریع استفاده").click();
  await expect(page.getByText("برنامه یا دسکتاپ موردنیاز را از فهرست انتخاب کنید.")).toBeVisible();
  await expect(page.getByText("هنوز برنامه‌ای به شما تخصیص داده نشده است.")).toBeVisible();
});
