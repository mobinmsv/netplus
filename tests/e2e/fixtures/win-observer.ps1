# Read-only Windows desktop observer for E2E instrumentation.
#
# This script never calls SetForegroundWindow, SendInput, ShowWindow or any
# state-changing API. It only reads the foreground window, top-level window
# rectangles/flags and the cursor position, so running it cannot steal focus or
# change the state it reports.
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class NPWinObserve {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
}
"@

# Keep Persian titles intact when the output is redirected to Node.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$windows = New-Object 'System.Collections.Generic.List[object]'
$callback = {
  param([IntPtr]$hWnd, [IntPtr]$lParam)
  if ([NPWinObserve]::IsWindowVisible($hWnd)) {
    $length = [NPWinObserve]::GetWindowTextLength($hWnd)
    $title = New-Object System.Text.StringBuilder ($length + 1)
    [void][NPWinObserve]::GetWindowText($hWnd, $title, $title.Capacity)
    $class = New-Object System.Text.StringBuilder 256
    [void][NPWinObserve]::GetClassName($hWnd, $class, 256)
    [uint32]$processId = 0
    [void][NPWinObserve]::GetWindowThreadProcessId($hWnd, [ref]$processId)
    $rect = New-Object NPWinObserve+RECT
    [void][NPWinObserve]::GetWindowRect($hWnd, [ref]$rect)
    $windows.Add([pscustomobject]@{
      hwnd = [int64]$hWnd
      title = $title.ToString()
      className = $class.ToString()
      pid = [int]$processId
      left = $rect.Left
      top = $rect.Top
      right = $rect.Right
      bottom = $rect.Bottom
      width = $rect.Right - $rect.Left
      height = $rect.Bottom - $rect.Top
      minimized = [NPWinObserve]::IsIconic($hWnd)
      maximized = [NPWinObserve]::IsZoomed($hWnd)
    })
  }
  return $true
}

[void][NPWinObserve]::EnumWindows($callback, [IntPtr]::Zero)

# Resolve process names once per PID (used to tell the Start menu apart from
# the always-present input-experience window). One Get-Process call keeps the
# observer fast enough to poll during acceptance runs.
$processNames = @{}
foreach ($process in (Get-Process -ErrorAction SilentlyContinue | Select-Object Id, ProcessName)) {
  $processNames[[int]$process.Id] = $process.ProcessName
}
foreach ($window in $windows) {
  $window | Add-Member -NotePropertyName processName -NotePropertyValue ($processNames[[int]$window.pid]) -Force
}

$point = New-Object NPWinObserve+POINT
[void][NPWinObserve]::GetCursorPos([ref]$point)
$foreground = [NPWinObserve]::GetForegroundWindow()
[pscustomobject]@{
  foreground = [int64]$foreground
  cursor = @{ x = $point.X; y = $point.Y }
  screen = @{ width = [NPWinObserve]::GetSystemMetrics(0); height = [NPWinObserve]::GetSystemMetrics(1) }
  windows = $windows
} | ConvertTo-Json -Depth 4 -Compress
