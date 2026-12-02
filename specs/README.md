# Specifications

Spec Kit 1.4.7 artifacts. Start with `.specify/memory/constitution.md` and `specs/001-core-platform/spec.md`. Statuses are maintained in `docs/FEATURE_MATRIX.md` and are deliberately conservative.

## Artifact profile

The project uses a **lightweight Spec Kit profile**: every feature group has `spec.md`, `plan.md` and `tasks.md`, but the installed `/speckit.plan` workflow artifacts (`research.md`, `data-model.md`, `contracts/`, `quickstart.md`, `checklists/requirements.md`) are not present for every group. The specs were originally generated outside the installed workflow; `.specify/feature.json` is absent.

Phase 4 (2026-12-03) retrofitted the following groups with Spec Kit-shaped sections (user stories, `FR-###` requirements, success criteria, assumptions) while keeping the real implementation status:

- `002-identity-authentication` — WebAuthn/passkeys and generic OIDC SSO.
- `004-application-publishing` — server-mediated session file transfer.
- `005-application-isolation` — measured Windows primitives + fail-closed gate (full isolation still blocked).
- `006-windows-host-agent` — isolation gate, file transfer and unsigned service packaging.
- `011-electron-client` — sandboxed shell + unsigned installers.
- `013-file-redirection` — cross-reference to the transfer slice, drive redirection still blocked.
- `015-advanced-security` — WebAuthn and opt-in session recording.
- `021-installers` — unsigned server EXE and host-agent MSI.
- `024-production-hardening` — Phase 4 surface/installer hardening.

The remaining groups retain the lightweight format. See `docs/SPECKIT_AUDIT.md` (2026-12-02 baseline) and `docs/SPECKIT_PHASE4_AUDIT.md` (Phase 4 changes and gaps) for conformance details.
