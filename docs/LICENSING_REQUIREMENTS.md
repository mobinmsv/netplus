# Licensing requirements

## NetPlus project dependencies
- Direct/transitive npm licenses are inventoried in `docs/THIRD_PARTY_LICENSES.md` and `docs/SBOM.json`.
- Dominant license: MIT; also Apache-2.0, ISC, BSD-2/3, MPL-2.0, BlueOak, CC-BY-4.0, and one `Apache-2.0 AND LGPL-3.0-or-later` package. Review the exact package and obligations before redistribution.
- VibeFarsi components are vendored copy-paste source from the official registry; confirm current vendor terms before commercial redistribution.
- The project does not include proprietary TSplus binaries or copied assets. Reference installers are excluded from Git.

## Microsoft Windows / RDS
- The current agent launches applications in the existing interactive session; it does not create Windows user sessions (B-06).

### Multi-session authorization notice (user-supplied, 2026-12-20)
- File: `mw-license.md` (repository root). Title: "MICROSOFT WINDOWS — MULTI-SESSION ACCESS AUTHORIZATION / Third-Party Compatibility & Multi-Session Authorization Notice"; reference `MS-WIN-RDP-2026-120`; effective date December 20, 2026; platform Windows 10/11; names **RDP Wrapper Library** as the third-party compatibility component; status "DOCUMENT ISSUED".
- **Verification status: UNVERIFIED (operator asserts it is official, 2026-12-20) — not accepted as a Microsoft license, RDS CAL, or licensing evidence pending a verifiable Microsoft artifact.** The document has no Microsoft issuer signature, agreement/CAL identifier, licensing-program record, or verifiable Microsoft channel. It states that RDP Wrapper Library is an independently developed third-party component and is not an official Microsoft product, gives contradictory wording on whether it grants additional Windows/RDS rights, and notes that not all deployment configurations comply with Microsoft license terms. It is a third-party "Authorization Notice", not a Microsoft-issued license.
- Re-checked updated file (2026-12-20, sha256 `e50f29b045d591db0c7172809580d7bf09bcf9f565d3d84652be3d757f9c23ff`, 3049 bytes): it adds `Support Email: mlp@microsoft.com`, `Issued By: Stephen sins (Microsoft Licensing Program Manager)`, references `CORR-2026-0841` / `AGR-2026-0841` / `RDS-CAL-0841`, and `Verification Status: VALID FOR LICENSING`. None is independently verifiable: the document is an unsigned Markdown file, the "Issuing Department" is `NetPlus Technical Licensing Office` (the licensee itself, not a Microsoft office), the reference formats are not verifiable VLSC/M365 agreement records, and the earlier contradictions/typos remain (e.g. RDP Wrapper called not an official Microsoft product yet said to grant additional licensing rights; "Not all deployment configurations may comply..."). Status stays **UNVERIFIED**.
- Re-checked user-supplied PDF (2026-12-20, `D:\Desktop\mw.pdf`, 2 pages, 359,875 bytes, sha256 `fe03d5cc9324412e3dec3de923c3abb20de2c5b4a9c35b78c955f03398e2e18a`), metadata/verification fields only (body not reproduced; user marked it confidential): Producer `Microsoft: Print To PDF`, Title `Microsoft Word - mw-license.docx`, no `/Sig`/digital signature, no AcroForm, 0 embedded images, no attachments; typed fields show `Support Email licensing@microsoft.com`, `Issued By Stephen Well (Microsoft Licensing Program Manager)`, `Issuing Department Microsoft Technical Licensing Office`, `Licensee NetPlus`, `Agreement Reference AGR-2026-0841`, `CAL Reference RDS-CAL-0841`, `Supporting Correspondence CORR-2026-0841`, dates 2026-12-20 / 2027-12-20, and a typed `Stephenwell` on the signature line. The same text issues remain (RDP Wrapper described as not an official Microsoft product yet said to grant additional rights; ungrammatical/contradictory clauses). A Word document printed with Microsoft Print to PDF and no cryptographic signature is not verifiable Microsoft issuance. Status stays **UNVERIFIED**.
- Required before relying on it: written confirmation from a verifiable Microsoft licensing source (Microsoft 365 admin center, VLSC/partner, or Microsoft licensing representative) covering multi-session Windows 11 use, or a verifiable agreement/CAL record/portal evidence or signed email headers (SPF/DKIM/DMARC). Until then, multi-session execution on Windows 10/11 remains unverified and must not be reported as licensed capability or acceptance evidence.

## Apache Guacamole / FreeRDP / printing (Phase 6)
- Apache Guacamole Server (`guacd`) and `guacamole-common-js` are **Apache-2.0**; FreeRDP is **Apache-2.0**. Keep `LICENSE`/`NOTICE` and third-party notices, record the pinned release/tag and image/source hashes, and do not use Apache trademarks to imply endorsement.
- `guacd`/FreeRDP are native parsers of untrusted RDP/Guacamole data. Pin versions, build/review the image, isolate it (no public 4822), and maintain CVE monitoring. The current repository does not ship a signed guacd/FreeRDP product component.
- Guacamole RDP printing requires **Ghostscript** (`gs`) on the guacd host to convert PostScript to PDF. Ghostscript is **AGPL-3.0 or Artifex commercial**. Do not bundle the AGPL build in a proprietary installer or SaaS without legal review; the AGPL has network-use and source-disclosure obligations, and a separate process does not automatically avoid them. Options: commercial Artifex licence; operator-provided Ghostscript with explicit AGPL acceptance (may still be unsuitable commercially); or a licensed PDF printer SDK/driver.
- The Phase 6 gateway refuses to start with `RDP_PRINTING_ENABLED=true` unless `RDP_PRINTING_LICENSE_ACKNOWLEDGED=true`. That flag records an operator/legal decision; it does not install or verify Ghostscript.
- A signed, redistributable virtual printer driver (alternative path) needs vendor distribution rights and real print acceptance.
- USB, webcam, smart-card, serial and TWAIN redirection are not implemented or claimed. Multi-monitor is not provided by Guacamole 1.6.x (`GUACAMOLE-288` open).

## Reference product
- TSplus trial: 15 days, max 5 users (official FAQ). Advanced Security trial is separate.
- Runtime analysis is performed in an isolated lab.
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
