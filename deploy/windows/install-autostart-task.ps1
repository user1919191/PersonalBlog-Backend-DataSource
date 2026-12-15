param(
    [string]$TaskName = 'PersonalBlog Arena Sync Worker'
)

$ErrorActionPreference = 'Stop'
$startScript = (Resolve-Path (Join-Path $PSScriptRoot 'start-worker.ps1')).Path
$powerShell = (Get-Command powershell.exe).Source
$arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$startScript`""

$action = New-ScheduledTaskAction -Execute $powerShell -Argument $arguments
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 10)

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Description 'Starts the PersonalBlog Arena Docker sync worker after user logon.' `
    -Force | Out-Null

Write-Output "Scheduled task installed: $TaskName"
