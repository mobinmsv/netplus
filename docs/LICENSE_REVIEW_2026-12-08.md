# License and supply-chain review — 2026-12-08

**Scope:** Phase 0 re-verification and the H.264/encoder work. This is a review
record, not legal advice or a completed compliance claim. The authoritative
component inventory is `docs/SBOM.json` + `docs/THIRD_PARTY_LICENSES.md`.

## 1. Changes in this phase

- No new npm/pnpm dependency was added for H.264 or the admin transfer browser.
  The encoder uses an **operator-installed ffmpeg**; the browser uses built-in
  WebCodecs. The admin dialog uses existing React/VibeFarsi components.
- No binary, media or font asset was added.
- `skills/opencode/**` remains a local, gitignored working copy of third-party
  skill references; only `skills/README.md` is tracked. Do not redistribute it
  without a per-skill licence review.

## 2. Supply-chain evidence

| Check | Result | Evidence |
|---|---|---|
| Production dependency audit | 0 high/critical, 1 moderate across 261 production entries | `.data/phase0-audit.json`; `scripts/release/audit-prod.mjs` |
| OSV scan | 0 high/critical, 1 moderate across 193 SBOM components | `.data/phase0-osv.json` |
| SBOM | CycloneDX, 193 unique npm components, lock hash recorded | `docs/SBOM.json` |
| Exception file | 0 active / 0 expired | `scripts/release/audit-exceptions.json` |
| CI coverage | audit/OSV/SBOM-diff workflow on push/PR/weekly | `.github/workflows/supply-chain.yml` |
| Secrets scan | no private keys/cloud keys/GitHub tokens/`sk-` values | `docs/UNTRACKED_REVIEW_2026-12-08.md` |

These are point-in-time results; they are not a maintained guarantee against a
future CVE.

## 3. Known licence blockers / review items

- **ffmpeg (external):** not bundled. A build with `libx264` is GPL; other
  hardware encoders have their own terms. The operator installs and licenses it;
  NetPlus invokes it as a separate process. See `docs/H264_TRANSPORT.md`.
- **sharp / libvips:** the Windows package declares `Apache-2.0 AND
  LGPL-3.0-or-later`; the installer bundles it, so redistribution notice/source
  relink obligations still require a release review. This is an existing
  blocker recorded in `docs/THIRD_PARTY_LICENSES.md`.
- **@roamhq/wrtc:** BSD-2-Clause package with a prebuilt WebRTC binary; its
  third-party notice file is incomplete. WebRTC remains default-off. A
  codec/patent and notice review is required before distributing it.
- **Node.js / PostgreSQL / Electron / WinSW / Caddy / VC++ runtime:** bundled by
  the existing installers; their notices must be carried into release payloads.
- **Vazirmatn font:** OFL notice is not yet included in the installer payload.
- **Code signing:** no CA certificate or trusted timestamp; all Windows binaries
  remain unsigned. This is a release blocker, not a licence claim.
- **TSplus/runtime:** no proprietary code/assets were copied; static/public
  evidence only.

## 4. Decision

- Stable 1.0 may include the ffmpeg **integration point** but must not bundle
  ffmpeg or advertise a specific encoder build as shipped.
- Do not ship WebRTC-enabled artifacts, the skills catalog or a bundled
  sharp/libvips payload without the outstanding notices/relink review and a
  legal decision.
- Keep the SBOM/audit/OSV workflow green; a pentest and legal sign-off are still
  external gates.
