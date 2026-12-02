import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

/**
 * Separate runner for opt-in real-Windows tests. The default suite excludes
 * tests/windows so CI and cross-platform development stay deterministic.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@netplus/shared": resolve(__dirname, "packages/shared/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/windows/**/*.test.ts"],
    fileParallelism: false,
    maxWorkers: 1,
    minWorkers: 1,
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
