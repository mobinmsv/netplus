# P-050 / TR-003 M3 — first honest RDP vertical slice

**Status:** server + browser scaffold implemented and tested against the
protocol-accurate **fake** guacd. **TR-003 remains BLOCKED.** No real RDP
session, no RDS host, no RDS CAL, no real guacd 1.6.x sidecar and no rendered
remote pixel have been accepted. `productAvailable` is `false`.

**Date:** 2026-12-05. **Owner:** `rdp` implementer (P-050). **Integrator:** parent session.

---

## 1. What is actually implemented

| Area                 | Files                                                                      | Behaviour                                                                                                                                                                                                                             |
| -------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Target model         | `apps/api/migrations/008_rdp_targets.sql`                                  | Additive `rdp_targets` table: org, required host, optional application, RDP host/port/domain/username, security/certificate mode, SHA-256 fingerprints, execution mode, geometry, enabled. **No credentials are stored.**             |
| Target authorization | `apps/api/src/transport/rdp-gateway/targets.ts`                            | Loads the target by id + org only; re-checks enabled, application binding and the normal deny-by-default application assignment. A target without an application is never launchable.                                                 |
| Shared runtime       | `apps/api/src/transport/rdp-gateway/runtime.ts`                            | One signer, one in-process JTI store, one global session registry and a per-user cap shared by HTTP mint and WS upgrade.                                                                                                              |
| HTTP route           | `apps/api/src/routes/rdp.ts`                                               | Admin target CRUD; portal `GET /api/v1/rdp/targets`; CSRF-protected `POST /api/v1/rdp/targets/:id/launch` minting a one-time HMAC ticket. No host/port/credential is returned.                                                        |
| WebSocket route      | `apps/api/src/ws/rdp.ts`                                                   | `/ws/rdp`: strict Origin, cookie-session re-check, target/assignment re-check, ticket binding + replay rejection, global/per-user caps, bounded Guacamole instruction bridge. No raw TCP proxy.                                       |
| Browser client       | `apps/web/src/vendor/guacamole/*`, `apps/web/src/pages/RdpSessionPage.tsx` | Official Apache Guacamole 1.6.0 `guacamole-common-js` modules (Apache-2.0) vendored with license/notice/provenance; page renders only `Guacamole.Client`'s own display after a valid ticket, never a fabricated frame.                |
| Truth table          | `apps/api/src/transport/rdp-gateway/capabilities.ts`                       | `browserClient`/`productRoute` true (implemented in this repo); `productAvailable`, `rdpRendering`, `realGuacdAcceptance`, `rdsIntegration` false.                                                                                    |
| Tests                | `tests/transport/rdp-route.test.ts`                                        | 11 tests: CSRF, ticket mint, admin create/list, assignment denial + audit, maintenance-mode denial, foreign/missing Origin, replay, target lost access, per-user cap, logout revocation, fake-guacd handshake + vendored-client hash. |

### Ticket properties

- Signed HMAC-SHA-256, key derived from `SESSION_SECRET` + per-process boot
  nonce; TTL 5–60 s (config `RDP_GATEWAY_TICKET_TTL_SECONDS`, default 30).
- Bound to portal auth session, user, application, target id and gateway id.
- Consumed only after signature, timestamps and every binding check pass.
- In-process JTI store; **multi-instance HA is unsupported** until a
  transactional shared store exists.

### Target/launch defaults

- `RDP_GATEWAY_ENABLED=false` by default; every launch fails closed.
- Empty `RDP_ALLOWED_TARGETS` denies every target (existing behaviour).
- A target must have `application_id`; the linked application's assignment
  (including explicit deny and schedules) is evaluated for the user.
- A `pinned` certificate target requires at least one SHA-256 fingerprint.
- `execution_mode = remoteapp` is rejected at the admin API until the model
  stores a RemoteApp program/directory/args.
- `tofu` is stored but still fails closed unless the operator opted into
  `RDP_ALLOW_TOFU_CERTIFICATES=true` for a lab.
- Legacy `rdp` security is stored but still fails closed unless
  `RDP_ALLOW_LEGACY_SECURITY=true` for an isolated lab.
- Per-user cap: 2 concurrent tunnels (constant in `runtime.ts`); global cap:
  `RDP_GATEWAY_MAX_SESSIONS`.
- Organization maintenance mode denies mint (except `super_admin`), audited as
  `rdp.launch_denied` / `maintenance_mode`.
- Logout, password change and administrative suspension close an open RDP
  tunnel immediately through the existing session-socket registry; a 30-second
  re-check also covers natural session expiry.
- Browser ticket transport: Guacamole's `WebSocketTunnel` appends
  `"?" + client.connect(data)`, so the page passes `ticket`/`target` as query
  data and requests the `guacamole` subprotocol. The route also accepts an
  `np-rdp.v1.<ticket>` subprotocol for non-browser clients; both must match if
  both are present.

---

## 2. Evidence (2026-12-05)

```powershell
npx vitest run tests/transport/rdp-route.test.ts
# 1 file passed, 11 tests passed

npx vitest run tests/transport/rdp-gateway-protocol.test.ts `
  tests/transport/rdp-gateway-params.test.ts `
  tests/transport/rdp-gateway-ticket.test.ts `
  tests/transport/rdp-gateway-guacd.test.ts `
  tests/transport/rdp-gateway-tunnel.test.ts `
  tests/transport/rdp-gateway-gateway.test.ts `
  tests/transport/rdp-gateway-guacd-live.test.ts `
  tests/unit/rdp-gateway-config.test.ts `
  tests/transport/rdp-route.test.ts
# 8 files passed, 1 skipped (opt-in live guacd); 81 tests passed

npx tsc --noEmit -p apps/api/tsconfig.json
npx tsc --noEmit -p apps/web/tsconfig.json
npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler `
  --strict --skipLibCheck packages/shared/src/rdp.ts
# all passed

pnpm --filter @netplus/web build
# passed (the page is not registered in App.tsx yet, so its chunk is not in
# the app graph; a temporary Vite build of RdpSessionPage.tsx emitted
# assets/guacamole-common-<hash>.js, proving the ?url asset resolution)
```

The fake guacd proves the wire order `select("rdp")` → `args` →
`size`/`audio`/`image`/`connect` → `ready`, and the server-owned handshake
rejects reserved browser opcodes. It is **not** an RDP server.

Vendored provenance: `apps/web/src/vendor/guacamole/PROVENANCE.md` records
the Apache source archive SHA-256 (`81f9fd5a…deabdee4`) and the generated
bundle SHA-256 (`9421e966…b4102`). The transport test asserts the bundle hash.

---

## 3. Registration the parent must add (integrator-owned files)

1. `packages/shared/src/index.ts`
   ```ts
   export * from "./rdp.js";
   ```
2. `apps/api/src/app.ts` (import + call, near the existing gateway registration):
   ```ts
   import { registerRdpRoutes } from "./routes/rdp.js";
   // after all plugins/hooks and other route registrations:
   await registerRdpRoutes(app, deps);
   ```
   `deps` already has `{ db, config }`; no config.ts change is required — the
   route reuses `config.rdpGateway`, `SESSION_SECRET`, `PUBLIC_ORIGIN` and
   `isProduction`.
3. `apps/web/src/App.tsx`
   ```tsx
   import { RdpSessionPage } from "./pages/RdpSessionPage";
   // outside the AdminLayout / PortalLayout:
   <Route
     path="/rdp/:targetId"
     element={
       <RequireAuth>
         <RdpSessionPage />
       </RequireAuth>
     }
   />;
   ```
4. Optional documentation touch: `.env.example` still says the scaffold is
   “not wired to a product route”; update that comment after merge.
5. Feature matrix / traceability: **do not change TR-003**. It stays BLOCKED.

The admin target API is:
`GET/POST /api/v1/admin/rdp/targets`, `PATCH/DELETE /api/v1/admin/rdp/targets/:id`
(`applications.read` / `applications.write`, CSRF on mutations). There is no
admin UI page in this card; target provisioning is API/SQL only.

---

## 4. Blockers that keep TR-003 BLOCKED

| Blocker                              | Why it remains                                                                                                                                                                                              |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Credential source**                | `noRdpCredential` returns `null`; every real launch fails closed with `rdp_credential_unavailable`. A server-side vault/secret store must be wired. The browser must never be prompted for an RDP password. |
| **Real guacd 1.6.x**                 | None is installed. A Linux/WSL/Docker sidecar pinned by digest, private/loopback only, with a live `select`/`args` probe is required.                                                                       |
| **Windows RDS host + CALs**          | The lab VM has no OS installed; production needs a Windows Server licence + RDS CALs and an RD Licensing server. The 120-day grace is lab-only and must not be reset.                                       |
| **Real RDP acceptance**              | No real browser session, pixel, keyboard/mouse round trip, clipboard, audio, printing, microphone, drive or multi-monitor acceptance exists.                                                                |
| **guacd TLS / HA**                   | guacd TCP is plaintext and isolated by network policy only; the JTI store is in-process, so multi-instance gateways are unsupported.                                                                        |
| **Admin UI**                         | No target-management screen; only the API and migration exist.                                                                                                                                              |
| **RemoteApp / recording / channels** | Not implemented; RemoteApp targets are rejected, recording is denied, and device channels remain separate cards (P-051/P-053/P-055).                                                                        |

## 5. Non-claims

- This is **not** RDP compatibility, not a TSplus parity claim and not a
  replacement for a real RDP server.
- `browserClient: true` means the Apache client is vendored and loadable; it
  does **not** mean the browser has rendered a real RDP frame.
- The black display area on the page is not a fake desktop; it stays empty
  until the gateway sends a Guacamole `sync`/image instruction.
- The fake guacd is test-only and is never shipped or reachable in production.
