# Release audit — NetPlus 0.1.0 RC (2026-12-09)

**Verdict: NO-GO for Stable 1.0 / GA.** This is an **unsigned release
candidate**, not a stable release. No GA tag is created.

## 1. Release identity

- Source commit at audit start: `ce41423` plus the Phase 7 release-candidate
  changes; the current RC was built from the clean committed tree `243f54e`
  (`243f54e73d5425453ba6027f277f8a5c2b057897`).
- Product version: `0.1.0` (pre-release candidate).
- Channel: internal / evaluation only.
- Signing: **UNSIGNED** for all delivery Windows binaries.
- RC bundle: `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09`
  (66 files, 353,156,484 bytes on disk, `sha256sum -c` 65/65 OK;
  `manifest.json` SHA-256 `9f74c4b2d8e751bced93e8c4700fc5b55823ddbc077c961ebc327f9eaf229484`).
- No Git tag and no GA declaration were created.

## 2. Stable 1.0 criteria

| # | Criterion | Result | Evidence |
|---:|---|---|---|
| 1 | Reproducible production builds | PARTIAL | `pnpm build` + `scripts/release/build-release.ps1`; unsigned; build script refuses to invent results |
| 2 | Green mandatory CI | PARTIAL | Local suite green; no hosted CI run observed (no remote configured) |
| 3 | No unresolved release-blocking defects | **FAIL** | F-001 Critical open; F-020 mitigated 2026-12-09 (fresh step-up, `tests/integration/step-up.test.ts`); F-019 mitigated (session epoch); see `docs/SECURITY_FINDINGS.md` |
| 4 | Verified security-critical functionality | PARTIAL | Auth/RBAC/CSRF/WS/shadowing consent/step-up tested; F-001 remains |
| 5 | Reliable Windows installation/lifecycle | **FAIL** | No clean-VM install/upgrade/rollback; delivery MSI stale/unsigned |
| 6 | Tested session management | PARTIAL | Real host session, broker, reconnect; no licensed multi-user/RDS |
| 7 | Verified remote desktop transport | PARTIAL | JPEG/H.264 WS verified; RDP and WAN WebRTC/TURN blocked |
| 8 | Documented/tested operational recovery | PARTIAL | Encrypted DB backup/restore drill PASS; off-host/scheduled/full-host DR absent |
| 9 | Release artifacts with checksums | PARTIAL | RC bundle `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09`, checksums 65/65 OK, SBOM 192 components; signing missing |
| 10 | SBOM and dependency/licence inventory | PARTIAL | current tree: 192 components, 0 advisories after the i18next 26.3.4 upgrade; the RC bundle predates it (193/1 moderate); no maintained CVE programme/pentest |
| 11 | Production signing | **FAIL/BLOCKED** | No CA certificate/HSM; lab self-signed test only |
| 12 | Complete release documentation | PARTIAL | Runbooks/guides exist; historical snapshots and external prerequisites still need review |
| 13 | Explicit known limitations | PASS | `docs/KNOWN_LIMITATIONS.md`, matrix and gate reports |
| 14 | Independent release audit | **OUTSTANDING** | Fresh-context internal reviews only; no external firm/pentest |

## 3. Executed evidence

| Check | Result |
|---|---|
| Full unit/integration | **818 passed + 3 skipped / 103 files, 0 failed** (539.08 s) |
| Typecheck / production build | PASS (API, host-agent, web, WGC helper) |
| Browser E2E (generic) | **20 passed + 4 skipped**, 0 failed |
| Trusted-browser key E2E (dedicated) | **1 passed** |
| Health load (30 s, 20 workers) | 19,456 requests, 0 errors, p95 64.1 ms, 647.5 req/s |
| Health soak (120 s, 10 workers) | 59,594 requests, 0 errors, p95 46.8 ms, 496.6 req/s |
| Encrypted DB backup + restore | PASS; 3 users / 9 applications / 455 audit / 21 migrations both sides; GPG AES-256 |
| Signing pipeline (lab) | EXE signed + DigiCert RFC3161 timestamp; `SIGNED_UNTRUSTED_LAB`, `trusted=False`; delivery artifacts `NotSigned` |
| Dependency audit (current tree) | 0 advisories across 260 production entries; OSV 0 across 192 components. The current RC includes the i18next 26.3.4 override. |
| OSV scan | 0 high / 0 critical / 1 moderate across 193 SBOM components |
| SBOM freshness | PASS, 193 components, lock `85fd480b…` |

The health load/soak is a **control-plane endpoint only**; it is not a
multi-user session, RDS or WAN benchmark.

## 4. Release blockers

1. **F-001 (Critical):** no OS-level isolation; app-only capture is not a
   boundary.
2. **F-020 / F6-01 (High):** mitigated by a fresh password/TOTP step-up before
   credential minting; residual is the fail-closed path for accounts without a
   local password and the absence of a browser E2E for the dialog.
3. **F-019 (Medium):** mitigated by the session-epoch guard; any session minted from a stale read is rejected. Independent concurrency verification remains outstanding.
4. **Production code signing:** no CA certificate/HSM; all delivery Windows
   binaries are `NotSigned`.
5. **Clean-VM installer/updater lifecycle:** install/upgrade/repair/uninstall/
   rollback not accepted; delivery MSI is stale/unsigned; updater apply is not
   wired to the real MSI/service.
6. **Independent pentest:** outstanding.
7. **Real AD/Entra/SAML:** absent; generic OIDC/LDAP mock/fake only, no group
   synchronization/SCIM/real offboarding.
8. **Licensed multi-user RDS/CAL and session load/soak:** absent.
9. **RDP / WAN WebRTC / TURN:** blocked; no real TURN/TLS/WAN or guacd/RDS.
10. **Drive redirection, virtual printer driver, real webcam/app-level media,
    physical multi-display:** blocked/default-off.
11. **Moderate dependency advisory:** resolved on 2026-12-09 by overriding
    `i18next` to 26.3.4; audit and OSV now report 0 advisories. Rebuild the RC
    bundle to include it.
12. **Hosted CI/scheduled supply-chain run:** not observed; no Git remote.

## 5. What is supportable

An internal/evaluation **unsigned RC** with the documented test, security,
compatibility and recovery evidence is supportable. It must not be described as
Stable, GA, signed, enterprise-ready, multi-user-capable, RDP-equivalent or
TSplus-parity. No GA tag is created.

## 6. Exit decision

**NO-GO.** Re-run this audit after closing the blockers, obtaining a CA
certificate/HSM, a clean Windows VM lifecycle matrix, a licensed RDS load/soak
and an independent pentest. Only then can a signed GA decision be considered.
