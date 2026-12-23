> **Current status (2026-12-23): clean-VM install/upgrade/rollback is BLOCKED and not claimed.** The delivery EXE/MSI are unsigned; `installer/windows/SHA256SUMS` matches all three current installer bytes (rebuilt 2026-12-23 with the firewall-order fix; `docs/evidence/installer-rebuild-2026-12-23.md`). The in-place global 0.1.0-beta.2 upgrade passed on the build host (`docs/evidence/install-upgrade-2026-12-21.md`); the x64 MSI lifecycle passed on the Server 2022 Evaluation VM (not a clean production image). The Electron client was retired on 2026-12-23. See `docs/RELEASE_AUDIT_2026-12-09.md` and `docs/KNOWN_LIMITATIONS.md`.

# Phase 6.1 — LAN HTTP, installer repair and UI acceptance (2026-12-05)

**Installer:** `installer/windows/NetPlus-Beta-Setup-x64.exe` (137,448,018 bytes)  
**SHA-256:** `faba7c00a697546d612d1477ddb9042e4fc4e380842813ee908bb74d2cc37c76`  
**Authenticode:** `NotSigned`  
**Source:** `2090b56` + final installer source

## Results

| Test | Result | Evidence |
|---|---|---|
| Silent upgrade from loopback to LAN HTTP | **PASS** | `install-result.json` `status: ok`; API listens on `0.0.0.0:18080` |
| LAN address from ipconfig | **PASS** | `http://192.168.1.74:18080/health` → `{"status":"ok","database":"ok"}` |
| Windows firewall on a Public Wi-Fi profile | **PASS** | Rule `NetPlus Beta (TCP 18080)`, `RemoteAddress=LocalSubnet`, `Profile=Any` |
| HTTP asset loading / CSP | **PASS** | No HSTS and no `upgrade-insecure-requests`; portal scripts and CSS load over HTTP |
| Host agent activation with one-time token | **PASS** | `HOST-LAN` enrolled, `/health` `agentsOnline: 1`, WGC session live |
| Real session window fills the browser | **PASS** | Character Map shell box `1440×852`, frame `1222×692` at 1440×900 |
| Duplicate window controls | **PASS** | For real captures the shell min/max/close buttons are hidden; only the Windows-native controls remain |
| VibeFarsi dialog portal | **PASS** | Enrollment dialog `448×411`, centered above the backdrop, computed parent z-index `100` |
| Forced password change removed | **PASS** | Login 200; `mustChangePassword=false`; normal portal/admin destination |
| Repair shortcut / repair command | **PASS** | Repair ran twice with exit 0; `repair.json` remained and services/health recovered |
| Upgrade stops services and agents before copy | **PASS** | Silent upgrade completed without file-lock failure; agent was restarted after |
| Stale API/web/migrations removed on upgrade | **PASS** | `[InstallDelete]` covers dist/migrations; new payload copied |

## Honest limits

- **LAN HTTP is plaintext** and intentionally a trusted-lab mode. It uses `NODE_ENV=development` with secure cookies disabled; never expose it to the public internet. Use LAN HTTPS for a real deployment.
- The firewall rule is scoped to **LocalSubnet**, but a host firewall/EDR policy can still override it.
- The production administrator on this test database is `networkpulse2025@gmail.com`; acceptance used a temporary super-admin, which was removed after testing.
- Clean-VM uninstall/reboot, Authenticode signing and a second physical client remain untested.
- The final installer hash is recorded in `installer/windows/SHA256SUMS` after the last build.

---

# NetPlus 0.1.0-beta.1 — Phase 6 installation addendum

**Classification:** BETA CANDIDATE — REAL-HOST UPGRADE ACCEPTANCE — UNSIGNED — NOT STABLE  
**Date:** 2026-12-04  
**Installer:** `installer/windows/NetPlus-Beta-Setup-x64.exe`  
**Size:** 111,318,798 bytes  
**SHA-256:** `41c7d019a5920dec5ca01bd1dfc0a4c3177572c75ac38050458405d3bfd379ad`  
**Authenticode:** `NotSigned`  
**Source:** `9c2dfff` + release bundle `release/netplus-0.1.0-pre-9c2dfff615bd-20261204T183021Z` (44 files, 351,228,023 bytes, clean worktree at packaging time, audit 0 advisories point-in-time)

## What was tested

| Test | Result | Evidence |
|---|---|---|
| Inno Setup compiles with the WGC helper included | **PASS** | Build log compresses `host-agent/app/dist/native/NetPlusWgcCapture.exe`; installer manifest lists it |
| Silent upgrade over the existing beta installation | **PASS** | `install-result.json` `status: ok`, log `install-20261204-221618.log`, finished `2026-12-04T18:46:40Z` |
| Services after upgrade | **PASS** | `NetPlusPostgres` Running, `NetPlusAPI` Running; `/health` returns `{"status":"ok","database":"ok"}` |
| Installed payload matches the release bundle | **PASS** | SHA-256 match for API `index.js`, host-agent `index.js`, `NetPlusWgcCapture.exe` and the web main bundle |
| Host agent reconnects with the installed config | **PASS** | `/health` `agentsOnline: 1`; signed handshake in `agent-phase6-final.out.log` |
| Real Firefox session from the installed product | **PASS** | fresh profile, WGC source, 904×489 frame, 56.3% non-black sample, resize changed frame to 768×404, session running; process gone after end |
| Real Chrome session from the installed product | **PASS** | WGC source, 904×489 frame, 11.2–13 FPS, resize/maximize/snap/minimize/taskbar/close; launched PID gone |
| Clean Windows VM install/reboot/uninstall | **NOT TESTED** | Lab VM remains unbooted; this was an in-place upgrade on the build host |
| Authenticode signing | **NOT TESTED** | No certificate; helper, installer and Electron binaries are unsigned |

Raw evidence: `docs/evidence/phase6-real-app-acceptance-2026-12-04.md`; installer checksums: `installer/windows/SHA256SUMS`; manifest: `installer/windows/installer-manifest.json`.

## Honest limits of this addendum

- The upgrade ran on the same Windows 11 host that built the installer, not a clean VM.
- Uninstall of the Phase 6 build, reboot recovery and downgrade were not exercised.
- The WGC helper is a locally built, unsigned .NET Framework EXE; no AV/EDR matrix or independent signing check exists.
- This addendum does not claim browser RDP, printing, audio/microphone, drive redirection, true RDP multi-monitor, Desktop Duplication for desktop sessions, Windows 11 packaged-app discovery or OS isolation.

---

# Earlier beta acceptance (2026-12-03)

**Classification:** BETA_CANDIDATE — PARTIAL ACCEPTANCE — UNSIGNED — NOT STABLE  
**Test host:** Windows 11 x64 development host (the same machine that built the installer)  
**Date:** 2026-12-03  
**Installer:** `NetPlus-Beta-Setup-x64.exe`  
**Size:** 137,411,938 bytes  
**SHA-256:** `6f18e0591ef5966631439d23032b0c8daa867c16616da452a648ced3a9622c93`  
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
