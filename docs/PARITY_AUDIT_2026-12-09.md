# Parity audit — 2026-12-09

**This is an evidence audit, not a TSplus parity percentage.** The reference
runtime is not available; public documentation/static metadata cannot prove
behavioral parity. Row-level status: `docs/FEATURE_MATRIX.json` /
`docs/REQUIREMENTS_TRACEABILITY.csv`.

## Snapshot

- 129 tracked rows: 20 VERIFIED / 48 TESTED / 25 IMPLEMENTED / 23 IN_PROGRESS /
  10 BLOCKED / 1 DISCOVERED / 2 N/A. (REF-017 Electron client retired 2026-12-23.)
- Verified-or-tested evidence coverage: **68/129 = 52.7%** of tracked scope.
  This is not runtime parity.
- Current additions since the 2026-12-07 snapshot: H.264/WebCodecs (real
  Chromium), admin metadata-only transfer browser, worker IPC protocol 5/5,
  AppContainer 5/5 + isolation 6/6, updater 105 tests, fresh unsigned release
  candidate, input-to-display benchmark, browser audio device selection +
  real microphone/loopback acceptance, coturn REST credentials, branding/role
  editor integration tests, and a re-verified 6,738-byte print-to-PDF run.

## Verified (examples, not exhaustive)

- Local auth (password/TOTP/recovery/CSRF/lockout/revocation), RBAC and
  deny-by-default application authorization.
- Host enrollment/Ed25519, signed launch tickets, real Windows app launch and
  WGC/window capture, input, reconnect.
- WebSocket JPEG/WebP/H.264 transport with secure-context fallback, recording
  (JPEG), shadowing (notification-first), shared folders, file transfer,
  audit, encrypted backup/restore.
- AppContainer/file/registry/shell/desktop denial probes; Job process cleanup.
- Update manifest/signing/staging/apply-rollback core (tested with injected
  ports); release bundle checksums/SBOM.

## Partial

- H.264 hardware/raw (libx264 default; h264_mf slower; NVENC/QSV/AMF runtime
  unvalidated; raw-frame deferred).
- File transfer (admin metadata-only; no per-org quota/shared spool/built-in AV).
- Accessibility (axe 15 routes + session/mobile; physical screen reader absent).
- Mobile/QR (simulated 3/3; physical device absent).
- Compatibility (Chrome/Windows 11; Edge/Firefox/Server not run).
- Electron (retired 2026-12-23; browser portal/PWA is the sole client path).
- OIDC/LDAP (mock/fake directory; SAML/real AD/Entra/Kerberos absent).
- Audio (browser input/output selection, real mic/loopback active; audible
  routing, physical unplug and app-level virtual devices absent).
- WebRTC (LAN VP8 frames; TURN credentials implemented, no real TURN/TLS/WAN).
- Multi-monitor (unit/API/protocol only; one physical display on this host).
- Branding/custom domain (branding + PUBLIC_ORIGIN; no per-tenant host/TLS
  automation).
- Defender/firewall (read-only/lab; no production enforcement).
- Updater (real MSI apply/service restart/rollback not wired).

## Blocked / unavailable evidence

- Licensed multi-user RDS/CAL and real agent-on-Server acceptance.
- Two-node farm/failover; process-local registries; split-brain not solved.
- Real RDP/guacd/RDS session (Docker daemon off; no licensed RDS).
- Product WebRTC VP8 frame delivery, TURN/WAN and codec matrix.
- VM-per-app (resources/licensing; decision deferred).
- Trusted Authenticode/code signing, clean-VM MSI/updater matrix.
- Real AD/Entra/SAML commercial IdP; physical passkey/screen reader/phone.
- Independent pentest; maintained CVE programme (point-in-time only).
- TSplus runtime comparison (authorized environment absent).
- Full drive redirection, app-level audio/mic/camera, virtual printer.

## Performance evidence (NetPlus-only)

- Input→software display, 20 samples: JPEG P50 106.6 ms/P95 136.6 ms (0 failures);
  H.264 P50 448.9 ms/P95 595.9 ms (1 failure).
- Transport sample: H.264 ~33 KB/s vs JPEG ~210 KB/s for the same mouse sweep.
- No RDP/TSplus baseline; no WAN/shaped/multi-user benchmark.
- Details: `docs/PERFORMANCE_BENCHMARKS_2026-12-09.md`.

## Audit categories

| Area | Verified | Partial | Unavailable/blocked |
|---|---|---|---|
| Identity/auth | local MFA/CSRF/revocation | OIDC/LDAP | SAML/real IdP/Kerberos |
| Publishing/session | launch/deny/schedule/reconnect | shadow consent | live migration/HA |
| Isolation | AppContainer probes, Job cleanup | worker foundation | per-user worker, WDAC, VM |
| Transport | JPEG/WebP/H.264 WS | H.264 hardware/raw | RDP, WebRTC, TURN |
| Media/files | shared folders, text/file clipboard | print preview, webcam/audio | drive, app-level AV, virtual printer |
| Clients | Chrome/portal/accessibility | mobile/Electron | physical devices, Firefox/Safari |
| Ops/packaging | health/metrics/backup/updater core | unsigned bundle, alerts | signed MSI, clean-VM matrix |
| Reference | docs/static inventory | — | TSplus runtime |

## Verdict

**Incomplete / Gate B not passed.** No parity percentage or “TSplus-equivalent”
claim is supported. The next parity claims require the blocked evidence above,
especially a licensed RDS/worker, RDP/WebRTC, real IdP, clean-VM packaging and
authorized TSplus runtime.
