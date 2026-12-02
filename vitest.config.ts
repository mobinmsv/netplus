import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@netplus/shared": resolve(__dirname, "packages/shared/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: ["node_modules", "tests/windows/**", "tests/e2e/**"],
    fileParallelism: false,
    maxWorkers: 1,
    minWorkers: 1,
    // Integration suites serialize on a PostgreSQL advisory lock so concurrent
    // agents cannot drop each other's schema. The wait belongs to beforeAll;
    // allow enough time for a competing suite to finish instead of timing out.
    testTimeout: 60_000,
    hookTimeout: 180_000,
    coverage: {
      reporter: ["text", "json-summary"],
      include: ["apps/api/src/**/*.ts", "packages/shared/src/**/*.ts"],
      exclude: ["**/index.ts", "**/db/seed-cli.ts", "**/db/migrate-cli.ts"],
    },
  },
});
