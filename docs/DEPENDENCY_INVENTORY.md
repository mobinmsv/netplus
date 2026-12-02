# Dependency inventory

Generated 2026-12-02. Runtime dependencies are declared in workspace `package.json` files; the lockfile is the reproducible source. Full CycloneDX inventory: `docs/SBOM.json` (268 package versions). License distribution: `docs/THIRD_PARTY_LICENSES.md`.

## Control plane (`apps/api`)
| Package | Version | Purpose |
|---|---|---|
| fastify | 5.6.2 | HTTP API |
| @fastify/cookie | 11.0.2 | session/csrf cookies |
| @fastify/cors | 11.2.0 | origin allowlist |
| @fastify/helmet | 13.0.2 | security headers/CSP |
| @fastify/rate-limit | 10.3.0 | per-IP limits |
| @fastify/static | 8.3.0 | production SPA serving |
| @fastify/websocket | 11.2.0 | agent/session WS |
| pg | 8.16.3 | PostgreSQL |
| zod | 4.1.13 | schemas |
| ws | 8.18.3 | WS primitives |
| dotenv | 17.2.3 | env loading |
| pino | 10.1.0 | structured logging |

## Web (`apps/web`)
React 19.2, react-dom 19.2, react-router-dom 7.9, Vite 7.3.8, @vitejs/plugin-react 5.1, Tailwind CSS 4.1.17, @tailwindcss/vite 4.1.17, lucide-react 0.554, TypeScript 5.9.3.

## Host agent (`apps/host-agent`)
ws 8.18.3, koffi 3.4.0, node-screenshots 0.2.8 (win32-x64-msvc native), sharp 0.35.6, zod 4.1.13, @netplus/shared workspace.

## Shared/UI packages
Zod 4.1.13; React 19.2/lucide-react for vendored VibeFarsi components. VibeFarsi source provenance is in `docs/UI_COMPONENT_INVENTORY.md`; it is not an additional npm UI-kit dependency.

## Dev/test
Vitest 3.2.4, @playwright/test (Chrome channel), tsx 4.21.0, tsup 8.5.1, TypeScript 5.9.3, @types/*, Prettier 3.7.4, ws types. Electron is not installed yet.

## Supply-chain notes
- Lockfile committed (pnpm).
- No `pnpm audit` result is claimed; dependency CVE scanning is still an open hardening task.
- `node-screenshots` and `sharp` ship platform-native optional packages; verify the exact Windows x64 binary in release SBOM.
- `koffi` is used for Win32 FFI; review before packaging/signing.
- Do not add a dependency without license review and an update to this inventory/SBOM.
