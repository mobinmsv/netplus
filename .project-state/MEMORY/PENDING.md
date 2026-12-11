# Pending work

**Updated:** 2026-12-05

1. Clean-VM install/reboot/upgrade/uninstall test and signed Authenticode release.
2. Package/UWP launcher resolver for Store apps; keep `no_visible_window` honest until then.
3. Browser RDP runtime + licensed RDS/guacd lab; printing, audio/microphone and drive redirection.
4. Desktop Duplication for full desktop sessions; true multi-monitor acceptance on real hardware.
5. Maintained CVE/SBOM process and independent penetration test.
6. Re-run the real-host WGC/window-control acceptance after the next installer rebuild.
7. Windows local accounts: run the opt-in elevated create/disable/RDP/delete lifecycle on a disposable lab VM (`NETPLUS_WINDOWS_ACCOUNTS=1`); the current lab agent is non-elevated and correctly reports BLOCKED_PRIVILEGE.

Canonical next action: `.project-state/NEXT_ACTION.md`.
