# Browser RDP with IronRDP (RDCleanPath): desktop and RemoteApp/RAIL

Status: **desktop and RemoteApp/RAIL verified on one Windows 11 lab host; multi-user/RDS acceptance and full TR-003 remain open.**

The browser drives real RDP through the IronRDP WebAssembly client and an authenticated
RDCleanPath WebSocket relay in the API. Desktop mode renders the full Windows desktop; RemoteApp
mode (MS-RDPERP / RAIL) starts only the server-configured program and renders its real Windows
window(s) on a black canvas, with no Explorer desktop or taskbar. The legacy Guacamole WebSocket
route (`/ws/rdp`) and its tests remain for the earlier lab slice and are not used by the portal
launch response.

## Components and provenance

- The browser uses the official core web component `@devolutions/iron-remote-desktop@0.12.1`
  (MIT OR Apache-2.0) with a pinned IronRDP WASM backend built from
  `Devolutions/IronRDP` commit `afe191d7de457ec9766de6ac4097ee431f61ee73` (2026-12-20), which
  includes the RAIL/RemoteApp support absent from the latest npm backend (`0.9.0`). The generated
  backend and a thin TypeScript wrapper are vendored under
  `apps/web/src/vendor/ironrdp-master/` (`ironrdp_web_bg.wasm` is served as a hashed asset).
  Build environment for the vendored artifact: Rust 1.94.1 (`wasm32-unknown-unknown`, GNU host
  linker), `wasm-pack 0.13.1 build --target web --no-opt -- --locked`, with the upstream
  `+simd128,+bulk-memory` / `getrandom_backend="wasm_js"` flags; the generated JS was patched to
  import the WASM URL through Vite.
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
  WebSocket URL, ticket, `credentialsCallback`, `gfxH264(true)` and `clientName("NetPlus")`.
  Desktop mode connects as before. For `mode: "remoteapp"` it also attaches `remoteApp(...)`,
  `railWindowsCallback(...)` and `railExecuteResultCallback(...)`; the header gets a compact
  RAIL toolbar listing the server's windows with activate/restore, minimize, maximize, close and
  “run again” (`railExecute`) actions. The password stays in browser memory, is cleared after the
  connect attempt, and is never sent to the NetPlus REST API, URL, server logs or storage.
- `apps/api/src/routes/rdp.ts` launch response returns `protocol: "ironrdp"`,
  `wsPath: "/ws/rdp/cleanpath"`, the authenticated `destination`, `mode`, `credentialHint`
  (`username`, `domain`) and, for RemoteApp targets, the server-configured `remoteApp` object
  (`program`, `arguments`, `workingDirectory`). No password, key or certificate is returned.
- Migration `027_rdp_remoteapp.sql` adds `remote_app_program`, `remote_app_arguments` and
  `remote_app_working_directory` to `rdp_targets`, with a check that a `remoteapp` target names a
  program. `RdpTargetInputSchema` and the admin target API/UI accept these fields; `executionMode:
  "desktop"` clears them. The admin form exposes the execution mode and RemoteApp fields.
- CSP (`apps/api/src/lib/csp.ts`): `script-src 'self' 'wasm-unsafe-eval'` allows the WASM client;
  `connect-src` keeps the allow-list to self, `data:` (the fallback inlined-WASM fetch path) and
  the configured public origin plus its `ws`/`wss` counterpart.

## Security boundary

- Deny by default: launch requires an enabled target with an assigned application and a matching
  server-side schedule/policy; the WS upgrade repeats the check and requires the one-time ticket
  bound to auth session, user, application, target and gateway.
- The browser never chooses a target host/port or a RemoteApp program. Both come only from the
  server-side `rdp_targets` row; the relay validates the RDCleanPath destination and ticket before
  touching the target. RemoteApp program/arguments/working directory are admin-managed fields
  and reject control characters; the host's RemoteApp allow-list is a second, independent gate.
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

Enable the gateway and allow the target UUID(s) server-side, for example:

```env
RDP_GATEWAY_ENABLED=true
RDP_GATEWAY_ID=netplus
RDP_ALLOWED_TARGETS=<rdp_targets.id>[,<another-id>]
RDP_GATEWAY_MAX_SESSIONS=4
RDP_GATEWAY_IDLE_SECONDS=900
RDP_GATEWAY_MAX_SECONDS=3600
RDP_ALLOW_TOFU_CERTIFICATES=false
RDP_ALLOW_LEGACY_SECURITY=false
```

Create an admin target (requires `applications.write` and CSRF) with a host, an assigned
application, `rdpHost`/`rdpPort`, `username`, optional `domain`, `security: "nla"`,
`certificateMode: "pinned"` and the leaf certificate SHA-256 fingerprint. For RemoteApp set
`executionMode: "remoteapp"` and `remoteAppProgram` (for example
`C:\Windows\System32\notepad.exe` or `||alias`), plus optional arguments/working directory.

**Host-side RemoteApp prerequisite.** The RDP host must allow the program. On Windows Server use
an RDS Session Host / RemoteApp collection. On the Windows 11 Pro lab host this was enabled by
adding least-privilege entries under
`HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Terminal Server\TSAppAllowList\Applications`
(`notepad` -> `C:\Windows\System32\notepad.exe`, `charmap` -> `C:\Windows\System32\charmap.exe`,
with `CommandLineSetting=0`); the existing RDP Wrapper configuration already enables AppServer
mode. Without an allow-list entry the server returns `ExecuteResult: notInAllowList` and the UI
shows “این برنامه در فهرست مجاز RemoteApp میزبان نیست.” This lab host patch is not a supported
multi-user Microsoft RDS deployment; multi-user production still requires RDS/CALs.

## Acceptance evidence

Environment: Windows 11 host, RDP target `127.0.0.1:3389`, NLA, pinned leaf certificate SHA-256
`26bb81b45a45ae0efb89b293888a18e05091a09b697fa37d6d4d453e6274b1d4`, API built from this tree
with the gateway enabled and targets allow-listed; Google Chrome headless driven by lab
Playwright scripts (not committed).

### Desktop mode (2026-12-20)

Verified with the IronRDP client on a single interactive lab session (`test`, session 3):

| Check | Result |
| --- | --- |
| Launch ticket (`POST /rdp/targets/:id/launch`, CSRF + cookie) | 201; mode `desktop`, destination present, no password |
| NLA sign-in / session connect | Connected; clean desktop 1280×720 rendered (earlier run 20.7 s connect under lab load; desktop first frame after 5.8 s) |
| Real cursor | Canvas cursor became an RDP-provided PNG data URL (`cursor: url("data:image/png;base64,...") …`) |
| Keyboard: Win+R / Notepad / Shift | Run dialog appeared; typing `notepad` + Enter launched Notepad PID in the session; typing `NetPlus IronRDP acceptance 2026` with Shift produced correct capitals |
| Mouse: right-click | Desktop context menu appeared and Escape dismissed it |
| Viewport resize | 1024×640 stage fitted the canvas to 1024×576 at y=57; remote surface stayed 1280×720 |
| Disconnect → retry | Form returned with username prefilled and password empty; reconnect restored the same desktop |
| Logout revocation | Logout returned 200; live RDP tunnel closed immediately and the localized disconnect panel appeared |

Screenshots: `docs/evidence/rdp-ironrdp/01-desktop.jpg` … `08-after-logout.jpg`. After switching
to the pinned master WASM build (for RAIL), desktop mode was smoke-tested again: NLA connect,
1280×720 desktop rendering and real Open Desktop screenshot succeeded.

### RemoteApp/RAIL mode (2026-12-20)

Host entries for `notepad` and `charmap` added to `TSAppAllowList\Applications`; target
`RemoteApp Lab Notepad` configured with `executionMode: "remoteapp"` and
`remoteAppProgram: C:\Windows\System32\notepad.exe`. Final run summary (`session 7`):

| Check | Result |
| --- | --- |
| RAIL session connect | Connected in ~18 s; session ran `rdpinit` + `rdpshell` + Notepad; **no `explorer.exe`/taskbar process** in the session |
| Initial program launch | `remoteApp` Client Execute PDU started Notepad automatically (`Untitled - Notepad`), rendered on a black canvas (`01-remoteapp-notepad.jpg`, non-black pixels ≈ 56.8% from the window; the rest black) |
| Typing into remote app | Clicked inside the window and typed `NetPlus RAIL isolated app 2026`; title became `*NetPlus RAIL isolated app 2026 - Notepad`, text visible with correct capitals (`02-remoteapp-typed.jpg`, diff 1% vs blank) |
| Minimize via `rail_window_command` | Window list showed `(کمینه)`; canvas went black (`03-remoteapp-minimized.jpg`, mean luminance 2.2, diff 46.7% vs typed) |
| Restore | Clicking the minimized entry restored the window (`04-remoteapp-restored.jpg`, diff 46.5% vs minimized) |
| Maximize | Window filled the canvas (`05-remoteapp-maximized.jpg`, non-black 95.7%, diff 44.1% vs restored) |
| Second instance (`railExecute`) | “اجرای دوباره” opened a second Notepad window; toolbar listed two windows (`06-remoteapp-second-window.jpg`) |
| Close all windows | `rail_window_command close` removed every window; zero Notepad processes remained; toolbar showed the waiting message and black canvas (`07-remoteapp-closed.jpg`) |
| Logout | Logout 200; tunnel closed and localized disconnect panel shown (`08-remoteapp-after-logout.jpg`) |
| Page errors | None |

Screenshots: `docs/evidence/rdp-ironrdp-remoteapp/01-remoteapp-notepad.jpg` …
`08-remoteapp-after-logout.jpg`.

## Verified tests

- `pnpm vitest run tests/transport/rdp-cleanpath-relay.test.ts tests/transport/rdp-cleanpath-auth.test.ts tests/transport/rdp-route.test.ts tests/transport/rdp-gateway-gateway.test.ts tests/transport/rdcleanpath.test.ts tests/unit/csp.test.ts` → 39 passed (includes the remoteapp target-launch and missing-program validation tests).
- `E2E_BASE_URL=http://127.0.0.1:8081 pnpm exec playwright test tests/e2e/rdp-ironrdp-page.spec.ts` → 3 passed (mocked API boundary, including RemoteApp launch metadata; no real RDP hidden in the mock tests).
- Web/API typecheck and `pnpm --filter @netplus/web build` passed.
- The full repository suite was not re-run in this increment. On this lab host, loopback/PostgreSQL
  connections occasionally reset or timed out during the session; the final acceptance run and
  the focused tests above passed. Treat timings as lab observations, not performance guarantees.

## Known limitations / not accepted

- **RemoteApp is lab-verified only.** Host allow-list configuration (`TSAppAllowList\Applications`)
  is required; this lab used Windows 11 + RDP Wrapper and manual registry entries, not a licensed
  RDS Session Host/CAL deployment. Multi-user, RDS collections, RemoteApp `.rdp`/MSI publishing,
  and automatic host allow-list provisioning are not implemented. Closing/relaunching apps and
  minimize/restore/maximize/close via the toolbar are verified; dragging/resizing a RAIL window on
  the canvas and multi-display RAIL are not tested.
- Not multi-user isolation or per-user OS boundaries; no protected/DRM surface testing. The lab
  session also contains background host services (including a NetPlus session worker), but no
  Explorer desktop/taskbar is rendered.
- Not verified: audio output/microphone, clipboard round-trip, drive/file redirection, printing,
  multi-monitor, SSO/Kerberos/WebAuthn credential pass-through, idle/max timeout and 30 s auth
  recheck against a live browser session, Firefox/Safari, WAN/TLS deployment behind HTTPS,
  RemoteApp reconnect after disconnect.
- The IronRDP component has no `stats()` API exposed in this wrapper, so no FPS/latency benchmark
  was recorded; acceptance measures connect/first-frame timings and visible interaction.
- Desktop viewport resize uses the component's fit scaling; dynamic remote resolution negotiation
  was not exercised.
- The legacy Guacamole WebSocket route and `realGuacdAcceptance: false` remain unchanged;
  `RDP_GATEWAY_CAPABILITY_TRUTH.productAvailable` stays `false` until RDS/CAL, multi-user
  isolation, protected-surface handling and an independent security review are done.
