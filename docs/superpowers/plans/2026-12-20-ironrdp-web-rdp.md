# IronRDP Browser RDP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native execution; no subagents per operator instruction). Steps use checkbox (`- [ ]`) tracking.

**Goal:** Deliver real RDP (desktop and RemoteApp/RAIL) in the NetPlus browser using IronRDP WASM and a server-side RDCleanPath WebSocket relay, with NetPlus authorization/ticket/audit unchanged.

**Architecture:** Browser runs IronRDP WASM (`@devolutions/iron-remote-desktop` + `@devolutions/iron-remote-desktop-rdp`) through `<iron-remote-desktop>`; Fastify exposes a ticket-authenticated WebSocket RDCleanPath relay that connects only to the server-configured target host:port, performs X.224 + TLS + RDCleanPath handshake, and relays raw frames. Windows credentials are entered in the browser and only passed to IronRDP `credentialsCallback`.

**Tech Stack:** TypeScript, Fastify, `ws`, Node `tls`/`net`, React/Vite, IronRDP npm packages (0.12.1 / 0.9.0 for desktop; pinned source build with RAIL for RemoteApp), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-20-ironrdp-web-rdp-design.md`

## Global Constraints

- Server enforces auth/RBAC/assignment/schedule/maintenance/ticket/caps/audit/revocation; browser never supplies host/port/target destination.
- One-time HMAC ticket (`typ: rdp-gateway`) stays single-use; RDCleanPath relay only connects to `rdp_targets` row's `rdp_host:rdp_port`.
- No Windows password in API/logs/DB/URL; only memory→IronRDP credentials callback.
- No WGC/JPEG on the new RDP path; do not alter legacy multi-session paths unless wiring fallback.
- Existing unrelated working-tree files must not be staged.
- Every task ends with focused tests + commit.

## Review Focus

- WebSocket/relay rejecting arbitrary destination in RDCleanPath request even with valid ticket.
- X.224 response bytes and TLS cert chain ordering/encoding accepted by IronRDP WASM.
- Credential prompt cancellation/error doesn't leave WS/relay open; NLA failure shows an honest message.
- TLS target fingerprint policy fails closed for pinned targets.
- Browser refresh/reconnect doesn't reuse consumed ticket; logout closes active tunnel.

---

### Task 1: RDCleanPath DER codec

**Files:**
- Create: `apps/api/src/transport/rdp/rdcleanpath.ts`
- Test: `tests/transport/rdcleanpath.test.ts`

**Interfaces:**
- `encodeRdcCleanPathRequest(input: { destination: string; proxyAuth: string; x224: Buffer; preconnectionBlob?: string }): Buffer`
- `encodeRdcCleanPathResponse(input: { x224: Buffer; certChain: Buffer[]; serverAddr: string }): Buffer`
- `encodeRdcCleanPathError(input: { errorCode: number; httpStatusCode?: number; wsaError?: number; tlsAlertCode?: number }): Buffer`
- `decodeRdcCleanPathRequest(data: Buffer): { version: number; destination: string; proxyAuth: string; x224: Buffer; preconnectionBlob?: string }` (bounds-checked, max 64 KiB; throws typed error)

- [ ] Write failing tests for request round-trip, response shape, error encoding, malformed/oversized input rejection.
- [ ] Implement minimal DER encoder/decoder for explicit context [0..9] RDCleanPathPdu and RDCleanPathErr.
- [ ] Run `pnpm vitest run tests/transport/rdcleanpath.test.ts`.
- [ ] Commit.

### Task 2: RDCleanPath WebSocket relay

**Files:**
- Create: `apps/api/src/transport/rdp/rdcleanpath-relay.ts`
- Create: `apps/api/src/ws/rdp-cleanpath.ts`
- Modify: `packages/shared/src/rdp.ts` (`RDP_CLEANPATH_WS_PATH = "/ws/rdp/cleanpath"`, launch response additions `transport: "ironrdp"`/`wsPath` optional)
- Modify: `apps/api/src/routes/rdp.ts` (mint still returns same ticket; wsPath cleanpath when enabled)
- Test: `tests/transport/rdp-cleanpath-relay.test.ts`, `tests/transport/rdp-cleanpath-auth.test.ts`

**Interfaces:**
- Relay receives first WS binary message (RDCleanPath request), verifies `proxyAuth === ticket` and `destination === server-configured "host:port"`, opens TCP to target, sends X.224 request, reads TPKT response, upgrades to TLS (`rejectUnauthorized:false`) capturing leaf+issuer DER chain, sends RDCleanPath response, then pipes binary WS ↔ TLS stream. Enforces max frame size/limits, closes socket/relay on WS close/logout.
- Reuses `authorizeRdpTarget`, `runtime.signer.verify`, `runtime.registry`, `runtime.acquireUser`; skips `credentialResolver`; checks target `certificate_fingerprints` server-side against TLS leaf SHA-256 when pinned (fail closed); audits opened/closed/denied.
- Test with fake target TCP/TLS server and FakeAgent-free DB test client: valid ticket opens, wrong destination rejected, reused ticket rejected, pinned fingerprint mismatch rejected, logout closes.

- [ ] Write failing relay unit tests with local TCP/TLS fixtures.
- [ ] Implement relay + route + register in app deps.
- [ ] Write failing route auth tests (cookie/origin/ticket/replay/cap) and pass.
- [ ] Commit.

### Task 3: Browser IronRDP desktop client

**Files:**
- Modify: `apps/web/package.json` add `@devolutions/iron-remote-desktop@0.12.1`, `@devolutions/iron-remote-desktop-rdp@0.9.0`
- Replace: `apps/web/src/pages/RdpSessionPage.tsx` (IronRDP custom element, credentials form, error/retry, connection status; no Guacamole imports)
- Modify: `apps/web/src/pages/admin/RdpTargetsPage.tsx` maybe credentials target hint; existing route `/rdp/:targetId`
- Modify: `packages/shared/src/rdp.ts` types for `transport`/`mode`/launch response.
- Test: `tests/e2e/rdp-ironrdp-page.spec.ts` mocked launch + credentials UI; existing `tests/e2e/rdp-*`/accessibility not broken.

**Interfaces:**
- Page loads launch ticket, renders credentials form (username/domain prefilled from target username/domain? target summary intentionally hides username; use linked identity or ask both; password required), calls `init("ERROR")`, mounts `<iron-remote-desktop>` with `module = Backend`, listens `ready`, configures `ConfigBuilder` with destination from launch response? Design says browser should not receive host/port! Important: RDCleanPath destination is sent by WASM from config `destination`; but if browser must not choose host, page needs destination value from launch response; server passes a destination token? RDCleanPath request destination must equal target; server relay ignores browser destination and uses server target, but IronRDP's `destination` param is sent in RDCleanPath request and needs any string? It sends destination; relay only uses server-side target and validates request destination equals server-configured "host:port". Could return non-secret alias? RDCleanPath response returns server_addr; client uses destination? The client config destination is needed; we can return target destination? Existing design said browser receives no host/port before; but for IronRDP RDCleanPath, `destination` is part of client config and RDCleanPath request; could expose it in launch response (host/port not a secret if browser can discover? Existing tests may assert never includes host/port; alternative send opaque placeholder and relay ignores destination? But relay validation/reference expects destination server_addr. We can have launch response include `destination: "target:<id>"` and relay maps to target; RDCleanPath response `server_addr` actual; does client compare response server_addr? likely uses it for server address in logs; maybe okay. IronRDP RDCleanPath handshake may validate response server_addr? Better check: it might replace destination with server_addr or not validate. Safer to return actual `rdpHost:rdpPort` in launch response? Security docs previously say browser receives no host/port; but RDP connection itself opens target via relay, and destination isn't credential. Still design says "بازگرداندن ... مقصد ثابت server-side" and WS relay ignores arbitrary. We can include `rdpDestination` in launch response only to authenticated assigned user; fine, update tests/capability truth honestly. Or use opaque `destination: target:<uuid>` and relay accepts it mapping to target row; RDCleanPath response server_addr returned; IronRDP client maybe uses config destination only for request; server_addr in response is actual IP for cert validation? Let's inspect later; simplest include `destination` actual in launch response and update docs. Need not decide in plan? We'll implement based on IronRDP behavior.
- Web component `iron-remote-desktop` styling: full remaining height; cursor styles from `setCursorStyleCallback`? Core component handles cursor overrides; ensure CSS doesn't hide cursor.
- Audio playback via `audioPlayback` callback optional WebAudio; clipboard enabled; `gfxH264(true)`; `displayUpdates` visibility; `clientName("NetPlus")`.
- Tests check no guacamole import in page, credential prompt, connect called with expected config via mocked module? Browser cannot easily mock WASM; test UI pre-connect and error states; real acceptance Task 4.

- [ ] Install deps via pnpm, vendor provenance/license note.
- [ ] Implement page; typecheck/build.
- [ ] Add Playwright mocked test; run focused existing suite.
- [ ] Commit.

### Task 4: Real Windows acceptance (desktop)

- Configure RDP target for `127.0.0.2:3389` with linked application/assignment, `RDP_GATEWAY_ENABLED=true`, allowed target, TOFU/pinned fingerprint from actual host cert; test with `test` / `NetPlus!Test2026`.
- Launch via browser Playwright (chrome) against real API + host; verify NLA login, canvas renders actual desktop (non-black), mouse moves + cursor rendered natively, clicks/typing, resize, reconnect; capture screenshot/evidence + latency/FPS (`stats()`).
- Verify audit/WS unauthorized fail-closed and logout closes tunnel.
- Update `docs/RDP_IRONRDP.md`, capability truth, evidence log; commit.

### Task 5: RemoteApp (RAIL)

- Build/vendor IronRDP web client with RAIL extensions from pinned GitHub commit (Rust/wasm-pack; resource concerns documented); or if blocked by toolchain/RAM, record BLOCKED honestly and deliver desktop+relay.
- Extend `rdp_targets` schema/admin/API with `remote_app_program/args/working_dir`; app execution mode remoteapp; `remoteApp` extension fixed server-side; RAIL window toolbar/commands.
- Real acceptance with Notepad/Character Map: no Explorer/desktop, only app window(s), real cursor/input; evidence; docs/limitations; commit.

## Self-review notes

- Spec coverage: RDCleanPath relay, IronRDP desktop, credentials policy, ticket/security, RemoteApp phase, acceptance/evidence covered.
- Open implementation detail to resolve while coding: whether IronRDP RDCleanPath requires actual destination/host in client config; server relay always overrides destination to target row and validates.
- TLS chain/cert verification: relay also checks pinned fingerprint against target row before handing chain; browser/WASM also validates cert chain against credentials/CredSSP. Test both.
