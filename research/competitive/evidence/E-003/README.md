# E-003 — guacd 1.6.0 user-local build and live capability probe

**Date:** 2026-12-09
**Result:** **PASS for the capability probe**; a real RDP target is still missing.

## Build

Built inside WSL Ubuntu 22.04 as user `mobin`, no sudo, with
`research/competitive/experiments/E-003/guacd-build.sh`:

- source: `guacamole-server-1.6.0.tar.gz` (official Apache archive)
- prefix: `~/.local/guacd-1.6.0`
- RDP-only, FreeRDP 2.6.1 from Ubuntu 22.04, no VNC/SSH/telnet
- dependencies unpacked user-local under `~/guacd-build/deps`

Two build issues were fixed in the script:

1. `jconfig.h` lives in `/usr/include/x86_64-linux-gnu`; added the multiarch
   include path.
2. `libssl.pc` was not in the local pkg-config tree; added `libssl-dev` to the
   downloaded/extracted set.

The first build without FreeRDP headers silently disabled RDP; configure output
was checked for “RDP will be disabled”. The final build reports FreeRDP found
and produces `~/.local/guacd-1.6.0/lib/libguac-client-rdp.so`.

## Capability probe

Started on `0.0.0.0:14822` and probed from the Windows host:

```
NETPLUS_GUACD_LIVE=1 NETPLUS_GUACD_HOST=127.0.0.1 NETPLUS_GUACD_PORT=14822 \
  pnpm vitest run tests/transport/rdp-gateway-guacd-live.test.ts
```

**1 passed.** `strings libguac-client-rdp.so` contains both `cert-tofu` and
`cert-fingerprints`. Raw log: `live-probe-1.6.log`.

## Fingerprint format fix

FreeRDP expects `sha256:<HEX>`, not bare hex. NetPlus was sending bare hex, so a
pinned connection would fail even with guacd 1.6.0. Fixed at the guacd boundary
(`sha256:${fingerprint}`); `tests/transport/rdp-gateway-params.test.ts` passes.

## What is still blocked

- No real RDP target/host is configured. The probe verifies the plugin contract,
  not authentication, rendering, input, printing or session lifecycle.
- `RDP_GATEWAY_CAPABILITY_TRUTH.realGuacdAcceptance` and `productAvailable`
  remain false until a real target acceptance exists.
- TOFU mode is parameter-compatible; pinned mode needs a real certificate test.
- guacd 1.6.0 is a source build local to WSL; producing a supported Windows
  deployment (binary packaging, service, upgrades) is separate.

## Next

Configure a disposable RDP target (Windows Server 2022 Evaluation VM or a
licensed host), run the full connection/render/input/reconnect acceptance, and
record it as `realGuacdAcceptance`. Do not claim a real RDP product path before
that.
