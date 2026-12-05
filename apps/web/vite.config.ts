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
    // A dev tunnel (Cloudflare quick tunnel, etc.) sends a public Host header
    // that Vite rejects by default. Opt in per run:
    //   VITE_ALLOWED_HOSTS=.trycloudflare.com
    allowedHosts: (process.env.VITE_ALLOWED_HOSTS ?? "")
      .split(",")
      .map((host) => host.trim())
      .filter(Boolean),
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
