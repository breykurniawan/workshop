#!/bin/bash
# ============================================================
# Pasang SIM Bengkel Las sebagai layanan systemd di Linux (server kantor).
# - Aplikasi berjalan otomatis saat boot & restart bila crash
# - Backup database otomatis setiap hari pukul 01:00 ke backups/
#
# Pemakaian (dari folder live/):
#   sudo bash deploy/install-linux.sh
#   sudo bash deploy/install-linux.sh --uninstall
# ============================================================
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Gagal: jalankan dengan sudo." >&2
  exit 1
fi

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_USER="${APP_USER:-${SUDO_USER:-$(stat -c '%U' "$APP_DIR")}}"
APP_GROUP="$(id -gn "$APP_USER")"
UNIT_DIR="/etc/systemd/system"

if [ "${1:-}" = "--uninstall" ]; then
  systemctl disable --now bengkel-las.service bengkel-las-backup.timer 2>/dev/null || true
  rm -f "$UNIT_DIR/bengkel-las.service" "$UNIT_DIR/bengkel-las-backup.service" "$UNIT_DIR/bengkel-las-backup.timer"
  systemctl daemon-reload
  echo "Layanan systemd dilepas."
  exit 0
fi

NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "Gagal: node tidak ditemukan di PATH. Jalankan dengan NODE_BIN=/path/ke/node." >&2
  exit 1
fi
if [ ! -x "$APP_DIR/node_modules/.bin/tsx" ]; then
  echo "Gagal: dependensi belum terpasang. Jalankan 'npm install' di $APP_DIR terlebih dahulu." >&2
  exit 1
fi
if [ ! -f "$APP_DIR/.env" ]; then
  echo "Gagal: file .env belum ada. Salin dari .env.example dan isi konfigurasi terlebih dahulu." >&2
  exit 1
fi

mkdir -p "$APP_DIR/logs" "$APP_DIR/backups"
chown "$APP_USER:$APP_GROUP" "$APP_DIR/logs" "$APP_DIR/backups"
chmod 700 "$APP_DIR/backups"

render() { # template tujuan
  sed -e "s|__APP_DIR__|$APP_DIR|g" \
      -e "s|__APP_USER__|$APP_USER|g" \
      -e "s|__APP_GROUP__|$APP_GROUP|g" \
      -e "s|__NODE_BIN__|$NODE_BIN|g" "$1" > "$2"
  chmod 644 "$2"
}

render "$APP_DIR/deploy/systemd/bengkel-las.service.template" "$UNIT_DIR/bengkel-las.service"
render "$APP_DIR/deploy/systemd/bengkel-las-backup.service.template" "$UNIT_DIR/bengkel-las-backup.service"
render "$APP_DIR/deploy/systemd/bengkel-las-backup.timer" "$UNIT_DIR/bengkel-las-backup.timer"

systemctl daemon-reload
systemctl enable --now bengkel-las.service
systemctl enable --now bengkel-las-backup.timer

echo "Layanan terpasang dan berjalan (user: $APP_USER):"
echo "  · Aplikasi : systemctl status bengkel-las"
echo "  · Backup   : systemctl list-timers bengkel-las-backup.timer"
echo "  · Log      : journalctl -u bengkel-las -f   atau   tail -f $APP_DIR/logs/server.log"
