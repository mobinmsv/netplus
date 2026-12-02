$ErrorActionPreference = "Stop"
$exe = Join-Path $PSScriptRoot "..\..\apps\electron-client\release\win-unpacked\NetPlus Client.exe"
$userData = Join-Path $env:TEMP "np-packaged-smoke"
$p = Start-Process -FilePath $exe -ArgumentList "--user-data-dir=$userData" -PassThru
Start-Sleep -Seconds 8
$p.Refresh()
[pscustomobject]@{ Id = $p.Id; HasExited = $p.HasExited; Title = $p.MainWindowTitle } | Format-List
Get-Process | Where-Object { $_.Path -like "*win-unpacked*" } | Select-Object Id, MainWindowTitle | Format-Table -AutoSize
Get-Process | Where-Object { $_.Path -like "*win-unpacked*" } | Stop-Process -Force -ErrorAction SilentlyContinue
