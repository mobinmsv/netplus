# Phase 3 — service, install and update status (2026-12-07)

Status: **partial. No production parity claim.** The per-user worker and real
clean-VM apply are not implemented; x64 MSI build, update-apply core and the
untrusted Authenticode lab are implemented/tested.

## T3.1 per-user service/worker — BLOCKED

- The shipped WinSW service still runs one `HostAgent` as LocalSystem in
  Session 0; it cannot capture or drive an interactive desktop.
- A Session-0 supervisor + per-user worker design, IPC/authentication model and
  test gates are in `docs/SESSION_WORKER_ARCHITECTURE.md`.
- `configure-host-agent.ps1` now creates/locks `ProgramData\NetPlusHostAgent`
  only after elevation, sets the owner to Administrators, checks `icacls`,
  rejects a reparse point, and clears the one-time token from the service XML in
  a `finally`. This source fix was **not** re-run against the live host; the
  existing `ProgramData` directory still has its old owner/ACL until the
  configure script is run again. Uninstall retains `ProgramData` (key/config/
  logs) intentionally; that is data retention, not a clean wipe.
- HOST-009 stays **BLOCKED**. No half-wired service was merged.

## T3.2 update apply/rollback — core implemented, real apply BLOCKED

- `apps/host-agent/src/update-apply.ts` re-verifies the signed manifest and
  artifact at apply time, enforces the installed-version rollback floor, takes an
  exclusive lock, journals atomic state, quarantines rejected artifacts, and
  orchestrates stop → install → start with failure → uninstall new → install
  previous → restart.
- 51 unit tests cover tamper, expiry/revocation, version mismatch, floor, missing
  previous MSI, installer failure, reboot codes, lock/crash recovery and rollback.
  Applied and previous packages are SHA-256-pinned in state and re-hashed right
  before every installer operation.
- No real `msiexec`/service adapter is shipped and `index.ts` is not wired:
  real apply/rollback remains **BLOCKED** on trusted signing and a real runner.
  The clean MSI install/upgrade/repair/uninstall lifecycle passes on Server
  2022 Eval (green `ok=true`).

## T3.3 Server 2022 Eval MSI lifecycle — PASS (clean lifecycle, green `ok=true`)

- 2026-12-07: the VM was booted at 1.5 GB. From a verified no-product state, the
  x64 0.1.0 install exited 0 (demand-start service, x64 root, `node.exe`/`dist`
  present), reboot survival passed, 0.1.1 upgrade exited 0 with
  `DisplayVersion=0.1.1`, repair restored a deleted `node.exe`, and uninstall
  exited 0 with the service removed and no product-file residue. Only the
  documented generated `service\NetPlusHostAgent.xml` (37 B + directory) remains.
- The first dirty-VM attempt exited 1603 with "a newer version ... already
  installed"; that was a pre-existing newer build from a partial run, not a
  clean-install failure.
- The green confirmation has `ok=true`; the earlier clean JSON's `ok=false` was
  only the old dirty-preflight scoring. Cite the green JSON as primary evidence.
- This is **not** a clean-VM-image acceptance, not trusted signing, and not
  agent service capture. Clean in place; never restore `clean-os` (it left the
  RDS grace key absent).

## T3.4 MSI rebuild — build done, not accepted

- `build-installers.ps1` now passes `-arch x64` and a numeric
  `-ProductVersion`; `NetPlus-HostAgent.wxs` takes `ProductVersion` as a build
  variable. A reviewed `RemoveFile` rule was removed: it deleted the generated
  service XML during MajorUpgrade and could leave the enrolled service unable to
  start. The XML now survives upgrades; uninstall leaves that one generated file
  and `ProgramData` data, which are documented residue/data-retention items.
- Current-payload 0.1.0 and 0.1.1 MSIs were built in `.data/installer-build`
  and statically verified:
  - template `x64;1033`;
  - `ProgramFiles64Folder`;
  - administrative extraction under `PFiles64`;
  - extracted `dist/index.js` SHA-256
    `43401b57658b88ff641b66f15db373e0e072fdf10527b08ec316a9727ab60de2`
    and `configure-host-agent.ps1` SHA-256
    `35a23998a5112f3aa79baf798b0a006bb88bc9971f0d6edc7b3a4c71bae4ee51`
    match current source;
  - no `RemoveFile` for the generated service XML (upgrade safety; residue
    documented).
- The MSI `ServiceInstall` remains demand-start by design (enrollment needs a
  one-time token). A major upgrade can reset the start type to demand; the
  upgrade matrix must verify this and the operator may need to rerun the
  configure script or set the service back to automatic. This is not accepted.
- The checked-in delivery MSI is still the old 32-bit (`Intel;1033`) 2026-12-03
  build `379d0096…`; do not use it as clean-install evidence.

## T3.5 Authenticode — lab only, trusted BLOCKED

- Self-signed lab cert (`CN=NetPlus Lab Code Signing (UNTRUSTED)`) is valid to
  2026-12-12 and absent from Trusted Root/TrustedPublisher.
- A dummy unsigned Node copy signed with `-AllowUntrustedLab` reports
  `SIGNED_UNTRUSTED_LAB`; `Get-AuthenticodeSignature = UnknownError`.
- With `-TimestampUrl http://timestamp.digicert.com`, the signature is
  timestamped by DigiCert (free RFC3161) but still untrusted.
- `build-installers.ps1 -Sign -AllowUntrustedLab -SkipTimestamp` is now
  supported for offline lab builds.
- Trusted production signing, SmartScreen reputation and HOST-010 acceptance
  remain **BLOCKED** until a CA-issued code-signing certificate and key custody
  exist. No purchase was made.

## Verification

- `pnpm --filter @netplus/host-agent typecheck` and full `pnpm typecheck` green.
- Update core + staging: **51 tests passed** (38 apply + 13 staging).
- Full `pnpm test`: **636 passed, 1 failed, 2 skipped**; the only failure was
  `tests/transport/freerdp-adapter.test.ts` timing out at 79 s under host memory
  pressure (the FreeRDP binary itself reports 3.34.2). Isolated rerun:
  **6 passed + 1 skipped**, 194 ms. Treat the full-run failure as environmental,
  not a code result; rerun the full serial suite on a free host before release.
- MSI administrative extraction exit 0; current payload hashes matched.
- Self-signed dummy signing verified untrusted (and optionally timestamped).
- Clean-VM install/upgrade/repair/uninstall: **passed on the Server 2022 eval VM** for the x64 test MSIs (2026-12-07 green JSON); the shipped MSI is still the older 32-bit artifact, so this is not shipped-artifact acceptance.

## Next executable action

Free at least ~3 GB host RAM (close non-essential browser/agent processes) or use
a dedicated lab host, then run the T3.3 matrix with the x64 0.1.0/0.1.1 MSIs in
`.data/installer-build`. Only after that, wire a real `InstallerRunner`/service
adapter for T3.2 and start the T3.1 worker foundation.
