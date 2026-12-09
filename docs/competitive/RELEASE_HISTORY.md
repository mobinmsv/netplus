# Release history — competitive program

| ID | Commit | Built (UTC) | Files | Bytes (disk) | Checksums | SBOM | Audit | Tests | Signing | Verdict |
|---|---|---|---:|---:|---|---:|---|---|---|---|
| RC1 | `e359fd5` | 2026-12-09T00:22Z | 65 | 353,161,120 | 64/64 OK | 193 | 1 moderate | 801 + 3 / 99 | NotSigned | superseded |
| RC2 | `243f54e` | 2026-12-09T09:02Z | 66 | 353,156,484 | 65/65 OK | 192 | 0 advisories | 818 + 3 / 103 | NotSigned | **current internal evaluation RC** |

## RC2 contents

- F-019 session epoch (migration 023, 3 integration tests).
- F-020 fresh step-up + UI dialog (4 integration tests).
- AppContainer real-host probe 5/5 (evidence `docs/evidence/appcontainer-2026-12-09/`).
- i18next 26.3.4 override; `pnpm audit` and OSV 0 advisories.
- Full suite 818 passed + 3 skipped / 103 files (539.08 s).

## Preserved baseline

- RC1 evidence and bundle manifest: `docs/evidence/phase7-release-2026-12-09/bundle/`.
- RC2 manifest/checksums: `docs/evidence/phase7-release-2026-12-09/bundle-rc2/`.
- Bundles themselves stay under the gitignored `release/` directory.

## Rollback

- Source: `git switch main` or `git checkout 243f54e` for the RC2 code baseline.
- Docs: this branch (`competitive/superiority-cycle-01`) is separate from `main`.
- No release tag was created for RC1 or RC2.
