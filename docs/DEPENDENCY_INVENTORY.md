# Dependency inventory

**Current baseline (2026-12-09):** `docs/SBOM.json` has **193 production components** (lockfile SHA-256 `85fd480b32fe8ef6…`), `pnpm audit --prod` has **0 high / 0 critical / 1 moderate** across **261 production entries**, and the OSV scan has **0 high / 0 critical / 1 moderate** across **193 components**. CI is configured for audit/OSV/SBOM drift on push, PR and a weekly schedule (`.github/workflows/supply-chain.yml`), but a green scheduled GitHub run has **not** been observed in this session. The older 2026-12-07 figures below (181/253/185) are historical. These are point-in-time results, not a maintained CVE guarantee.

## Control plane (`apps/api`)

| Package             | Version | Purpose                                            |
| ------------------- | ------- | -------------------------------------------------- |
| fastify             | 5.12.8  | HTTP API                                           |
| @fastify/cookie     | 11.1.5  | session/csrf cookies                               |
| @fastify/cors       | 11.4.3  | origin allowlist                                   |
| @fastify/helmet     | 13.2.0  | security headers/CSP                               |
| @fastify/rate-limit | 11.3.0  | per-IP limits                                      |
| @fastify/static     | 11.0.0  | production SPA serving                             |
| @fastify/websocket  | 11.3.8  | agent/session WS                                   |
| pg                  | 8.16.3  | PostgreSQL                                         |
| zod                 | 4.6.7   | schemas                                            |
| ws                  | 8.23.1  | WS primitives                                      |
| dotenv              | 17.2.3  | env loading                                        |
| maxmind             | 5.1.1   | GeoIP database reader for network policy (SEC-003) |
| pino                | 10.1.0  | structured logging                                 |

## Web (`apps/web`)

React 19.2, react-dom 19.2, react-router-dom 7.18.7, Vite 7.3.8, @vitejs/plugin-react 5.1, Tailwind CSS 4.1.17, @tailwindcss/vite 4.1.17, lucide-react 0.554, TypeScript 5.9.3.

## Host agent (`apps/host-agent`)

ws 8.23.1, koffi 3.4.0, node-screenshots 0.2.8 (win32-x64-msvc native), sharp 0.35.6, zod 4.6.7, @netplus/shared workspace.

## Shared/UI packages

Zod 4.6.7; React 19.2/lucide-react for vendored VibeFarsi components. VibeFarsi source provenance is in `docs/UI_COMPONENT_INVENTORY.md`; it is not an additional npm UI-kit dependency.

## Desktop client (`apps/electron-client`)

Electron 45.6.0 and electron-builder 26.0.12 (dev dependencies of the private workspace package). The sandboxed shell and its unsigned NSIS/portable EXEs are built from this workspace; the EXEs are dated 2026-12-02 and are **stale vs current HEAD**; they are unsigned and must be rebuilt before any client release. Electron is not part of the API/web/host-agent runtime.

## Dev/test

Vitest 3.2.4, @playwright/test (Chrome channel), tsx 4.21.0, tsup 8.5.1, TypeScript 5.9.3, @types/\*, Prettier 3.7.4, ws types.

## Supply-chain notes

- Lockfile committed (pnpm). Current lockfile SHA-256: `85fd480b32fe8ef6537500f21b523277319c48cc23efb2e08adeb6b809daad63`.
- `node scripts/release/audit-prod.mjs` wraps `pnpm audit --prod --audit-level high --json`, fails on unapproved high/critical advisories and applies the versioned exception file. 2026-12-09 result: **0 high/0 critical/1 moderate** across 261 production dependency entries.
- `node scripts/release/osv-scan.mjs` scans the production SBOM against the free OSV API (`api.osv.dev`, no account or token) and applies the same exceptions. 2026-12-09 result: **0 high/0 critical/1 moderate** across 193 production components.
- CI: `.github/workflows/supply-chain.yml` runs on push to `main`, pull requests, a weekly schedule and manual dispatch. It validates the exception file, runs both scans, regenerates the SBOM and fails if `docs/SBOM.json` is stale. Audit, OSV and SBOM-diff reports are uploaded as artifacts (90-day retention). No secrets are used.
- Exceptions live in `scripts/release/audit-exceptions.json`. Each entry needs `package`, `advisoryIds`, `owner`, `reason`, `approvedOn` and a future `expires`; expired or malformed entries fail the validator and never suppress a finding. See `docs/SECURITY_FINDINGS.md`.
- Regenerate the SBOM and the figures above only with `node scripts/release/generate-sbom.mjs --summary` after a dependency change; verify with `--check`. Do not hand-edit `docs/SBOM.json`.
- `pnpm audit` reports its own count of production dependency entries (261); the SBOM/licence inventory contains 193 unique `name@version` production components. The two counts are not interchangeable.
- `node-screenshots` and `sharp` ship platform-native optional packages; verify the exact Windows x64 binary in release SBOM.
- `koffi` is used for Win32 FFI; review before packaging/signing.
- Do not add a dependency without license review and an update to this inventory/SBOM.
