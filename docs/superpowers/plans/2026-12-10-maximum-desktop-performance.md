# Maximum Desktop Performance Implementation Plan

> **For agentic workers:** execute this plan natively in the current session, with the three read-only specialist subagents feeding interfaces. Keep JPEG + WGC as the fallback until a measured replacement wins. Steps use `- [ ]` tracking.

**Goal:** Raise real captured/encoded/delivered/rendered FPS and lower input→paint latency for NetPlus desktop sessions on the current Windows 11 / i5-3360M / Radeon HD 7570M host, without sacrificing stability, privacy or the working JPEG+WGC fallback.

**Architecture:** Keep the authenticated session WebSocket and the agent-owned capture process. Compare a new DXGI Desktop Duplication helper against WGC monitor capture, add client-driven resolution and activity-aware FPS, then evaluate a native agent→browser WebRTC path. Every path is selected by measured end-to-end results, not by technology label.

**Tech Stack:** TypeScript/Node host agent, C# in-box .NET Framework capture helpers (WGC today, DXGI next), sharp JPEG/WebP, Chromium canvas/WebCodecs, existing WebSocket protocol, optional `@roamhq/wrtc` only if the native path is packaged and verified.

**Spec:** the operator mission in this session (2026-12-10), plus `docs/competitive/parity/PERFORMANCE_BENCHMARKS.md`.

## Global Constraints

- Baseline to preserve: JPEG + WGC **P50 75.3 ms / P95 92.0 ms**, 30 samples, 0 failures (`E-006-input-latency-clean.json`); WGC monitor encode ~15.5 ms, live encodeMs ~19 ms.
- Host: Windows 11 22000, i5-3360M 2 physical cores, 7.9 GB RAM, Radeon HD 7570M, 1600×900. No AMF runtime, no Intel QSV, MF ~4.8 fps.
- Never use mock frames, fake FPS, invented benchmarks or a claimed success without a raw artifact.
- Keep WGC and JPEG as fallbacks. No paid service/licence. No security or quality sacrifice for a benchmark.
- Every change: typecheck, targeted tests, benchmark evidence, commit. Record negative results too.
- Capture inputs are agent-owned handles/processes; the browser never supplies an HWND/monitor or executable path.
- Session media stays owner-only, authenticated by the existing `npv1` session token; observers get no media before consent.

## Review Focus

- A DXGI `ACCESS_LOST`/mode change must fall back to WGC without ending the session or leaking the helper process.
- A partial/tile frame must never leave stale or torn pixels; the browser must composite on a persistent surface.
- Adaptive scale must not oscillate or resize on every frame; hysteresis and a dead band are required.
- WebRTC must not bypass the existing session authorization, and a failed peer must fall back to JPEG within seconds.
- The host is 2-core; any worker/thread split must not oversubscribe CPU or increase frame age.

---

## Phase 0 — Reproducible FPS/latency baseline

**Files:** `scripts/bench/fps-metrics.mjs` (new), `scripts/bench/input-latency.mjs` (reuse launch/login), `packages/shared/src/protocol.ts` only if a metrics field is missing.

- [ ] Add a Playwright probe that patches `CanvasRenderingContext2D.drawImage` for `canvas.remote-canvas`, records render timestamps, `__npFrameTiming`, and frame intervals.
- [ ] Run workloads for 10 s each: idle, key typing, wheel scroll, mouse move, and a 60 fps motion fixture.
- [ ] Sample agent/API/Chrome CPU and working set via PowerShell; read agent `session.metrics` and session metadata.
- [ ] Produce a JSON + Markdown row with captured/encoded/delivered/rendered FPS, dropped frames, frame age, P50/P95/P99, input→paint, CPU/RAM/GPU.
- [ ] Save evidence under `research/competitive/evidence/`; record the first baseline in `PERFORMANCE_BENCHMARKS.md`.
- [ ] Commit the harness + baseline.

**Acceptance:** baseline reproducible in two runs; no claim beyond measured data.

## Phase 1 — DXGI Desktop Duplication capture (full-frame first)

**Files:** `apps/host-agent/native/dxgi/NetPlusDxgiCapture.cs` (new) or `native/wgc/NetPlusWgcCapture.cs` with `--dxgi`; `apps/host-agent/src/dxgi-capture.ts` (new); `apps/host-agent/src/agent.ts` (desktop path); `scripts/build-dxgi-helper.mjs`; tests.

- [ ] Implement `IDXGIOutputDuplication` discovery for the agent-supplied HMONITOR using P/Invoke COM only (no NuGet/SharpDX).
- [ ] `AcquireNextFrame(timeout)` → `DXGI_OUTDUPL_FRAME_INFO`; handle timeout, `DXGI_ERROR_ACCESS_LOST`, mode/resize, reconnect.
- [ ] Copy only the dirty/window regions or at least the dirty bounding box into reusable staging buffers; compare full-frame DXGI vs full-frame WGC first.
- [ ] Extend the pipe protocol with `source:"dxgi"`, frame metadata and a bounded error/status channel; keep WGC unchanged.
- [ ] Agent: start DXGI for desktop when available, fall back to WGC, then GDI; report `captureSource:"dxgi"` honestly.
- [ ] Benchmark GDI vs WGC vs DXGI at 1600×900 idle, typing, scroll, motion; pick the default only if all three are better/equal.
- [ ] Commit + evidence + docs.

**Acceptance:** DXGI produces real frames end-to-end; no session crash on access lost/resize; measured comparison recorded; fallback verified.

## Phase 2 — Dirty rectangles / partial updates

**Files:** `wgc-protocol.ts`/new DXGI protocol, `apps/host-agent/src/agent.ts`, `apps/api/src/ws/gateway.ts` (frame relay if needed), `apps/web/src/pages/SessionPage.tsx` / `RemoteAppDesktop.tsx`, tests.

- [ ] Helper emits dirty/move rectangles in a bounded metadata header and tile/bounding-box payloads.
- [ ] Agent validates rectangles, clamps to the frame, and encodes only the dirty pixels; keep a full-frame keyframe on key/reconnect.
- [ ] Browser keeps a persistent offscreen canvas, draws tiles at their `sourceRect` offset, and never clears unchanged regions.
- [ ] Handle move rects by copying the existing canvas region; fall back to full frame if the metadata is invalid.
- [ ] Measure delivered FPS/bandwidth/quality vs full-frame DXGI; record negative results.
- [ ] Commit + evidence.

**Acceptance:** a text caret/clock change sends a small partial update; no torn pixels; full-frame fallback works.

## Phase 3 — Adaptive resolution and FPS

**Files:** `apps/web/src/pages/SessionPage.tsx`, `RemoteAppDesktop.tsx`, `packages/shared/src/protocol.ts`, `apps/host-agent/src/agent.ts`, `apps/api/src/services/adaptive-quality.ts`, tests.

- [ ] Client computes `scale = clamp(canvasCssWidth * dpr / nativeWidth, 0.35, 1)` with a 0.05 dead band and sends it only after 300 ms of stability.
- [ ] Server/agent accepts a `fit`/`scale` quality message without reconnect; preserves aspect ratio; no upscaling.
- [ ] Agent activity governor: idle capture at 5–10 fps, active at preset ceiling; input/change raises FPS immediately; 1 s hysteresis before lowering.
- [ ] Server adaptive ladder remains the network ceiling; agent never exceeds the client preset.
- [ ] Measure canvas pixels sent, encodeMs, FPS, latency, CPU before/after.
- [ ] Commit + evidence.

**Acceptance:** desktop sends approximately the displayed pixel count, not 1600×900; no oscillation; idle CPU drops; active FPS/latency improves or stays equal.

## Phase 4 — Native agent→browser WebRTC (or documented external blocker)

**Files:** `apps/host-agent` package + signaling, `apps/api/src/transport/webrtc/*`, `apps/web/src/lib/webrtc*`, `SessionPage.tsx`, packaging/build scripts.

- [ ] Follow the specialist researcher's verdict. If the native module, firewall/NAT and packaging path are viable, implement a LAN prototype: raw WGC/DXGI frames → `@roamhq/wrtc` VP8/H264 track; offer/answer/ICE relayed over the authenticated session WS; input stays on the existing WS.
- [ ] Enforce owner-only signaling, bounded SDP/ICE, session binding, stop/cleanup, and automatic JPEG fallback.
- [ ] Measure same-workload latency/FPS/bandwidth/CPU vs JPEG+WGC.
- [ ] If blocked (no usable native module on the host, firewall/NAT, packaging), record the exact blocker and keep the server bridge off. Do not call a surface prototype complete.
- [ ] Commit + evidence.

**Acceptance:** real live frames reach the browser from the agent, input remains interactive, fallback verified; or a documented external blocker with evidence.

## Phase 5 — Final comparison and regression

- [ ] Run the full path matrix: JPEG+WGC, JPEG+DXGI, native H.264, WebRTC VP8/H264, best adaptive/GPU combination.
- [ ] Record FPS, latency, quality, bandwidth, CPU/RAM/GPU for each; no metric without raw evidence.
- [ ] Run `pnpm test`, typecheck, builds, and the real Windows acceptance.
- [ ] Update `PERFORMANCE_BENCHMARKS.md`, `CURRENT_STATUS.md`, `KNOWN_LIMITATIONS.md`, `.project-state`.
- [ ] Commit the final baseline and the next executable step.

**Acceptance:** a measured winner is chosen, regressions are closed, and the remaining ceiling is explicit (hardware encoder / Desktop Duplication / native WebRTC / quiet benchmark host).
