import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/worker.ts", "src/supervisor.ts"],
  format: ["esm"],
  target: "node22",
  outDir: "dist",
  clean: true,
  // Do not publish source maps with the host-agent bundle.
  sourcemap: false,
  splitting: false,
  noExternal: ["@netplus/shared"],
});
