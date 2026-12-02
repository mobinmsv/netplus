# Spec Kit Phase 4 reconciliation

Date: 2026-12-03 (Asia/Tehran)  
Matrix: `docs/FEATURE_MATRIX.json`, regenerated at `2026-12-03T02:11:52+03:30`, **128 rows**.

## Verified

- All 25 Spec Kit feature groups (`specs/001-*` … `specs/025-*`) have `spec.md`, `plan.md` and `tasks.md`.
- All 128 matrix `spec` references resolve (multi-spec rows split on `;`).
- `docs/REQUIREMENTS_TRACEABILITY.csv` has 128 rows in the same ID order with 0 status mismatches.
- `research/feature-inventory/features.json` has 128 entries.
- Summary: **20 VERIFIED, 30 TESTED, 33 IMPLEMENTED, 12 IN_PROGRESS, 29 BLOCKED, 3 DISCOVERED, 1 NOT_APPLICABLE**. Verified/tested = **50/128 = 39.1%** of tracked scope, not runtime parity.
- No row claims `COMPLETE`; no fabricated evidence.
- Phase 4 spec updates cover WebAuthn, generic OIDC, file transfer, recording, isolation, installers and transport work in their existing feature groups.

## Honest gaps

- The specs are maintained feature artifacts, not a full recreation of every Spec Kit template section (FR IDs, full checklists, per-phase design artifacts) for all historical groups.
- Physical-authenticator WebAuthn, AppContainer/session-worker isolation, clean-VM installer acceptance, browser RDP/WebRTC integration, SAML/LDAP and commercial-IdP acceptance remain unverified and are labelled accordingly.
- The historical `docs/SPECKIT_AUDIT.md` describes an earlier 127-row snapshot; the current 128-row matrix and CSV are authoritative.
- One blocker reference is a free-text qualifier (`B-08 (SAML/LDAP/AD only)`); it resolves to B-08 but is not machine-clean.

## Commands

```bash
python scripts/docs/generate_matrix.py
# generated 128 rows, verified/tested=39.1%
```

No implementation status was raised without code/test evidence. Runtime TSplus parity remains blocked by the unbooted lab VM.
