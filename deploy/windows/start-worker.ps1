param(
    [int]$DockerWaitSeconds = 180,
    [switch]$NoBuild
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$envFile = Join-Path $repoRoot '.env'

if (-not (Test-Path -LiteralPath $envFile)) {
    throw "Missing $envFile. Copy .env.example to .env and configure it first."
}

$deadline = (Get-Date).AddSeconds($DockerWaitSeconds)
& docker info *> $null
if ($LASTEXITCODE -ne 0) {
    $dockerDesktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (Test-Path -LiteralPath $dockerDesktop) {
        Start-Process -FilePath $dockerDesktop -WindowStyle Hidden
    }
}

do {
    & docker info *> $null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 5
} while ((Get-Date) -lt $deadline)

if ($LASTEXITCODE -ne 0) {
    throw "Docker did not become ready within $DockerWaitSeconds seconds."
}

$arguments = @('compose', '--project-directory', $repoRoot, 'up', '-d')
if (-not $NoBuild) { $arguments += '--build' }

& docker @arguments
if ($LASTEXITCODE -ne 0) { throw 'docker compose up failed.' }

& docker compose --project-directory $repoRoot ps
