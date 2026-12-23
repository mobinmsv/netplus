# Architecture

Updated: 2026-12-02

## 1. System context

```
 Browser (React/Vite SPA, PWA)
   │ HTTPS + HttpOnly cookie + CSRF
   │ WSS (short-lived session token)
   ▼
 Reverse proxy / TLS (operator-managed)
   ▼
 NetPlus control plane (Fastify, modular monolith)
   ├─ Identity/auth (scrypt, TOTP, sessions, CSRF, lockout)
   ├─ RBAC + policy engine (deny-by-default, explicit deny)
   ├─ Application catalog + assignments
   ├─ Host registry + signed launch tickets
   ├─ Session broker + audit + metrics
   ├─ WSS gateway (/ws/agent, /ws/session/:id)
   ▼
 PostgreSQL 16 (orgs, users, roles, apps, assignments, sessions, audit)
   ▲
   │ WSS signed handshake + frames
   ▼
 Windows host agent (Node/TS, currently interactive session)
   ├─ Ed25519 key + ticket verification
   ├─ Process launch + Job Object cleanup
   ├─ app-only window capture / desktop capture
   ├─ JPEG frames + mouse/keyboard/clipboard/inventory
   └─ Application inventory (Uninstall registry)
```

## 2. Components

### Control plane (`apps/api`)
Fastify 5, PostgreSQL via `pg`, Zod schemas, SQL migrations, cookie sessions, WebSocket gateway. Auth context is loaded per request and permissions are aggregated from roles. It is a modular monolith: service boundaries are folders, not network services. This is intentional until scale-out needs a shared broker.

### Portal/admin (`apps/web`)
React 19 + Vite 7 + Tailwind CSS v4 + vendored VibeFarsi components. RTL is the default; English changes document `lang`/`dir`. A canvas renderer consumes the binary frame protocol; input is normalized to 0..1 coordinates so the host maps to its captured window.

### Shared (`packages/shared`)
Zod request schemas, permissions, policy/access evaluation, schedule logic, WS protocol and frame codec. The same access function is used by portal/admin APIs and tested in isolation.

### Windows agent (`apps/host-agent`)
Node 22/TS. Uses `node-screenshots`/XCap for capture and `koffi` for Win32 input/foreground/JOB APIs; `sharp` encodes JPEG. It enrolls with a one-time token, generates a local Ed25519 keypair (private key never leaves the host), signs the WS handshake, pins the control-plane public key, verifies signed launch tickets, launches only the app definition delivered by the authenticated broker, and streams frames. It does not expose a shell or accept paths from the browser.

### UI system (`packages/ui`)
Real VibeFarsi registry source fetched via the official MCP; owned/copy-paste components, not a UI-kit dependency. Tokens map lapis and light themes. Remote pixels are in a `.remote-surface` LTR canvas and are never mirrored.

## 3. Launch flow

1. User POSTs `/api/v1/portal/applications/:id/launch`.
2. API re-loads user/groups/app/assignments; evaluates deny-by-default policy; denies/logs if not allowed.
3. Broker selects a host (pinned or lowest `sessions/weight`, online, not draining).
4. DB creates `sessions` (launching) and a 60-second launch ticket (Ed25519, claims user/session/app/host/JTI).
5. API sends `launch` with app definition, policy and ticket to the selected agent.
6. Agent verifies signature/claims/expiry/replay, launches the process, finds a window owned by that process, sends `running`.
7. API returns a short-lived session WS token to the browser; browser opens `/ws/session/:id?token=...`.
8. Agent streams binary frames; gateway validates session ownership/host and forwards to attached browser sockets.
9. Browser sends normalized input; gateway forwards to the agent; agent injects via Win32.
10. Revocation/termination/expiry closes clients, sends `terminate`, kills the process tree and records audit/session events.

## 4. Trust boundaries and controls

| Boundary | Control |
|---|---|
| Browser ↔ API | HTTPS (external), HttpOnly SameSite cookie, CSRF header, CSP/Helmet, rate limiting |
| Browser ↔ WS session | Ed25519 short-lived token bound to session and user; origin/token validation |
| Agent ↔ API | Signed challenge (host Ed25519 key), pinned control key, nonce replay cache, host online registry |
| API → Agent | Authenticated WSS; app definitions only from admin-managed DB; signed ticket |
| API ↔ DB | Parameterized queries, org-scoped authorization, transactional mutations |
| Admin UI | Server-side permission checks; UI hiding is not security |
| Agent ↔ Windows app | Process launch with fixed args; Job Object lifecycle; app-only capture by PID |
| Agent ↔ clipboard | Text only; policy checked in control plane and agent; PowerShell bridge |

## 5. Data model (main entities)

`organizations, roles, users, user_roles, groups, group_members, auth_sessions, mfa_recovery_codes, hosts, host_enrollment_tokens, applications, application_assignments, sessions, launch_tickets, session_events, audit_events, settings, user_preferences, file_transfers, print_jobs, alerts, backup_jobs, schema_migrations`.

Policy documents and schedules are JSONB; assignments are unique per app/principal; explicit deny is resolved before allows.

## 6. Transport strategy

- **Verified now:** WSS JPEG frame fallback (server-proxied). Adaptive quality/FPS/scale, binary frame header, backpressure via WS `bufferedAmount`, latest-frame drop when decoder busy.
- **RDP compatibility:** blocked (vetted FreeRDP/Guacamole-class adapter + isolated RDS host missing).
- **Native WebRTC:** blocked (native media stack/test network missing).
- Do not describe the verified fallback as RDP/WebRTC or claim end-to-end encryption beyond TLS.

## 7. Deployment topology (current vs target)

- **Current dev:** API on 127.0.0.1:8080 serving built SPA, PostgreSQL local, agent on same Windows host over loopback HTTP.
- **Target:** reverse proxy with TLS/WSS; API/DB on a private network; Windows hosts enrolled over HTTPS; agent service + per-user session worker for real isolation; RDS/VM licensing where multi-user is required.
- **Scaling limit:** single control-plane instance; in-memory agent/session socket registries. Multi-instance requires a shared broker and sticky WS routing, which is not implemented.

## 8. Deliberate non-goals in current slice

No arbitrary command execution, no remotely accessible generic shell, no hidden monitoring, no trial/licensing bypass, no fake transport claim. Features are disabled and disclosed in `/api/v1/admin/capabilities` and `docs/KNOWN_LIMITATIONS.md`.
