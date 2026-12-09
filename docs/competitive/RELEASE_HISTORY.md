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

## Competitive Cycle 01 (branch `competitive/superiority-cycle-01`)

- `86231d8` — live guacd 1.3.0 rejected for missing `cert-fingerprints`; fail-fast `rdp_guacd_capability_missing`.
- `cd5fcaa` — H.264 low-latency args: first access unit 695→165 ms; 1280×800 no-output fixed.
- Full suite on the branch: 820 passed + 3 skipped / 103 files (626.47 s).
- Clean current API/agent: JPEG P50 104 ms; H.264 P50 385.2 ms (6/20 failures). Remaining H.264 gap is upstream and not yet closed.
- Full suite: 821 passed + 3 skipped / 103 files, 0 failed (668.08 s).
- No release tag; RC2 remains the release baseline.

## Competitive Cycle 02 (branch `competitive/superiority-cycle-02`)

- `df4028e` — cache ffmpeg capability probes; remove synchronous `-encoders` from the hot path.
- `ce353ba` — send FreeRDP-compatible `sha256:<hex>` certificate fingerprints.
- `5bf151d` — opt-in frame trace (loop/refresh/capture/push/output/send), WGC experiment flag, evidence.
- `6dc1d80` — decisions D-001..D-004 (TSplus capacity, F-001, H.264, guacd 1.6).
- Measured: agent steady-state P50 24 ms; capture→push 0.2 ms; H.264 end-to-end P50 397 ms/P95 534 ms; remaining gap input→capture/startup-resize.
- RDP still BLOCKED: guacd 1.6.0 build script prepared; no compatible binary on this host.
- No release tag; RC2 remains the release baseline.
