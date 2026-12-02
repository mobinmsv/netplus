# Next executable action

Updated: 2026-12-02

1. **Release bundle built and verified** — the final 17:10 bundle includes the current 20:10 Electron EXEs, 119-component SBOM and 0-advisory audit. Keep release docs/hashes in sync after any further source change; remaining release work is signing, host-agent MSI/service and installer testing.
2. **Real-host hardening pass complete; verify the live-admin path** — Job Object natural-exit cleanup fixed with a regression test, opt-in `tests/windows/real-agent-smoke.test.ts` passes in Mode A (disposable API/DB) and Mode B (existing DEMO-HOST), private key now DPAPI/AES-GCM protected with plaintext migration, launch-ticket JTIs persisted (fail-closed), and A-03 malformed control messages are runtime-validated with regression tests. Mode B was rerun against the live dev API with the admin credential after DPAPI migration (PASS). Remaining: decide how to purge/reuse smoke hosts (`sessions.host_id` is ON DELETE RESTRICT).
3. **Finish the real-host acceptance evidence** — USER_A/B/C authorization is covered by real-API integration tests and the manual/scripted real-host checks; the opt-in smoke now records frame/input/process-tree evidence. Keep the evidence index current.
4. **Matrix/spec maintenance** — generator and 25 specs exist; regenerate after changes and keep BLOCKED visible. Reflect the 69-test suite, new security regressions and the 119-component SBOM.
5. **Electron client (partial)** — secure sandboxed shell and source E2E exist; the unsigned NSIS/portable EXEs were rebuilt at 20:10 after the upgrade, and the final 17:10 bundle includes them. Next add code signing, auto-update/rollback, admin/native multi-window/printing parity; the host-agent MSI/service remains blocked by the signing certificate and isolated-host gap.
6. **Supply chain** — SBOM (119 production components) and license inventory exist, and `pnpm audit --prod` is clean point-in-time (0/183). Wire a maintained dependency CVE scan into CI, keep the audit triaged, and commission an independent penetration test.
7. **Backup/restore automation** — scripts and restore verification exist; add encryption at rest, scheduling, retention and an automated CI check.
8. **Accessibility/mobile/Playwright** — portal, Electron source and axe/mobile E2E exist (5 passed, 1 skipped). Live-session and supplemental 14-route axe coverage exist; remaining is a physical-device touch and screen-reader audit.
9. **Performance evidence** — measure WebSocket frame transport locally (input-to-display proxy, FPS, bandwidth, CPU) and document that no RDP/TSplus baseline is claimed until the isolated VM exists.
10. **Identity federation** — OIDC/LDAP design and implementation only after local core hardening.
11. **Advanced isolation spike** — only inside an authorized Windows VM / dedicated host, never on this production workstation.

Do not start RDP/WebRTC/printing by writing UI labels. Those require the native dependencies and acceptance evidence listed in `BLOCKERS.md`.
