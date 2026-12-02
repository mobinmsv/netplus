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
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      reporter: ["text", "json-summary"],
      include: ["apps/api/src/**/*.ts", "packages/shared/src/**/*.ts"],
      exclude: ["**/index.ts", "**/db/seed-cli.ts", "**/db/migrate-cli.ts"],
    },
  },
});
