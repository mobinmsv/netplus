# NetPlus Stable 1.0 release checklist

This checklist is the operational companion to
`docs/superpowers/plans/2026-12-08-netplus-stable-release.md`. It is not a
parity claim. A checked box requires linked evidence, not a merged UI or a
compiling scaffold.

## Gate A — truth and baseline (end of Phase 0)

- [x] `pnpm -r typecheck` green.
- [x] Full `pnpm test` green at Gate A (761 passed + 2 skipped / 93 files, 2026-12-08; re-verified 764 + 2 / 93); failures documented, not skipped. The current 801 + 3 / 99 run is in the Phase 7 evidence table.
- [x] `pnpm --filter @netplus/web build` green.
- [x] Accessibility E2E: 0 serious/critical on 15 admin routes + session/mobile baseline; physical screen-reader remains E2.
- [x] Desktop shell E2E green 9/9, including the Vite-preview CI flow.
- [x] Matrix/traceability regenerated and consistent with code (including H.264 and admin transfer browser).
- [x] H.264 HTTP→JPEG and HTTPS→H.264 evidence recorded; recording policy tested.
- [x] Encrypted DB backup + restore row-count drill and encrypted config restore drill recorded (`docs/BACKUP_RESTORE.md`).
- [x] Dependency audit/OSV: no unapproved high/critical (Gate A snapshot had 1 moderate; the current tree has 0 after the i18next 26.3.4 upgrade).
- [x] Secrets scan, untracked-file review and license review recorded.
- [x] Release checklist, architecture truth and known limitations updated.

## Gate B — Windows execution and packaging (end of Phase 3)

- [ ] Session-0 supervisor + per-user worker evidence; no Session-0 capture.
- [ ] AppContainer/WDAC/AppLocker probe and cross-user isolation evidence.
- [ ] Windows local-account/credential-vault evidence (or explicit gate).
- [ ] x64 MSI install → upgrade → repair → uninstall on a clean VM.
- [ ] Service crash/reboot recovery and logoff cleanup.
- [ ] Staged update manifest verification, tamper/wrong-key/expiry/rollback tests.
- [ ] Backup encryption/retention/schedule and restore drill.
- [ ] Compatibility matrix for Win32/.NET/WPF/Electron; UWP/Store resolver or
      an honest `no_visible_window` limitation.

## Gate C — enterprise and performance (end of Phase 6)

- [ ] Real AD/Entra/SAML acceptance or a default-off external gate.
- [ ] Trusted-device step-up/revocation and cookie-theft model documented.
- [ ] Defender/firewall posture + lab change/rollback (read-only is not enforcement).
- [ ] SBOM/CVE programme green; independent pentest findings fixed or accepted.
- [ ] Input-to-photon P50/P95/P99 published for the shipped transport.
- [ ] WebRTC/RDP go/no-go recorded; blocked paths default off.
- [ ] Audio/mic/webcam/print/drive features either real-app tested or default off.
- [ ] Accessibility all routes + mobile/PWA smoke; physical devices gated separately.
- [ ] Multi-instance HA kill/partition/reconnect evidence; no split-brain.
- [ ] Multi-user RDS with CALs, or an explicit [Parity 1.1 gate](superpowers/plans/2026-12-08-netplus-stable-release.md).

## Gate GA — release

- [ ] All P0/P1 rows in the shipped set VERIFIED or signed-off default-off gates.
- [ ] No open critical/high security finding.
- [ ] Reproducible build; SBOM, checksums and third-party licences.
- [ ] Signed artifacts if the channel requires signing; otherwise the release is
      an explicit unsigned RC, not enterprise GA.
- [ ] Upgrade/rollback from the previous release verified.
- [ ] Backup/restore drill and disaster-recovery runbook.
- [ ] Operations, TLS/reverse-proxy, ffmpeg/licence, support matrix and known
      limitations published.
- [ ] `docs/FEATURE_MATRIX.*`, `REQUIREMENTS_TRACEABILITY.csv` and
      `.project-state/` updated with the release commit.
- [ ] Release notes and a signed/no-go decision recorded.

## Current Phase 0 evidence (2026-12-08, historical snapshot)

| Check | Result | Evidence |
|---|---|---|
| Typecheck | PASS | `pnpm -r typecheck`, 2026-12-08 |
| Full test suite | 761 passed + 2 skipped / 93 files (Gate A; re-verified 764 + 2 / 93) | `.data/phase7-demo/phase0-full-test.log`, `.data/phase7-demo/phase0-reverify-full-test.log` |
| Web build | PASS | `pnpm --filter @netplus/web build`, 2026-12-08 |
| Accessibility | PASS 5 + 1 gated skip | `tests/e2e/accessibility.spec.ts`, 0 serious/critical |
| Desktop shell | PASS 9/9 | `tests/e2e/desktop-shell.spec.ts`; generic E2E 20 passed + 4 skipped, device-key 1 passed |
| H.264 recording guard | PASS | `tests/integration/recording.test.ts` (H.264 frame not archived) |
| H.264 real Chromium | 81 frames, codec badge `H.264`; HTTP `JPEG` | `docs/H264_TRANSPORT.md` |
| Transport sample | H.264 ~33 KB/s vs JPEG ~210 KB/s (same sweep) | `docs/PERFORMANCE_METHOD.md` |
| Encrypted backup/restore | PASS (Gate A, 2026-12-08) | users|apps|audit|migrations = 1|4|262|21 both sides |
| pnpm audit --prod | PASS; 0 high/critical, 1 moderate, 261 prod entries | `.data/phase0-audit.json` |
| OSV | PASS; 0 high/critical, 1 moderate, 193 components | `.data/phase0-osv.json` |
| Secrets/untracked review | PASS | `docs/UNTRACKED_REVIEW_2026-12-08.md` |

## Phase 7 evidence (2026-12-09)

| Check | Result | Evidence |
|---|---|---|
| Full unit/integration | **818 passed + 3 skipped / 103 files, 0 failed** (539.08 s) | `.data/phase7-final4.log` |
| Typecheck/build | PASS (api, host-agent, web; WGC helper) | `pnpm typecheck`, `pnpm build` |
| Browser E2E | **20 passed + 4 skipped** (Electron 3 + WebAuthn 1 skipped; the Electron client and its gated spec were removed on 2026-12-23); dedicated device-key **1 passed** | `.data/phase7-e2e2.log`, `.data/phase7-device-key.log` |
| Health load | 19,456 req, 0 errors, p95 64.1 ms, 647.5 req/s (30 s) | `.data/phase7-load-health.json` |
| Health soak | 59,594 req, 0 errors, p95 46.8 ms, 496.6 req/s (120 s) | `.data/phase7-soak-health.json` |
| Encrypted DB backup/restore | PASS; 3 users / 9 applications / 455 audit / 21 migrations both sides | `docs/evidence/phase7-release-2026-12-09/backup-restore.json` |
| Release candidate bundle | `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09`, 66 files, 353,156,484 bytes on disk, `sha256sum -c` 65/65 OK, commit `243f54e`, 0 advisories | `release/`; `docs/RELEASE_ARTIFACTS.md` |
| Dependency audit after upgrade | 0 advisories / 260 production entries; OSV 0 / 192 components | `node scripts/release/audit-prod.mjs`, `node scripts/release/osv-scan.mjs`, 2026-12-09 |
| Signing pipeline | Lab untrusted cert + RFC3161 timestamp verified; all four delivery binaries **NotSigned** | `docs/evidence/phase7-release-2026-12-09/signing/` |
| Production signing | **BLOCKED** — no CA certificate/HSM | `docs/CODE_SIGNING.md` |
| Clean-VM install/upgrade/rollback | **BLOCKED** — no clean VM; delivery MSI unsigned/stale | `docs/INSTALLATION_TEST_REPORT.md` |
| Licensed multi-user/session load | **BLOCKED** — no RDS CALs | `docs/COMPATIBILITY_MATRIX.md` |
| Independent pentest | **OUTSTANDING** | `docs/PHASE6_INTERNAL_SECURITY_REVIEW.md` |

The health load/soak is a control-plane endpoint only; it is **not** a
multi-user session/RDS benchmark.

## External gates (start procurement now)

- RDS CALs + licensed Server (ENF-009/REF-016).
- Code-signing CA certificate + token/HSM (HOST-010/REF-018).
- Signed audio/microphone/camera/print drivers (REF-005/007/008).
- Real AD/Entra tenant (AUTH-009/REF-011).
- Authorized TSplus runtime/isolated host (REF-004/REF-019).
- Physical devices: phone, passkey authenticator, multi-display.
- Independent pentest budget.
- Docker/WSL guacd + TURN server/public IP for RDP/WebRTC.
- Disposable VM resources for VM-per-app isolation.
