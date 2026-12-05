# Current progress

**Updated:** 2026-12-05

- Phase 6 real WGC and browser RemoteApp desktop shell are merged and real-host verified on HOST-01.
- Final beta installer: `installer/windows/NetPlus-Beta-Setup-x64.exe`, 111,318,798 bytes, SHA-256 `41c7d019a5920dec5ca01bd1dfc0a4c3177572c75ac38050458405d3bfd379ad`, Authenticode `NotSigned`.
- In-place silent upgrade passed; services/health OK; installed API/agent/WGC helper/web hashes match the release bundle; Firefox and Chrome sessions passed from the installed product.
- Verification at that checkpoint: typecheck pass; unit 165 passed / 24 files; integration 62 passed / 13 files; desktop-shell E2E 2 passed.
- Evidence: `docs/evidence/phase6-real-app-acceptance-2026-12-04.md`, `docs/INSTALLATION_TEST_REPORT.md`.
- OpenCode optimization (2026-12-05): Superpowers, full UI/UX Pro Max, Understand Anything skills, selected ECC skills/agents, Graphify verified, global context rules and memory added. See `research/opencode-optimization/`.
- LAN/installer/UI hardening (2026-12-05): explicit LAN HTTP mode with `0.0.0.0` API binding, LocalSubnet firewall for Public Wi-Fi, CSP/HSTS disabled for HTTP, silent LAN config, upgrade stop/wait, persistent repair.json and Start Menu Repair, optional password change, full-window sessions, native-control de-duplication and portaled VibeFarsi dialogs. Final installer hash is recorded in `installer/windows/SHA256SUMS`.

Do not treat the installer/authorization matrix as production-ready.
