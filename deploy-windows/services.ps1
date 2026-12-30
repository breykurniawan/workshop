<#
.SYNOPSIS
  Kelola layanan SIM Bengkel Las di Windows (Task Scheduler).

.PEMAKAIAN
  powershell -File services.ps1 list
  powershell -File services.ps1 status [live|evolution|backup|ollama|all]
  powershell -File services.ps1 start  [live|evolution|backup|all]
  powershell -File services.ps1 stop   [live|evolution|backup|all]
  powershell -File services.ps1 restart [live|evolution|backup|all]
  powershell -File services.ps1 logs   [live|evolution|backup|ollama]
#>

param(
    [Parameter(Position=0)]
    [ValidateSet("list","status","start","stop","restart","logs","help")]
    [string]$Command = "list",

    [Parameter(Position=1)]
    [string]$Name = "all",

    [string]$CodebasePath = "C:\bengkel-las"
)

$ErrorActionPreference = "Continue"

function Get-TaskMap {
    return @{
        live      = "BengkelLasLive"
        evolution = "BengkelLasEvolution"
        backup    = "BengkelLasBackup"
    }
}

function Get-Desc {
    param([string]$n)
    switch ($n) {
        "live"      { "Aplikasi SIM (port 3000)" }
        "evolution" { "Evolution API WhatsApp (port 8080)" }
        "backup"    { "Backup database harian 01:00" }
        default     { $n }
    }
}

function Show-Status {
    param([string]$n)
    $map = Get-TaskMap
    $taskName = $map[$n]
    if (-not $taskName) { Write-Host "Nama tidak dikenal: $n"; return }
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Write-Host "=== $n ($(Get-Desc $n)) ==="
    if (-not $task) { Write-Host "  status : belum terpasang"; return }
    $info = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue
    Write-Host "  status : $($task.State)"
    if ($info) {
        Write-Host "  last run   : $($info.LastRunTime)"
        Write-Host "  last result: $($info.LastTaskResult)"
        Write-Host "  next run   : $($info.NextRunTime)"
    }
}

function Show-List {
    Write-Host "Layanan SIM Bengkel Las (Task Scheduler):"
    Write-Host ""
    $map = Get-TaskMap
    foreach ($n in @("live","evolution","backup")) {
        $task = Get-ScheduledTask -TaskName $map[$n] -ErrorAction SilentlyContinue
        if ($task) {
            $state = $task.State
        } else {
            $state = "TIDAK TERPASANG"
        }
        Write-Host ("  [{0,-16}] {1,-10} — {2}" -f $state, $n, (Get-Desc $n))
    }
    # Ollama status
    $ollamaUp = $false
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:11434/api/tags" -UseBasicParsing -TimeoutSec 2
        if ($r.StatusCode -eq 200) { $ollamaUp = $true }
    } catch { }
    Write-Host ("  [{0,-16}] {1,-10} — {2}" -f $(if ($ollamaUp) { "NYALA" } else { "MATI" }), "ollama", "AI lokal (port 11434)")
}

function Start-Named {
    param([string]$n)
    if ($n -eq "ollama") {
        $exe = (Get-Command ollama -ErrorAction SilentlyContinue).Source
        if ($exe) { Start-Process -FilePath $exe -ArgumentList "serve" -WindowStyle Hidden; Write-Host "[OK] ollama serve dijalankan." }
        else { Write-Host "[FAIL] ollama.exe tidak ditemukan." }
        return
    }
    $map = Get-TaskMap
    $taskName = $map[$n]
    if (-not $taskName) { Write-Host "Nama tidak dikenal: $n"; return }
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if (-not $task) { Write-Host "[FAIL] Tugas $taskName belum terpasang (jalankan install.ps1)."; return }
    Start-ScheduledTask -TaskName $taskName
    Start-Sleep -Seconds 1
    Write-Host "[OK] $n ($(Get-Desc $n)) dimulai."
}

function Stop-Named {
    param([string]$n)
    $map = Get-TaskMap
    $taskName = $map[$n]
    if (-not $taskName) { Write-Host "Nama tidak dikenal: $n"; return }
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if (-not $task) { Write-Host "[FAIL] Tugas $taskName belum terpasang."; return }
    Stop-ScheduledTask -TaskName $taskName
    Write-Host "[OK] $n dimatikan."
}

function Show-Logs {
    param([string]$n)
    $liveLogs = Join-Path $CodebasePath "live\logs"
    $evoLogs  = Join-Path $CodebasePath "evolution-api\logs"
    switch ($n) {
        "live"      { Get-ChildItem $liveLogs -Filter "*.log" -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "--- $($_.Name) ---"; Get-Content $_.FullName -Tail 60 } }
        "evolution" { Get-ChildItem $evoLogs -Filter "*.log" -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "--- $($_.Name) ---"; Get-Content $_.FullName -Tail 60 } }
        "backup"    { $backupDir = Join-Path $CodebasePath "live\backups"; Get-ChildItem $backupDir -Filter "bengkel_live-*.dump" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 10 | ForEach-Object { $mb = [math]::Round($_.Length/1MB, 2); Write-Host ("  {0}  {1} MB" -f $_.Name, $mb) } }
        "ollama"    { Write-Host "Log Ollama ada di: $env:LOCALAPPDATA\Ollama\server.log (bila ada)" }
        default     { Write-Host "Pilih: live | evolution | backup | ollama" }
    }
}

$targets = if ($Name -eq "all") { @("live","evolution","backup") } else { @($Name) }

switch ($Command) {
    "help"    {
        Write-Host "Pemakaian: powershell -File services.ps1 {list|status|start|stop|restart|logs} [live|evolution|backup|ollama|all]"
    }
    "list"    { Show-List }
    "status"  { foreach ($t in $targets) { Show-Status $t; Write-Host "" } }
    "start"   { foreach ($t in $targets) { Start-Named $t } }
    "stop"    { foreach ($t in $targets) { Stop-Named $t } }
    "restart" {
        foreach ($t in $targets) { Stop-Named $t }
        Start-Sleep -Seconds 2
        foreach ($t in $targets) { Start-Named $t }
    }
    "logs"    {
        if ($Name -eq "all") { Write-Host "Contoh: services.ps1 logs live" } else { Show-Logs $Name }
    }
}