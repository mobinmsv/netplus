import { defineConfig } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:8080";

export default defineConfig({
  testDir: "tests/e2e",
  // The trusted-browser key test needs the Vite TypeScript source module;
  // it has its own config (`pnpm e2e:device-key`) and is not run against the
  // built production bundle.
  testIgnore: ["**/device-key.spec.ts"],
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    ...(process.env.PLAYWRIGHT_BUNDLED === "1" ? {} : { channel: "chrome" as const }),
    headless: true,
    deviceScaleFactor: 1,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
