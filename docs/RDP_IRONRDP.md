# Browser RDP with IronRDP (RDCleanPath)

Status: **desktop mode verified on one Windows 11 lab host; RemoteApp/RAIL not implemented; full TR-003 still open.**

The browser no longer drives Guacamole for the product RDP page. `RdpSessionPage` loads the
official IronRDP WebAssembly client and the API relays real RDP bytes through an authenticated
RDCleanPath WebSocket. The legacy Guacamole WebSocket route (`/ws/rdp`) and its tests are kept for
the earlier lab slice and are not used by the portal launch response anymore.

## Components and provenance

- `@devolutions/iron-remote-desktop@0.12.1` and `@devolutions/iron-remote-desktop-rdp@0.9.0`
  (npm, license `MIT OR Apache-2.0`) are the only new browser dependencies. They are lazy-loaded
  from `apps/web/src/pages/RdpSessionPage.tsx`; the RDP chunk is about 6.2 MB minified (2.3 MB
  gzip) because the WASM binary is inlined as a `data:` URL.
- `apps/api/src/transport/rdp/rdcleanpath.ts`: strict DER codec for RDCleanPath v1 (version 3390)
  request/response/error PDUs with a 64 KiB handshake cap.
- `apps/api/src/transport/rdp/rdcleanpath-relay.ts`: validates `proxy_auth` (timing-safe against
  the launch ticket) and `destination` (must equal the server-configured target `host:port`),
  dials only the server target, forwards the client X.224 request, reads the X.224 response,
  upgrades to TLS, checks the leaf certificate against pinned SHA-256 fingerprints (or explicit
  TOFU mode), returns the RDCleanPath response with the X.224 response, certificate chain and
  server address, and relays RDP PDUs both ways. Relay errors are bounded RDCleanPath error PDUs
  (`103` target unreachable, `105` TLS failure, `16384` bad proxy auth, `16385` destination
  denied, `16386` pin mismatch, `16387` malformed request).
- `apps/api/src/ws/rdp-cleanpath.ts`: `/ws/rdp/cleanpath` route. Reuses the launch runtime
  (Ed25519 ticket verification, replay tracking), target authorization/assignment evaluation,
  Origin allow-list, cookie auth-session check and per-user/global connection caps. It registers
  the socket with the revocation registry (logout closes it), rechecks the auth session every
  30 s, enforces idle/max durations, requires binary frames up to 8 MiB, and audits open, close,
  tunnel errors and denials. The socket is paused until auth and the relay listeners exist so the
  client's first RDCleanPath PDU is not lost; a delayed-auth regression test covers this.
- `apps/web/src/pages/RdpSessionPage.tsx`: requests a one-time launch ticket, shows the Windows
  credential form (username/domain prefilled from the launch hint, password required), mounts
  `<iron-remote-desktop>`, configures `ConfigBuilder` with the authenticated destination,
  WebSocket URL, ticket, `credentialsCallback`, `gfxH264(true)` and `clientName("NetPlus")`, and
  maps launch/relay errors to Persian messages. The password stays in the component/browser
  memory, is cleared after the connect attempt, and is never sent to the NetPlus REST API, URL,
  server logs or storage.
- `apps/api/src/routes/rdp.ts` launch response now returns `protocol: "ironrdp"`,
  `wsPath: "/ws/rdp/cleanpath"`, the authenticated `destination`, `mode` and `credentialHint`
  (`username`, `domain`). No password, key or certificate is returned. The destination is visible
  to the authorized, assigned user because IronRDP's RDCleanPath request carries it; the relay
  still rejects any request whose destination differs from the server target.
- CSP (`apps/api/src/lib/csp.ts`): `script-src 'self' 'wasm-unsafe-eval'` allows the inlined
  WASM, and `connect-src` adds `data:` for the package's inlined WASM fetch while keeping the
  network allow-list to self, the public origin and its `ws`/`wss` counterpart.

## Security boundary

- Deny by default: launch requires an enabled target with an assigned application and a matching
  server-side schedule/policy; the WS upgrade repeats the check and requires the one-time ticket
  bound to auth session, user, application, target and gateway.
- The browser never chooses a target host/port. The relay only dials the server-configured row
  and validates the RDCleanPath destination and ticket before touching the target.
- TLS to the RDP host is terminated by the NetPlus relay. Pinned fingerprints are verified
  server-side; the certificate chain is returned to IronRDP for CredSSP server public-key
  binding. CredSSP/NLA credentials are encrypted to the RDP server certificate; the relay relays
  RDP PDUs and does not log or persist credentials.
- `RDP_ALLOW_LEGACY_SECURITY=false` and `RDP_ALLOW_TOFU_CERTIFICATES=false` remain the safe
  defaults. Standard RDP security (`security: "rdp"`) is disabled unless explicitly enabled for a
  lab.
- Invalid/replayed/expired tickets, wrong Origin, missing cookie session, wrong target and denied
  assignments fail closed and are audited (`rdp.launch_denied`, `rdp.ticket_minted`,
  `rdp.session_opened`, `rdp.session_closed`, `rdp.tunnel_error`).

## Lab configuration

Enable the gateway and allow the target UUID server-side, for example:

```env
RDP_GATEWAY_ENABLED=true
RDP_GATEWAY_ID=netplus
RDP_ALLOWED_TARGETS=<rdp_targets.id>
RDP_GATEWAY_MAX_SESSIONS=4
RDP_GATEWAY_IDLE_SECONDS=900
RDP_GATEWAY_MAX_SECONDS=3600
RDP_ALLOW_TOFU_CERTIFICATES=false
RDP_ALLOW_LEGACY_SECURITY=false
```

Then create an admin target (requires `applications.write` and CSRF) with a host, an assigned
application, `rdpHost`/`rdpPort`, `username`, optional `domain`, `security: "nla"`,
`certificateMode: "pinned"` and the leaf certificate SHA-256 fingerprint. The portal page is
`/rdp/:targetId`.

## Acceptance evidence (2026-12-20)

Environment: Windows 11 host, single interactive session (session 3, lab user `test`), RDP target
`127.0.0.1:3389`, NLA, pinned leaf certificate SHA-256
`26bb81b45a45ae0efb89b293888a18e05091a09b697fa37d6d4d453e6274b1d4`. API built from this tree
with the gateway enabled and the target allow-listed; Google Chrome headless driven by Playwright
from a lab script (not committed); screenshots under `docs/evidence/rdp-ironrdp/`.

Measured on the final run (timings include lab host load and occasional loopback/DB stalls; earlier
runs connected in ~4–5 s):

| Check | Result |
| --- | --- |
| Launch ticket (`POST /rdp/targets/:id/launch`, CSRF + cookie) | 201 in ~3.1 s; launch response mode `desktop`, destination present, no password |
| NLA sign-in / session connect | Connected in 20.7 s; first painted desktop frame after 5.8 s; clean desktop 1280×720 on a 1280×800 stage |
| Real cursor | Canvas cursor became an RDP-provided PNG data URL (`cursor: url("data:image/png;base64,...") …`) after pointer movement |
| Keyboard: Win+R | Run dialog appeared over desktop (`02-run-dialog.jpg`, pixel diff 10.3% vs desktop) |
| Keyboard: launch app | Typing `notepad` + Enter started Notepad PID 8676 in session 3 |
| Keyboard: typing + Shift | Typed `NetPlus IronRDP acceptance 2026` with explicit Shift key events; Notepad showed it with correct capitals (`04-notepad-typed.jpg`, diff 0.6% vs empty Notepad) |
| Mouse: right-click | Desktop context menu appeared (`05-desktop-context-menu.jpg`, diff 8.5% vs desktop) and Escape dismissed it |
| Viewport resize | Stage 1024×640 → canvas fitted to 1024×576 at y=57; remote surface stayed 1280×720 (`06-resized.jpg`) |
| Disconnect → retry | Credential form came back with username `test`, empty password; reconnect 3.7 s, desktop painted after 4.7 s, pixel-identical to baseline (`07-reconnected.jpg`, diff 0%) |
| Logout revocation | Logout returned 200; the live RDP tunnel closed in 16 ms and the page showed the localized disconnect panel (`08-after-logout.jpg`); both WS URLs in the run were `/ws/rdp/cleanpath` |
| Console/page errors | No page errors; one expected 401 console error from the initial auth check before login |

Notepad was closed by the fallback `taskkill` command sent through Win+R in the final run (Alt+F4
did not always close Windows 11 Notepad because of its save/session prompt).

### Screenshots

- `docs/evidence/rdp-ironrdp/01-desktop.jpg` — clean Windows desktop after NLA sign-in.
- `docs/evidence/rdp-ironrdp/02-run-dialog.jpg` — Win+R Run dialog opened by remote input.
- `docs/evidence/rdp-ironrdp/03-notepad.jpg` — Notepad launched inside the RDP session.
- `docs/evidence/rdp-ironrdp/04-notepad-typed.jpg` — typed text including Shift capitals.
- `docs/evidence/rdp-ironrdp/05-desktop-context-menu.jpg` — right-click desktop context menu.
- `docs/evidence/rdp-ironrdp/06-resized.jpg` — fitted viewport resize.
- `docs/evidence/rdp-ironrdp/07-reconnected.jpg` — desktop after disconnect/retry reconnection.
- `docs/evidence/rdp-ironrdp/08-after-logout.jpg` — tunnel closed after logout (localized error panel).

## Verified tests and caveats

- `pnpm vitest run tests/transport/rdp-cleanpath-relay.test.ts tests/transport/rdp-cleanpath-auth.test.ts tests/transport/rdp-route.test.ts tests/transport/rdp-gateway-gateway.test.ts tests/transport/rdcleanpath.test.ts` → 36 passed.
- `pnpm vitest run tests/unit/csp.test.ts` → 2 passed.
- `E2E_BASE_URL=http://127.0.0.1:8081 pnpm exec playwright test tests/e2e/rdp-ironrdp-page.spec.ts` → 2 passed (mocked API boundary; no real RDP hidden in the mock test).
- Web/API typecheck and `pnpm --filter @netplus/web build` passed.
- The full repository suite was not re-run in this increment. On this lab host, loopback/PostgreSQL
  connections occasionally reset or timed out during the session (affecting some unrelated
  integration runs); the final acceptance run and the focused tests above passed. Treat these
  timings as lab observations, not performance guarantees.

## Known limitations / not accepted

- **RemoteApp / RAIL is BLOCKED_EXTERNAL (not implemented).** The stable
  `@devolutions/iron-remote-desktop-rdp@0.9.0` (latest on npm as of 2026-12-20) has no
  `remoteApp`/RAIL extension. IronRDP master `afe191d7de457ec9766de6ac4097ee431f61ee73`
  (2026-12-20) contains `crates/ironrdp-web/src/rail/` (MS-RDPERP, `remote_app`,
  `rail_windows_callback`, `rail_window_command`) plus the `stats` extension, so RemoteApp needs a
  pinned source build of that crate. That build could not be attempted on this host: no
  `cargo`/`rustc`/`wasm-pack`/`rustup` is installed (PATH or `~/.cargo/bin`), and free physical
  RAM was only ~450–490 MB (8 GB total, `CommitLimit` ~17 GB) with the host already running the
  IDE/browser and lab services. Next step on a build machine: install Rust + `wasm32-unknown-unknown`
  + `wasm-pack`, build the pinned commit (`CARGO_BUILD_JOBS=1`), vendor the output, then add
  `remote_app_program`/arguments/working-directory fields to targets and the RAIL window UI.
  The target model still rejects `executionMode: "remoteapp"`; native application chrome/window
  isolation like TSplus RemoteApp is not delivered yet.
- Not RDS Session Host / RDS CAL, not multi-user, not per-user OS isolation. This is one
  interactive Windows session on one lab host. Protected/DRM surfaces were not tested.
- Not verified: audio output/microphone, clipboard round-trip, drive/file redirection, printing,
  multi-monitor, SSO/Kerberos/WebAuthn credential pass-through, idle/max timeout and 30 s auth
  recheck behavior against a live browser session, Firefox/Safari, WAN/TLS deployment behind HTTPS.
- The IronRDP 0.9.0 component has no `stats()` API, so no FPS/latency benchmark was recorded; the
  acceptance only measures connect/first-frame timings and visible interaction.
- Viewport resize uses the component's fit scaling; dynamic remote resolution negotiation was not
  exercised.
- The legacy Guacamole WebSocket route and `realGuacdAcceptance: false` remain unchanged;
  `RDP_GATEWAY_CAPABILITY_TRUTH.productAvailable` stays `false` until RemoteApp, RDS/CAL,
  multi-user isolation, protected-surface handling and an independent security review are done.
