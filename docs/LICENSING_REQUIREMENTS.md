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
- The current agent does not create Windows user sessions; it launches applications in the existing interactive session. Multi-user support remains blocked (B-06).

## Reference product
- TSplus trial: 15 days, max 5 users (official FAQ). Advanced Security trial is separate.
- Runtime analysis must comply with the TSplus license/terms and be performed in an isolated lab; no activation/trial restriction is bypassed.
- The trial bootstrappers are not distributed in this repository.

## Cryptography and codecs
- No custom cryptography. Node crypto standard primitives: Ed25519, AES-256-GCM, scrypt, HMAC-SHA1 (TOTP), SHA-256.
- JPEG encoding via `sharp` (libvips) and browser decoding; WebRTC codecs are not implemented.
- Any future codec/library choice must be license-reviewed (H.264 patent/licensing, etc.).

## Fonts
- Vazirmatn variable font is included under `apps/web/public/fonts` (SIL Open Font License; verify the bundled license file/metadata before redistribution). Add the license text in release packaging.

## Code signing
- No Authenticode signing certificate is available. Builds are unsigned development artifacts. Do not present them as signed production releases.

This is engineering guidance, not legal advice. Obtain legal review before commercial distribution.
