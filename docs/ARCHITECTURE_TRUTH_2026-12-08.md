# Architecture truth and documented assumptions — 2026-12-08

**Purpose:** S0.1 truth pass. This document records where a label, UI or scaffold
can be mistaken for production readiness. It does not change matrix statuses;
`docs/FEATURE_MATRIX.json` remains the status source and evidence must be linked.

## 1. What is genuinely verified (examples)

- Local auth: password, TOTP, recovery codes, CSRF, lockout, revocation.
- Server-side app authorization, deny precedence, schedules, instance limits.
- Real host enrollment (Ed25519), signed tickets, app launch, WGC/window capture,
  input, reconnect.
- Authenticated WebSocket frames and the optional H.264/WebCodecs path (secure
  context + operator ffmpeg; JPEG fallback).
- Session recording (JPEG stills), shadowing (notification-first, process-local
  registry), shared folders, host-folder grants, file transfer, audit.
- Encrypted DB backup/restore drill and encrypted config backup/restore drill.

“Verified” means the linked evidence in the matrix, not that the whole product is
production-ready or TSplus-parity.

## 2. Contradictions and traps

| Claim / label | Actual implementation | Trap |
|---|---|---|
| “Native application chrome” | Application sessions render the captured Windows titlebar; a `sr-only` group exposes minimize/maximize/restore/close actions to keyboard/screen-reader users. The desktop branch is a different full-screen surface and does not render `RemoteAppDesktop`. | Do not re-add a visible synthetic titlebar; desktop and application layouts are separate. |
| “H.264 is the transport” | H.264 is negotiated only in a secure context, only when the session is not recording, and only when ffmpeg is installed; otherwise JPEG. | On HTTP the browser has no `VideoDecoder`; the badge shows `JPEG`. Never claim H.264 from a UI alone. |
| “WebRTC verified” | A LAN VP8 POC decoded frames once, but the product bridge reported `connected` with no decodable frames in a real Chrome run; it is default-off. H.264/WebCodecs over WS is the measured path. | Do not treat the POC or a `connected` SDP state as a working media path. |
| “RDP gateway” | A server-side Guacamole protocol scaffold/fake-guacd tests exist; no route/browser/real guacd/RDS session. | No pixel/input/print/audio/drive RDP claim. |
| “AppContainer isolation” | AppContainer token/file/privilege boundary for compatible apps on the interactive desktop; Job Objects cap children; no private desktop/session worker, no production AppLocker/WDAC distribution. | App-only capture is not isolation. ENF-004/ENF-006 stay partial. |
| “Drive redirection” | Browser shared folders, host-folder grants and server-mediated session transfer only. No virtual drive letter, WebDAV/SMB or Open/Save redirection. | Explorer/Open-Save still see the interactive user's filesystem. |
| “Admin transfer browser” | Metadata-only dialog/API: direction, filename, size, status, timestamps. | No download, content, path, hash or token is exposed. |
| “Shadowing consent” | Owner notice + instant stop, read-only observer, one-time ticket, audit; no blocking pre-attach accept/deny. Registry is process-local. | Notification-first, not consent-first; single control-plane only. |
| “HA / farm” | Single-process `AgentHub`/socket/observer/shadow registries; no shared lease or gateway routing. | A second API instance does not share sessions. |
| “Stable release” | Latest binary bundle predates H.264, is unsigned, and no new GA bundle was built. | Passing tests are not a GA artifact. |

## 3. Undocumented or easily missed assumptions

- Production TLS is terminated by a reverse proxy (IIS/Apache/nginx/Caddy); the
  API has no built-in certificate manager. WebCodecs additionally requires a
  **browser secure context**, so H.264 is unavailable on plain HTTP LAN.
- ffmpeg is **not bundled**. The host operator installs it and owns the build
  licence (libx264 builds are GPL). The demo uses a local `.data` binary and
  `NETPLUS_FFMPEG_PATH`; neither is shipped.
- The host agent currently runs in one interactive Windows session. Per-user
  workers, RDS/CALs and VM-per-app isolation are external/partial.
- The `nativeWindowControls` prop is effectively always true in the only branch
  that renders `RemoteAppDesktop`; the desktop branch is separate. Do not use the
  prop to infer OS isolation.
- H.264 recording is JPEG-only; enabling recording mid-session does not archive
  H.264 frames until reconnect.
- The H.264 hardware encoder list comes from `ffmpeg -encoders` (compile-time),
  not runtime device validation. `libx264` is the tested default.
- Tests use isolated fakes where noted (fake agent, fake guacd, mock IdP, fake
  LDAP, mocked browser routes). A fake is not integration evidence.
- CI runs typecheck/test/build/audit/OSV/SBOM; the desktop-shell E2E job is new
  and uses bundled Chromium. The accessibility suite requires a seeded API and is
  local/gated; GitHub-hosted CI was not executed from this workstation.
- The local `skills/opencode/` catalog is gitignored; only its index is tracked.
- The latest release bundle is unsigned and stale; no signing-certificate
  infrastructure exists.

## 4. Mocked / partial / broken (do not overclaim)

- **Mocked:** fake agent, fake guacd, mock OIDC IdP, fake LDAP directory, mocked
  portal/WS in E2E.
- **Partial:** AppContainer/file boundary, H.264 hardware/raw, file transfer
  admin browser, WebRTC, RDP scaffold, Electron shell, audio/mic/camera/print,
  SAML/AD/Entra, trusted devices, Defender/firewall posture, HA, CI E2E.
- **Broken/blocked:** real RDP/guacd/RDS session; product WebRTC frame delivery;
  per-user worker/Session-0 capture; drive redirection; signed installers/
  updates; physical device/screen-reader acceptance; TSplus runtime parity.
- **Verified but limited:** H.264 over WSS (not HTTP), recording JPEG, shared
  folders (not a drive), host-folder grants (control-plane host only), shadowing
  (notification-first).

## 5. Traceability

- Status/evidence: `docs/FEATURE_MATRIX.json` / `.md`,
  `docs/REQUIREMENTS_TRACEABILITY.csv`.
- Plan/cards: `docs/superpowers/plans/2026-12-08-netplus-stable-release.md`,
  `docs/PARITY_ROADMAP.md`.
- Evidence reports: `docs/execution/PHASE_0_REPORT_FA.md`,
  `docs/H264_TRANSPORT.md`, `docs/PERFORMANCE_METHOD.md`,
  `docs/BACKUP_RESTORE.md`, `docs/KNOWN_LIMITATIONS.md`.

## 6. Rule

If a claim is not backed by a reproducible command, screenshot, test or audit
entry, it is not a status change. The matrix stays `IMPLEMENTED`/`IN_PROGRESS`
until the evidence exists.
