# Pending work

**Updated:** 2026-12-05

1. Clean-VM install/reboot/upgrade/uninstall test and signed Authenticode release.
2. Package/UWP launcher resolver for Store apps; keep `no_visible_window` honest until then.
3. Browser RDP runtime + licensed RDS/guacd lab; printing, audio/microphone and drive redirection.
4. Desktop Duplication for full desktop sessions; true multi-monitor acceptance on real hardware.
5. Maintained CVE/SBOM process and independent penetration test.
6. Re-run the real-host WGC/window-control acceptance after the next installer rebuild.
7. Windows local accounts: create/disable/RDP/delete verified live against the elevated lab agent on 2026-12-11; created accounts now join Users (interactive logon) — fix `a787b16`. Still re-run the opt-in lifecycle (`NETPLUS_WINDOWS_ACCOUNTS=1`) on a disposable lab VM before release; the opt-in test now asserts Users membership by group SID.

Canonical next action: `.project-state/NEXT_ACTION.md`.
