import { expect, test, type Page } from "@playwright/test";

const LAUNCH = {
  launchId: "11111111-1111-4111-8111-111111111111",
  ticket: "np6.invalid.ticket",
  expiresAt: new Date(Date.now() + 30_000).toISOString(),
  ticketTtlSeconds: 30,
  protocol: "ironrdp",
  wsPath: "/ws/rdp/cleanpath",
  destination: "127.0.0.1:3389",
  hostName: "WASM-SMOKE",
  mode: "remoteapp",
  remoteApp: { program: "C:\\Windows\\System32\\charmap.exe", arguments: "", workingDirectory: "" },
  credentialHint: { username: "np-user1", domain: "LAB" },
  application: { id: "app-1", name: "Character Map", kind: "application", icon: "" },
  capabilities: {},
  sessionId: "22222222-2222-4222-8222-222222222222",
  wsToken: "smoke-token",
  policy: { audio: true, microphone: true, webcam: false, printing: true, fileTransfer: true, clipboard: true },
  recording: false,
};

async function mockPortal(page: Page) {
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
          roleKeys: ["user"],
          permissions: [],
        },
      }),
    }),
  );
  await page.context().route("**/api/v1/portal/applications/app-1/launch", (route) =>
    route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(LAUNCH) }),
  );
}

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

test("built IronRDP WASM initializes with the media/drive extensions before a rejected relay", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  let wasmStatus: number | null = null;
  page.on("response", (response) => {
    if (response.url().includes("ironrdp_web_bg") && response.url().endsWith(".wasm")) wasmStatus = response.status();
  });
  await mockPortal(page);
  await page.goto("/app/app-1");
  await expect(page.getByTestId("rdp-credential-form")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("rdp-password").fill("smoke-secret");
  await page.getByTestId("rdp-connect").click();

  // The relay is real and rejects the mocked ticket; reaching an honest error
  // (rather than a WASM/extension initialization failure) proves the new
  // binary and extension wiring load.
  await expect(page.getByTestId("rdp-error")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("rdp-error")).not.toContainText("آماده‌سازی نمایشگر RDP طول کشید");
  await expect(page.getByTestId("rdp-error")).not.toContainText("نمایشگر RDP آماده نشد");
  expect(wasmStatus).toBe(200);
  expect(errors).toEqual([]);
});
