# Known issues and blockers

**Updated:** 2026-12-23. Canonical detail: `docs/KNOWN_LIMITATIONS.md`, `.project-state/BLOCKERS.md`, `docs/FEATURE_MATRIX.json`.

- Full desktop sessions still use XCap GDI BitBlt; Desktop Duplication is not implemented. WGC is per-window only.
- Windows 11 packaged apps (e.g. Store Notepad) can fail discovery because the real process path differs from the `System32` launcher.
- RDP browser client (IronRDP WASM) is implemented with read-only recording/playback, policy-gated audio/print/mic slices, chat, `/ws/call` WebRTC signaling and a read-only "NetPlus Shared" RDP drive; live in-session move-window visuals, audio, print bytes, mic and drive were not verified on this single-session host. Real RDS/CAL multi-user isolation, TURN/WAN media and physical multi-monitor remain blocked/unverified.
- The installer and helper binaries are unsigned; clean-VM install/reboot/upgrade/uninstall is not tested. The Electron client was retired on 2026-12-23.
- OS-level application isolation is incomplete; app-only capture is not a security boundary.
- Firefox needs a clean profile in the test harness; dirty force-killed profiles can show the Troubleshoot prompt.
- WGC is software-encoded, CPU-bound (~8–15 FPS on the acceptance host at 0.85 scale); protected/DRM surfaces may fail.
- The remote cursor overlay is coarse metadata sampled at up to 10 Hz; custom application cursors collapse to the arrow. When Windows hides its cursor the overlay is hidden too (there is never a duplicate local pointer over the canvas).
- One physical display only; multi-monitor is integration/fake-agent tested.
