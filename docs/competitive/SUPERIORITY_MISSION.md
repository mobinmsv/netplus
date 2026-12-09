# NetPlus superiority mission — status

**Mission status:** `MISSION_ACTIVE`
**Cycle:** Competitive Cycle 01
**Branch:** `competitive/superiority-cycle-01`
**Started:** 2026-12-09

## Baseline (independently re-checked)

| Item | Value |
|---|---|
| Code baseline | `243f54e73d5425453ba6027f277f8a5c2b057897` (`243f54e`) |
| Docs/branch base | `700b3a87134a1709d4e5ffa8a3e7b18b4486f07b` |
| Latest RC | `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09` |
| RC files/bytes | 66 files; 353,156,484 bytes on disk |
| RC checksums | 65/65 OK (`sha256sum -c` exit 0) |
| Full suite | 820 passed + 3 skipped / 103 files, 0 failed (626.47 s) on the competitive branch; RC2 bundle was 818/103 |
| SBOM / audit | 192 components; `pnpm audit` and OSV 0 advisories |
| Signing | all four Windows binaries `NotSigned` |
| F-019 | mitigated: session epoch (migration 023) |
| F-020 | mitigated: fresh step-up + UI dialog |
| F-001 | **open**: AppContainer probe 5/5 but no private desktop/session worker |
| Matrix | 129 rows: 20 VERIFIED / 48 TESTED / 25 IMPLEMENTED / 24 IN_PROGRESS / 10 BLOCKED / 1 DISCOVERED / 1 N/A; 35 open |
| TSplus baseline | **not measured**; no authorized runtime comparison yet |
| Superiority score | **not computed**; hard blockers prevent an overall claim |

## Known competitive weaknesses (top 20)

See `RESEARCH_BACKLOG.md` for ranking and dependencies. The hard blockers are:
real RDP/RDS, printer/drive redirection, real AD/Entra/SAML, CAL-scale, production
signing, private desktop/session worker, HA, physical multi-monitor, independent
pentest and the TSplus baseline itself.

## Active experiments

| ID | Hypothesis | State | Evidence |
|---|---|---|---|
| E-001 | A real guacd RDP plugin on this host advertises the parameters the gateway needs | REJECTED (1.3.0 lacks cert-fingerprints) | `research/competitive/evidence/E-001/` |
| E-011 | Fail fast with a clear error when guacd lacks certificate pinning | VERIFIED | `research/competitive/evidence/E-001/fail-fast.log` |
| E-002 | H.264 input-to-display latency is dominated by a specific pipeline stage, not by the codec itself | VERIFIED at encoder stage (695→165 ms); end-to-end 385 ms vs JPEG 104 ms, remaining gap upstream | `research/competitive/experiments/E-002/` |
| E-003 | Adaptive JPEG quality/content-aware encoding lowers bandwidth without visible quality loss | NOT_STARTED | — |
| E-004 | A private desktop for AppContainer closes the remaining F-001 desktop gap without breaking capture | NOT_STARTED | — |

## External dependencies (blocked, cannot be purchased without approval)

- Licensed Windows RDS/CAL host for multi-user scale.
- CA-issued Authenticode certificate/HSM.
- Real Entra ID/Active Directory test tenant.
- Independent penetration test.
- Authorized TSplus runtime baseline (trial/VM + second VM RAM).
- Physical multi-monitor, printer, microphone/camera hardware.

## Next actions (ordered)

1. E-001 is rejected for guacd 1.3.0; E-011 fail-fast is verified. The RDP public path stays blocked until guacd 1.6.x and an authorized target exist.
2. Add `capturedAt` stage timestamps on a quiet session; the remaining H.264 gap is ~281 ms above JPEG.
3. Keep the H.264 low-latency args; add the clean end-to-end measurement and CPU check.
4. Update the scorecard and benchmark matrix; commit with evidence.
5. Re-check the TSplus lab prerequisites (RAM/second VM) and record the blocker precisely.

## Rules in force

- No superiority claim without the TSplus baseline and independent review.
- No fake benchmark, no mocked integration presented as real, no test weakening.
- Security, data integrity and licensing compliance are non-negotiable.
- Preserve RC1/RC2 and all evidence; do not rewrite history.
