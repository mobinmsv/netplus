import { defineConfig } from "@playwright/test";

const port = process.env.WEBAUTHN_E2E_PORT ?? "8090";
const baseURL = process.env.E2E_WEBAUTHN_URL ?? `http://localhost:${port}`;

/**
 * WebAuthn E2E against a disposable, seeded API + built SPA served from
 * localhost (a browser-valid RP ID). Run `pnpm e2e:webauthn`.
 */
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: /webauthn\.spec\.ts/,
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  metadata: { webauthn: true },
  use: {
    baseURL,
    channel: "chrome",
    headless: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node --import tsx scripts/test/webauthn-e2e-server.mts",
    url: `${baseURL}/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
