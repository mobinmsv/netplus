# Clipboard / Explorer acceptance evidence — 2026-12-04

Host: Windows 11 interactive console, session 2, user `khattesabz`.
Worktree: `D:\Desktop\Codes\Projects\netplus-worktrees\phase6-clipboard`.
Commit under test: `e90eccafdca2685a529ec7115c92544e154b5aac`.

## Commands

```powershell
$env:NETPLUS_REAL_CLIPBOARD="1"
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/clipboard-explorer.test.ts
```

## Result

```text
✓ real Windows CF_HDROP acceptance (3 tests) 26447ms
  ✓ sets CF_HDROP and reads the same file list back with the native Windows clipboard 12332ms
  ✓ reads a remote file list and filters it to the download policy roots 3838ms
  ✓ pastes the agent-confined multi-file list through Explorer's own paste command 5737ms
Test Files  1 passed (1)
Tests       3 passed (3)
```

The third test used two files in `<temp>\transfer-root\session-acceptance\`, ran the
same `resolveClipboardPasteFiles` confinement as the agent, set CF_HDROP, then invoked
Explorer's folder `Paste` verb. Both files appeared in the destination directory and
their UTF-8 contents matched the sources byte for byte.

## Foreground limitation observed

A separate manual probe opened `explorer.exe /n,<destination>`, found the
`CabinetWClass` window, and attempted `SetForegroundWindow` + `SendKeys("^v")`:

```text
setForeground=True hwnd=591964 foreground=0 match=False
appActivate=False
dest=
```

`GetForegroundWindow()` returned `0` and `AppActivate` refused, so this console had no
foreground window to receive synthetic Ctrl+V (locked or non-foreground desktop).
Explorer's own `Paste` verb was used instead; it is the same shell paste operation that
the Ctrl+V shortcut invokes. This is a UI-automation limitation only: the CF_HDROP list
was proven both by the native Windows clipboard reader and by Explorer writing the files.

## Defect found and fixed by this run

Windows PowerShell 5.1 returns a JSON array from `ConvertFrom-Json -InputObject` as a
single `Object[]`. Wrapping it in `@(...)` produced one newline-joined path, so
`Clipboard.SetFileDropList` rejected any paste with two or more files. A single file
stringified successfully, hiding the bug. The agent now assigns the parsed array
directly and the Windows test asserts two files are pasted.

PowerShell cold start on this host exceeded the old 4–5 s timeout (measured ~12.6 s
under load), so text clipboard helpers now time out at 15 s and file-list helpers at
20 s, killing a hung helper instead of leaving the session stuck.

## Host monitor snapshot

```json
[{ "id": 65537, "name": "Unknown Monitor 65537", "x": 0, "y": 0, "width": 1600, "height": 900, "primary": true, "scaleFactor": 1 }]
```

This host has one physical display, so the real multi-display launch/switch path was
verified with the protocol-level fake agent and API tests, not with second physical
hardware. See `docs/MULTI_MONITOR.md`.
