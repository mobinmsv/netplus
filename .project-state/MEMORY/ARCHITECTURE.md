# Architecture memory

**Updated:** 2026-12-05

- `apps/api`: Fastify modular monolith, PostgreSQL, REST admin/portal API, WebSocket gateway and session broker. Migrations are SQL files under `apps/api/migrations`.
- `apps/web`: React/Vite portal and admin center, Persian-first RTL with English LTR, VibeFarsi components, PWA shell.
- `apps/host-agent`: Node/TypeScript Windows agent. Launches only server-authorized apps, keeps the process tree in a Job Object, captures the launched window, sends JPEG/WebP frames and receives input over an authenticated WebSocket.
- `packages/shared`: shared types, Zod schemas, permissions, access policy and WS protocol.
- `apps/electron-client`: removed 2026-12-23; the desktop client is retired and the browser portal/PWA is the sole client path.
- `installer/windows`: self-contained Windows beta setup/MSI payload and bootstrap scripts.

Key flow: password/OIDC login -> HttpOnly session + CSRF -> deny-by-default application access -> signed short-lived launch ticket -> host agent launches the app -> WGC per-window capture -> browser canvas -> input/clipboard/file-transfer messages bound to the owning session/host.

Canonical details: `docs/ARCHITECTURE.md`, `docs/SECURITY_ARCHITECTURE.md`, `docs/WGC_CAPTURE.md`, `docs/REMOTEAPP_DESKTOP.md`, `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`.

Boundaries: app-only capture is a privacy/presentation control, not OS isolation. RDP runtime, printing, audio/microphone, drive redirection, Desktop Duplication and true RDP multi-monitor are not implemented.
