# Source audit

Date: 2026-12-02

## Scope
Repository source under `apps/`, `packages/`, `tests/`, `scripts/`, specs/docs. Generated/vendor/reference folders excluded from copying claims. This is an engineering audit, not a legal review.

## Results

- No `TODO`/`FIXME`/`XXX` markers found in application source at audit time.
- No production path uses static fake dashboards: overview/metrics/reports query PostgreSQL or live hub state.
- Test double: `tests/helpers/fake-agent.ts` is clearly labelled and used only by integration tests. It does not exist in production paths.
- Real Windows capture evidence exists (frames/input) separate from the fake agent.
- No arbitrary-shell API or generic process-execution route exists in the control plane.
- Host agent exposes no HTTP listener; it dials the control plane.
- All SQL uses parameterized queries in route/service modules (verified by inspection).
- Secrets are excluded from config export; MFA encrypted; password hashes not returned.
- UI is built from VibeFarsi components fetched through the official MCP; provenance recorded.
- TSplus proprietary installers are excluded from Git (`.gitignore`); only metadata/evidence text is committed.
- No trial/licensing/activation bypass code exists.

## Gaps / risks

- `as`/non-null assertions exist in carefully scoped places; review before release.
- Some admin pages have limited error-path UX; API errors are displayed but not every focus/scroll case.
- Route coverage is incomplete for reports/settings/messages/host deletion.
- No automated dependency vulnerability scan/SBOM verification in CI (SBOM generated manually).
- Node `koffi`/native capture dependency introduces platform-specific binary risk; release SBOM must include the exact native packages.
- No signed build provenance; no reproducible-build verification.
- Some docs use generated feature counts; regenerate via `scripts/docs/generate_matrix.py` after changes.
- Development evidence includes `.data` ignored files; only selected screenshots/docs are committed.
- Git history is new; no long-term review trail yet.

## Files of concern

| Area | File | Note |
|---|---|---|
| Auth | `apps/api/src/auth/service.ts` | lockout/MFA/session logic; covered by tests |
| Crypto | `apps/api/src/lib/crypto.ts` | standard primitives; no custom crypto |
| Access | `packages/shared/src/access.ts` | critical policy function; unit-tested |
| Launch | `apps/api/src/services/sessions.ts` | authorization + broker + ticket |
| Gateway | `apps/api/src/ws/gateway.ts` | token binding, frame forwarding, input budget |
| Agent | `apps/host-agent/src/agent.ts` | ticket checks, capture/input lifecycle |
| Agent Win32 | `apps/host-agent/src/win32.ts`, `process.ts` | FFI; Windows-specific risk |
| UI session | `apps/web/src/pages/SessionPage.tsx` | canvas/input/clipboard; needs E2E/a11y |
| Tests | `tests/helpers/fake-agent.ts` | test double, never production |

## Conclusion

The source is a coherent, real vertical slice with meaningful security tests and no fake production dashboards. It is **not** release-audited: OS isolation, dependency scanning, pen-test and installer provenance remain open.
