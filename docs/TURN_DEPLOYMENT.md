# TURN deployment architecture (Phase 5 / S5.5)

**Status: configuration and credential code implemented and unit-tested; a real
TURN/TLS/WAN session is BLOCKED.** This host has no public IP, no coturn
service and no Docker daemon. Do not read this document as evidence that NAT
traversal works.

## What is implemented

- `apps/api/src/transport/webrtc/ice.ts` parses static ICE servers and builds
  **coturn REST credentials**:
  - `username = <unix-expiry>:<nonce>`
  - `credential = base64(HMAC-SHA1(TURN_SHARED_SECRET, username))`
  - TTL is clamped to 300–86400 seconds (default 3600).
  - A secret shorter than 16 characters, no `turn:`/`turns:` URL, or no TURN
    secret fails closed: no TURN server is advertised.
- `webRtcAvailability()` sends only derived `username`/`credential` pairs to the
  authenticated owner. The shared secret never leaves the API.
- Credentials are regenerated when a session asks for availability, so a new
  session gets a new expiry/nonce. The server-side bridge independently derives
  a valid credential for its own peer.
- Static `WEBRTC_ICE_SERVERS` (JSON array or comma-separated `stun:`/`turn:`
  URLs) is still supported for deployments with fixed credentials.

## Coturn configuration

Use a dedicated host with a public IPv4/IPv6 address and a DNS name. Terminate
TURN/TLS on 5349 with a trusted certificate.

```conf
# /etc/coturn/turnserver.conf
listening-port=3478
tls-listening-port=5349
fingerprint
lt-cred-mech
use-auth-secret
static-auth-secret=<same value as TURN_SHARED_SECRET>
realm=turn.example.com
server-name=turn.example.com
external-ip=<PUBLIC_IP>/<PRIVATE_IP>
min-port=49160
max-port=49999
cert=/etc/coturn/fullchain.pem
pkey=/etc/coturn/privkey.pem
no-cli
no-loopback-peers
no-multicast-peers
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
user-quota=12
total-quota=800
```

Open only:

- `3478/udp` and `3478/tcp` (STUN/TURN)
- `5349/tcp` and `5349/udp` (TURN/TLS, DTLS)
- the relay range `49160–49999/udp` (840 ports; size it for your concurrent allocations)
- SSH/management from an admin network, never the public internet

Do not expose the coturn CLI, Prometheus or the config directory.

## NetPlus environment

```dotenv
WEBRTC_ENABLED=1
TURN_URLS=turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349
TURN_SHARED_SECRET=<random, >= 32 bytes>
TURN_TTL_SECONDS=3600
# Optional static STUN/TURN entries:
# WEBRTC_ICE_SERVERS=stun:stun.example.com:3478
```

The same `TURN_SHARED_SECRET` must be configured in coturn's
`static-auth-secret`. Rotate it by changing both sides during a maintenance
window; existing credentials remain valid until their TTL expires. Never commit
the secret or log it.

## Verification (when a real host exists)

1. Use coturn `turnutils_uclient` with a REST username/credential generated
   from the shared secret (or another TURN test client), from a network outside
   the TURN host; confirm a relay allocation.
2. Open a NetPlus session from a different NAT, force `turn:` UDP and then
   `turns:` TCP/TLS; confirm the selected candidate pair is `relay` in
   `chrome://webrtc-internals`.
3. Block UDP 3478 and confirm the TCP/TLS path still connects.
4. Record RTT, packet loss, relay port usage, CPU and concurrent sessions.
5. Repeat after a coturn restart and after credential expiry; the browser must
   renegotiate rather than silently fall back to a direct candidate.

Until steps 1–5 pass on a real network, the product remains **LAN/same-host
only** and `PERF-003`/`TR-005` stay partial/blocked.

## Monitoring

- coturn logs and process health; alert on allocation failures, auth failures
  and relay-port exhaustion.
- API metric/log for "WebRTC enabled but no ICE servers configured" (do not log
  credentials).
- Browser telemetry: ICE state, selected candidate type, bytes/packets, frames
  decoded, reconnects. These are client-side only in the current slice.
