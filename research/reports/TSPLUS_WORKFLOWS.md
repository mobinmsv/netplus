# TSplus documented workflows (runtime test plan)

This is the workflow checklist that must be executed against the authorized trial in an isolated VM. It is also the behavioral parity checklist for NetPlus.

## W-01 Installation and bootstrap
- Snapshot Windows Server 2022/2025; static private IP; install prerequisites; run signed `Setup-TSplus.exe`; record every screen, default, prerequisite and reboot.
- Verify OpenJDK 17 installation path and built-in web server ports 80/443.
- Record installer/registry/service changes (observable only; no internals copying).
- Expected evidence: screenshots, port map, service list, logs.

## W-02 Users, groups and licensing
- Create synthetic local users and groups; test password policy, first-login change, lockout.
- Test 5-user trial limit behavior and concurrent sessions.
- Test AD/LDAP if a domain lab is available (separate scope).

## W-03 Application publishing and assignment
- Publish Notepad/Calculator/a line-of-business app; set icon, arguments, working directory.
- Assign one app to USER_A; assign two apps to USER_B via group; leave USER_C unassigned.
- Verify portal visibility, direct URL behavior, simultaneous sessions, taskbar/floating panel/desktop modes.
- Verify removing assignment and active-session revocation semantics.

## W-04 HTML5/Web portal connection
- Log in through the web portal; open full desktop and RemoteApp.
- Test clipboard, file transfer, printing, audio, mobile gestures, reconnect, language (fa/en), URL parameters, lockout.
- Record browser compatibility (Chrome/Edge/Firefox/Safari) and console/network architecture.

## W-05 RemoteApp/seamless behavior
- Open multiple apps; test popups/dialogs, taskbar integration, multi-monitor, shortcuts, local file dialogs, shell escape attempts (authorized, isolated).
- Record which apps are incompatible.

## W-06 Printing
- Print from a real application through Universal/Virtual Printer; record PDF delivery, printer mapping, queue behavior, cleanup and audit.
- Test a signed-driver requirement.

## W-07 Farm/gateway
- Configure gateway + two application servers; test load balancing, sticky sessions, logon ticket, server down, failover, reverse proxy, session monitoring.
- Do not claim live migration unless observed.

## W-08 Security configuration
- Test 2FA, web lockout, HTML5 security options, TLS/ciphers, mutual TLS, IP restrictions (if available), audit logs.
- Test Advanced Security separately (brute force, IP blocking, geo, ransomware, firewall) in its own isolated snapshot.

## W-09 Backup/restore and updates
- Export/import configuration; backup database; restore into a clean snapshot; test update and rollback.

## W-10 Performance baseline
- Use identical VM/hardware/network/resolution; measure RDP, TSplus HTML5, and NetPlus. See `TSPLUS_PERFORMANCE_BASELINE.md`.

## Blocker
No isolated VM exists. These workflows are **not** executed/verified; the inventory status remains documentation-only. Do not mark parity complete from this plan.

REA toolchain check (updated 2026-12-02): skill v42 and CLI 6.7.0 are present; the OpenCode MCP connection was repaired and now reports `rea connected` with 207 tools. Portable static analysis was performed on the signed bootstrappers; no native analysis engine is installed. This does not change the blocker: the workflows require an isolated VM and a trial installation. See `research/REA_SETUP_REPORT.md`.
