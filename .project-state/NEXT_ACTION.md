# Next executable action

Updated: 2026-12-02

1. **Harden the host agent lifecycle** — finish Job Object verification, test forced process-tree cleanup after session revocation, and add an opt-in `tests/windows/real-agent-smoke.test.ts` that launches a harmless app, captures a frame and sends one click/key, gated by `NETPLUS_REAL_AGENT_TEST=1`.
2. **Finish the real-host acceptance evidence** — run the USER_A/B/C checks against the real agent once, record exact commands/results in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`, copy the relevant frames into `docs/evidence/`.
3. **Matrix/spec maintenance** — generator and 25 specs exist; regenerate after changes and keep BLOCKED visible.
4. **Electron client** — implement the secure shell (contextIsolation, sandbox, no nodeIntegration, minimal preload) and build/test packaging. This is currently unbuilt.
5. **Backup/restore automation** — scripts and restore verification exist; add encryption at rest, scheduling, retention and an automated CI check.
6. **Accessibility/mobile/Playwright** — install Playwright, add login/portal/admin/session smoke and axe checks; device-test touch.
7. **Performance evidence** — measure WebSocket frame transport locally (input-to-display proxy, FPS, bandwidth, CPU) and document that no RDP/TSplus baseline is claimed until the isolated VM exists.
8. **Identity federation** — OIDC/LDAP design and implementation only after local core hardening.
9. **Advanced isolation spike** — only inside an authorized Windows VM / dedicated host, never on this production workstation.

Do not start RDP/WebRTC/printing by writing UI labels. Those require the native dependencies and acceptance evidence listed in `BLOCKERS.md`.
