# Licensing requirements

## NetPlus project dependencies
- Direct/transitive npm licenses are inventoried in `docs/THIRD_PARTY_LICENSES.md` and `docs/SBOM.json`.
- Dominant license: MIT; also Apache-2.0, ISC, BSD-2/3, MPL-2.0, BlueOak, CC-BY-4.0, and one `Apache-2.0 AND LGPL-3.0-or-later` package. Review the exact package and obligations before redistribution.
- VibeFarsi components are vendored copy-paste source from the official registry; confirm current vendor terms before commercial redistribution.
- The project does not include proprietary TSplus binaries or copied assets. Reference installers are excluded from Git.

## Microsoft Windows / RDS
- A Windows 10/11 host is single-user interactive in this implementation. **Concurrent independent users require Microsoft RDS licensing or per-user VM isolation.**
- Do **not** patch `termsrv.dll`, bypass session limits, bypass activation, or use unlicensed RDS. NetPlus does not implement or endorse such modifications.
- Windows Server CALs/RDS SALs, RemoteApp/RDS roles, and the customer's Microsoft agreements are the operator's responsibility.
- A Windows Server RD Session Host needs a Windows Server licence plus RDS CALs (per user or per device). The 120-day RDS grace period is for evaluation only; record the state and do not reset it. Production needs an activated RD Licensing server. The current agent does not create Windows user sessions; it launches applications in the existing interactive session. Multi-user support remains blocked (B-06).
- **2026-12-07 evaluation incident:** the lab `NP-LAB-BASE` (Server 2022 Evaluation, RDS in grace) was restored to a `clean-os` checkpoint that predates the first RDP logon, which left the RDS `GracePeriod` key absent; the next RDP logon would start a fresh 120-day grace. Do not restore that checkpoint again, do not open new RDP sessions to re-prove two-session capability, and do not use snapshots to extend any evaluation. Production RDS/CALs remain `BLOCKED_EXTERNAL_COST`. See `docs/WINDOWS_LAB_STATUS.md` §4 and `docs/PHASE4_COMPATIBILITY_BENCHMARK.md`.
- **TSplus is not an RDS-role product.** Its documented prerequisites require the RDS/Terminal Services and RDS licensing roles to be absent, and its vendor "no CALs" claim is not a legal conclusion for NetPlus or for customers. Do not cite it as CAL compliance. See `research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`.

## Apache Guacamole / FreeRDP / printing (Phase 6)
- Apache Guacamole Server (`guacd`) and `guacamole-common-js` are **Apache-2.0**; FreeRDP is **Apache-2.0**. Keep `LICENSE`/`NOTICE` and third-party notices, record the pinned release/tag and image/source hashes, and do not use Apache trademarks to imply endorsement.
- `guacd`/FreeRDP are native parsers of untrusted RDP/Guacamole data. Pin versions, build/review the image, isolate it (no public 4822), and maintain CVE monitoring. The current repository does not ship a signed guacd/FreeRDP product component.
- Guacamole RDP printing requires **Ghostscript** (`gs`) on the guacd host to convert PostScript to PDF. Ghostscript is **AGPL-3.0 or Artifex commercial**. Do not bundle the AGPL build in a proprietary installer or SaaS without legal review; the AGPL has network-use and source-disclosure obligations, and a separate process does not automatically avoid them. Options: commercial Artifex licence; operator-provided Ghostscript with explicit AGPL acceptance (may still be unsuitable commercially); or a licensed PDF printer SDK/driver.
- The Phase 6 gateway refuses to start with `RDP_PRINTING_ENABLED=true` unless `RDP_PRINTING_LICENSE_ACKNOWLEDGED=true`. That flag records an operator/legal decision; it does not install or verify Ghostscript.
- A signed, redistributable virtual printer driver (alternative path) needs vendor distribution rights and real print acceptance.
- USB, webcam, smart-card, serial and TWAIN redirection are not implemented or claimed. Multi-monitor is not provided by Guacamole 1.6.x (`GUACAMOLE-288` open).

## Reference product
- TSplus trial: 15 days, max 5 users (official FAQ). Advanced Security trial is separate.
- Runtime analysis must comply with the TSplus license/terms and be performed in an isolated lab; no activation/trial restriction is bypassed.
- The trial bootstrappers are not distributed in this repository.

## Cryptography and codecs
- No custom cryptography. Node crypto standard primitives: Ed25519, AES-256-GCM, scrypt, HMAC-SHA1 (TOTP), SHA-256.
- JPEG encoding via `sharp` (libvips) and browser decoding; the LAN VP8 bridge exists but no TURN/WAN/codec-benchmark or H.264 decision is made. `sharp`/libvips is LGPL-3.0-or-later in the bundled win32 package and needs a redistribution review.
- Any future codec/library choice must be license-reviewed (H.264 patent/licensing, etc.).

## Fonts
- Vazirmatn variable font is included under `apps/web/public/fonts` (SIL Open Font License; verify the bundled license file/metadata before redistribution). Add the license text in release packaging.

## Code signing
- No Authenticode signing certificate is available. Builds are unsigned development artifacts. Do not present them as signed production releases.

This is engineering guidance, not legal advice. Obtain legal review before commercial distribution.
