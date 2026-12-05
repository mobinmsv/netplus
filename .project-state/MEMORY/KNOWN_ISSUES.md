# Known issues and blockers

**Updated:** 2026-12-05. Canonical detail: `docs/KNOWN_LIMITATIONS.md`, `.project-state/BLOCKERS.md`, `docs/FEATURE_MATRIX.json`.

- Full desktop sessions still use XCap GDI BitBlt; Desktop Duplication is not implemented. WGC is per-window only.
- Windows 11 packaged apps (e.g. Store Notepad) can fail discovery because the real process path differs from the `System32` launcher.
- RDP browser runtime, printing, audio/microphone, drive redirection and true RDP multi-monitor are blocked on a licensed RDS/guacd lab and remain unimplemented.
- The installer/helper/Electron binaries are unsigned; clean-VM install/reboot/upgrade/uninstall is not tested.
- OS-level application isolation is incomplete; app-only capture is not a security boundary.
- Firefox needs a clean profile in the test harness; dirty force-killed profiles can show the Troubleshoot prompt.
- WGC is software-encoded, CPU-bound (~8–15 FPS on the acceptance host at 0.85 scale); protected/DRM surfaces may fail.
- The remote cursor overlay is coarse metadata sampled at up to 10 Hz; custom application cursors collapse to the arrow. When Windows hides its cursor the overlay is hidden too (there is never a duplicate local pointer over the canvas).
- One physical display only; multi-monitor is integration/fake-agent tested.
