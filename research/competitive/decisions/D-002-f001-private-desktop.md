# DECISION D-002 — F-001: private desktop first, service second

**Date:** 2026-12-09
**State:** `DESIGN_READY`, implementation `NOT_STARTED`

## Finding

A Session-0 service plus per-user worker is necessary for HOST-009, but it does
not by itself close F-001. The make-or-break unknown is whether a window on a
private desktop (`CreateDesktop`, `lpDesktop`) can be captured and driven while
that desktop is **not** the input desktop.

A private desktop is a presentation/privacy boundary, not an OS security
boundary. It does not revoke `OpenInputDesktop`, clipboard (per window station),
same-user access, or named-pipe scope. AppContainer/ACL/token/job boundaries
remain required.

## Decision

1. Run the E0 **S0 spike** first: create a DACL-protected desktop, launch a
   compatible Win32 app on it, attempt WGC and PrintWindow capture, post input,
   and record `OpenInputDesktop`/`SetThreadDesktop`/`GetDC`/`BitBlt`,
   `SwitchDesktop`, clipboard and pipe results.
2. **Go/no-go:** if neither WGC nor PrintWindow produces usable frames for the
   target app class, stop the private-desktop design and choose per-session
   RDS/VM or a signed virtual-display/window-station design.
3. Only after a successful S0, build the E0 worker split (supervisor owns the
   host key/WS, worker owns capture/input, native pipe broker), then the E1
   service (`WTSQueryUserToken` → `DuplicateTokenEx` → `CreateProcessAsUser`,
   Job kill-on-close), then the E1 multi-session lab.
4. `HOST-009` stays `BLOCKED` and F-001 stays `OPEN / PARTIALLY MITIGATED`
   until S0 + S2 + S3 evidence exists. Do not mark F-001 fixed because a desktop
   was created.
5. If the sandbox can read the input desktop through
   `OpenInputDesktop`+`GetDC`/`BitBlt`, private desktop alone is insufficient;
   record it and require separate session/VM or stronger window-station design.

## Rejected / deferred

- Building the full service before S0: would hide the capture unknown.
- Calling the private desktop “OS isolation”: false.
- Using Desktop Duplication for a private desktop: it duplicates the active
  display, so it leaks the input desktop or captures nothing.
- Falling back to `SendInput` for a non-input desktop: it injects into the
  user’s input desktop. Posted input only, fail closed.

## Evidence

- Read-only architecture report (2026-12-09) with file ownership, interfaces,
  abuse matrix and E0/E1/E2 split.
- `docs/APPCONTAINER_ISOLATION.md` (AppContainer probe 5/5, 2026-12-09).
- `docs/SECURITY_FINDINGS.md` F-001.

## S0 result (2026-12-09, this host)

`apps/host-agent/native/desktop-probe/DesktopProbe.cs` runs on a
`NetPlus-<random>` private desktop and reports:

```json
{"desktopName":"NetPlus-5a6778148edc","printWindowOk":true,"printWindowNonBlack":18854,"screenNonBlack":0,"openInputDesktop":true}
```

- **PrintWindow capture of a window on the non-input desktop succeeded**
  (18,854 non-black samples at a 4-pixel stride).
- **Screen BitBlt from the private desktop returned 0 non-black samples**:
  no desktop-wide screen capture; only per-window capture is demonstrated.
- **OpenInputDesktop still returns a handle**: the F-001 residual is confirmed.
- Input posting to the private window, WGC/GPU capture, service/worker and
  multi-user tests were not run.

Go/no-go for this slice: window capture is viable for GDI-compatible apps;
full-screen capture and GPU apps are not proven. The worker/service design can
proceed with a **per-window capture helper on the private desktop**, but F-001
remains open until input and cross-session evidence exist.
