# Decisions (ADR-lite)

## D-001 — Modular monolith Fastify API for the control plane
Chosen for a small team and operational simplicity. Service boundaries are enforced by module folders (`auth`, `services`, `ws`, `routes`). Multi-instance scale-out requires shared session/host routing (Redis/NATS) and is not silently assumed.

## D-002 — PostgreSQL 16 with SQL migrations
Real relational integrity, constraints, JSONB policy documents and SQL audit. Migration runner stores checksums and refuses edited history. Tests use a separate `_test` DB and destructive schema reset.

## D-003 — Server-side deny-by-default authorization, explicit deny wins
Effective access is a pure function in `packages/shared/src/access.ts`, unit-tested and used by portal/admin APIs. Policy overrides only tighten; a group allow can never widen a user-specific tighter policy. UI filtering is cosmetic.

## D-004 — Ed25519 signed launch tickets and agent key pinning
Host enrollment receives only the agent public key. The agent signs its WS handshake; the control plane signs short-lived launch tickets with its private key. The agent verifies signature, host/session/app claims, expiry, and one-time JTI. No shared host password.

## D-005 — WebSocket JPEG frames as the verified fallback transport
Real Windows capture → JPEG → authenticated WebSocket → browser canvas is implemented and verified. It is explicitly **not** RDP and not WebRTC. RDP/WebRTC remain separate blocked transport strategies. This avoids falsely claiming parity.

## D-006 — App-only capture is privacy, not isolation
`node-screenshots` captures only windows whose PID matches the launched process. This prevents showing unrelated windows in the normal case. It is not an OS security boundary. Stronger isolation requires the service/session/AppLocker/WDAC work documented in blockers.

## D-007 — Job Objects for process cleanup, not as a security boundary
The agent assigns the launched process to a kill-on-close Job Object and also uses `taskkill /T /F` as a fallback. This is lifecycle cleanup only.

## D-008 — VibeFarsi as the owned component system
Components were fetched through the official VibeFarsi MCP and vendored into `packages/ui`; no shadcn/Radix primary library. Lapis is the default dark design language; a light "light" token set preserves the same shape language. Remote pixels are never mirrored.

## D-009 — Spec Kit integration is real
`specify init . --here --integration opencode` installed Spec Kit 1.4.7 with `.specify/` scripts/templates and `.opencode/commands/speckit.*`. Specs use those templates; do not fabricate look-alike workflows.

## D-010 — No fake production features
Every UI action calls a real API that persists data. Capabilities are listed explicitly (`/admin/capabilities`) and the UI marks non-implemented transports/features as inactive. Tests use a clearly isolated `FakeAgent` only for the control-plane protocol; real Windows capture was verified separately with evidence.

## D-011 — Cookie + CSRF for browsers; bearer/agent signatures for machines
Browser sessions use HttpOnly SameSite=Lax cookies; state changes require double-submit CSRF. Agent WS uses signed handshake; session WS uses a short-lived Ed25519 token bound to session/user. No localStorage session token is used for the API.

## D-012 — Single organization in v1, org-scoped queries everywhere
All control-plane tables carry `org_id` and API queries scope by the authenticated user's org. Multi-tenant onboarding/isolation UI is not implemented; do not claim multi-tenancy.

## D-013 — Development host agent allowed on localhost HTTP only by default
The agent refuses plain HTTP to non-local hosts unless `--allow-http` is passed. Production must use HTTPS/WSS behind a trusted certificate; no certificate validation bypass is provided.
