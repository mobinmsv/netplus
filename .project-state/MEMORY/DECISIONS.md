# Technical decisions

Append-only. Add a date and evidence link; mark older decisions as superseded instead of deleting them.

- **2026-12-04 — Real WGC for window sessions.** Use a native per-window Windows Graphics Capture helper; keep the composited crop and XCap as honestly labelled fallbacks. Desktop sessions remain GDI until Desktop Duplication exists.
- **2026-12-04 — Browser RemoteApp shell, one app per session.** Window manager is browser chrome around the real agent-launched window; no fake multi-window taskbar and no native RemoteApp claim.
- **2026-12-04 — Delegated launcher lifecycle.** Keep the Job Object open when Firefox/Electron launchers exit 0 so the delegated window survives; terminate the job with the session.
- **2026-12-04 — RDP/device gateway is fail-closed and off by default.** Guacamole scaffold exists server-side, but no browser route/runtime or capability claim until a licensed RDS/guacd lab exists.
- **2026-12-03 — Server-mediated session file transfer.** One-time HMAC tokens, path confinement and policy enforcement; it is not drive redirection or malware scanning.
- **2026-12-02 — Security invariants.** Deny by default, server-side launch authorization, signed short-lived tickets, Ed25519 host identity, HttpOnly cookies + CSRF, no secrets in logs.
- **2026-12-01 — Modular monolith + PostgreSQL.** Avoid distributed control-plane complexity until load/failover evidence demands it.

See the end of this file for earlier decisions.

- **2026-12-21 — RDP-first product foundation (Approach A).** Applications are the RDP source of truth
  (`/app/:applicationId`); no manual RDP targets or `RDP_ALLOWED_TARGETS`. The server selects an
  eligible host/account from application access, reports and linked Windows accounts; launches use
  `rdp_launches` + `sessions.transport='rdp'` and one-time launch-bound tickets.
- **2026-12-21 — Automatic Windows accounts + password sync (option A).** New users get local Windows
  accounts on all online RDP-ready/elevated hosts with the same username and initial portal password;
  password stays in memory, syncs on change/reset/login, accounts are disabled not deleted, launch
  fails closed when unsynced. Standalone accounts require an eligible host or user creation fails.
- **2026-12-21 — RAIL wallpaper (Approach A).** Rebuilt pinned IronRDP WASM with transparent RAIL
  background and opaque window pixels; the page shows the host's real wallpaper behind the canvas.
  No fake desktop/taskbar; desktop RDP stays opaque. Blend-mode workaround rejected.
- **2026-12-23 — Explicit existing-Windows-account link/adopt.** Admins with `users.write` can
  link an existing local unprotected Windows account to a portal user from Users (agent-verified
  host/SID, pending password sync until next login/reset) or explicitly opt in to adopt a
  matching existing account during portal-user creation. Protected, domain and already-linked
  accounts are refused; unlink removes only the mapping; adoption during multi-host creation is
  not password-reversible after a partial failure. Evidence:
  `docs/evidence/windows-account-link-2026-12-23.md`.
- **2026-12-21 — Legacy agent/WGC and multi-user/handoff product flows retired, modules dormant.**
  Old session/handoff routes redirect or are no longer linked; legacy E2E specs for them are skipped.

- **2026-12-21 — Personal hosts + browser-only pairing.**
  Any active portal account can approve one-click pairing as its own computer (`hosts.owner_user_id`);
  fresh step-up + CSRF + audit required; organization hosts remain admin-approved (`hosts.enroll`).
  Hostname hijacking and cross-owner re-pairing are rejected. Agent connect auto-reconciles RDP,
  Windows accounts and an inventory scan. Personal hosts provision only the owner's Windows account
  (login + personal-only reauth sync) and are only launchable by that owner (owner's ready host is
  preferred). Web onboarding never emits tokens/PowerShell; installer sources use a native launcher
  (binaries not yet rebuilt). Research: `docs/UX_RESEARCH_2026-12-21.md`; implementation:
  `docs/PERSONAL_HOSTS_AND_UX_REDESIGN.md`; evidence: `docs/evidence/ux-redesign-2026-12-21.md`.

- **2026-12-21 — Clean upgrade + global install + per-host app presence.**
  Installer cleans previous payload/other NetPlus installs while preserving `ProgramData\NetPlus`
  (DB, keys, docs/data) and the active SESSION_SECRET, runs migrations unconditionally, and waits
  up to 240 s for slow cold API startup. Installed `0.1.0-beta.2` machine-wide in Program Files
  with all-users Start Menu launcher; DB migrated 9→29 with row counts unchanged; pre-upgrade
  pg_dump backup retained. Host-agent RemoteApp sync registers only executables present on that
  host (launch only selects hosts where installed, else `REMOTEAPP_NOT_READY`). Launch responses
  include `hostName`; RDP credential UI shows fixed account/host and collects only the password.
  Evidence: `docs/evidence/install-upgrade-2026-12-21.md`.

- **2026-12-23 — Design direction and accessibility.** Keep VibeFarsi tokens/themes,
  move to the calm, legible workspace direction: readable 13/15/17px scale, 4px spacing,
  plain-language customer copy, one primary action per area, password reveal control,
  skeleton loading, plain monitoring labels, and authenticated monitoring metrics behind
  `users.read` while Prometheus `/metrics` stays loopback/token-protected. Evidence:
  `docs/DESIGN_REVIEW_2026-12-23.md`.
  `apps/electron-client`, its tests, specs, installers and release-pipeline references were removed.
  The browser portal/PWA is the sole client path; native desktop shells are out of scope (REF-017 N/A).
  Old ignored `release/` bundles are historical and not part of the development path.

See `docs/FEATURE_MATRIX.json`, `docs/KNOWN_LIMITATIONS.md` and `research/` for evidence.
