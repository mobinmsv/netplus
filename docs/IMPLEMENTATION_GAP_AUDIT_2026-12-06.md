# Implementation gap audit — 2026-12-06

Point-in-time audit of everything that is **not implemented**, verified against the code, not
copied from `docs/FEATURE_MATRIX.md`. Where the matrix disagrees with the code the discrepancy is
recorded below (`docs/FEATURE_MATRIX.md` remains the per-row source of truth; this file is the
evidence snapshot for this date).

**Matrix snapshot:** 128 rows — 20 VERIFIED, 42 TESTED, 27 IMPLEMENTED, 15 IN_PROGRESS,
21 BLOCKED, 2 DISCOVERED, 1 NOT_APPLICABLE (after the SEC-012/TR-003 correction and REF-006).

**Full suite at this date:** `pnpm test` → 529 passed / 2 skipped across 72 files
(unit, integration, transport, security, performance). `pnpm -r typecheck` green.

## 1. No code at all (genuinely unimplemented)

| ID | Feature | Evidence checked |
|---|---|---|
| AUTH-008 | Windows local account integration | no `LogonUser`/Windows identity mapping anywhere |
| ENF-009, REF-016 | Multi-user Windows sessions / RDS + CAL parity | no RDS service, table or routing |
| ENF-010 | VM isolation for high-risk apps | design only |
| SEC-005 | Trusted-device policies | only *trusted proxy* exists, unrelated |
| SEC-006 | Ransomware mitigation / EDR | nothing |
| SEC-007 | Windows Firewall integration | only parked `.data/wip/.../firewall-posture.ts` |
| TR-005 | Native WebRTC transport | `transport/webrtc/webrtc-transport.ts` throws `webrtc_not_integrated` |
| TR-006, TR-007 | Audio output / microphone redirection | zero audio references, no `getUserMedia` |
| REF-005 | Universal/virtual printer | policy parameter mapping only, no driver/PDF pipeline |
| REF-007 | Secured folder sharing / client-side open | nothing |
| REF-008 | Webcam bridge | nothing |
| REF-011 | AD SSO / SAML portal | OIDC only; zero SAML code, LDAP only parked in `.data/wip` |
| REF-013 | Phone-to-session / QR / native mobile app | no QR dependency or handoff flow |
| REF-014 | Advanced Security parity bundle | depends on SEC-005/006/007 |
| SES-010 | Sticky sessions / new-session failover | only `selectHost`, no gateway failover or migration |
| OPS-006, REF-009 | Server farm / gateway management | no farm table, no sync, no redundancy |
| PERF-002, PERF-003 | P95 input-to-photon / codec benchmarks | no instrumented baseline |
| COMP-004 | Windows Server / RDS compatibility | no Server/RDS environment (superseded 2026-12-07: Server 2022 Eval + RDS lab exists; agent not tested) |
| REF-004, REF-019 | Reference runtime analysis / full parity audit | lab VM has never booted (B-01) (superseded 2026-12-07: VM boots; TSplus runtime still not authorized) |
| AUTH-009 | LDAP/AD | The parked adapter is now wired: migration 013, `auth/directory/ldap.ts`, admin + login routes, admin page and login button. 43 unit + 5 integration tests pass against an injected fake directory; real AD/Entra, Kerberos/WIA and nested groups remain unverified |

## 2. Code exists but is incomplete

| ID | What exists | What is missing |
|---|---|---|
| ENF-004 | `appcontainer.ts` adapter (now wired into `agent.ts`), measured health, opt-in token/window/adversarial tests, real portal launch captured a frame | Only compatible executables run inside AppContainer (charmap/notepad/mspaint/regedit fail); no per-desktop session worker; full OS isolation acceptance not met |
| ENF-005 | `isolation-policy.ts` generates AppLocker + WDAC XML; effective AppLocker policy is read back and compared (empty/partial/AuditOnly -> not enforced) | No machine enforcement, policy deployment, signing or WDAC readback |
| ENF-006 | Restricted launches now use the AppContainer file boundary; per-session directory DACL provisioning remains | The ACL-only lab fallback still shares the user SID; Open/Save dialogs and same-user access outside the session directory are not separately verified |
| HOST-009, HOST-010 | WiX MSI with `ServiceInstall`, NSIS setup/portable builds; lab signing pipeline rehearsed on copies of the real EXE/MSI | No CA-signed/timestamped artifact, never installed on a clean VM, service start/stop/enroll unverified; Session-0 supervisor still parked (`.data/wip/p041`) |
| REF-017, REF-018 | Sandboxed Electron shell + unsigned installers | Code signing, auto-update/rollback, clean-VM install matrix |
| REF-006 | Server-mediated upload/download, one-time tokens, path confinement; chunked resumable upload, owner cancellation and a 512 KB inert text/image preview added 2026-12-06 (11 integration tests) | No AV/DLP/content scanning, drive letters, shared spool or admin transfer browser; resume needs the file to be re-selected after a reload |
| UI-011 | supplemental axe sweep now covers 15 routes incl. `/admin/sessions/:id/observe` and passes; observer warning strip fixed to `--warning` tokens after axe found a contrast violation | No screen-reader audit; the session-canvas keyboard-capture test is stale after the RemoteApp shell change and currently fails |
| COMP-003 | `docs/COMPATIBILITY_MATRIX.md` | Most classes (Office, .NET/WPF, Electron, UWP) are `NOT TESTED` |

## 3. Documented as BLOCKED, but the claim is stale (drift found this date)

| ID | Matrix says | Reality |
|---|---|---|
| **SEC-012** | `BLOCKED` — "Not implemented" | Fully implemented: signed-manifest publish, artifact hash + size verification, pinned key ring with revocation and expiry, admin routes, agent-side updater. Evidence: `tests/integration/updates.test.ts` (17), `tests/unit/update-manifest.test.ts` (22), `update-keys.test.ts` (3), `agent-updater.test.ts` (10), `sign-update-script.test.ts` (3). Remaining gap is only a production signing key / real published release. **Corrected to `TESTED` 2026-12-06.** |
| **TR-003** | `BLOCKED` — "Our browser client uses the native frame transport, not RDP" | `apps/web/src/pages/RdpSessionPage.tsx` (305 lines, Guacamole tunnel), `apps/api/src/transport/rdp-gateway/` (12 files), `routes/rdp.ts`, 18 transport tests. Real guacd is not installed and `RDP_GATEWAY_ENABLED` defaults to `false`, so it is unproven, not absent. **Corrected to `IN_PROGRESS` 2026-12-06.** |

Previously corrected in the same pass (2026-12-06): `TR-008` multi-monitor → `TESTED`;
`PUB-007` EXE icon extraction; `BLOCKERS.md` B-11 and B-13 text.

## 4. What can still be finished on this host

Feasible without new hardware, licences or external services: ENF-010 AppContainer launch adapter
(high risk, needs a real probe), COMP-003 compatibility matrix (run real apps), REF-013 QR handoff,
SES-010 sticky/failover within one control-plane instance, AUTH-008 Windows identity mapping,

Not feasible here, keep visible as BLOCKED: RDS/CAL, clean-VM install and Authenticode,
commercial IdP acceptance, physical passkey/mobile, GeoIP/SMTP/webhook production feeds,
reference-runtime analysis, independent penetration test.

## 5. Known gaps in evidence, not in features

- No physical multi-monitor or per-monitor DPI acceptance (`TR-008`).
- No screen-reader or physical-device accessibility audit (`UI-011`).
- `pnpm audit` / OSV / SBOM run in CI weekly (`.github/workflows/supply-chain.yml`), but the matrix
  row text for `SEC-013` still says "no maintained CI CVE programme"; the honest remaining gap is
  the absence of an independent penetration test.
