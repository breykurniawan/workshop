<#
.SYNOPSIS
  Backup database PostgreSQL SIM Bengkel Las (Windows).
  Padanan dari deploy/backup.sh di macOS/Linux.

.DESCRIPTION
  - Format custom (pg_dump -Fc), siap dipulihkan dengan restore.ps1
  - Menyimpan N hari terakhir (default 30) di live\backups
  - Dipanggil otomatis oleh Task Scheduler "BengkelLasBackup" setiap hari 01:00

.PEMAKAIAN
  powershell -ExecutionPolicy Bypass -File backup.ps1
  powershell -ExecutionPolicy Bypass -File backup.ps1 -AppPath "C:\bengkel-las"
#>

param(
    [string]$AppPath = "C:\bengkel-las",
    [string]$BackupDir = ""
)

$ErrorActionPreference = "Stop"

function Read-EnvVar {
    param([string]$Key, [string]$Default = "")
    $path = Join-Path $AppPath "live\.env"
    if (Test-Path $path) {
        $line = Get-Content $path | Where-Object { $_ -match "^\s*$Key\s*=" } | Select-Object -Last 1
        if ($line) {
            $val = ($line -replace "^\s*$Key\s*=\s*", "").Trim()
            if ($val.StartsWith('"') -and $val.EndsWith('"') -and $val.Length -ge 2) { $val = $val.Substring(1, $val.Length - 2) }
            elseif ($val.StartsWith("'") -and $val.EndsWith("'") -and $val.Length -ge 2) { $val = $val.Substring(1, $val.Length - 2) }
            if ($val) { return $val }
        }
    }
    return $Default
}

function Get-PgTool([string]$Name) {
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    foreach ($dir in @(
        "C:\Program Files\PostgreSQL\17\bin",
        "C:\Program Files\PostgreSQL\16\bin",
        "C:\Program Files\PostgreSQL\15\bin",
        "C:\Program Files\PostgreSQL\14\bin"
    )) {
        $exe = Join-Path $dir "$Name.exe"
        if (Test-Path $exe) { return $exe }
    }
    return $null
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dbUrl = $env:DATABASE_URL
if (-not $dbUrl) { $dbUrl = Read-EnvVar "DATABASE_URL" }
if (-not $dbUrl) {
    Write-Error "DATABASE_URL tidak ditemukan di live\.env maupun environment."
    exit 1
}

if (-not $BackupDir) {
    $BackupDir = $env:BACKUP_DIR
    if (-not $BackupDir) { $BackupDir = Read-EnvVar "BACKUP_DIR" }
    if (-not $BackupDir) { $BackupDir = Join-Path $AppPath "live\backups" }
}
$retentionDays = 30
$retEnv = Read-EnvVar "BACKUP_RETENTION_DAYS"
if ($retEnv -and [int]::TryParse($retEnv, [ref]$null)) { $retentionDays = [int]$retEnv }

$pgDump = Get-PgTool "pg_dump"
$pgRestore = Get-PgTool "pg_restore"
if (-not $pgDump) { Write-Error "pg_dump tidak ditemukan di PATH."; exit 1 }

if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null }
$out = Join-Path $BackupDir "bengkel_live-$timestamp.dump"

Write-Host "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Backup database ke $out ..."
& $pgDump --format=custom --no-owner --no-acl --compress=6 --file="$out" "$dbUrl"
if ($LASTEXITCODE -ne 0) { Write-Error "pg_dump gagal (kode $LASTEXITCODE)."; exit 1 }

if ($pgRestore) {
    & $pgRestore --list "$out" | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Error "Verifikasi arsip backup gagal."; exit 1 }
}

# Batasi akses file (hanya user saat ini)
try { icacls "$out" /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null } catch { }

$sizeMB = [math]::Round((Get-Item $out).Length / 1MB, 2)
Write-Host "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Backup selesai ($sizeMB MB)."

# Hapus backup lebih tua dari retensi
if ($retentionDays -gt 0) {
    $cutoff = (Get-Date).AddDays(-$retentionDays)
    Get-ChildItem -Path $BackupDir -Filter "bengkel_live-*.dump" -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -lt $cutoff } |
        ForEach-Object {
            Write-Host "  - hapus backup lama: $($_.Name)"
            Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue
        }
}

$count = (Get-ChildItem -Path $BackupDir -Filter "bengkel_live-*.dump" -ErrorAction SilentlyContinue | Measure-Object).Count
Write-Host "  - total backup tersimpan: $count"