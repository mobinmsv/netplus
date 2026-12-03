# NetPlus 0.1.0-beta.1 — Installation test report

**Classification:** BETA_CANDIDATE — PARTIAL ACCEPTANCE — UNSIGNED — NOT STABLE  
**Test host:** Windows 11 x64 development host (the same machine that built the installer)  
**Date:** 2026-12-03  
**Installer:** `NetPlus-Beta-Setup-x64.exe`  
**Size:** 137,411,828 bytes  
**SHA-256:** `2e27b670db9b34a4a555970117d7723e66386aa132dfa6e70a3d87428473755d`  
**Authenticode:** `NotSigned`

## What was actually tested

| Test | Result | Evidence |
|---|---|---|
| Setup executable runs with no Node/pnpm/PostgreSQL installed by the user | **PASS** | Bundled Node 22.20.0, PostgreSQL 16.9, Caddy, WinSW, VC++ redist |
| Embedded PostgreSQL first-time initialization | **PASS** | `initdb` and SCRAM provisioning completed; service `NetPlusPostgres` Running |
| Database migrations and initial administrator seed | **PASS** | API health reports `database: ok`; admin login succeeded |
| Windows services installed and started | **PASS** | `NetPlusPostgres` Running, `NetPlusAPI` Running, StartType Automatic |
| Installed portal and API reachable | **PASS** | `GET http://127.0.0.1:18080/health` returns `{"status":"ok","database":"ok"}` |
| Final setup records successful installation | **PASS** | `install-result.json` = `status: ok` after stopping old services before upgrade |
| Real interactive host agent enrollment | **PASS** | Agent connected, host online, signed handshake authenticated |
| Real Windows application window streamed to browser | **PASS** | `mshta.exe` session rendered 1184×579 frames; 99.7% non-black sample; screenshot `docs/evidence/beta-session-A-20261203014011.png` |
| Full Windows Desktop mode published and launched | **PASS** | Desktop session 1360×765, 99.86% non-black; screenshot `docs/evidence/beta-desktop-20261203.png` |
| Desktop fullscreen control and remote cursor overlay | **PASS** | Fullscreen control present; one remote-cursor SVG rendered after pointer move |
| Virtual application desktop shell (only the app window, Windows-like surface) | **PASS** | App window with titlebar, minimize/maximize/close, taskbar and resize handle; screenshot `docs/evidence/beta-window-shell-20261203.png` |
| Remote window resize from the browser shell | **PASS** | Captured frame changed from 474×475 to 604×562 after dragging the shell resize handle |
| Browser → remote file paste (upload + CF_HDROP) | **PARTIAL** | Upload was written to the session directory; `Get-Clipboard -Format FileDropList` did not confirm the final CF_HDROP in this automated run. Unit/integration coverage exists; real Explorer Ctrl+V acceptance pending |
| Server-side deny-by-default / cross-app denial | **PASS** | Unassigned app launch returned HTTP 403 |
| User-specific application visibility | **PASS** | User A saw only app A; User B's app was absent |
| Reconnect after closing the browser tab | **NOT VERIFIED** | Automated reconnect attempt did not receive frames in this run; session remained running |
| Remote keyboard/mouse proof in the automated harness | **NOT VERIFIED** | The test HTA did not produce its proof files; this is an acceptance-harness failure, not a claim of product success |
| Clean Windows VM install/reboot/upgrade | **NOT TESTED** | Windows lab VM remains unbooted (RAM floor) |
| Uninstall with data deletion | **PARTIAL** | Uninstaller exit 0; services removed; `C:\ProgramData\NetPlus` deleted. Program-file directories remained because NetPlus node/agent processes were still running and locked files. A clean uninstall must stop the interactive agent first. |
| Code signing | **NOT TESTED** | No certificate; all binaries unsigned |

## Important installation finding

The installer must stop existing NetPlus services before replacing files during an
upgrade. On the first attempt, a running `libvips-42.dll` caused Inno Setup to
abort with “file in use”. After stopping `NetPlusAPI` and `NetPlusPostgres`, the
same final setup completed successfully. A production upgrade path must stop
services automatically and should be added before stable release.

## What this report does not claim

- It does not claim full remote keyboard/mouse acceptance.
- It does not claim reconnect acceptance.
- It does not claim clean-machine installation, reboot recovery or uninstall.
- It does not claim OS isolation, RDP, WebRTC product transport, printing, audio,
  drive redirection, SAML/LDAP/AD or code signing.
- The host agent ran with `--isolation off` on a dedicated evaluation host.

## Classification

**BETA_CANDIDATE — PARTIAL ACCEPTANCE.** The setup is real, self-contained and
installed successfully on this Windows host with a working database, services,
portal and a real remote application frame. Input, reconnect, clean-VM,
uninstall and signing remain unverified or incomplete.
