# Network ports and boundaries

## Development (loopback only)

| Port | Service | Exposure |
|---|---|---|
| 8080/TCP | Fastify API + WS gateway + built SPA | `127.0.0.1` only |
| 5173/TCP | Vite dev server (proxy to 8080) | localhost |
| 5432/TCP | PostgreSQL | localhost/private network |
| 22/TCP | SSH (host administration, optional) | trusted admin network |

## Production (target)

| Port | Service | Exposure |
|---|---|---|
| 443/TCP | TLS reverse proxy → API/WS | public, authorized users |
| 80/TCP | redirect to 443 | public (optional) |
| 8080/TCP | API | loopback/private interface only |
| 5432/TCP | PostgreSQL | private DB network only |
| 3389/TCP | RDP (if any Windows host uses it) | **never public by default**; gateway/VPN only |
| 3478/TCP+UDP | STUN/TURN (future WebRTC) | planned; not implemented |

## WebSocket paths

- `/ws/agent` — Windows agent → control plane; signed host handshake.
- `/ws/session/:id` — browser → gateway; short-lived session token, owner-bound.

Reverse proxy must forward `Upgrade`/`Connection`, use long read timeouts, and avoid logging query strings (session tokens).

## Firewall rules (Windows host agent)

Outbound:
- HTTPS/WSS to the control-plane origin (443).
- DNS, NTP, Windows Update.
Inbound:
- None required for the current pull-connection agent (no public listener).

Do not open 3389 to the internet. Do not expose PostgreSQL. Do not bind the API to `0.0.0.0` without TLS and an explicit authorization decision.

## Trust boundaries

Browser → proxy (untrusted network), proxy → API (private), API → DB (private), API → agent (private WSS), agent → Windows session (local OS). See `docs/ARCHITECTURE.md` and `SECURITY_ARCHITECTURE.md`.
