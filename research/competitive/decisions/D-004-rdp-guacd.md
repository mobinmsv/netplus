# DECISION D-004 — RDP: guacd 1.6.0 user-local build, fingerprint prefix fixed

**Date:** 2026-12-09
**State:** `BLOCKED` (no compatible guacd binary on this host), code fix `VERIFIED`

## Findings

- `cert-tofu` and `cert-fingerprints` first appear in **guacd 1.6.0**; no 1.5.x
  release has them. guacd 1.3.0 (Ubuntu 22.04) lacks both.
- No official/distro/Snap/Flatpak/AppImage binary of 1.6.0 exists for
  glibc 2.35. The realistic no-root path is a user-local source build against
  Ubuntu 22.04 FreeRDP 2.6.1. Docker image exists but no daemon.
- guacd 1.3.0 is affected by CVE-2023-30575, CVE-2023-30576, CVE-2023-43826 and
  CVE-2024-35164 (fixed in 1.5.2/1.5.4/1.6.0). It must not be the product path.
- **Critical code fix:** NetPlus sent bare hex fingerprints; FreeRDP expects
  `<hash>:<fingerprint>` (`sha256:AA:BB:…`). Pinned mode would fail closed even
  with guacd 1.6.0. Fixed in `guacd-params.ts`, params test passes.

## Decision

1. Keep the fail-fast `rdp_guacd_capability_missing` behavior; never use
   `ignore-cert` as a production workaround.
2. Attempt the documented user-local guacd 1.6.0 build in WSL on port 14822;
   run the live probe. If the build fails, record the precise blocker (no root,
   no container runtime, no compatible binary) and keep RDP `BLOCKED`.
3. After the probe, test a real RDP target. Until then, do not claim a real RDP
   session; `RDP_GATEWAY_CAPABILITY_TRUTH.realGuacdAcceptance` stays false.
4. Retire guacd 1.3.0 from any product documentation as unsupported.

## Evidence

- Live guacd 1.3.0 probe: `research/competitive/evidence/E-001/`.
- Fingerprint fix: `apps/api/src/transport/rdp-gateway/guacd-params.ts`,
  `tests/transport/rdp-gateway-params.test.ts` (18 passed).
- Read-only guacd/FreeRDP research with primary-source citations (2026-12-09).
