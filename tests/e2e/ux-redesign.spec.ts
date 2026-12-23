import { expect, test, type Page } from "@playwright/test";

/**
 * Product UX flows (mocked API): personal computers, one-click pairing with
 * step-up, automatic-discovery hosts page (no PowerShell onboarding), scalable
 * application list, and the searchable combobox in the application editor.
 */

const NOW = new Date().toISOString();
const SOON = new Date(Date.now() + 10 * 60_000).toISOString();
const PAIRING_ID = "11111111-1111-4111-8111-111111111111";

const RDP_READINESS = {
  hostId: "host-personal",
  online: true,
  address: "127.0.0.1",
  port: 3389,
  certificateSha256: "ab".repeat(32),
  managementElevated: true,
  remoteAppSyncOk: true,
  remoteAppSyncedPaths: ["C:\\Windows\\System32\\notepad.exe"],
  remoteAppSyncError: null,
  rdpError: null,
  reportedAt: NOW,
  rdpReady: true,
  remoteAppReady: true,
};

const ALL_PERMISSIONS = [
  "users.read",
  "users.write",
  "groups.write",
  "roles.write",
  "applications.read",
  "applications.write",
  "assignments.read",
  "assignments.write",
  "hosts.read",
  "hosts.enroll",
  "hosts.discover",
  "sessions.read",
  "sessions.manage",
  "audit.read",
  "security.read",
  "reports.read",
  "settings.read",
];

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

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("portal user adds a personal computer and inspects auto-discovered apps", async ({ page }) => {
  await mockAuth(page);
  const computer = {
    id: "computer-1",
    name: "OWNER-PC",
    hostname: "owner-pc",
    os: "Windows 11",
    version: "0.1.0",
    online: true,
    maintenance: false,
    connectedAt: NOW,
    lastSeenAt: NOW,
    createdAt: NOW,
    inventoryCount: 2,
    inventoryScannedAt: NOW,
    windowsAccountReady: false,
    activeSessions: 0,
    rdpReadiness: { ...RDP_READINESS, hostId: "computer-1" },
  };
  const inventory = {
    apps: [
      { name: "Notepad", executablePath: "C:\\Windows\\System32\\notepad.exe", version: "11.0", publisher: "Microsoft" },
      { name: "Calculator", executablePath: "C:\\Windows\\System32\\calc.exe", version: "11.0", publisher: "Microsoft" },
    ],
    scannedAt: NOW,
  };
  await page.context().route("**/api/v1/portal/computers", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ computers: [computer] }) }),
  );
  await page.context().route("**/api/v1/portal/computers/computer-1", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ computer, inventory }) }),
  );
  let reauthCalls = 0;
  await page.context().route("**/api/v1/auth/reauth", (route) => {
    reauthCalls += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, reauthAt: NOW }) });
  });

  await page.goto("/computers");
  await expect(page.getByRole("heading", { name: "رایانه‌های من" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("computer-computer-1")).toContainText("OWNER-PC");
  await expect(page.getByTestId("computer-computer-1")).toContainText("در انتظار همگام‌سازی");

  // Auto-discovered inventory opens with recognizable rows and local search.
  await page.getByRole("button", { name: "برنامه‌های کشف‌شده" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Notepad");
  await expect(dialog).toContainText("Calculator");
  await dialog.getByLabel("جست‌وجوی برنامه‌های کشف‌شده").fill("calc");
  await expect(dialog).toContainText("Calculator");
  await expect(dialog).not.toContainText("Notepad");
  await dialog.getByRole("button", { name: "بستن" }).last().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Every portal account can prepare its Windows account with a fresh step-up.
  await page.getByRole("button", { name: "آماده‌سازی حساب ویندوز" }).click();
  const stepUp = page.getByRole("dialog");
  await expect(stepUp).toContainText("تأیید هویت تازه");
  await stepUp.locator('input[type="password"]').fill("Secret!Pass2026");
  await stepUp.getByRole("button", { name: "تأیید" }).click();
  await expect.poll(() => reauthCalls).toBe(1);

  // Add-computer guide is installer/pairing based and never asks for PowerShell.
  await page.getByTestId("computers-add").click();
  const addDialog = page.getByRole("dialog");
  await expect(addDialog).toContainText("افزودن رایانه به نت‌پلاس");
  await expect(addDialog).toContainText("NetPlus Host Agent");
  await expect(addDialog).not.toContainText(/powershell|start-host-agent|configure-host-agent/i);
});

test("pairing approval works for a portal user, retries after step-up and hides organization scope", async ({ page }) => {
  await mockAuth(page);
  let approveCalls = 0;
  let reauthCalls = 0;
  const pairing = {
    pairing: {
      id: PAIRING_ID,
      name: "OWNER-PC",
      hostname: "owner-pc",
      os: "Windows 11 Test",
      version: "0.1.0",
      status: "pending",
      createdAt: NOW,
      expiresAt: SOON,
      approvedAt: null,
      hostId: null,
    },
    pending: true,
    canApprove: true,
    canEnrollOrganization: false,
  };
  await page.context().route(`**/api/v1/host-pairings/${PAIRING_ID}`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(pairing) }),
  );
  await page.context().route(`**/api/v1/host-pairings/${PAIRING_ID}/approve`, (route) => {
    approveCalls += 1;
    if (reauthCalls === 0) {
      return route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "STEP_UP_REQUIRED", message: "برای این عملیات دوباره وارد شوید" } }),
      });
    }
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, hostId: "host-new", hostName: "OWNER-PC", scope: "personal", ownerUserId: "user-1" }),
    });
  });
  await page.context().route("**/api/v1/auth/reauth", (route) => {
    reauthCalls += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, reauthAt: NOW }) });
  });

  await page.goto(`/pair/${PAIRING_ID}`);
  await expect(page.getByRole("heading", { name: "تأیید افزودن رایانه" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("OWNER-PC").first()).toBeVisible();
  await expect(page.getByTestId("pair-approve-organization")).toHaveCount(0);

  await page.getByTestId("pair-approve-personal").click();
  const stepUp = page.getByRole("dialog");
  await expect(stepUp).toContainText("تأیید هویت تازه");
  await stepUp.locator('input[type="password"]').fill("Secret!Pass2026");
  await stepUp.getByRole("button", { name: "تأیید" }).click();

  await expect(page.getByTestId("pair-approved")).toContainText("OWNER-PC", { timeout: 10_000 });
  await expect(page.getByTestId("pair-approved")).toContainText("رایانه‌ی شخصی");
  expect(approveCalls).toBe(2);
  expect(reauthCalls).toBe(1);
});

test("admin hosts page surfaces pending pairings, ownership and auto-discovery without PowerShell", async ({ page }) => {
  await mockAuth(page, ALL_PERMISSIONS);
  const personal = {
    id: "host-personal",
    name: "OWNER-PC",
    hostname: "owner-pc",
    os: "Windows 11",
    version: "0.1.0",
    status: "online",
    maintenance: false,
    weight: 1,
    last_seen_at: NOW,
    connected_at: NOW,
    created_at: NOW,
    active_sessions: 1,
    online: true,
    inventoryCount: 2,
    inventoryScannedAt: NOW,
    owner_user_id: "user-owner",
    owner_name: "علی رضایی",
    owner_username: "ali",
    rdpReadiness: { ...RDP_READINESS, hostId: "host-personal" },
  };
  const shared = {
    ...personal,
    id: "host-shared",
    name: "ORG-SHARED",
    hostname: "org-shared",
    owner_user_id: null,
    owner_name: null,
    owner_username: null,
    online: false,
    active_sessions: 0,
    inventoryCount: 0,
    inventoryScannedAt: null,
    rdpReadiness: null,
  };
  await page.context().route("**/api/v1/admin/hosts?page=*", (route) => {
    const url = new URL(route.request().url());
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const all = [personal, shared];
    const hosts = q ? all.filter((host) => `${host.name} ${host.hostname} ${host.owner_username ?? ""}`.toLowerCase().includes(q)) : all;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ hosts, meta: { page: 1, pageSize: 12, total: hosts.length } }),
    });
  });
  await page.context().route("**/api/v1/admin/host-pairings", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        pairings: [
          {
            id: "pair-pending-1",
            name: "NEW-LAPTOP",
            hostname: "new-laptop",
            os: "Windows 11",
            version: "0.1.0",
            status: "pending",
            createdAt: NOW,
            expiresAt: SOON,
            approvedAt: null,
            hostId: null,
          },
        ],
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/hosts/host-personal/inventory", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        inventory: {
          apps: [
            { name: "Notepad", executablePath: "C:\\Windows\\System32\\notepad.exe", version: "11.0", publisher: "Microsoft" },
            { name: "File Explorer", executablePath: "C:\\Windows\\explorer.exe", version: "11.0", publisher: "Microsoft" },
          ],
          scannedAt: NOW,
        },
      }),
    }),
  );

  await page.goto("/admin/hosts");
  await expect(page.getByRole("heading", { name: "میزبان‌های ویندوز" })).toBeVisible({ timeout: 10_000 });
  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toMatch(/powershell|start-host-agent|configure-host-agent|enrollment token/i);

  // Pending pairing requests are approvable inline as organization hosts.
  await expect(page.getByTestId("pending-pairings")).toContainText("NEW-LAPTOP");
  await expect(page.getByTestId("pending-pairings").getByRole("button", { name: /تأیید سازمانی/ })).toBeVisible();

  // Ownership is visible and the auto-discovery timestamp is shown without a manual scan CTA.
  const personalCard = page.getByTestId("host-host-personal");
  await expect(personalCard).toContainText("شخصی · علی رضایی");
  await expect(personalCard).toContainText("کشف خودکار برنامه‌ها");
  await expect(page.getByTestId("host-host-shared")).toContainText("سازمانی");

  // Inventory dialog shows discovered apps with icons/glyph tiles and search.
  await personalCard.getByRole("button", { name: "فهرست برنامه‌ها" }).click();
  const inventoryDialog = page.getByRole("dialog");
  await expect(inventoryDialog).toContainText("برنامه‌های کشف‌شده روی OWNER-PC");
  await expect(inventoryDialog).toContainText("Notepad");
  await expect(inventoryDialog).toContainText("File Explorer");
  await inventoryDialog.getByRole("button", { name: "بستن" }).last().click();

  // Add host uses the guided installer/pairing dialog.
  await page.getByTestId("hosts-add").click();
  const addDialog = page.getByRole("dialog");
  await expect(addDialog).toContainText("افزودن رایانه به نت‌پلاس");
  await expect(addDialog).toContainText("NetPlus Host Agent");
  await expect(addDialog).not.toContainText(/powershell|توکن/i);
});

test("applications list paginates, searches and clears server-side filters", async ({ page }) => {
  await mockAuth(page, ["applications.read", "applications.write"]);
  const requests: URL[] = [];
  await page.context().route("**/api/v1/admin/applications?*", (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const pageNumber = Number(url.searchParams.get("page") ?? "1");
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const category = url.searchParams.get("category") ?? "";
    const makeApp = (index: number) => ({
      id: `app-${index}`,
      name: q ? `RDP App ${index}` : `App ${index}`,
      description: "test",
      kind: "application",
      executable_path: `C:\\Apps\\app${index}.exe`,
      arguments: "",
      working_directory: "",
      environment: {},
      icon: "",
      category: category || "عمومی",
      host_id: null,
      host_name: null,
      enabled: true,
      instance_limit: 1,
      session_timeout_seconds: 3600,
      idle_timeout_seconds: 900,
      reuse_sessions: false,
      policy: {},
      schedule: null,
      assignment_count: index % 3,
      active_sessions: 0,
      created_at: NOW,
      updated_at: NOW,
    });
    if (q) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ applications: [makeApp(21)], categories: ["عمومی", "RDP"], meta: { page: 1, pageSize: 20, total: 1 } }),
      });
    }
    if (category) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ applications: [makeApp(22)], categories: ["عمومی", "RDP"], meta: { page: 1, pageSize: 20, total: 1 } }),
      });
    }
    const start = (pageNumber - 1) * 20 + 1;
    const count = pageNumber === 1 ? 20 : 5;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        applications: Array.from({ length: count }, (_, offset) => makeApp(start + offset)),
        categories: ["عمومی", "RDP"],
        meta: { page: pageNumber, pageSize: 20, total: 25 },
      }),
    });
  });

  await page.goto("/admin/applications");
  await expect(page.getByRole("heading", { name: "برنامه‌های منتشرشده" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("۱–۲۰ از ۲۵ برنامه")).toBeVisible();
  await expect(page.getByText("App 1", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "صفحه‌ی بعد" }).click();
  await expect(page.getByText("۲۱–۲۵ از ۲۵ برنامه")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("App 21", { exact: true })).toBeVisible();

  await page.getByLabel("جست‌وجوی برنامه‌ها").fill("RDP");
  await expect(page.getByText("RDP App 21")).toBeVisible({ timeout: 10_000 });
  const searchRequest = requests.at(-1)!;
  expect(searchRequest.searchParams.get("q")).toBe("RDP");
  expect(searchRequest.searchParams.get("page")).toBe("1");

  // Category filter resets to page 1 and is clearable in one click.
  await page.getByLabel("جست‌وجوی برنامه‌ها").fill("");
  await page.getByRole("button", { name: "RDP", exact: true }).click();
  await expect.poll(() => requests.at(-1)!.searchParams.get("category")).toBe("RDP");
  await page.getByRole("button", { name: "پاک‌کردن فیلترها" }).first().click();
  await expect.poll(() => requests.at(-1)!.searchParams.get("category")).toBeNull();
  await expect.poll(() => requests.at(-1)!.searchParams.get("page")).toBe("1");
});

test("application editor host picker is a keyboard-searchable combobox", async ({ page }) => {
  await mockAuth(page, ["applications.read", "applications.write", "users.read", "hosts.read"]);
  await page.context().route("**/api/v1/admin/hosts?pageSize=100", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        hosts: [
          {
            id: "host-1",
            name: "LAB-PC",
            hostname: "lab-pc",
            os: "Windows 11",
            version: "0.1.0",
            status: "online",
            maintenance: false,
            weight: 1,
            last_seen_at: NOW,
            connected_at: NOW,
            active_sessions: 0,
            online: true,
            inventoryCount: 3,
            owner_user_id: "u1",
            owner_name: "Ali",
          },
          {
            id: "host-2",
            name: "OFFICE-HOST",
            hostname: "office-host",
            os: "Windows Server 2022",
            version: "0.1.0",
            status: "online",
            maintenance: false,
            weight: 2,
            last_seen_at: NOW,
            connected_at: NOW,
            active_sessions: 0,
            online: true,
            inventoryCount: 0,
            owner_user_id: null,
          },
        ],
        meta: { page: 1, pageSize: 100, total: 2 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/users?page=1&pageSize=200", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        users: [{ id: "u1", username: "ali", displayName: "Ali", email: "ali@example.test" }],
        meta: { page: 1, pageSize: 200, total: 1 },
      }),
    }),
  );
  await page.context().route("**/api/v1/admin/groups", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ groups: [] }) }),
  );

  await page.goto("/admin/applications/new");
  await expect(page.getByRole("heading", { name: "برنامه‌ی جدید" })).toBeVisible({ timeout: 10_000 });
  const picker = page.locator("#app-host");
  await picker.click();
  await expect(picker).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("listbox")).toContainText("OFFICE-HOST");
  await picker.fill("LAB");
  await expect(page.getByRole("option", { name: /LAB-PC/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /OFFICE-HOST/ })).toHaveCount(0);
  await picker.press("ArrowDown");
  await picker.press("Enter");
  await expect(picker).toHaveValue("LAB-PC");
  await expect(picker).toHaveAttribute("aria-expanded", "false");

  // Escape closes the list without changing the selection.
  await picker.click();
  await expect(picker).toHaveAttribute("aria-expanded", "true");
  await picker.press("Escape");
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await expect(picker).toHaveValue("LAB-PC");
});
