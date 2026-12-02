# NetPlus / نت پلاس — RemoteAccess Enterprise

**Build classification: ALPHA / INTERNAL EVALUATION — unsigned, not installed on a clean machine, NOT STABLE.**  
Version: `0.1.0-pre` · Date: 2026-12-03 · Source: Phase 4 integration commit `8753b6a`; final clean bundle built from `9779352`: `release/netplus-0.1.0-pre-977935288be5-20261202T231602Z` (43 files, 351,027,348 B, 42/42 checksums, UNSIGNED).

This report only marks work as done where real code, tests or evidence exist. Full OS isolation, product WebRTC, browser RDP, printing/audio, SAML/LDAP, clean-machine installation and code signing remain incomplete.

## Added in this execution

### Identity and security
- **WebAuthn/passkeys**: real attestation/assertion verification, single-use challenges, counter CAS, CSRF/rate limiting, removal, Persian UI, migration `002_webauthn.sql`; 9 integration + 5 config tests and a Chromium CDP virtual-authenticator E2E. Physical devices and attestation trust policy are not tested.
- **Generic OIDC SSO**: Authorization Code + PKCE, discovery/JWKS, state/nonce, encrypted PKCE verifier, issuer/audience/expiry/signature validation, verified-email provisioning/linking, last-method unlink protection, migration `004_oidc.sql`; 10 integration tests against a real loopback mock IdP + 7 config tests. SAML/LDAP/Entra claim mapping and a commercial IdP are not tested.
- **Authorized session recording**: opt-in throttled frames, retention, admin list/download, audit; integration test.
- Prior security gaps fixed: effective assignment policy at launch, auth-session-bound WS tokens/revocation, host-bound clipboard, transactional instance limits, RBAC escalation guards, default-free PATCH, schedule enforcement, MFA lockout/TOTP race, scrypt N=32768, 80-bit recovery codes, CSP/no-store/source-map/CSV/ACL hardening.

### Windows isolation
- `apps/host-agent/src/isolation.ts`: restricted token (Administrators removed), Job Object (kill-on-close/process-memory/UI limits), private desktop, protected session DACL, suspended `CreateProcessAsUserW` → Job → resume, foreground ownership checks.
- AppLocker/WDAC and approved-executable documents are generated/validated, **not deployed**.
- Server and agent fail closed when a restricted profile is required but health is absent/unhealthy; production defaults to requiring isolation.
- 29 + 13 + 3 unit tests and **6/6 real-Windows tests** (token, Job, private desktop, DACL, child-process denial, process-tree cleanup).
- Remaining: AppContainer launch adapter, per-desktop session worker for interactive capture/input, real adversarial RDS acceptance. ACL-only is explicitly refused by the production gate.

### File transfer
- Server-mediated upload/download with policy re-evaluation, launch/current policy intersection, size/extension/directory limits, streaming spool, SHA-256, one-time HMAC URL bound to transfer/session/host/direction/expiry, agent real-path containment and symlink rejection, Persian UI, audit.
- 6 integration + 12 unit + 1 real-Windows filesystem test. Not drive redirection and not malware scanning.

### Installers
- `installer/windows/NetPlus-Server-Setup-x64.exe` — 65,555,862 B, SHA-256 `2d1a279b75553de9d1de00e93cda4538f23c4e911e19f06f4b6960b59f496ea0`.
- `installer/windows/NetPlus-Host-Agent-x64.msi` — 53,249,806 B, SHA-256 `379d00961559394ff50bf8a5eb55f372a56180f9f22f571e71de312a8dba23db`.
- Both **NotSigned/BUILD_ONLY**. Tested: build, MSI administrative extraction (8,273 files), dry-run migration/config, BUILDONLY per-user install/uninstall. Not tested: elevated service install, HTTPS login, clean VM, upgrade/rollback. PostgreSQL is a prerequisite and is not bundled.
- `release/NetPlus-Docker-Deployment.zip` is BUILD_ONLY; the Docker daemon was not run.

### Transport
- **WebRTC POC verified**: Node 22 + `@roamhq/wrtc` 0.10 ↔ Chromium, ICE/STUN/DTLS/UDP, VP8 track, data channel, reconnect. 640×360@15: **13.5 fps, 769 kbps, p50/p95 44/79 ms**. Not productized: agent encoder/RTP bridge, TURN/TLS, media authorization and security review are missing; `WebRtcTransport.start()` refuses.
- **RDP**: FreeRDP 3.34.2 Windows build and process-isolated adapter (stdin password, blocked args, no argv leak). No browser gateway/RDS acceptance; build-only.

### Lab and REA
- Official Windows Server 2022 Evaluation ISO: 5,044,094,976 B, SHA-256 `3E4FA6D8…25325`.
- `NP-LAB-BASE` VM created **Off** (Gen2, 2 vCPU, 3 GB dynamic, 50 GB VHDX, DVD-first); Windows not booted/installed. Free RAM (1.9–2.4 GB) and marginal disk are the blockers.
- REA MCP repaired (207 tools). Portable static analysis produced evidence for all three TSplus bootstrappers; Ghidra 12.1.4 + JDK 21 installed and verified, but rejects the managed TSplus PE. TSplus runtime behavior remains blocked until the VM boots.

## Evidence

- `pnpm test`: **174 passed + 1 skipped, 29 files** at 2026-12-03 01:42–01:51.
- Playwright: portal 1, accessibility 5+1 skipped (supplemental 14-route sweep passed separately), Electron 1, WebAuthn virtual authenticator 1.
- Windows real: isolation 6/6, file-transfer filesystem 1/1, Mode A/B host smoke passed.
- `pnpm typecheck`: API/web/host-agent passed. Web production build passed.
- `pnpm audit --prod`: **0 advisories / 183 production deps** at this point; no maintained CVE programme or independent pentest.
- SBOM: CycloneDX 1.5, 147 components.

## Feature matrix

**128 tracked features: 20 VERIFIED, 30 TESTED, 33 IMPLEMENTED, 12 IN_PROGRESS, 29 BLOCKED, 3 DISCOVERED, 1 N/A. Verified/tested = 50/128 = 39.1% of tracked scope — not TSplus parity.** Reference runtime analysis is not complete.

## Agents

Nine actual OpenCode subagent invocations (session IDs in `.project-state/AGENT_EXECUTIONS.json` and `docs/MULTI_AGENT_EXECUTION_REPORT.md`): isolation, WebAuthn, installers, Windows lab, REA, WebRTC/RDP, file transfer, OIDC and Spec Kit. No subagent claim is recorded without its session ID and verified files/tests.

## Open requirements

AppContainer/per-desktop worker and adversarial acceptance; browser RDP and RDS host; WebRTC integration/TURN/security; printing, audio/microphone, multi-monitor, drive redirection; SAML/LDAP/AD/Entra and commercial IdP; physical WebAuthn; Authenticode signing, clean-VM install/upgrade/uninstall, PostgreSQL bundling, non-SYSTEM service account; TSplus runtime parity/benchmark and RDS CALs; maintained CVE scanning, external pentest, screen-reader/physical-device accessibility.

## Warning

This is an ALPHA/internal evaluation build. Do not expose it publicly, use it for multiple real users, or process sensitive data until TLS, verified OS isolation, clean installation and signing are complete.
