# Transport layer

The session channel abstraction. It exists so that a second transport can be
added without rewriting call sites, and so that status surfaces have one honest
source of truth (`registry.ts`).

## Today

| Transport | Status | Reality |
| --- | --- | --- |
| `websocket-frames` | implemented | The shipping path: authenticated WebSocket + JPEG/WebP stills from the host agent, mouse/keyboard/clipboard control. `WebSocketFrameTransport` adapts an existing authorized channel; it does not open sockets itself. |
| `webrtc` | poc-verified, unavailable | Chromium ↔ Node proof in `tools/webrtc-poc` (ICE/STUN/DTLS, video track, data channel, reconnect). `WebRtcTransport.start()` throws `webrtc_not_integrated` because the agent has no encoder/RTP path and the API has no media bridge. |
| `rdp` | build-only | FreeRDP 3.34.2-dev0 Windows client + process-isolated launcher in `rdp/freerdp-adapter.ts`. Renders into its own window; not a browser transport. Runtime acceptance blocked on an RDS/VM host. |

Read `research/transports/WEBRTC_POC_RESULTS.md` and
`research/transports/RDP_FREERDP.md` before changing the status column.

## Rules

1. `available: true` requires a real end-to-end session with acceptance
   evidence, not a working demo in a side directory.
2. A transport must reuse the existing server-side authorization (launch ticket,
   app/user/host binding). Media paths do not get a bypass.
3. Do not put browser-supplied executable paths, credentials or free-form
   arguments on a transport API. The FreeRDP adapter is server-configured and
   validates everything it accepts.
4. Secrets never go on a command line. The FreeRDP adapter uses `-from-stdin`
   and tests assert the password is absent from argv and stderr.
5. When a transport cannot serve a session, throw
   `TransportUnavailableError` with a stable `code`; never return a fake
   `ready`.
