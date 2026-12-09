# E-001 — live guacd RDP plugin contract

**Date:** 2026-12-09
**Environment:** Windows 11 host + WSL2 Ubuntu 22.04, guacd 1.3.0 (`/usr/sbin/guacd`)
**Command:** `NETPLUS_GUACD_LIVE=1 NETPLUS_GUACD_HOST=127.0.0.1 NETPLUS_GUACD_PORT=4823 pnpm vitest run tests/transport/rdp-gateway-guacd-live.test.ts`
**Probe:** `probeGuacdRdpArguments` against a manually started guacd on port 4823.

## Result

**FAILED for guacd 1.3.0.** The live plugin advertises 76 RDP arguments but **not
`cert-fingerprints`** (nor `cert-tofu`). It offers only `ignore-cert`. The
gateway's contract requires certificate pinning (`cert-fingerprints`) and sends
it unconditionally; a guacd 1.3.0 deployment therefore cannot satisfy the
security contract and a real RDP connection would fail or fall back to a
weaker trust mode.

Actual supports:

```json
{
  "printing": true,
  "audioOutput": true,
  "microphone": true,
  "drive": true,
  "certificateFingerprints": false,
  "multiMonitor": false
}
```

Raw evidence:

- `live-probe.log` — failing test output.
- `probe-args.json` — full argument list and supports object.

## Decision

- **REJECTED** for guacd 1.3.0. Do not claim a real RDP path on this version.
- **BLOCKED** for guacd 1.6.x: Ubuntu 22.04's repository is 1.3.0; a newer
  guacd needs a build (cairo/pango dev packages) or a package from a newer
  distro, and this session has no sudo. No paid download.
- Next step: add a fail-fast capability check so the gateway reports
  `rdp_guacd_cert_pinning_unsupported` instead of a confusing RDP TLS failure,
  and require a compatible guacd (1.6.x) for `RDP_GATEWAY_CAPABILITY_TRUTH.realGuacdAcceptance`.

## What this experiment did not test

- A real RDP target, authentication, rendering, printing, audio, drive or
  multi-monitor. Those remain blocked behind a compatible guacd and an
  authorized RDP target.

## Follow-up (E-011, verified)

The gateway now passes `requiredArgumentNames` (`cert-fingerprints` for pinned,
`cert-tofu` for TOFU) into `connectToGuacd` and rejects a plugin that does not
advertise the required argument before sending any RDP parameter. A live
guacd 1.3.0 connect returns:

```json
{"code":"rdp_guacd_capability_missing","message":"guacd RDP plugin does not advertise: cert-fingerprints; deploy a certificate-pinning-capable guacd (1.6.x)"}
```

Evidence: `fail-fast.log`; unit test in `tests/transport/rdp-gateway-guacd.test.ts`.
