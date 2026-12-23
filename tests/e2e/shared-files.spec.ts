import { expect, test, type Page } from "@playwright/test";

const LIMITS = {
  maxFileSizeMb: 100,
  folderQuotaMb: 1024,
  orgQuotaMb: 4096,
  trashRetentionDays: 30,
};

const FOLDER = {
  id: "folder-1",
  name: "اسناد تیم",
  visibility: "org",
  ownerId: "user-1",
  role: "write",
  quotaBytes: 1024 * 1024 * 1024,
  usedBytes: 2048,
  fileCount: 0,
  createdAt: new Date().toISOString(),
};

async function mockAuth(page: Page, permissions: string[]) {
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
          id: "user-1",
          orgId: "org-1",
          email: "admin@example.test",
          username: "admin",
          displayName: permissions.length > 1 ? "مدیر آزمایشی" : "کاربر آزمایشی",
          status: "active",
          mustChangePassword: false,
          totpEnabled: false,
          roleKeys: permissions.length > 1 ? ["super_admin"] : ["user"],
          permissions,
        },
      }),
    }),
  );
}

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("admin assigns a host folder through the folder picker without typing a path", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await mockAuth(page, ["files.read", "files.manage", "hosts.read", "users.read"]);
  await page.context().route(/\/api\/v1\/admin\/host-folders$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ grants: [] }) }),
  );
  await page.context().route(/\/api\/v1\/admin\/hosts\?/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        hosts: [{ id: "host-1", name: "HOST-LAN", online: true }],
        meta: { page: 1, pageSize: 100, total: 1 },
      }),
    }),
  );
  await page.context().route(/\/api\/v1\/admin\/users\?/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        users: [{ id: "user-1", username: "ali", displayName: "Ali", email: "ali@example.test" }],
        meta: { page: 1, pageSize: 200, total: 1 },
      }),
    }),
  );
  const folderRequests: (string | null)[] = [];
  await page.context().route(/\/api\/v1\/admin\/hosts\/host-1\/folders/, (route) => {
    const requested = new URL(route.request().url()).searchParams.get("path");
    folderRequests.push(requested);
    const listing = requested
      ? { path: "C:\\Users", parent: "C:\\", entries: [{ name: "ali", path: "C:\\Users\\ali" }], truncated: false }
      : { path: "", parent: null, entries: [{ name: "Users", path: "C:\\Users" }], truncated: false };
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ listing }),
    });
  });

  await page.goto("/admin/shared-files");
  await expect(page.getByTestId("shared-pick-folder")).toBeVisible();
  await expect(page.getByRole("heading", { name: "فایل‌های اشتراکی", level: 1 })).toBeVisible();

  await page.getByTestId("shared-pick-folder").click();
  await expect(page.getByTestId("host-folder-picker-current")).toContainText("ریشه‌ی درایوها");
  await page.getByRole("button", { name: "Users" }).click();
  await expect(page.getByTestId("host-folder-picker-current")).toContainText("C:\\Users");
  await page.getByTestId("host-folder-picker-select").click();
  await expect(page.getByTestId("shared-root-path")).toHaveValue("C:\\Users");
  expect(folderRequests).toEqual([null, "C:\\Users"]);
  expect(errors).toEqual([]);
});

test("portal shared-files page lists the user's folders and host grants", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await mockAuth(page, ["files.read"]);
  await page.context().route(/\/api\/v1\/portal\/shared-folders$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ folders: [FOLDER], limits: LIMITS }),
    }),
  );
  await page.context().route(/\/api\/v1\/portal\/shared-folders\/folder-1\/files$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ folder: FOLDER, files: [], limits: LIMITS }),
    }),
  );
  await page.context().route(/\/api\/v1\/portal\/host-folders$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ grants: [] }) }),
  );

  await page.goto("/files");
  await expect(page.getByRole("heading", { name: "فایل‌های اشتراکی", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: /اسناد تیم.*فایل/ })).toBeVisible();
  await expect(page.getByText("هنوز فایلی در این پوشه نیست.")).toBeVisible();
  await expect(page.getByTestId("shared-create-open")).toBeVisible();
  expect(errors).toEqual([]);
});

test("desktop application editor exposes the assigned Windows account selector", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await mockAuth(page, ["applications.read", "applications.write", "users.read", "hosts.read"]);
  await page.context().route(/\/api\/v1\/admin\/hosts\?/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ hosts: [{ id: "host-1", name: "HOST-LAN", online: true }], meta: { page: 1, pageSize: 100, total: 1 } }),
    }),
  );
  await page.context().route(/\/api\/v1\/admin\/users\?/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        users: [
          { id: "user-1", username: "ali", displayName: "Ali Admin", email: "ali@example.test" },
          { id: "user-2", username: "sara", displayName: "Sara Accountant", email: "sara@example.test" },
        ],
        meta: { page: 1, pageSize: 200, total: 2 },
      }),
    }),
  );
  await page.context().route(/\/api\/v1\/admin\/groups$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ groups: [] }) }),
  );
  await page.goto("/admin/applications/new?kind=desktop");
  await expect(page.getByLabel("حساب ویندوزی اجراکننده")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/برای دسکتاپ اشتراکی، حساب ویندوزی کاربر انتخاب‌شده/)).toBeVisible();
  expect(errors).toEqual([]);
});
