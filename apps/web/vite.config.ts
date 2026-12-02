import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@ui": resolve(__dirname, "../../packages/ui/src"),
      "@netplus/shared": resolve(__dirname, "../../packages/shared/src/index.ts"),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:8080", changeOrigin: false },
      "/ws": { target: "ws://127.0.0.1:8080", ws: true },
      "/health": { target: "http://127.0.0.1:8080" },
      "/metrics": { target: "http://127.0.0.1:8080" },
    },
  },
  build: {
    outDir: "dist",
    // Never publish production source maps: they expose internal module
    // structure and are served by the API static handler.
    sourcemap: false,
  },
});
