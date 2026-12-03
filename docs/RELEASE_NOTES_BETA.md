# NetPlus 0.1.0-beta.1 — Release notes

**Release type:** Internal Evaluation Beta  
**Signing:** UNSIGNED  
**Stability:** NOT STABLE — do not publish or use for production data  
**Primary artifact:** `NetPlus-Beta-Setup-x64.exe`

## What this beta is

The first self-contained Windows evaluation build of NetPlus. It bundles the
runtime pieces that previously had to be installed by hand:

- Node.js 22.20.0
- PostgreSQL 16.9 binaries and a private local cluster
- Caddy 2.11.9 for optional private-LAN HTTPS
- WinSW 2.14.2
- Microsoft Visual C++ 2015-2022 x64 redistributable

It installs a working control plane, Persian-first portal, database, services
and an interactive Windows host agent. No Node.js, pnpm, PostgreSQL, Visual
Studio, .NET SDK, Git, Docker or Python installation is required on the target
machine.

## Installation summary

1. Run `NetPlus-Beta-Setup-x64.exe` as Administrator.
2. Choose loopback HTTP for a single-machine evaluation, or private-LAN HTTPS.
3. Set the initial administrator email/password (at least 12 characters).
4. Keep the embedded PostgreSQL port unless it conflicts.
5. After installation, open the portal, create a host enrollment token, and
   start `NetPlus Host Agent (this Windows session)` from the Start Menu.

Detailed Persian instructions: `BETA_QUICK_START_FA.md` and
`BETA_INSTALLATION_GUIDE_FA.md`.

## Phase 5 additions

- One-click **Publish Windows desktop** in Admin → Applications. A desktop app
  captures the real interactive Windows desktop (taskbar, Start menu, icons),
  not a fake browser shell.
- Desktop-first portal card and session page with an aspect-fit canvas,
  fullscreen control and a clear return-to-portal action.
- Remote cursor overlay (coarse shape/position, 10 Hz) sent by the agent.
- Composable screen fallback for windows that capture as nearly all black:
  captures the primary-monitor DWM image and crops to the target window. This
  is not Windows Graphics Capture; protected/DRM and occluded windows may still
  be black.
- Policy-enforced browser → remote file paste/drop with CF_HDROP; remote file
  list read and download through the existing transfer flow. Audio policy
  default now fails closed.

## Verified in this build

The actual installation-test evidence is in `INSTALLATION_TEST_REPORT.md`.
Only claims recorded there are considered verified. This file does not turn
an untested item into a pass. Desktop mode and remote cursor passed on the test
host; real Explorer Ctrl+V for file paste is still pending.

## Security and isolation

- The host agent runs in the interactive user session with
  `--isolation off`. OS-level AppContainer/per-desktop isolation is not
  complete. Use only a dedicated trusted evaluation machine.
- Application authorization remains server-side and deny-by-default.
- Default mode is loopback HTTP. Do not expose it to the public internet.
- Private-LAN mode uses HTTPS through Caddy; install the internal CA only on
  clients you control. Do not disable certificate validation.
- The installer is unsigned. Windows SmartScreen may warn. No bypass is
  included.
- PostgreSQL and the services run as LocalSystem in this beta.

## Deferred

Browser RDP, production WebRTC, printing, audio/microphone, multi-monitor,
drive/device redirection, SAML/LDAP/AD/Entra, commercial IdP acceptance,
physical WebAuthn, signed updates, clean-VM upgrade/reboot acceptance,
non-SYSTEM service accounts, maintained CVE programme and independent
penetration test.

## Uninstall

The uninstaller removes services and program files. `C:\ProgramData\NetPlus`
is kept by default. Pass `/REMOVEDATA=1` or answer Yes to the uninstall prompt
to delete the database, keys and user data.
