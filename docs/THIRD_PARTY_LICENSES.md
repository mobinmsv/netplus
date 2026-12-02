# Third-party licenses

Generated from the installed pnpm tree on 2026-12-02. The production CycloneDX SBOM has **119 components** (lockfile SHA-256 `e4003cc2…`); the license distribution below covers **268 installed package entries** (production + development) and is informational. Full machine-readable inventory: `docs/SBOM.json`.

## License distribution

| License | Packages |
|---|---:|
| MIT | 224 |
| ISC | 18 |
| Apache-2.0 | 8 |
| BlueOak-1.0.0 | 8 |
| BSD-3-Clause | 5 |
| MPL-2.0 | 2 |
| Apache-2.0 AND LGPL-3.0-or-later | 1 |
| BSD-2-Clause | 1 |
| CC-BY-4.0 | 1 |

Full machine-readable inventory: `docs/SBOM.json` (CycloneDX 1.5, generated from `pnpm licenses list`).

## Direct runtime dependencies (selected)

| Package | Version | Purpose |
|---|---|---|
| Fastify | 5.12.8 | HTTP API framework
| pg | 8.16.3 | PostgreSQL client
| zod | 4.6.7 | Schema validation
| ws | 8.23.1 | WebSocket gateway/agent
| React | 19.x | portal/admin UI (workspace)
| Vite | 7.3.8 | web build
| Tailwind CSS | 4.1.x | design tokens/utilities
| lucide-react | 0.554.x | icons
| node-screenshots | 0.2.8 | Windows/macOS/Linux window capture (win32-x64 native optional dep)
| koffi | 3.4.0 | Win32 FFI for input/JOB APIs
| sharp | 0.35.6 | JPEG/WebP encoding

## VibeFarsi components

VibeFarsi registry source is vendored under `packages/ui/src` (provenance in `docs/UI_COMPONENT_INVENTORY.md`). It is copy-paste component source, not an npm UI-kit dependency. Confirm the current VibeFarsi redistribution terms with the vendor before commercial redistribution; the project owns/adapts the copied files.

## Notes

- The license scan is informational and not legal advice.
- Proprietary TSplus installers are not included in this repository.
- Some dev dependencies (TypeScript, Vitest, Playwright when added) are test/build tools and are not shipped in the runtime bundle.
- Generate a release-specific SBOM from the production install tree before shipping.
