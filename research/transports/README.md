# Transport research

| Document | What it is | Status |
| --- | --- | --- |
| `WEBRTC_POC_REPORT.md` | Authoritative WebRTC proof: exact commands, versions, ICE candidates, frames/bitrate/latency, assertion policy, integration gap to the host agent. | transport proven in POC, not integrated |
| `WEBRTC_POC_RESULTS.md` | Earlier measurement narrative; superseded by the report, kept for the trail. | historical |
| `RDP_FREERDP.md` | FreeRDP acquisition trail, `wfreerdp` reality, credential handling, browser-delivery options, why Guacamole/FreeRDP integration is required. | build-only, acceptance BLOCKED |

Code:

- `tools/webrtc-poc` — Chromium ↔ Node peer, `npm test`, `npm run test:e2e`, results JSON/PNG.
- `tools/freerdp` — build-only client + `verify.mjs` + `evidence/version.txt` / `help.txt`.
- `apps/api/src/transport` — transport contracts, registry, WebRTC refusal, FreeRDP adapter.
- `tests/transport` — 11 tests (10 default, 1 opt-in launch against the real binary).

The shipping transport is still the authenticated WebSocket JPEG/WebP frame
stream. Nothing in this directory changes that claim.
