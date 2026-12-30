#!/bin/bash
# ============================================================
# Kelola layanan launchd SIM Bengkel Las (macOS).
# Pemakaian (dari folder live/):
#   bash deploy/services.sh list
#   bash deploy/services.sh status [nama]
#   bash deploy/services.sh start   [nama|all]
#   bash deploy/services.sh stop    [nama|all]
#   bash deploy/services.sh restart [nama|all]
#   bash deploy/services.sh logs    [nama]
#
# Nama: sim, evolution, llama, backup
# ============================================================
set -uo pipefail

AGENTS_DIR="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"
SIM_APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ALL_NAMES="sim evolution llama backup"

get_label() {
  case "$1" in
    sim)       echo "com.workshopsakira.sim";;
    evolution) echo "com.workshopsakira.evolution";;
    llama)     echo "com.workshopsakira.llama";;
    backup)    echo "com.workshopsakira.sim-backup";;
  esac
}

get_desc() {
  case "$1" in
    sim)       echo "Aplikasi SIM (port 3000)";;
    evolution) echo "Evolution API WhatsApp (port 8080)";;
    llama)     echo "AI lokal llama-server (port 8081)";;
    backup)    echo "Backup database harian pukul 01:00";;
  esac
}

is_loaded() {
  launchctl print "gui/$UID_NUM/$(get_label "$1")" >/dev/null 2>&1
}

is_running() {
  launchctl print "gui/$UID_NUM/$(get_label "$1")" 2>/dev/null | grep -q 'state = running'
}

get_pid() {
  launchctl print "gui/$UID_NUM/$(get_label "$1")" 2>/dev/null | awk -F'[ =]+' '/pid =/{print $NF}' | tail -1
}

cmd_start() {
  local name="$1" label
  label="$(get_label "$name")"
  if [ "$name" = "backup" ]; then
    launchctl bootstrap "gui/$UID_NUM" "$AGENTS_DIR/$label.plist" 2>/dev/null \
      || launchctl kickstart "gui/$UID_NUM/$label" 2>/dev/null || true
  else
    launchctl bootstrap "gui/$UID_NUM" "$AGENTS_DIR/$label.plist" 2>/dev/null || true
    launchctl kickstart -k "gui/$UID_NUM/$label" 2>/dev/null || true
  fi
  if is_running "$name"; then
    echo "● $name ($(get_desc "$name")) NYALA (PID $(get_pid "$name"))."
  elif is_loaded "$name"; then
    echo "● $name ($(get_desc "$name")) terpasang."
  else
    echo "✗ $name gagal dinyalakan (plist belum terpasang?)."
  fi
}

cmd_stop() {
  local name="$1" label
  label="$(get_label "$name")"
  launchctl bootout "gui/$UID_NUM/$label" >/dev/null 2>&1 || true
  echo "● $name ($(get_desc "$name")) dimatikan."
}

cmd_status() {
  local name="$1" label; label="$(get_label "$name")"
  echo "=== $name ($(get_desc "$name")) ==="
  if ! is_loaded "$name"; then
    echo "  status : belum terpasang"
    return
  fi
  if is_running "$name"; then
    echo "  status : aktif (PID $(get_pid "$name"))"
  elif [ "$name" = "backup" ]; then
    echo "  status : terpasang & terjadwal (menunggu jam 01:00)"
  else
    echo "  status : mati / tidak aktif"
  fi
  launchctl print "gui/$UID_NUM/$label" 2>/dev/null | grep -E 'path =|stdout path|stderr path|state =' | head -5
}

cmd_list() {
  echo "Layanan SIM Bengkel Las (launchd, user $UID_NUM):"
  echo ""
  for name in $ALL_NAMES; do
    local st="TIDAK TERPASANG"
    if [ "$name" = "backup" ]; then
      if is_loaded "$name"; then st="TERJADWAL"; fi
    elif is_running "$name"; then
      st="NYALA"
    elif is_loaded "$name"; then
      st="MATI"
    fi
    printf '  [%-14s] %-10s — %s (%s)\n' "$st" "$name" "$(get_desc "$name")" "$(get_label "$name")"
  done
  echo ""
  echo "Catatan: PostgreSQL (database) diatur via 'brew services postgresql@17', bukan launchd ini."
}

cmd_logs() {
  local name="$1"
  case "$name" in
    sim)       tail -n 80 "$SIM_APP_DIR/logs/launchd.out.log" 2>/dev/null || true ;;
    backup)    tail -n 80 "$SIM_APP_DIR/logs/backup.log" 2>/dev/null || true ;;
    llama)     tail -n 80 "$SIM_APP_DIR/logs/llama.out.log" "$SIM_APP_DIR/logs/llama.err.log" 2>/dev/null || true ;;
    evolution) tail -n 80 "$SIM_APP_DIR/../evolution-api/logs/launchd.out.log" 2>/dev/null || true ;;
    *)         echo "Nama tidak dikenal: $name (pilih: sim evolution llama backup)" ;;
  esac
}

case "${1:-}" in
  list)
    cmd_list
    ;;
  status)
    if [ -z "${2:-}" ]; then
      for name in $ALL_NAMES; do cmd_status "$name"; echo; done
    else
      cmd_status "${2}"
    fi
    ;;
  start)
    if [ -z "${2:-}" ] || [ "${2}" = "all" ]; then
      for name in $ALL_NAMES; do cmd_start "$name"; done
    else
      cmd_start "${2}"
    fi
    ;;
  stop)
    if [ -z "${2:-}" ] || [ "${2}" = "all" ]; then
      for name in $ALL_NAMES; do cmd_stop "$name"; done
    else
      cmd_stop "${2}"
    fi
    ;;
  restart)
    if [ -z "${2:-}" ] || [ "${2}" = "all" ]; then
      for name in $ALL_NAMES; do cmd_stop "$name"; done
      sleep 1
      for name in $ALL_NAMES; do cmd_start "$name"; done
    else
      cmd_stop "${2}"; sleep 2; cmd_start "${2}"
    fi
    ;;
  logs)
    if [ -z "${2:-}" ]; then
      echo "Contoh: bash deploy/services.sh logs sim"
      exit 0
    fi
    cmd_logs "${2}"
    ;;
  *)
    echo "Pemakaian: $0 {list|status|start|stop|restart|logs} [nama|all]"
    echo "Nama: sim evolution llama backup"
    exit 1
    ;;
esac
