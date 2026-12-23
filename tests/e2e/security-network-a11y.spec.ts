import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * Focused axe check for the SEC-002/SEC-003 network policy panel. The full
 * route sweep is intentionally not run here; this test is gated on a seeded API
 * and skips instead of pretending to pass when the control plane is absent.
 */

const WCAG_22_A_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

function envValue(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  try {
    const line = readFileSync(join(process.cwd(), ".env"), "utf8")
      .split(/\r?\n/)
      .find((entry) => entry.trim().startsWith(`${key}=`));
    return line?.slice(line.indexOf("=") + 1).trim();
  } catch {
    return undefined;
  }
}

const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? envValue("SEED_ADMIN_USERNAME") ?? "admin";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? envValue("SEED_ADMIN_PASSWORD");

test.skip(!ADMIN_PASSWORD, "Set E2E_ADMIN_PASSWORD (or a local .env SEED_ADMIN_PASSWORD) to run the security-page axe check.");
test.use({ trace: "off", reducedMotion: "reduce" });

async function requireApi(request: APIRequestContext): Promise<void> {
  const response = await request.get("/api/v1/public/branding").catch(() => null);
  test.skip(!response?.ok(), "Control plane API is not reachable; the security-page axe check did not run.");
}

async function audit(page: Page, label: string): Promise<void> {
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--background").trim().length > 0, undefined, { timeout: 10_000 });
  await page.addStyleTag({ content: "*,*::before,*::after{background-image:none!important;animation:none!important;transition:none!important}" });
  const results = await new AxeBuilder({ page }).withTags(WCAG_22_A_AA).analyze();
  const blocking = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
  await test.info().attach(`axe-${label}.json`, {
    body: JSON.stringify({ url: page.url(), violations: results.violations, incomplete: results.incomplete }, null, 2),
    contentType: "application/json",
  });
  expect(
    blocking.map((violation) => `${violation.id} (${violation.impact}): ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`),
    `Axe found serious/critical WCAG 2.2 A/AA violations on ${label}`,
  ).toEqual([]);
}

test("security network policy panel has no serious/critical WCAG 2.2 A/AA violations", async ({ page, request }) => {
  await requireApi(request);
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "ورود به نت پلاس" })).toBeVisible();
  await page.getByLabel("نام کاربری").fill(ADMIN_USERNAME);
  await page.getByLabel("رمز عبور").fill(ADMIN_PASSWORD!);
  await page.getByRole("button", { name: "ورود امن" }).click();
  await expect(page).toHaveURL(/\/admin/, { timeout: 20_000 });
  await page.goto("/admin/security");
  await expect(page.getByRole("heading", { name: "کنترل دسترسی شبکه" })).toBeVisible();
  await expect(page.getByLabel("حالت سیاست IP")).toBeVisible();
  await expect(page.getByLabel("فهرست CIDR")).toBeVisible();
  await audit(page, "admin-security-network");
});
