import { expect, test, type Page } from "@playwright/test";

/**
 * Real-server regression for the network settings panel: saving used to send
 * the GET view object (including updatedAt/updatedBy) and the strict API
 * schema rejected it with NETWORK_SETTINGS_INVALID.
 *
 * Runs only when E2E_ADMIN_PASSWORD is set (alongside a seeded admin).
 */

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? "admin";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD;

async function loginAsAdmin(page: Page): Promise<void> {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "ورود به نت پلاس" })).toBeVisible();
  await page.getByLabel("نام کاربری").fill(ADMIN_USERNAME);
  await page.getByLabel("رمز عبور").fill(ADMIN_PASSWORD!);
  await page.getByRole("button", { name: "ورود امن" }).click();
  await expect(page).toHaveURL(/\/admin/, { timeout: 20_000 });
}

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test.describe("network settings panel", () => {
  test.skip(!ADMIN_PASSWORD, "Set E2E_ADMIN_PASSWORD to run against the seeded admin.");

  test("saving the network settings sends the strict contract and succeeds", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/admin/settings");
    const panel = page.locator("section[aria-labelledby='network-settings-heading']");
    await expect(panel.locator("#network-bind-mode")).toBeVisible({ timeout: 20_000 });

    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().includes("/api/v1/admin/network-settings") &&
        response.request().method() === "PUT",
    );
    await panel.getByRole("button", { name: "ذخیره" }).click();
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    const body = response.request().postDataJSON() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      "bindMode",
      "firewallOptIn",
      "httpPort",
      "publicOrigin",
      "tlsPort",
    ]);
    await expect(panel).not.toContainText("NETWORK_SETTINGS_INVALID");
    await expect(page.getByText("تنظیمات شبکه ذخیره شد")).toBeVisible();
  });
});
