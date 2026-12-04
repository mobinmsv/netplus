# Technical decisions

Append-only. Add a date and evidence link; mark older decisions as superseded instead of deleting them.

- **2026-12-04 — Real WGC for window sessions.** Use a native per-window Windows Graphics Capture helper; keep the composited crop and XCap as honestly labelled fallbacks. Desktop sessions remain GDI until Desktop Duplication exists.
- **2026-12-04 — Browser RemoteApp shell, one app per session.** Window manager is browser chrome around the real agent-launched window; no fake multi-window taskbar and no native RemoteApp claim.
- **2026-12-04 — Delegated launcher lifecycle.** Keep the Job Object open when Firefox/Electron launchers exit 0 so the delegated window survives; terminate the job with the session.
- **2026-12-04 — RDP/device gateway is fail-closed and off by default.** Guacamole scaffold exists server-side, but no browser route/runtime or capability claim until a licensed RDS/guacd lab exists.
- **2026-12-03 — Server-mediated session file transfer.** One-time HMAC tokens, path confinement and policy enforcement; it is not drive redirection or malware scanning.
- **2026-12-02 — Security invariants.** Deny by default, server-side launch authorization, signed short-lived tickets, Ed25519 host identity, HttpOnly cookies + CSRF, no secrets in logs.
- **2026-12-01 — Modular monolith + PostgreSQL.** Avoid distributed control-plane complexity until load/failover evidence demands it.

See `docs/FEATURE_MATRIX.json`, `docs/KNOWN_LIMITATIONS.md` and `research/` for evidence.
