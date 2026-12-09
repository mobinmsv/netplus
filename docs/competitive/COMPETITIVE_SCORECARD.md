# Competitive scorecard — NetPlus vs TSplus

**Status:** NetPlus internal scores are evidence-based; TSplus scores are **not measured**. This file must not be used to claim overall superiority. Hard blockers are listed separately and are not averaged away.

Scoring: 0 = absent, 1 = scaffold/documented only, 2 = partial/lab, 3 = working with important gaps, 4 = production-grade with minor gaps, 5 = measured best-in-class. Weights sum to 100.

| # | Dimension | Weight | NetPlus | Evidence / limitation | TSplus |
|---:|---|---:|---:|---|---|
| 1 | Remote desktop performance | 4 | 2 | WebSocket frame transport + optional H.264; no production RDP path | RDP-based, documented; not measured |
| 2 | Input-to-photon latency | 5 | 2 | JPEG P50 106.6 / P95 136.6 ms; H.264 P50 448.9 / P95 595.9 ms at baseline; encoder first access unit improved 695→165 ms on 2026-12-09, end-to-end pending; software-display clock, no TSplus baseline | Not measured |
| 3 | Connection establishment | 3 | 2.5 | Signed ticket + WS session tested; no RDP target | Not measured |
| 4 | Session stability | 4 | 3 | Reconnect, heartbeat, sweeper tests; no multi-user soak | Not measured |
| 5 | Reconnection speed | 3 | 2.5 | WS reconnect tested; no RDP/HA | Not measured |
| 6 | CPU efficiency | 3 | 2.5 | No controlled NetPlus-vs-TSplus profile | Not measured |
| 7 | RAM efficiency | 2 | 2.5 | No controlled profile; host-agent/API are modest | Not measured |
| 8 | Network bandwidth efficiency | 3 | 3 | H.264 ~33 KB/s vs JPEG ~210 KB/s on one Character Map sweep | Not measured |
| 9 | Image quality | 3 | 3 | JPEG/WebP/H.264 quality presets; no objective comparison | Not measured |
| 10 | Multi-user scalability | 6 | 1 | No licensed RDS/CAL; no session load | Documented RDS; not measured |
| 11 | Application publishing | 6 | 3 | Server-side launch, assignments, policy; limited Win32 compatibility | Documented; not measured |
| 12 | Windows compatibility | 5 | 2 | Chrome/Win11/Character Map; Office/.NET/Server not accepted | Documented broad; not measured |
| 13 | Security architecture | 8 | 3.5 | Deny-by-default, signed tickets, step-up, consent shadowing; unsigned binaries, F-001 open | Advanced Security product documented; not measured |
| 14 | Identity and authentication | 5 | 2.5 | Local auth/MFA/passkeys strong; AD/Entra/SAML mock only | Documented AD/SAML; not measured |
| 15 | Session isolation | 7 | 2.5 | AppContainer probe 5/5; no private desktop/session worker; multi-user untested | RDP session isolation; not measured |
| 16 | File and device redirection | 4 | 1 | Server-mediated file transfer/shared folders only; no drive/printer | Drive/printer documented; not measured |
| 17 | Audio and webcam performance | 4 | 2 | Host audio loopback and webcam preview; no app-level virtual devices | Documented; not measured |
| 18 | Multi-monitor support | 2 | 2 | API/protocol/unit tests; one physical display | Documented; not measured |
| 19 | Administration experience | 3 | 3.5 | Persian RTL admin, users/groups/apps/hosts/sessions/audit/security | Not measured |
| 20 | End-user experience | 4 | 3 | Browser portal, PWA, QR handoff (simulated), session controls | Not measured |
| 21 | Installation and upgrades | 3 | 1.5 | Unsigned EXE/MSI, stale Electron, clean-VM blocked | Documented installer; not measured |
| 22 | High availability | 3 | 1 | No multi-server HA/failover | Documented farm/gateway; not measured |
| 23 | Monitoring and diagnostics | 2 | 2.5 | Health/metrics, audit, session stats; alert delivery partial | Not measured |
| 24 | Deployment simplicity | 2 | 2 | Dev bootstrap and Docker package BUILD_ONLY; production signing absent | Not measured |
| 25 | Reliability and recovery | 2 | 2.5 | Backup/restore drill, reconnect, tests; no full-host DR | Not measured |
| 26 | Maintainability | 1 | 3 | Typed monorepo, 818 tests, modular routes; some large files | Not measured |
| 27 | Accessibility | 1 | 2.5 | axe 15 routes + session/mobile; no physical screen-reader acceptance | Not measured |
| 28 | Extensibility and API quality | 1 | 3 | Typed shared schemas, documented API surfaces; no public ecosystem | Not measured |
| 29 | Operational cost | 0.5 | 2 | No TCO measurement; Windows nodes, Node/Postgres | Not measured |
| 30 | Overall product quality | 0.5 | 2.5 | Strong evidence discipline; GA blockers remain | Mature commercial product |

## Hard blockers (not averaged)

- F-001: no private desktop/session worker; interactive-session boundary remains.
- Production code signing absent; all delivery binaries `NotSigned`.
- Clean-VM install/upgrade/rollback and signed updater not accepted.
- Licensed RDS/CAL multi-user scale not tested.
- Real AD/Entra/SAML and SCIM/offboarding not tested.
- Independent penetration test absent.
- Real TSplus runtime baseline absent; no superiority score is valid.
- RDP, printer, drive, physical multi-monitor, WAN TURN and app-level devices incomplete.

**Overall competitive score:** withheld until the TSplus baseline and the hard blockers are resolved. Reporting a single weighted number now would hide critical weaknesses, which this mission forbids.
