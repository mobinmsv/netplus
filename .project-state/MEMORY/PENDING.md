# Pending work

**Updated:** 2026-12-23

1. Clean-VM install/reboot/upgrade/uninstall test and signed Authenticode release.
   - 2026-12-23: firewall-order fix + Server/Beta/MSI rebuilds done and checksum-verified
     (`docs/evidence/installer-rebuild-2026-12-23.md`); clean-VM run remains blocked
     (lab VM off, ~1.3 GB free RAM) and artifacts remain unsigned.
2. Package/UWP launcher resolver for Store apps; keep `no_visible_window` honest until then.
3. Browser RDP runtime + licensed RDS/guacd lab; printing, audio/microphone and drive redirection.
4. Desktop Duplication for full desktop sessions; true multi-monitor acceptance on real hardware.
5. Maintained CVE/SBOM process and independent penetration test.
6. Re-run the real-host WGC/window-control acceptance after the next installer rebuild.
7. Windows local accounts: create/disable/RDP/delete verified live against the elevated lab agent on 2026-12-11; created accounts now join Users (interactive logon) — fix `a787b16`. Still re-run the opt-in lifecycle (`NETPLUS_WINDOWS_ACCOUNTS=1`) on a disposable lab VM before release; the opt-in test now asserts Users membership by group SID.
8. Electron desktop client retired on 2026-12-23; browser portal/PWA is the sole client path. Do not re-add Electron; old ignored `release/` bundles may still contain historical Electron binaries.

- Legacy agent/WGC and multi-user/handoff product flows are retired from the product UI (dormant
  modules only). Legacy E2E specs for those retired routes are skipped with explicit reasons; active
  mocked E2E (`rdp-ironrdp-page.spec.ts`, `portal-multi-session.spec.ts`) 8 passed.

Canonical next action: `.project-state/NEXT_ACTION.md`.

## RDP-first foundation (2026-12-21)

- See `.project-state/MEMORY/PROGRESS.md` (RDP-first foundation section) for the complete summary.
- Evidence: `docs/evidence/rdp-ironrdp-remoteapp/2026-12-21-acceptance.md`, `docs/RDP_IRONRDP.md`,
  `docs/RDP_FOUNDATION_AUTOMATIC_ACCOUNTS.md`.
- Open: RDS/CAL multi-user isolation, packaged elevated agent service, clean-VM acceptance,
  protected surfaces and independent security review (`productAvailable` remains false).

## Personal hosts / UX follow-ups (2026-12-21)

- Rebuild Beta Setup / Server Setup / Host Agent MSI with the native `NetPlusHostAgent.exe`
  launcher (sources updated; existing binaries still have PowerShell Start Menu shortcuts) and
  verify launcher GUI enrollment/autostart/upgrade/uninstall on a clean VM.
- Optional: server-driven search for combobox option sets larger than the loaded 200 users /
  100 hosts; sharing a personal host with other users (not in scope).
- Launcher compiled but GUI/autostart on clean VM unverified; fixed in later block below.
- Re-run full unit/integration suite on a stable host when available; targeted suites all pass.

## Installed 0.1.0-beta.2 / upgrade + per-host fixes (2026-12-21, later)

- Move firewall rule creation before portal health probe (cosmetic warning) and rebuild Server
  Setup; clean-VM install/upgrade/rollback and signing remain open.
- Launcher GUI enrollment and autostart on clean VM still unverified.
- Installed global beta.2 verified with preserved DB (9→29 migrations, row counts unchanged),
  preserved session secret, pre-upgrade pg_dump backup, removed old server payloads, LAN access.
  Per-host app presence filter and password-only RDP credential UI implemented/tested; mocked
  Playwright 13 passed. Evidence: `docs/evidence/install-upgrade-2026-12-21.md`.

## RDP feature follow-ups (2026-12-23)

- Visually verify RAIL window move/close transparency with the rebuilt WASM in a real RemoteApp
  session when safe (single-console host makes this risky).
- Live-test RDP recording upload/playback, audio output, print bytes, microphone fallback and the
  "NetPlus Shared" drive inside a real RemoteApp Open/Save dialog and Explorer; hardware webcam/mic
  and TURN/WAN remain external.
- Verify branding upload save live in Settings/Application editor; rebuild installers with the new
  launcher and host-agent dist; run full `pnpm test`/E2E when host stable; clean-VM/signing/RDS/
  pentest/F-001 remain open.
- Remove temporary super-admin `tempadmin` after the user finishes live checks; never print its
  password.

## Recording/Manager/unified installer follow-ups (2026-12-23)

- Clean/disposable VM test of unified `NetPlus-Setup-x64.exe`: server+hostagent, host-only,
  upgrade from Beta/Server/HostAgent MSI, legacy task/autostart migration, uninstall/data keep.
- Live real-RDP verification of recording without ghosting/finite duration, shared desktop run-as
  assigned Windows user, auto-login, MFA QR scan with authenticator, and Manager UAC
  settings-apply/admin-reset clicks on a safe host with real RDP session capacity.
- Run full `pnpm test`/full Playwright suite and rebuild/sign release artifacts; remove tempadmin
  when user confirms done.
