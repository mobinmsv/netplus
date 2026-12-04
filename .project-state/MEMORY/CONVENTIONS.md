# Project conventions

- TypeScript strict; pnpm workspace; do not add dependencies without checking existing equivalents.
- Server-side authorization and deny-by-default are mandatory. Hiding UI is never enforcement.
- No fake production data, placeholder routes, invented statistics or success claims. Tests may use clearly isolated fakes.
- Preserve secrets: never log/commit/return passwords, TOTP seeds, private keys or tokens.
- VibeFarsi is the UI system; Persian-first copy, logical CSS (`ms/me/ps/pe`), Persian digits for display, never mirror remote desktop pixels.
- Keep app-only capture honest: label `wgc`, `composited-screen`, `window`, `desktop` from the actual path.
- Every feature needs implementation + server enforcement where relevant + acceptance evidence + docs + limitation disclosure + traceability updates.
- Tests: unit/integration are destructive only on `netplus_test`; real-Windows tests are opt-in and not CI.
- Worktrees and installers on `D:`; do not put node_modules/worktrees on `C:`.
- Update `.project-state` and `MEMORY/` after meaningful work.

Canonical: `AGENTS.md` and `docs/KNOWN_LIMITATIONS.md`.
