# Third-party licenses

Generated from the installed pnpm tree via `scripts/release/generate-sbom.mjs --summary`. **Current baseline (2026-12-09):** the production CycloneDX SBOM has **193 components** (lockfile SHA-256 `85fd480b32fe8ef6…`); the license distribution below covers the installed package tree (production + development) and is informational. The older 2026-12-07 count of 185 is historical. Full machine-readable inventory: `docs/SBOM.json`.

## License distribution

| License                          | Packages |
| -------------------------------- | -------: |
| MIT                              |      435 |
| ISC                              |       51 |
| Apache-2.0                       |       18 |
| BlueOak-1.0.0                    |        8 |
| BSD-3-Clause                     |        8 |
| BSD-2-Clause                     |        6 |
| MPL-2.0                          |        4 |
| (WTFPL OR MIT)                   |        1 |
| 0BSD                             |        1 |
| Apache-2.0 AND LGPL-3.0-or-later |        1 |
| CC-BY-4.0                        |        1 |
| Python-2.0                       |        1 |
| WTFPL                            |        1 |
| WTFPL OR ISC                     |        1 |

Full machine-readable inventory: `docs/SBOM.json` (CycloneDX 1.5, generated from `pnpm licenses list`).

## Direct runtime dependencies (selected)

| Package          | Version | Purpose                                                                         |
| ---------------- | ------- | ------------------------------------------------------------------------------- |
| Fastify          | 5.12.8  | HTTP API framework                                                              |
| pg               | 8.16.3  | PostgreSQL client                                                               |
| zod              | 4.6.7   | Schema validation                                                               |
| ws               | 8.23.1  | WebSocket gateway/agent                                                         |
| React            | 19.x    | portal/admin UI (workspace)                                                     |
| Vite             | 7.3.8   | web build                                                                       |
| Tailwind CSS     | 4.1.x   | design tokens/utilities                                                         |
| lucide-react     | 0.554.x | icons                                                                           |
| node-screenshots | 0.2.8   | Windows/macOS/Linux window capture (win32-x64 native optional dep)              |
| koffi            | 3.4.0   | Win32 FFI for input/JOB APIs                                                    |
| @cubone/react-file-manager | 1.37.0 | MIT File Explorer UI for the desktop window |
| sharp            | 0.35.6  | JPEG/WebP encoding                                                              |
| maxmind          | 5.1.1   | Local MMDB reader for the optional country policy (MIT); no database is bundled |

## VibeFarsi components

VibeFarsi registry source is vendored under `packages/ui/src` (provenance in `docs/UI_COMPONENT_INVENTORY.md`). It is copy-paste component source, not an npm UI-kit dependency. Confirm the current VibeFarsi redistribution terms with the vendor before commercial redistribution; the project owns/adapts the copied files.

## Notes

- The license scan is informational and not legal advice.
- Supply-chain checks: `node scripts/release/audit-prod.mjs`, `node scripts/release/osv-scan.mjs` and `node scripts/release/generate-sbom.mjs --check` run on push, PR and a weekly schedule in `.github/workflows/supply-chain.yml`; high/critical exceptions are owned and dated in `scripts/release/audit-exceptions.json`. See `docs/SECURITY_FINDINGS.md`.
- GeoIP data is not shipped. If an operator downloads DB-IP Lite Country, it is CC BY 4.0 and requires attribution to DB-IP.com (`https://db-ip.com`). If an operator downloads MaxMind GeoLite2, the MaxMind EULA / CC BY-SA 4.0 applies. See `docs/NETWORK_ACCESS_CONTROL.md`.
- Proprietary TSplus installers are not included in this repository.
- Some dev dependencies (TypeScript, Vitest, Playwright when added) are test/build tools and are not shipped in the runtime bundle.
- Generate a release-specific SBOM from the production install tree before shipping.

## Phase 7 redistribution notes (2026-12-07)

- **Vazirmatn font:** SIL Open Font License 1.1. The license text is now shipped at `apps/web/public/fonts/OFL.txt`; the font is copied into the web build and installer payload.
- **sharp / libvips:** the `@img/sharp-win32-x64` package declares `Apache-2.0 AND LGPL-3.0-or-later`. The beta installer bundles `node_modules`, so a redistribution review and LGPL notice/source-relink offer are still required before shipping; this is a **release blocker**, not a completed compliance claim.
- **@roamhq/wrtc:** BSD-2-Clause package, but its prebuilt binary bundles WebRTC and third-party code. The installed package points to a `THIRD_PARTY_LICENSES.md` that is not present; a codec/patent and third-party-notice review is required before distributing the WebRTC-enabled build. WebRTC is default-off.
- **Ghostscript:** not bundled. RDP printing remains gated by an explicit operator acknowledgement; no AGPL/commercial conclusion is made here.
- **Windows/CALs:** Windows Server Evaluation is lab-only; production RDS still requires a Windows Server licence and RDS CALs (external cost).
- **Installer notices:** the current installer copies Node/PostgreSQL/Caddy/WinSW/VC++ notices but not the Vazirmatn OFL, sharp/libvips LGPL or WebRTC third-party notices. Add them to the payload before a stable release.
