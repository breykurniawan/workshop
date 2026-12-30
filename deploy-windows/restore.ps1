<#
.SYNOPSIS
  Restore database SIM Bengkel Las dari file backup .dump (Windows).

.PEMAKAIAN
  powershell -File restore.ps1 <nama-file.dump>
  powershell -File restore.ps1 -Yes <nama-file.dump>

  Opsi:
    -DbUrl "postgresql://..."   target database (default: DATABASE_URL dari live\.env)
    -CodebasePath "C:\bengkel-las"
#>

param(
    [Parameter(Position=0, Mandatory=$false)]
    [string]$DumpFile = "",

    [switch]$Yes,

    [string]$DbUrl = "",

    [string]$CodebasePath = "C:\bengkel-las"
)

$ErrorActionPreference = "Stop"

function Read-EnvVar {
    param([string]$Path, [string]$Key)
    if (Test-Path $Path) {
        $line = Get-Content $Path | Where-Object { $_ -match "^\s*$Key\s*=" } | Select-Object -Last 1
        if ($line) {
            $v = ($line -replace "^\s*$Key\s*=\s*", "").Trim()
            if ($v.StartsWith('"') -and $v.EndsWith('"') -and $v.Length -ge 2) { $v = $v.Substring(1, $v.Length - 2) }
            elseif ($v.StartsWith("'") -and $v.EndsWith("'") -and $v.Length -ge 2) { $v = $v.Substring(1, $v.Length - 2) }
            return $v
        }
    }
    return ""
}

if (-not $DumpFile) {
    Write-Host "Pemakaian: powershell -File restore.ps1 [-Yes] <file.dump> [-DbUrl ...]" -ForegroundColor Yellow
    exit 1
}
if (-not (Test-Path $DumpFile)) {
    $candidate = Join-Path $CodebasePath $DumpFile
    if (Test-Path $candidate) { $DumpFile = $candidate }
    else { Write-Host "File dump tidak ditemukan: $DumpFile" -ForegroundColor Red; exit 1 }
}

if (-not $DbUrl) {
    $DbUrl = Read-EnvVar (Join-Path $CodebasePath "live\.env") "DATABASE_URL"
}
if (-not $DbUrl) {
    Write-Host "DATABASE_URL tidak ditemukan. Isi live\.env atau berikan -DbUrl." -ForegroundColor Red
    exit 1
}

$safe = $DbUrl -replace '(://[^:]+):[^@]+@', '$1:***@'
Write-Host "Database tujuan : $safe"
Write-Host "File backup     : $DumpFile"
Write-Host ""

# Validasi arsip
pg_restore --list "$DumpFile" | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host "Arsip dump tidak valid." -ForegroundColor Red; exit 1 }

if (-not $Yes) {
    Write-Host "PERINGATAN: SEMUA DATA saat ini di database tujuan akan diganti." -ForegroundColor Yellow
    $answer = Read-Host "Ketik 'RESTORE' untuk melanjutkan"
    if ($answer -ne "RESTORE") { Write-Host "Dibatalkan."; exit 1 }
}

Write-Host "Memulihkan database (pg_restore --clean --if-exists)..."
& pg_restore --clean --if-exists --no-owner --no-acl --exit-on-error --dbname "$DbUrl" "$DumpFile"
if ($LASTEXITCODE -ne 0) { Write-Host "Restore gagal." -ForegroundColor Red; exit 1 }

Write-Host "Restore selesai. Verifikasi:" -ForegroundColor Green
& psql "$DbUrl" -Atc "SELECT 'jumlah tabel: ' || count(*) FROM information_schema.tables WHERE table_schema = 'public';"
& psql "$DbUrl" -Atc "SELECT 'akun aktif: ' || count(*) FROM users WHERE is_active = true;"
Write-Host "Jalankan ulang layanan: powershell -File services.ps1 restart all"