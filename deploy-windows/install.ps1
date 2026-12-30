<#
.SYNOPSIS
  Installer Windows untuk SIM Bengkel Las — CV. Satria Kirana (Workshop Sakira).

.DESCRIPTION
  Mengecek sistem Windows lalu meng-install apa pun yang belum ada:
    1.  Winget (bila belum ada, coba pasang App Installer)
    2.  Node.js LTS 22+            (winget: OpenJS.NodeJS.LTS)
    3.  PostgreSQL 17              (winget: PostgreSQL.PostgreSQL)
    4.  Ollama + model AI lokal    (winget: Ollama.Ollama + ollama pull qwen3.5-4b)
    5.  Database & role PostgreSQL (bengkel_live + evolution_db)
    6.  Restore dump data dari macOS (live + evolution, bila tersedia)
    7.  npm ci di live/ dan evolution-api/
    8.  Migrasi skema + seed data live
    9.  Migrasi Prisma Evolution API
    10. .env (mempertahankan .env yang sudah ada)
    11. Layanan otomatis Windows (Task Scheduler: live, evolution, backup harian 01:00)
    12. Firewall port 3000 (LAN)

.PEMAKAIAN
  Buka PowerShell sebagai Administrator, lalu:
    cd C:\bengkel-las\deploy-windows
    powershell -ExecutionPolicy Bypass -File .\install.ps1

  Opsi:
    -CodebasePath "C:\bengkel-las"     lokasi folder live\ dan evolution-api\
    -BackupDumpPath "C:\...\file.dump"  dump live tertentu (default: cari di data\)
    -PostgresPassword "..."            password superuser postgres (bila bukan trust)

.NOTES
  Asumsi struktur folder di Windows:
    C:\bengkel-las\
      ├─ live\                 (salinan folder live dari macOS)
      ├─ evolution-api\        (salinan folder evolution-api dari macOS)
      ├─ deploy-windows\       (folder ini)
      └─ data\                 (dump bengkel_live-*.dump & evolution_db-*.dump)
#>

[CmdletBinding()]
param(
    [string]$CodebasePath = "C:\bengkel-las",
    [string]$BackupDumpPath = "",
    [string]$PostgresPassword = ""
)

$ErrorActionPreference = "Continue"
$script:Step = 0
$script:TotalSteps = 12
$script:Warnings = New-Object System.Collections.Generic.List[string]

function Write-Step {
    param([string]$Message)
    $script:Step++
    Write-Host ""
    Write-Host ("[{0}/{1}] {2}" -f $script:Step, $script:TotalSteps, $Message) -ForegroundColor Cyan
}
function Write-Ok   { param([string]$m) Write-Host "  [OK]   $m" -ForegroundColor Green }
function Write-Info { param([string]$m) Write-Host "  [INFO] $m" -ForegroundColor Gray }
function Write-Warn2{ param([string]$m) Write-Host "  [WARN] $m" -ForegroundColor Yellow; $script:Warnings.Add($m) }
function Write-Fail { param([string]$m) Write-Host "  [FAIL] $m" -ForegroundColor Red }

function Refresh-Path {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user    = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

function Test-Admin {
    return ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Test-PgTool([string]$Name) {
    return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Ensure-PostgresOnPath {
    if (Test-PgTool psql) { return }
    $candidates = @(
        "C:\Program Files\PostgreSQL\17\bin",
        "C:\Program Files\PostgreSQL\16\bin",
        "C:\Program Files\PostgreSQL\15\bin",
        "C:\Program Files\PostgreSQL\14\bin"
    )
    foreach ($dir in $candidates) {
        if (Test-Path (Join-Path $dir "psql.exe")) {
            $env:Path = "$dir;$env:Path"
            $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
            if ($machine -notlike "*$dir*") {
                [Environment]::SetEnvironmentVariable("Path", "$machine;$dir", "Machine")
                Write-Info "Ditambahkan ke PATH: $dir"
            }
            return
        }
    }
}

function Ensure-OllamaOnPath {
    if (Get-Command ollama -ErrorAction SilentlyContinue) { return }
    $candidates = @(
        "$env:LOCALAPPDATA\Programs\Ollama",
        "C:\Program Files\Ollama"
    )
    foreach ($dir in $candidates) {
        if (Test-Path (Join-Path $dir "ollama.exe")) {
            $env:Path = "$dir;$env:Path"
            return
        }
    }
}

function Install-WingetPackage {
    param(
        [string]$Id,
        [string]$FriendlyName,
        [string]$Override = ""
    )
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $winget) {
        Write-Fail "winget tidak tersedia. Install 'App Installer' dari Microsoft Store terlebih dahulu."
        return $false
    }
    Write-Info "Menjalankan: winget install --id $Id"
    $wingetArgs = @("install", "--id", $Id, "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity")
    if ($Override) { $wingetArgs += @("--override", $Override) }
    & winget @wingetArgs 2>&1 | ForEach-Object { Write-Host "    $_" }
    Refresh-Path
    return $true
}

function Parse-PostgresUri {
    param([string]$Uri)
    if (-not $Uri) { return $null }
    $Uri = $Uri.Trim().Trim('"').Trim("'")
    if ($Uri -match '^postgres(?:ql)?://([^:]+):([^@]+)@([^:/]+):(\d+)/([^?]+)') {
        return @{
            User = [System.Uri]::UnescapeDataString($Matches[1])
            Pass = [System.Uri]::UnescapeDataString($Matches[2])
            Host = $Matches[3]
            Port = $Matches[4]
            Db   = $Matches[5]
        }
    }
    return $null
}

function Read-DotEnv {
    param([string]$Path)
    $map = @{}
    if (Test-Path $Path) {
        foreach ($line in Get-Content $Path) {
            if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
                $val = $Matches[2].Trim()
                if ($val.StartsWith('"') -and $val.EndsWith('"') -and $val.Length -ge 2) { $val = $val.Substring(1, $val.Length - 2) }
                elseif ($val.StartsWith("'") -and $val.EndsWith("'") -and $val.Length -ge 2) { $val = $val.Substring(1, $val.Length - 2) }
                $map[$Matches[1]] = $val
            }
        }
    }
    return $map
}

function Invoke-Psql {
    param([string]$Sql, [string]$Database = "postgres")
    $out = & psql -U postgres -h 127.0.0.1 -p 5432 -d $Database -tAc $Sql 2>&1
    return @{ Output = ($out -join "`n").Trim(); Code = $LASTEXITCODE }
}

# ============================================================
# 0. CEK HAK ADMIN & SISTEM
# ============================================================
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  SIM Bengkel Las — Installer Windows" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not (Test-Admin)) {
    Write-Fail "Skrip ini harus dijalankan sebagai Administrator."
    Write-Host "  Klik kanan PowerShell → 'Run as administrator', lalu jalankan ulang."
    exit 1
}
Write-Ok "Berjalan sebagai Administrator."
try {
    $os = Get-CimInstance Win32_OperatingSystem
    Write-Info "Sistem: $($os.Caption) build $($os.BuildNumber)"
    if ([int]$os.BuildNumber -lt 19041) {
        Write-Warn2 "Windows lebih lama dari Windows 10 2004 — winget mungkin perlu dipasang manual."
    }
} catch { }

if ($PostgresPassword) { $env:PGPASSWORD = $PostgresPassword }

# ============================================================
# 1. WINGET
# ============================================================
Write-Step "Memeriksa winget..."
Refresh-Path
if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Ok "winget tersedia ($((winget --version) -join ' '))."
} else {
    Write-Warn2 "winget belum ada. Mencoba memasang App Installer..."
    $installer = Join-Path $env:TEMP "AppInstaller.msixbundle"
    try {
        Invoke-WebRequest -Uri "https://aka.ms/getwinget" -OutFile $installer -UseBasicParsing
        Add-AppxPackage -Path $installer
        Refresh-Path
        if (Get-Command winget -ErrorAction SilentlyContinue) { Write-Ok "winget berhasil dipasang." }
        else { Write-Warn2 "winget belum terdeteksi. Install 'App Installer' dari Microsoft Store." }
    } catch {
        Write-Warn2 "Gagal memasang winget otomatis: $($_.Exception.Message)"
    }
}

# ============================================================
# 2. NODE.JS
# ============================================================
Write-Step "Memeriksa Node.js (minimal v22)..."
Refresh-Path
$needNode = $true
$nodeVer = $null
try {
    $nodeVer = (& node -v 2>$null)
    if ($nodeVer -and ([version]$nodeVer.TrimStart('v') -ge [version]'22.0.0')) { $needNode = $false }
} catch { }

if (-not $needNode) {
    Write-Ok "Node.js $nodeVer sudah terpasang."
} else {
    if ($nodeVer) { Write-Info "Node.js terpasang $nodeVer — versi terlalu lama, akan di-upgrade." }
    else { Write-Info "Node.js belum ada — akan dipasang." }
    Install-WingetPackage -Id "OpenJS.NodeJS.LTS" -FriendlyName "Node.js LTS" | Out-Null
    Refresh-Path
    Start-Sleep -Seconds 5
    try {
        $nodeVer = (& node -v 2>$null)
        if ($nodeVer -and ([version]$nodeVer.TrimStart('v') -ge [version]'22.0.0')) { Write-Ok "Node.js $nodeVer terpasang." }
        else { Write-Warn2 "Node.js belum terdeteksi di sesi ini — tutup & buka ulang PowerShell lalu jalankan ulang skrip." }
    } catch { Write-Warn2 "Node.js belum terdeteksi di PATH. Tutup & buka ulang PowerShell." }
}

# ============================================================
# 3. POSTGRESQL
# ============================================================
Write-Step "Memeriksa PostgreSQL (minimal 14)..."
Refresh-Path
Ensure-PostgresOnPath

if ((Test-PgTool psql) -and (Test-PgTool pg_restore) -and (Test-PgTool pg_dump)) {
    $pgVer = (& psql --version 2>$null)
    Write-Ok "PostgreSQL sudah terpasang: $pgVer"
} else {
    Write-Info "PostgreSQL belum lengkap — memasang PostgreSQL 17 via winget..."
    # Override installer EDB: unattended + set password superuser
    $superPass = if ($PostgresPassword) { $PostgresPassword } else { "postgres" }
    $override = "--mode unattended --unattendedmodeui none --superpassword $superPass --servicename postgresql --serverport 5432"
    Install-WingetPackage -Id "PostgreSQL.PostgreSQL" -FriendlyName "PostgreSQL 17" -Override $override | Out-Null
    Start-Sleep -Seconds 10
    Refresh-Path
    Ensure-PostgresOnPath
    if (Test-PgTool psql) {
        Write-Ok "PostgreSQL terpasang: $((& psql --version 2>$null))"
    } else {
        Write-Warn2 "PostgreSQL belum terdeteksi di PATH. Cek 'C:\Program Files\PostgreSQL\17\bin'."
    }
    if (-not $PostgresPassword) { $env:PGPASSWORD = $superPass }
}

# Pastikan service PostgreSQL hidup
try {
    $pgSvc = Get-Service | Where-Object { $_.Name -match '^postgresql' -or $_.DisplayName -match 'PostgreSQL' } | Select-Object -First 1
    if ($pgSvc) {
        if ($pgSvc.Status -ne "Running") {
            Write-Info "Menjalankan service $($pgSvc.Name)..."
            Start-Service $pgSvc.Name -ErrorAction Stop
            Start-Sleep -Seconds 3
        }
        Write-Ok "Service $($pgSvc.Name): $((Get-Service $pgSvc.Name).Status)"
    } else {
        Write-Warn2 "Service PostgreSQL tidak ditemukan. Pastikan PostgreSQL berjalan di port 5432."
    }
} catch {
    Write-Warn2 "Tidak bisa memeriksa/menjalankan service PostgreSQL: $($_.Exception.Message)"
}

# ============================================================
# 4. OLLAMA + MODEL AI
# ============================================================
Write-Step "Memeriksa Ollama (AI lokal)..."
Refresh-Path
Ensure-OllamaOnPath
$aiModel = "qwen3.5-4b"

if (Get-Command ollama -ErrorAction SilentlyContinue) {
    Write-Ok "Ollama sudah terpasang."
} else {
    Write-Info "Ollama belum ada — memasang via winget..."
    Install-WingetPackage -Id "Ollama.Ollama" -FriendlyName "Ollama" | Out-Null
    Start-Sleep -Seconds 5
    Refresh-Path
    Ensure-OllamaOnPath
    if (Get-Command ollama -ErrorAction SilentlyContinue) { Write-Ok "Ollama terpasang." }
    else { Write-Warn2 "Ollama belum terdeteksi di PATH (biasanya di %LOCALAPPDATA%\Programs\Ollama)." }
}

if (Get-Command ollama -ErrorAction SilentlyContinue) {
    # Pastikan server Ollama hidup; kalau belum, coba jalankan di background
    $ollamaUp = $false
    try {
        $tags = Invoke-WebRequest -Uri "http://127.0.0.1:11434/api/tags" -UseBasicParsing -TimeoutSec 3
        if ($tags.StatusCode -eq 200) { $ollamaUp = $true }
    } catch { }

    if (-not $ollamaUp) {
        $ollamaExe = (Get-Command ollama -ErrorAction SilentlyContinue).Source
        if ($ollamaExe) {
            Write-Info "Menjalankan 'ollama serve' di latar belakang..."
            Start-Process -FilePath $ollamaExe -ArgumentList "serve" -WindowStyle Hidden
            Start-Sleep -Seconds 4
        }
    }

    $modelList = (& ollama list 2>$null) -join "`n"
    if ($modelList -match [regex]::Escape($aiModel)) {
        Write-Ok "Model AI '$aiModel' sudah tersedia."
    } else {
        Write-Info "Mengunduh model AI '$aiModel' (bisa beberapa menit)..."
        & ollama pull $aiModel 2>&1 | ForEach-Object { Write-Host "    $_" }
        if ($LASTEXITCODE -eq 0) { Write-Ok "Model AI '$aiModel' siap." }
        else { Write-Warn2 "Gagal menarik model '$aiModel'. Jalankan manual: ollama pull $aiModel" }
    }
}

# ============================================================
# 5. FOLDER CODEBASE
# ============================================================
Write-Step "Memeriksa folder aplikasi di $CodebasePath..."
$livePath = Join-Path $CodebasePath "live"
$evoPath  = Join-Path $CodebasePath "evolution-api"

if (-not (Test-Path (Join-Path $livePath "package.json"))) {
    Write-Fail "Folder live\ tidak ditemukan di $livePath"
    Write-Host "  Salin folder 'live' dari Mac ke: $livePath"
    Write-Host "  (kecualikan node_modules, logs, backups — akan dibuat ulang di Windows)"
    exit 1
}
Write-Ok "Folder live ditemukan."

if (-not (Test-Path (Join-Path $evoPath "package.json"))) {
    Write-Fail "Folder evolution-api\ tidak ditemukan di $evoPath"
    Write-Host "  Salin folder 'evolution-api' dari Mac ke: $evoPath"
    exit 1
}
Write-Ok "Folder evolution-api ditemukan."

# ============================================================
# 6. CREDENTIAL DARI .ENV + SETUP DATABASE
# ============================================================
Write-Step "Menyiapkan database & role PostgreSQL..."
$liveEnvPath = Join-Path $livePath ".env"
$evoEnvPath  = Join-Path $evoPath ".env"
$liveEnvExample = Read-DotEnv (Join-Path $livePath ".env.example")
$liveEnv = Read-DotEnv $liveEnvPath
$evoEnv  = Read-DotEnv $evoEnvPath
$evoEnvExample = Read-DotEnv (Join-Path $evoPath ".env.example")

# Tentukan credential live
$liveCred = Parse-PostgresUri $liveEnv["DATABASE_URL"]
if (-not $liveCred) { $liveCred = Parse-PostgresUri $liveEnvExample["DATABASE_URL"] }
if (-not $liveCred) {
    $liveCred = @{ User = "bengkel_app"; Pass = "bengkel_app"; Host = "127.0.0.1"; Port = "5432"; Db = "bengkel_live" }
}

# Tentukan credential evolution
$evoCred = Parse-PostgresUri $evoEnv["DATABASE_CONNECTION_URI"]
if (-not $evoCred) { $evoCred = Parse-PostgresUri $evoEnvExample["DATABASE_CONNECTION_URI"] }
if (-not $evoCred) {
    $evoCred = @{ User = "evolution_app"; Pass = "evolution_app_password"; Host = "127.0.0.1"; Port = "5432"; Db = "evolution_db" }
}

Write-Info "DB live : $($liveCred.Db) (user $($liveCred.User))"
Write-Info "DB evo  : $($evoCred.Db) (user $($evoCred.User))"

function Setup-PgRoleAndDb {
    param($Cred, [string]$Label)
    if (-not (Test-PgTool psql)) { Write-Warn2 "psql tidak tersedia — lewati setup DB $Label."; return $false }

    $test = Invoke-Psql "SELECT 1"
    if ($test.Code -ne 0) {
        Write-Warn2 "Tidak bisa konek sebagai superuser 'postgres' ke PostgreSQL."
        Write-Host "    Isi password superuser dengan menjalankan ulang:"
        Write-Host "    `$env:PGPASSWORD='password_postgres'; .\install.ps1"
        Write-Host "    Output: $($test.Output)"
        return $false
    }

    $roleCheck = Invoke-Psql "SELECT 1 FROM pg_roles WHERE rolname='$($Cred.User)'"
    if ($roleCheck.Output -ne "1") {
        $sql = "CREATE ROLE $($Cred.User) WITH LOGIN PASSWORD '$($Cred.Pass)' NOSUPERUSER NOCREATEDB NOCREATEROLE"
        $r = Invoke-Psql $sql
        if ($r.Code -eq 0) { Write-Ok "Role $($Cred.User) dibuat." }
        else { Write-Warn2 "Gagal membuat role $($Cred.User): $($r.Output)" }
    } else {
        # Pastikan password role sesuai .env
        $sql = "ALTER ROLE $($Cred.User) WITH LOGIN PASSWORD '$($Cred.Pass)'"
        $r = Invoke-Psql $sql
        if ($r.Code -eq 0) { Write-Info "Role $($Cred.User) sudah ada (password diselaraskan dengan .env)." }
    }

    $dbCheck = Invoke-Psql "SELECT 1 FROM pg_database WHERE datname='$($Cred.Db)'"
    if ($dbCheck.Output -ne "1") {
        $sql = "CREATE DATABASE $($Cred.Db) OWNER $($Cred.User) ENCODING 'UTF8'"
        $r = Invoke-Psql $sql
        if ($r.Code -eq 0) { Write-Ok "Database $($Cred.Db) dibuat." }
        else { Write-Warn2 "Gagal membuat database $($Cred.Db): $($r.Output)" }
    } else {
        Write-Info "Database $($Cred.Db) sudah ada."
    }
    return $true
}

$dbReadyLive = Setup-PgRoleAndDb -Cred $liveCred -Label "live"
$dbReadyEvo  = Setup-PgRoleAndDb -Cred $evoCred  -Label "evolution"

# ============================================================
# 7. RESTORE DATA DARI DUMP (live + evolution)
# ============================================================
Write-Step "Memeriksa & memulihkan dump data dari macOS..."
$dataDir = Join-Path $CodebasePath "data"

function Restore-Dump {
    param(
        [string]$Pattern,
        [string]$ExplicitFile,
        [string]$TargetUrl,
        [string]$Label,
        [string]$CheckTable
    )
    $dump = $null
    if ($ExplicitFile -and (Test-Path $ExplicitFile)) {
        $dump = $ExplicitFile
    } elseif (Test-Path $dataDir) {
        $found = Get-ChildItem -Path $dataDir -Filter $Pattern -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending
        if ($found) { $dump = $found[0].FullName }
    }
    if (-not $dump) {
        Write-Info "Dump $Label tidak ditemukan di $dataDir — dilewati (data akan di-seed dari awal)."
        return $false
    }
    if (-not (Test-PgTool pg_restore)) { Write-Warn2 "pg_restore tidak ada — lewati restore $Label."; return $false }

    # Lewati restore bila database sudah berisi data
    $parsed = Parse-PostgresUri $TargetUrl
    $env:PGPASSWORD = $parsed.Pass
    $hasData = $false
    try {
        $cnt = & psql -h $parsed.Host -p $parsed.Port -U $parsed.User -d $parsed.Db -tAc "SELECT to_regclass('public.$CheckTable') IS NOT NULL" 2>$null
        if ("$cnt".Trim() -eq "t") {
            $rows = & psql -h $parsed.Host -p $parsed.Port -U $parsed.User -d $parsed.Db -tAc "SELECT count(*) FROM public.$CheckTable" 2>$null
            if ($rows -and [int]"$rows".Trim() -gt 0) { $hasData = $true }
        }
    } catch { }
    $env:PGPASSWORD = $PostgresPassword

    if ($hasData) {
        Write-Info "Database $Label sudah berisi data — restore dilewati (hindari menimpa data baru)."
        return $true
    }

    Write-Info "Memulihkan $Label dari $(Split-Path $dump -Leaf)..."
    $out = & pg_restore --clean --if-exists --no-owner --no-acl --dbname "$TargetUrl" "$dump" 2>&1
    $out | ForEach-Object { Write-Host "    $_" }
    if ($LASTEXITCODE -eq 0) { Write-Ok "Restore $Label selesai."; return $true }
    Write-Warn2 "Restore $Label selesai dengan peringatan (kode $LASTEXITCODE). Periksa pesan di atas."
    return $false
}

if ($dbReadyLive) {
    $liveUrl = "postgresql://$($liveCred.User):$($liveCred.Pass)@$($liveCred.Host):$($liveCred.Port)/$($liveCred.Db)"
    Restore-Dump -Pattern "bengkel_live-*.dump" -ExplicitFile $BackupDumpPath -TargetUrl $liveUrl -Label "live" -CheckTable "users" | Out-Null
}
if ($dbReadyEvo) {
    $evoUrlPlain = "postgresql://$($evoCred.User):$($evoCred.Pass)@$($evoCred.Host):$($evoCred.Port)/$($evoCred.Db)"
    Restore-Dump -Pattern "evolution_db-*.dump" -ExplicitFile "" -TargetUrl $evoUrlPlain -Label "evolution" -CheckTable "Instance" | Out-Null
}

# ============================================================
# 8. NPM CI
# ============================================================
Write-Step "Memasang dependensi npm (live + evolution-api)..."
Push-Location $livePath
try {
    & npm ci 2>&1 | ForEach-Object { Write-Host "    $_" }
    if ($LASTEXITCODE -ne 0) { Write-Warn2 "npm ci live gagal — mencoba npm install..."; & npm install 2>&1 | ForEach-Object { Write-Host "    $_" } }
    else { Write-Ok "npm ci live selesai." }
} finally { Pop-Location }

Push-Location $evoPath
try {
    & npm ci 2>&1 | ForEach-Object { Write-Host "    $_" }
    if ($LASTEXITCODE -ne 0) { Write-Warn2 "npm ci evolution-api gagal — mencoba npm install..."; & npm install 2>&1 | ForEach-Object { Write-Host "    $_" } }
    else { Write-Ok "npm ci evolution-api selesai." }
} finally { Pop-Location }

# ============================================================
# 9. MIGRASI & SEED LIVE + PRISMA EVOLUTION
# ============================================================
Write-Step "Menjalankan migrasi skema & seed data live..."
Push-Location $livePath
try {
    $tsxCli = Join-Path $livePath "node_modules\tsx\dist\cli.mjs"
    & node $tsxCli "scripts\migrate.ts" 2>&1 | ForEach-Object { Write-Host "    $_" }
    if ($LASTEXITCODE -eq 0) { Write-Ok "Migrasi skema live selesai." } else { Write-Warn2 "Migrasi skema live bermasalah (kode $LASTEXITCODE)." }

    & node $tsxCli "scripts\seed.ts" 2>&1 | ForEach-Object { Write-Host "    $_" }
    if ($LASTEXITCODE -eq 0) { Write-Ok "Seed live selesai." } else { Write-Warn2 "Seed live bermasalah (kode $LASTEXITCODE)." }
} finally { Pop-Location }

Push-Location $evoPath
try {
    # Siapkan folder migrations (diperlukan untuk prisma migrate deploy)
    $migrationsDir = Join-Path $evoPath "prisma\migrations"
    $srcMigrationsDir = Join-Path $evoPath "prisma\postgresql-migrations"
    if (-not (Test-Path $migrationsDir) -or -not (Get-ChildItem $migrationsDir -ErrorAction SilentlyContinue)) {
        Write-Info "Menyalin migrations dari postgresql-migrations ke migrations..."
        if (-not (Test-Path $migrationsDir)) { New-Item -ItemType Directory -Path $migrationsDir | Out-Null }
        Copy-Item -Path (Join-Path $srcMigrationsDir "*") -Destination $migrationsDir -Recurse -Force
    } else {
        Write-Info "Folder prisma\migrations sudah ada."
    }

    $prismaExe = Join-Path $evoPath "node_modules\.bin\prisma"
    if (Test-Path ($prismaExe + ".cmd")) { $prismaExe += ".cmd" }
    & $prismaExe migrate deploy --schema "prisma\postgresql-schema.prisma" 2>&1 | ForEach-Object { Write-Host "    $_" }
    if ($LASTEXITCODE -eq 0) { Write-Ok "Migrasi Prisma Evolution API selesai." }
    else { Write-Warn2 "Migrasi Prisma Evolution API bermasalah — cek DATABASE_CONNECTION_URI di .env." }
} finally { Pop-Location }

# ============================================================
# 10. FILE .ENV
# ============================================================
Write-Step "Menyiapkan file .env..."
# Live .env
if (Test-Path $liveEnvPath) {
    Write-Ok "live\.env sudah ada — dipertahankan."
    # Arahkan AI ke Ollama port 11434 bila masih menunjuk llama-server 8081 (khas macOS)
    $content = Get-Content $liveEnvPath
    $newContent = @()
    $changed = $false
    foreach ($line in $content) {
        if ($line -match '^\s*OLLAMA_URL\s*=\s*http://(127\.0\.0\.1|localhost):8081') {
            $newContent += "OLLAMA_URL=http://127.0.0.1:11434"
            $changed = $true
        } else {
            $newContent += $line
        }
    }
    if ($changed) {
        $newContent | Set-Content $liveEnvPath -Encoding UTF8
        Write-Ok "OLLAMA_URL di live\.env disesuaikan ke http://127.0.0.1:11434 (Ollama Windows)."
    }
} elseif (Test-Path (Join-Path $livePath ".env.example")) {
    Copy-Item (Join-Path $livePath ".env.example") $liveEnvPath
    $secret = & node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
    (Get-Content $liveEnvPath) -replace 'APP_SECRET=.*', "APP_SECRET=$secret" | Set-Content $liveEnvPath -Encoding UTF8
    Write-Ok "live\.env dibuat dari .env.example (APP_SECRET acak dibuat) — periksa isinya."
} else {
    Write-Warn2 "live\.env dan .env.example tidak ditemukan."
}

# Evolution .env
if (Test-Path $evoEnvPath) {
    Write-Ok "evolution-api\.env sudah ada — dipertahankan."
} elseif (Test-Path (Join-Path $evoPath ".env.example")) {
    Copy-Item (Join-Path $evoPath ".env.example") $evoEnvPath
    Write-Ok "evolution-api\.env dibuat dari .env.example — periksa DATABASE_CONNECTION_URI & API key."
} else {
    Write-Warn2 "evolution-api\.env dan .env.example tidak ditemukan."
}

# ============================================================
# 11. LAYANAN WINDOWS (TASK SCHEDULER)
# ============================================================
Write-Step "Memasang layanan otomatis Windows (Task Scheduler)..."
$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) {
    $nodeExe = "C:\Program Files\nodejs\node.exe"
}
$scriptsDir = Join-Path $PSScriptRoot "scripts"

function Register-AppTask {
    param(
        [string]$TaskName,
        [string]$WorkDir,
        [string]$EntryScript,
        [string]$Description
    )
    $tsxCli = Join-Path $WorkDir "node_modules\tsx\dist\cli.mjs"
    $arg = "`"$tsxCli`" `"$EntryScript`""
    $action = New-ScheduledTaskAction -Execute $nodeExe -Argument $arg -WorkingDirectory $WorkDir
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $settings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -StartWhenAvailable `
        -RestartCount 999 `
        -RestartInterval (New-TimeSpan -Minutes 1) `
        -ExecutionTimeLimit ([TimeSpan]::Zero) `
        -MultipleInstances IgnoreNew
    $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description $Description -Force | Out-Null
    Write-Ok "Tugas '$TaskName' terdaftar (mulai saat Windows boot, restart otomatis bila crash)."
}

try {
    Register-AppTask -TaskName "BengkelLasLive" -WorkDir $livePath -EntryScript (Join-Path $livePath "src\server\index.ts") -Description "SIM Bengkel Las - server aplikasi (port 3000)"
    Register-AppTask -TaskName "BengkelLasEvolution" -WorkDir $evoPath -EntryScript (Join-Path $evoPath "src\main.ts") -Description "Evolution API WhatsApp (port 8080)"
} catch {
    Write-Warn2 "Gagal mendaftarkan tugas aplikasi: $($_.Exception.Message)"
}

# Tugas backup harian 01:00
try {
    $backupScript = Join-Path $scriptsDir "backup.ps1"
    if (Test-Path $backupScript) {
        $bAction = New-ScheduledTaskAction -Execute "powershell.exe" `
            -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$backupScript`" -AppPath `"$CodebasePath`"" `
            -WorkingDirectory $CodebasePath
        $bTrigger = New-ScheduledTaskTrigger -Daily -At 1:00AM
        $bSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1)
        $bPrincipal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
        Register-ScheduledTask -TaskName "BengkelLasBackup" -Action $bAction -Trigger $bTrigger -Settings $bSettings -Principal $bPrincipal -Description "Backup harian database SIM Bengkel Las (01:00)" -Force | Out-Null
        Write-Ok "Tugas 'BengkelLasBackup' terdaftar (harian 01:00)."
    } else {
        Write-Warn2 "Script backup tidak ditemukan di $backupScript."
    }
} catch {
    Write-Warn2 "Gagal mendaftarkan tugas backup: $($_.Exception.Message)"
}

# ============================================================
# 12. FIREWALL
# ============================================================
Write-Step "Mengatur Windows Firewall (port 3000 untuk LAN)..."
$ruleName = "BengkelLas Port 3000"
$existing = netsh advfirewall firewall show rule name="$ruleName" 2>$null
if ($LASTEXITCODE -ne 0) {
    netsh advfirewall firewall add rule name="$ruleName" dir=in action=allow protocol=TCP localport=3000 profile=private,domain | Out-Null
    Write-Ok "Aturan firewall '$ruleName' ditambahkan (jaringan Private/Domain)."
} else {
    Write-Ok "Aturan firewall '$ruleName' sudah ada."
}

# ============================================================
# SELESAI
# ============================================================
Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  Instalasi selesai" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
if ($script:Warnings.Count -gt 0) {
    Write-Host ""
    Write-Host "Peringatan ($($script:Warnings.Count)):" -ForegroundColor Yellow
    $script:Warnings | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
}
Write-Host ""
Write-Host "Langkah berikutnya:"
Write-Host "  1. Periksa live\.env (SMTP, Evolution API key, WA_WEBHOOK_SECRET) dan evolution-api\.env"
Write-Host "  2. Jalankan layanan manual untuk uji coba:"
Write-Host "       powershell -File `"$PSScriptRoot\services.ps1`" start all"
Write-Host "     atau reboot Windows (layanan berjalan otomatis saat boot)."
Write-Host "  3. Buka http://localhost:3000/login"
Write-Host "  4. Login dengan akun owner (password dari dump Mac bila dipulihkan)."
Write-Host ""
Write-Host "Layanan (Task Scheduler):"
Write-Host "  - BengkelLasLive       -> aplikasi http://<IP-LAN>:3000"
Write-Host "  - BengkelLasEvolution  -> Evolution API http://127.0.0.1:8080"
Write-Host "  - BengkelLasBackup     -> backup harian 01:00 ke live\backups"
Write-Host "  - Ollama               -> AI lokal http://127.0.0.1:11434 (otomatis dari installer Ollama)"
Write-Host ""
Write-Host "Kelola layanan:  powershell -File `"$PSScriptRoot\services.ps1`" {list|status|start|stop|restart|logs} [live|evolution|backup|all]"
Write-Host "=========================================================="