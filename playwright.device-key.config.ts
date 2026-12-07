import { defineConfig } from "@playwright/test";

const port = process.env.DEVICE_KEY_E2E_PORT ?? "5174";
const baseURL = `http://localhost:${port}`;

/**
 * Browser-only check of the trusted-browser key. It needs Vite (for the TS
 * module) but no API or database: 127.0.0.1 is a secure context.
 */
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: /device-key\.spec\.ts/,
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    channel: "chrome",
    headless: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `pnpm --filter @netplus/web exec vite --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
