#!/usr/bin/env python3
"""Generate the remaining Spec Kit feature groups from reviewed, explicit scope.

001 is written by hand. This script keeps the 25-group index complete while
making every status and blocker visible. It is documentation tooling, not a
production runtime path.
"""
from pathlib import Path

SPECS = {
    "002-identity-authentication": (
        "Identity and Authentication",
        "IMPLEMENTED/TESTED (local identities); FEDERATION BLOCKED",
        "Local password login, TOTP MFA, recovery codes, cookie sessions, CSRF, lockout and revocation.",
        [
            "Password login with scrypt hashing; no plaintext storage",
            "TOTP setup/enable/disable with encrypted secret and replay protection",
            "Ten single-use recovery codes",
            "HttpOnly SameSite=Lax cookie sessions with CSRF double-submit",
            "Account lockout after five failures and configurable login rate limit",
            "Immediate revocation on suspend/password reset",
            "Audit of login, MFA, lockout and revocation events",
        ],
        ["LDAP/AD, Entra ID, SAML, OIDC and WebAuthn are not implemented (B-08)."],
        ["tests/integration/auth-security.test.ts", "tests/unit/crypto.test.ts"],
    ),
    "003-users-groups-rbac": (
        "Users, Groups and RBAC",
        "IMPLEMENTED/TESTED",
        "Organization-scoped users, groups, roles and permission checks.",
        [
            "User create/update/suspend/reset/unlock",
            "Group membership management with active-session impact",
            "System roles plus custom roles with validated permission names",
            "Role/permission aggregation per request",
            "Audit of identity mutations",
        ],
        ["Multi-tenant onboarding UI is not implemented; every query is org-scoped."],
        ["tests/integration/acceptance.test.ts", "tests/integration/auth-security.test.ts"],
    ),
    "004-application-publishing": (
        "Application Publishing",
        "IMPLEMENTED/TESTED (core)",
        "Admin catalog of Windows applications with allowlisted launch definitions, assignments, schedules and policy.",
        [
            "Absolute executable path, fixed arguments, working directory and environment",
            "User/group allow and explicit deny assignments",
            "Deny-by-default effective access and preview",
            "Per-assignment policy tightening",
            "Schedule evaluation in a configured timezone",
            "Instance limits and session/idle timeouts",
            "Revoke active sessions on assignment/app/policy changes",
            "Inventory-assisted manual publishing",
        ],
        [
            "OS-level isolation of launched apps is blocked (B-05).",
            "Child-process and directory allowlists are stored but not OS-enforced.",
        ],
        ["tests/unit/access.test.ts", "tests/integration/acceptance.test.ts"],
    ),
    "005-application-isolation": (
        "Application Isolation",
        "BLOCKED",
        "Operating-system enforcement that a restricted user can run only assigned applications and cannot escape to desktop, shell, files or other sessions.",
        [
            "Dedicated Windows service + per-user session worker",
            "Restricted access token and private desktop/window station",
            "Job Objects for lifecycle/resource control, not as the sole security boundary",
            "AppLocker/WDAC policy for executable and child-process restriction",
            "NTFS ACLs for permitted data directories",
            "No desktop/Explorer/shell/control-panel reachability for application-only users",
            "Open/Save dialog authorization without bypass",
            "Real-host adversarial tests for shell escapes, macros, file associations and child processes",
        ],
        [
            "No isolated Windows lab; implementing without verification would be unsafe and dishonest (B-05).",
            "Current app-only capture must not be presented as isolation.",
        ],
        ["none — blocked"],
    ),
    "006-windows-host-agent": (
        "Windows Host Agent",
        "VERIFIED VERTICAL SLICE",
        "Windows agent that enrolls with Ed25519, receives signed launch tickets, launches approved apps, captures app/desktop surfaces and injects input.",
        [
            "One-time enrollment token; server stores only public key",
            "Signed WS handshake and pinned control-plane key",
            "Ticket signature/host/session/app/expiry/JTI verification",
            "Process launch with fixed args and Job Object cleanup",
            "App-only window capture filtered by launched PID",
            "Desktop capture when explicitly authorized",
            "Mouse, wheel, keyboard/Unicode input",
            "Text clipboard bridge and inventory scan",
            "Reconnect with running-session reconciliation",
            "Heartbeat/pong and metrics",
        ],
        [
            "Agent is a Node process, not a Windows service yet.",
            "Session worker split, restricted tokens and signed installer are blocked (B-05/B-07).",
            "Single-instance apps that reuse a process may fail window discovery; there is no arbitrary-window fallback.",
        ],
        ["docs/WINDOWS_ACCEPTANCE_EVIDENCE.md", "tests/integration/acceptance.test.ts frame path"],
    ),
    "007-session-broker": (
        "Session Broker",
        "IMPLEMENTED/TESTED (single control plane)",
        "Authenticated session creation, host routing, signed tickets, lifecycle, revocation and reconnect.",
        [
            "Server-side re-evaluation of access at launch",
            "Least-sessions/weight host selection with pinned host support",
            "One-time signed launch ticket",
            "Owner-bound browser WS token",
            "Running/disconnected/ended state machine",
            "Admin termination and revoke-on-policy-change",
            "Idle/max duration sweeper",
            "Audit and session events",
        ],
        ["Multi-instance broker coordination (Redis/NATS) and gateway failover are not implemented."],
        ["tests/integration/acceptance.test.ts", "tests/unit/broker.test.ts"],
    ),
    "008-rdp-transport": (
        "RDP Compatibility Transport",
        "BLOCKED",
        "Browser-compatible RDP transport using a vetted adapter, without writing an incomplete proprietary protocol clone.",
        [
            "Evaluate FreeRDP/Apache Guacamole-class solutions for license, maintenance, RemoteApp, clipboard, audio, printing, reconnect and security",
            "Authenticated gateway/broker integration",
            "No direct 3389 exposure by default",
            "Baseline against Microsoft RDP",
        ],
        ["No isolated Windows/RDS host and no vetted guacd/FreeRDP deployment (B-02).", "Not claimed by the product UI."],
        ["none — blocked"],
    ),
    "009-webrtc-transport": (
        "Native WebRTC Transport",
        "BLOCKED",
        "Low-latency native media transport with secure signaling, ICE/STUN/TURN, congestion control and adaptive encoding.",
        [
            "DTLS-SRTP media and authenticated signaling",
            "H.264/VP8/VP9 evaluation with measured compatibility and CPU",
            "Adaptive bitrate/frame rate/resolution",
            "Input over data channel with sequencing",
            "Hardware/software encoder fallback",
            "No false end-to-end encryption claim through a terminating relay",
        ],
        [
            "No vetted native media stack and no Windows test host/network matrix (B-03).",
            "WebSocket frame transport is the verified fallback and is not WebRTC.",
        ],
        ["none — blocked"],
    ),
    "010-web-client": (
        "Web Client and Portal",
        "IMPLEMENTED / PARTIALLY VERIFIED",
        "Persian-first responsive browser portal and real remote canvas, PWA shell, session reconnection and quality controls.",
        [
            "Login/MFA, app catalog, categories, search, favorites",
            "Active sessions, reconnect and terminate",
            "Canvas renderer for the authenticated frame protocol",
            "Mouse/wheel/keyboard and mobile text input",
            "Clipboard policy enforcement and read/write requests",
            "Fullscreen, quality presets, FPS/latency/bandwidth metrics",
            "Persian RTL and English LTR, light/dark themes",
            "PWA manifest/service worker and offline shell",
        ],
        ["Playwright E2E and mobile/touch/accessibility audits are pending.", "Remote audio/microphone and WebRTC are not present."],
        ["pnpm --filter @netplus/web build", "real browser session evidence"],
    ),
    "011-electron-client": (
        "Electron Client and Admin Shell",
        "NOT IMPLEMENTED / BLOCKED",
        "Cross-platform secure Electron client and Windows administrator application reusing the React design system.",
        [
            "contextIsolation on, sandbox where compatible, nodeIntegration off",
            "Minimal preload API with strict IPC validation",
            "Restricted navigation/window creation and CSP",
            "Secure OS credential storage",
            "Application catalog, multi-window, tray, shortcuts, deep links",
            "Local printer integration and file transfer where policy permits",
            "Signed updates with verification",
        ],
        ["No Electron app or packaging exists yet (B-07).", "Do not claim a native client until built and tested."],
        ["none — blocked"],
    ),
    "012-admin-center": (
        "Administration Center",
        "IMPLEMENTED (functional beta)",
        "Real API-backed administration UI for users, groups, apps, assignments, hosts, sessions, audit, security, reports, settings and monitoring.",
        [
            "Every action calls a persisted backend",
            "Server-side permission checks and CSRF",
            "Effective access preview",
            "Host enrollment and inventory scan",
            "Session termination and message",
            "Audit/report views and CSV export",
            "Branding settings",
            "Explicit capability/limitation display",
        ],
        ["Role editor UI is limited; Electron admin not built; accessibility/mobile pending.", "Some pages are Persian-first with partial English copy."],
        ["manual browser verification", "API integration tests"],
    ),
    "013-file-redirection": (
        "File and Device Redirection",
        "BLOCKED",
        "Policy-controlled upload/download, clipboard/file payloads, audio, drives, printers, smart cards and USB where supported.",
        [
            "Canonical path authorization and size/extension limits",
            "Malware scanning integration and transfer audit",
            "Chunked transfer with integrity and cancellation",
            "Clipboard text/image/file policy",
            "Audio/microphone/drive/device redirection",
        ],
        ["File transfer protocol/service and OS sandbox not implemented (B-12).", "No device redirection; do not expose UI labels as working."],
        ["none — blocked"],
    ),
    "014-printing": (
        "Remote Printing",
        "BLOCKED",
        "Remote application printing through a virtual/universal printer or validated PDF delivery workflow.",
        [
            "Per-user/app print permissions",
            "Print queue, preview, cancellation and audit",
            "Temporary file cleanup",
            "Driver signing and Windows print pipeline compliance",
            "Real application print acceptance test",
        ],
        ["No signed virtual printer driver/PDF pipeline (B-04)."],
        ["none — blocked"],
    ),
    "015-advanced-security": (
        "Advanced Security",
        "PARTIAL",
        "Implemented security controls plus explicitly blocked TSplus Advanced Security parity items.",
        [
            "TLS via deployment, authenticated WS, TOTP, lockout, CSRF, session revocation, audit",
            "Security center with real events and capability gaps",
            "Future: IP/geo policies, trusted devices, WebAuthn, EDR/firewall integrations, signed updates",
        ],
        ["IP/geo/trusted devices/WebAuthn/EDR/firewall/signed updates are not implemented (B-09).", "No custom cryptography."],
        ["tests/integration/auth-security.test.ts", "docs/SECURITY_TEST_REPORT.md"],
    ),
    "016-gateway": (
        "Gateway",
        "PARTIAL/BLOCKED",
        "Controlled public entry point and reverse-proxy deployment for TLS/WSS, routing and failover.",
        [
            "Document HTTPS/WSS reverse proxy",
            "No default public RDP exposure",
            "WS gateway routes session/agent traffic",
            "Future redundant gateway and certificate rotation",
        ],
        ["No production gateway/redundancy implementation; TLS is external (B-10).", "Single control-plane instance."],
        ["docs/NETWORK_PORTS.md"],
    ),
    "017-server-farm": (
        "Server Farm and Load Balancing",
        "PARTIAL",
        "Host registry, health, weights and least-load routing for multiple Windows hosts.",
        [
            "Host groups/inventory",
            "Least-sessions/weight routing",
            "Maintenance/drain flag",
            "Session ownership",
            "Future central sync and failover; no live migration promise",
        ],
        ["Only one real host tested; no farm synchronization or live migration.", "No transparent migration of running apps."],
        ["tests/unit/broker.test.ts"],
    ),
    "018-monitoring": (
        "Monitoring and Reports",
        "IMPLEMENTED/PARTIAL",
        "Live oversight using persisted sessions and audit plus Prometheus metrics.",
        [
            "Overview counts from DB",
            "Active/disconnected sessions",
            "Audit/security events",
            "Usage reports and CSV",
            "Prometheus text metrics",
            "Host online state from the hub",
        ],
        ["OpenTelemetry, SMTP/webhook alerts, long-term retention and PDF reports are not implemented."],
        ["/metrics manual verification", "docs/TEST_REPORT.md"],
    ),
    "019-backup-recovery": (
        "Backup and Recovery",
        "PARTIAL",
        "Configuration export and planned database backup/restore runbook.",
        [
            "Configuration JSON export without secrets",
            "pg_dump/restore scripts",
            "Restore verification",
            "Encrypted backup option",
            "Disaster recovery documentation",
        ],
        ["Database backup scripts/restore test still pending (T-017); encryption not implemented."],
        ["docs/BACKUP_RESTORE_GUIDE.md (partial)"],
    ),
    "020-update-system": (
        "Update System",
        "BLOCKED",
        "Signed release/update channels with rollback and verification.",
        ["Signed artifacts", "Update verification/rollback", "Service-safe update procedure"],
        ["No signing key/update infrastructure (B-07)."],
        ["none — blocked"],
    ),
    "021-installers": (
        "Installers and Deployment",
        "NOT IMPLEMENTED/BLOCKED",
        "Windows host agent installer, Electron installers, control-plane deployment package and uninstallers.",
        [
            "Prerequisite/port/service checks",
            "Safe config and certificate setup",
            "Windows service registration",
            "Repair/upgrade/uninstall",
            "Signed releases or explicit unsigned status",
        ],
        ["No installer build/signing environment (B-07)."],
        ["none — blocked"],
    ),
    "022-performance-optimization": (
        "Performance Optimization",
        "PARTIAL",
        "Measured WebSocket transport and an honest comparison plan.",
        [
            "Local FPS/latency/bandwidth observation",
            "Adaptive quality and backpressure",
            "Benchmark methodology for LAN/latency/loss/bandwidth",
            "RDP/TSplus comparison only in an equivalent lab",
        ],
        ["RDP/TSplus baseline blocked (B-01/B-02).", "No target-percentage claim yet."],
        ["docs/PERFORMANCE_REPORT.md"],
    ),
    "023-compatibility": (
        "Compatibility",
        "PARTIAL",
        "Supported OS/browser/application matrix based on verified evidence.",
        [
            "Windows 10/11 + Server support statement",
            "Chrome/Edge/Firefox/Safari browser scope",
            "Win32 app capture tested; .NET/Office/complex apps pending",
            "Single-instance app caveat",
        ],
        ["No Windows Server/VM lab; Office/.NET/Electron app matrix incomplete."],
        ["docs/COMPATIBILITY_MATRIX.md"],
    ),
    "024-production-hardening": (
        "Production Hardening",
        "PARTIAL",
        "Secure deployment, HTTPS, secrets, backups, monitoring and incident readiness.",
        [
            "CSP/Helmet, cookie flags, CSRF, rate limits",
            "No default admin password",
            "Audit, health, metrics",
            "Reverse proxy/TLS guidance",
            "Remaining: SBOM, dependency scan, penetration test, HA, signed installers",
        ],
        ["External security review/pentest and production HA are not complete."],
        ["docs/SECURITY_HARDENING_GUIDE.md"],
    ),
    "025-reference-parity-validation": (
        "Reference Parity Validation",
        "BLOCKED/PARTIAL",
        "Trace every inventoried TSplus capability to implementation and evidence, and compute coverage without inflating it.",
        [
            "Feature inventory from official docs/changelog and installer metadata",
            "Status per feature",
            "Runtime parity tests",
            "Visible blocked/uncertain items",
            "No denominator removal",
        ],
        ["Runtime trial/VM analysis blocked (B-01); parity percentage is inventory coverage, not verified runtime parity."],
        ["docs/PARITY_REPORT.md", "docs/FEATURE_MATRIX.md"],
    ),
}

BASE = Path("specs")


def write_group(slug: str, data: tuple) -> None:
    title, status, summary, reqs, notes, evidence = data
    directory = BASE / slug
    directory.mkdir(parents=True, exist_ok=True)
    lines = [
        f"# Feature Specification: {title}",
        "",
        f"**Feature Branch:** `{slug}`  ",
        f"**Status:** {status}  ",
        "**Created:** 2026-12-02",
        "",
        "## Summary",
        "",
        summary,
        "",
        "## Functional requirements",
        "",
        *[f"- {r}" for r in reqs],
        "",
        "## Security and constraints",
        "",
        *[f"- {n}" for n in notes],
        "",
        "## Acceptance evidence",
        "",
        *[f"- {e}" for e in evidence],
        "",
        "## Acceptance rule",
        "",
        "This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.",
        "",
    ]
    (directory / "spec.md").write_text("\n".join(lines), encoding="utf-8")

    plan = [
        f"# Implementation Plan: {title}",
        "",
        f"**Spec:** `specs/{slug}/spec.md`  ",
        f"**Status:** {status}",
        "",
        "## Technical context",
        "",
        "- TypeScript/Node.js control plane, React/Vite frontend, PostgreSQL, Windows Node host agent where applicable.",
        "- Security invariants from `.specify/memory/constitution.md` and `AGENTS.md`.",
        "- External host/TLS/identity dependencies are documented; no mocked production path.",
        "",
        "## Approach",
        "",
    ]
    if "BLOCKED" in status or "NOT IMPLEMENTED" in status:
        plan += [
            "1. Do not add UI claims or placeholder APIs.",
            "2. Record the external dependency and required lab.",
            "3. Implement only after an authorized isolated environment exists.",
            "4. Produce real acceptance evidence before changing the matrix status.",
        ]
    else:
        plan += [
            "1. Implement the smallest vertical slice with schema/API/UI/tests.",
            "2. Enforce authorization and audit server-side.",
            "3. Test positive, negative and revocation paths.",
            "4. Record evidence and update traceability.",
            "5. Harden and document remaining limitations.",
        ]
    plan += ["", "## Verification", "", "- Typecheck, unit/integration tests where applicable, manual acceptance where required.", "- Update `.project-state/` and `docs/FEATURE_MATRIX.*`.", ""]
    (directory / "plan.md").write_text("\n".join(plan), encoding="utf-8")

    tasks = [f"# Tasks: {title}", "", f"Spec: `specs/{slug}/spec.md`", ""]
    if "BLOCKED" in status or "NOT IMPLEMENTED" in status:
        tasks += [
            "- [ ] Obtain the authorized external environment/dependency listed in the spec and blockers.",
            "- [ ] Implement the real vertical slice.",
            "- [ ] Add positive/negative/security tests.",
            "- [ ] Collect real acceptance evidence.",
            "- [ ] Update traceability and documentation.",
        ]
    else:
        tasks += [
            "- [x] Define schema/API/UI contracts.",
            "- [x] Implement server-side authorization and audit.",
            "- [x] Add automated tests.",
            "- [x] Run real/manual acceptance where available.",
            "- [ ] Remaining hardening items documented in the spec.",
        ]
    tasks += ["", "Attachment evidence belongs in `.project-state/COMPLETED_TASKS.json` and `docs/`."]
    (directory / "tasks.md").write_text("\n".join(tasks), encoding="utf-8")


for slug, data in SPECS.items():
    write_group(slug, data)

(BASE / "README.md").write_text(
    "# Specifications\n\nSpec Kit 1.4.7 artifacts. Start with `.specify/memory/constitution.md` and `specs/001-core-platform/spec.md`. Statuses are maintained in `docs/FEATURE_MATRIX.md` and are deliberately conservative.\n",
    encoding="utf-8",
)
print(f"generated {len(SPECS)} feature groups")
