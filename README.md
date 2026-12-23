# NetPlus (نت پلاس)

**Incomplete pre-release — real core vertical slice, blocked enterprise scope.** Version 0.1.0-pre · 2026-12-02.

NetPlus is an independently implemented browser remote-access and application-delivery platform. A user can log in through a Persian-first portal, see only assigned Windows applications, launch one on a registered real Windows host, view live frames in the browser, and control it with mouse/keyboard. Authorization is server-side and deny-by-default, launches use signed short-lived tickets, and sessions are auditable/revocable.

It is **not** a finished TSplus replacement: OS-level isolation, RDP, WebRTC, printing, file transfer, audio, federation, installers and runtime parity remain incomplete/blocked. The Electron desktop client was retired on 2026-12-23; the browser portal/PWA is the sole client path.

![Real Windows app captured in the browser](docs/evidence/windows-session-character-map.jpg)

## Quick start

```powershell
pnpm install
createdb -U postgres netplus
createdb -U postgres netplus_test
copy .env.example .env   # change SESSION_SECRET + bootstrap password
pnpm db:setup
pnpm dev                 # API :8080, web :5173
```

Production-style static build:
```powershell
pnpm --filter @netplus/web build
pnpm --filter @netplus/api exec tsx src/index.ts
```

Windows host agent (after creating an enrollment token in Admin → Hosts):
```powershell
pnpm --filter @netplus/host-agent start -- --server http://127.0.0.1:8080 --token <token> --name HOST-01 --config .data/agent.json
```

## Verified

- 44 automated tests passing (27 unit, 17 real-PostgreSQL/HTTP/WS integration) plus 1 Chrome Playwright portal E2E.
- Real Windows 11 host: Character Map launched, captured, displayed in Chrome; mouse + keyboard delivered; second user launched a separate app; assignment revocation ended the live session.
- Signed host enrollment/handshake, Ed25519 launch tickets, deny-by-default access, TOTP, CSRF, lockout, audit, reports, Prometheus metrics.
- Backup/restore cycle verified into a throwaway database.
- Real VibeFarsi components with provenance; Persian RTL + English LTR, Lapis/light themes, PWA shell.

## Not complete

Critical: OS-level application/filesystem/shell isolation. Also RDP compatibility, WebRTC, printing, drive redirection (server-mediated session file transfer is implemented as a tested partial slice, not drive redirection or malware scanning), audio/mic, multi-monitor, AD/Entra/SAML/OIDC/WebAuthn, IP/geo/EDR, signed installers/service/updates, farm HA, TSplus runtime parity and performance comparison. Native desktop shells are out of scope (Electron retired 2026-12-23). See `docs/KNOWN_LIMITATIONS.md`.

## Documentation

- [`docs/FINAL_REPORT_EN.md`](docs/FINAL_REPORT_EN.md) / [`docs/FINAL_REPORT_FA.md`](docs/FINAL_REPORT_FA.md)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md) · [`.json`](docs/FEATURE_MATRIX.json)
- [`docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`](docs/WINDOWS_ACCEPTANCE_EVIDENCE.md)
- [`docs/INSTALLATION_GUIDE_EN.md`](docs/INSTALLATION_GUIDE_EN.md) / [`FA`](docs/INSTALLATION_GUIDE_FA.md)
- [`docs/SECURITY_FINDINGS.md`](docs/SECURITY_FINDINGS.md) · [`SECURITY_HARDENING_GUIDE.md`](docs/SECURITY_HARDENING_GUIDE.md)
- [`docs/PERFORMANCE_REPORT.md`](docs/PERFORMANCE_REPORT.md)
- [`AGENTS.md`](AGENTS.md) · [`specs/`](specs/) · [`.project-state/`](.project-state/)

## Safety

Do not expose this pre-release publicly. Provide TLS/WSS via a reverse proxy, restrict admin/metrics, and do not publish shells/desktop apps to restricted users until OS-level isolation is implemented and tested. No Windows licensing/session-limit bypass exists or is supported.
