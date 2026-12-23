# NetPlus Constitution

**Ratified:** 2026-12-02  
**Version:** 1.0.0  
**Scope:** RemoteAccess Enterprise (NetPlus / نت پلاس)

This constitution is mandatory for every change. When a principle conflicts with delivery speed, the principle wins.

## Core principles

### I. Security-first architecture
Every trust boundary is explicit: browser portal/PWA, public gateway, control plane, identity provider, broker, host agent, Windows session, database, cache, files, printer. New components must declare their boundary, credentials, inputs and failure mode before code is merged.

### II. Deny-by-default access control
No application access is granted by omission. Explicit deny has precedence. Authorization is evaluated server-side for each launch and re-checked by the host agent. Hiding a tile, disabling a button or filtering JavaScript is not enforcement.

### III. Real operating-system enforcement
Application restrictions must rely on supported Windows mechanisms (accounts, groups, tokens, ACLs, AppLocker/WDAC, Job Objects, RDS/VM isolation) where the claim is made. Application-only window capture is a privacy/presentation control, not an isolation boundary. Do not advertise OS isolation until an authorized real-Windows security test passes.

### IV. Browser-first remote access
Core remote access must work in a modern browser without installing a native client. The browser portal/PWA is the sole client path; the Electron desktop client was retired on 2026-12-23.

### V. Independent clean-room implementation
Reference products are analyzed for observable behavior and documented capabilities only. No proprietary source, assets, branding, credentials, keys or binaries are copied. No trial restriction, activation, licensing or security protection is bypassed.

### VI. Evidence-based parity
A feature is never marked complete because a screen exists. Acceptance evidence must be real: automated test output, API/DB observation, or a real-host recording/screenshot. Reference capabilities that were not runtime-verified stay visibly uncertain; they are never removed from the denominator to raise a percentage.

### VII. Test-driven, vertical-slice delivery
Every increment starts with acceptance criteria and an executable test where feasible. Authorization, policy and cryptographic branches require positive and negative tests. Mocks are allowed only for isolated test doubles, never in production paths.

### VIII. Measurable performance
Performance claims must name the workload, hardware, network, codec, resolution and measurement method. Do not claim a speedup over RDP/TSplus without an equivalent real benchmark. If a baseline is impossible in the current lab, record the blocker and publish only measured local facts.

### IX. Minimal privileged components
The UI has no OS privileges. The control plane does not execute arbitrary commands. The host agent accepts only signed, authorized app definitions. Future Windows service/session worker split must minimize privilege, enforce Session 0 isolation and use controlled IPC.

### X. Modular architecture and maintainable boundaries
Prefer a modular monolith while it reduces operational risk. Keep identity, authorization, publishing, broker, host, transport, media, files, printing, audit and monitoring as separable modules. Do not hide coupling behind shared mutable globals.

### XI. Accessibility and Persian-first design
All UI uses the VibeFarsi design system and actual components where suitable. Persian is the default language with correct RTL, typography, digits, Jalali dates and logical properties. English/LTR is supported. Keyboard navigation, focus visibility, labels, contrast and error announcement are required. Remote pixels are never mirrored for RTL.

### XII. Windows licensing compliance
No termsrv.dll patching, session-limit bypass, activation bypass or unlicensed multi-user deployment. Multi-user Windows requires RDS licensing or per-VM isolation. Document deployment/licensing requirements rather than promising unsupported configurations.

### XIII. Secure defaults
Bind to loopback unless an operator explicitly configures a public listener. No default production administrator password. Cookies are HttpOnly/Secure/SameSite in production; CSRF is required for cookie mutations; host HTTP is refused outside loopback unless explicitly allowed for a private lab.

### XIV. Least-privilege identity and secrets
Passwords are hashed with a memory-hard KDF. TOTP secrets are encrypted with authenticated encryption. Host private keys never leave the host. Session tokens are hashed at rest. Secrets, clipboard contents and passwords never enter routine logs.

### XV. Auditability
Sensitive actions (login success/failure, MFA changes, user/group/role changes, application creation/assignment, host enrollment, launch, denial, revocation, termination, settings, backup export) produce structured audit records with actor, IP, agent, object and result.

### XVI. No fake production functionality
No empty functions, placeholder routes, fake statistics, mocked remote desktops, hard-coded authorization, simulated printing, fake tests or disabled security controls in production paths. Unimplemented features are disabled and disclosed.

### XVII. Backward-compatible API evolution
APIs are versioned (`/api/v1`), request/response schemas are explicit, and breaking changes require a new version or a documented migration. Errors are structured with correlation IDs.

### XVIII. Reproducible installation
The product must be installable without manual source editing. Scripts, environment examples, migrations, prerequisites, ports and health checks are documented. If an installer/signing requirement is blocked, that remains visible as blocked.

### XIX. Documentation completeness
Every mandatory feature maps to a spec, implementation module, test evidence, known limitations and a status. Persian final documentation explains what works, what does not, why, and exact operating steps.

### XX. Honest reporting
Never report a task as successful when it failed. Never turn a blocker into "complete" by changing the definition. Preserve failed evidence and exact error text. The final status may be INCOMPLETE/BLOCKED; that is acceptable. False completion is not.

## Additional constraints

- Primary stack: TypeScript/Node.js, React/Vite/Tailwind v4, PostgreSQL, browser portal/PWA, Windows host agent. The Electron desktop client is retired (2026-12-23).
- Database migrations are additive and checksummed; no silent edits of applied migrations.
- The remote transport in the verified slice is authenticated WebSocket JPEG/WebP frames. RDP and WebRTC are separate blocked strategies and must not be conflated.
- TLS termination is external (reverse proxy) in the current deployment; production must supply HTTPS/WSS.
- VibeFarsi component provenance must be recorded. Do not substitute shadcn/Radix as the primary system.
- Specs live under `specs/`; traceability lives under `docs/`; execution state lives under `.project-state/`.

## Development workflow and quality gates

1. Read `AGENTS.md` and persistent state.
2. Select the first executable unblocked task.
3. Read the relevant spec and acceptance criteria.
4. Implement the smallest complete vertical change.
5. Run lint/typecheck/unit/integration/security tests applicable to the change.
6. Record evidence, update traceability and project state.
7. Commit a meaningful checkpoint.
8. If blocked, record the exact blocker and continue independent work.

No feature is complete until its acceptance evidence is real. The final product status is determined by the gates in `docs/PROJECT_STATUS.md`, not by optimistic task counts.

**Versioning policy:** constitution changes increment the version and require a recorded decision in `.project-state/DECISIONS.md`.
