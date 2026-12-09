# TSplus feature-parity mission

**Status:** `MISSION_ACTIVE`
**Branch:** `competitive/tsplus-parity-autonomous`
**Started:** 2026-12-09
**Reference:** TSplus Remote Access 19.50.0.0 (docs v19), Trial/Enterprise documented; TSplus Advanced Security 7.5.0.0

## Goal

Reach independently verified, production-grade functional parity with the selected
TSplus reference edition. This is not a claim of superiority. Superiority remains a
separate later mission.

## Rules

- Evidence before status. A feature is only `PRODUCT_ACCEPTANCE_VERIFIED` with a
  real workflow in a supported environment.
- Mocks, probes and design documents do not establish runtime acceptance.
- TSplus runtime behavior is unobserved; only documentation and static installer
  metadata are currently available.
- No paid resources, licence bypass, protected-code extraction or credential access.
- Preserve RC2, previous cycles and all evidence.

## Verification levels

1. Unit; 2. Integration; 3. Product acceptance; 4. Independent verification.

## Exit gate

All applicable reference features evaluated, critical workflows (real RDP,
multi-user, isolation, application publishing, web client, install/upgrade,
security, TSplus comparison) verified, and an independent reviewer accepts the
parity matrix. Until then: `MISSION_ACTIVE` or `MISSION_BLOCKED_EXTERNAL`.
