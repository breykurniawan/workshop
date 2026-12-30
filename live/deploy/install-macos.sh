#!/bin/bash
# ============================================================
# Pasang SIM Bengkel Las sebagai layanan launchd di macOS (server kantor).
# - Aplikasi berjalan otomatis saat login & hidup lagi bila crash
# - Evolution API WhatsApp berjalan otomatis & hidup lagi bila crash
# - AI lokal (llama-server) berjalan otomatis & hidup lagi bila crash
# - Backup database otomatis setiap hari pukul 01:00 ke backups/
#
# Pemakaian (dari folder live/):
#   bash deploy/install-macos.sh
#   bash deploy/install-macos.sh --uninstall
#
# Variabel opsional untuk AI lokal:
#   LLAMA_BIN=/opt/homebrew/bin/llama-server
#   LLAMA_MODEL_PATH=/path/ke/model.gguf
#   LLAMA_MMPROJ_PATH=/path/ke/mmproj.gguf
#   LLAMA_PORT=8081
#   LLAMA_CTX_SIZE=8192
# ============================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LABEL_APP="com.workshopsakira.sim"
LABEL_BACKUP="com.workshopsakira.sim-backup"
LABEL_EVOLUTION="com.workshopsakira.evolution"
LABEL_LLAMA="com.workshopsakira.llama"
EVOLUTION_DIR="$(cd "$APP_DIR/../evolution-api" 2>/dev/null && pwd || true)"
AGENTS_DIR="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"

if [ "${1:-}" = "--uninstall" ]; then
  launchctl bootout "gui/$UID_NUM/$LABEL_APP" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$LABEL_BACKUP" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$LABEL_EVOLUTION" 2>/dev/null || true
  launchctl bootout "gui/$UID_NUM/$LABEL_LLAMA" 2>/dev/null || true
  rm -f "$AGENTS_DIR/$LABEL_APP.plist" "$AGENTS_DIR/$LABEL_BACKUP.plist" \
        "$AGENTS_DIR/$LABEL_EVOLUTION.plist" "$AGENTS_DIR/$LABEL_LLAMA.plist"
  echo "Layanan launchd dilepas. Aplikasi tidak lagi berjalan otomatis."
  exit 0
fi

NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "Gagal: node tidak ditemukan di PATH." >&2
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
if [ -z "$EVOLUTION_DIR" ] || [ ! -x "$EVOLUTION_DIR/node_modules/.bin/tsx" ] || [ ! -f "$EVOLUTION_DIR/.env" ]; then
  echo "Gagal: Evolution API belum siap di $APP_DIR/../evolution-api." >&2
  echo "Jalankan instalasi Evolution API terlebih dahulu." >&2
  exit 1
fi

# --- AI lokal (llama-server) ---
LLAMA_BIN="${LLAMA_BIN:-$(command -v llama-server || true)}"
if [ -z "$LLAMA_BIN" ] || [ ! -x "$LLAMA_BIN" ]; then
  echo "Gagal: llama-server tidak ditemukan. Pasang dengan: brew install llama.cpp" >&2
  echo "Atau set LLAMA_BIN=/path/ke/llama-server." >&2
  exit 1
fi
LLAMA_MODEL_PATH="${LLAMA_MODEL_PATH:-$(ls -1 "$HOME"/.cache/huggingface/hub/models--unsloth--Qwen3.5-4B-GGUF/snapshots/*/Qwen3.5-4B-UD-Q4_K_XL.gguf 2>/dev/null | head -1 || true)}"
if [ -z "${LLAMA_MODEL_PATH:-}" ] || [ ! -f "$LLAMA_MODEL_PATH" ]; then
  echo "Gagal: file model GGUF tidak ditemukan." >&2
  echo "Set LLAMA_MODEL_PATH=/path/ke/Qwen3.5-4B-UD-Q4_K_XL.gguf (atau model GGUF lain)." >&2
  exit 1
fi
LLAMA_MMPROJ_PATH="${LLAMA_MMPROJ_PATH:-$(dirname "$LLAMA_MODEL_PATH")/mmproj-BF16.gguf}"
if [ ! -f "$LLAMA_MMPROJ_PATH" ]; then
  echo "Peringatan: mmproj tidak ditemukan di $LLAMA_MMPROJ_PATH — AI akan tetap jalan tanpa input multimodal." >&2
  LLAMA_MMPROJ_PATH=""
fi
LLAMA_PORT="${LLAMA_PORT:-8081}"
LLAMA_CTX_SIZE="${LLAMA_CTX_SIZE:-8192}"

mkdir -p "$APP_DIR/logs" "$APP_DIR/backups" "$AGENTS_DIR"
chmod 700 "$APP_DIR/backups"

bootstrap() { # template tujuan
  local tpl="$1" dest="$2"
  sed -e "s|__APP_DIR__|$APP_DIR|g" -e "s|__NODE_BIN__|$NODE_BIN|g" "$tpl" > "$dest"
  chmod 644 "$dest"
  plutil -lint "$dest" >/dev/null
}

bootstrap "$APP_DIR/deploy/launchd/$LABEL_APP.plist.template" "$AGENTS_DIR/$LABEL_APP.plist"
bootstrap "$APP_DIR/deploy/launchd/$LABEL_BACKUP.plist.template" "$AGENTS_DIR/$LABEL_BACKUP.plist"
sed -e "s|__EVOLUTION_DIR__|$EVOLUTION_DIR|g" -e "s|__NODE_BIN__|$NODE_BIN|g" \
  "$APP_DIR/deploy/launchd/$LABEL_EVOLUTION.plist.template" > "$AGENTS_DIR/$LABEL_EVOLUTION.plist"
chmod 644 "$AGENTS_DIR/$LABEL_EVOLUTION.plist"
plutil -lint "$AGENTS_DIR/$LABEL_EVOLUTION.plist" >/dev/null

# Template llama: mmproj opsional
if [ -n "$LLAMA_MMPROJ_PATH" ]; then
  sed -e "s|__LLAMA_BIN__|$LLAMA_BIN|g" \
      -e "s|__LLAMA_MODEL_PATH__|$LLAMA_MODEL_PATH|g" \
      -e "s|__LLAMA_MMPROJ_PATH__|$LLAMA_MMPROJ_PATH|g" \
      -e "s|__LLAMA_PORT__|$LLAMA_PORT|g" \
      -e "s|__LLAMA_CTX_SIZE__|$LLAMA_CTX_SIZE|g" \
      -e "s|__APP_DIR__|$APP_DIR|g" \
      -e "s|__HOME_DIR__|$HOME|g" \
      "$APP_DIR/deploy/launchd/$LABEL_LLAMA.plist.template" > "$AGENTS_DIR/$LABEL_LLAMA.plist"
else
  python3 - "$APP_DIR/deploy/launchd/$LABEL_LLAMA.plist.template" "$AGENTS_DIR/$LABEL_LLAMA.plist" \
    "$LLAMA_BIN" "$LLAMA_MODEL_PATH" "$LLAMA_PORT" "$LLAMA_CTX_SIZE" "$APP_DIR" "$HOME" <<'PY'
import sys, re
tpl, dest, llama_bin, model, port, ctx, app_dir, home = sys.argv[1:9]
s = open(tpl).read()
# Buang pasangan argumen --mmproj dan path-nya
s = re.sub(r'<string>--mmproj</string>\s*<string>[^<]*</string>\s*', '', s)
for k, v in {
    '__LLAMA_BIN__': llama_bin, '__LLAMA_MODEL_PATH__': model,
    '__LLAMA_PORT__': port, '__LLAMA_CTX_SIZE__': ctx,
    '__APP_DIR__': app_dir, '__HOME_DIR__': home,
}.items():
    s = s.replace(k, v)
open(dest, 'w').write(s)
PY
fi
chmod 644 "$AGENTS_DIR/$LABEL_LLAMA.plist"
plutil -lint "$AGENTS_DIR/$LABEL_LLAMA.plist" >/dev/null

# Muat ulang bila sudah pernah terpasang
launchctl bootout "gui/$UID_NUM/$LABEL_APP" 2>/dev/null || true
launchctl bootout "gui/$UID_NUM/$LABEL_BACKUP" 2>/dev/null || true
launchctl bootout "gui/$UID_NUM/$LABEL_EVOLUTION" 2>/dev/null || true
launchctl bootout "gui/$UID_NUM/$LABEL_LLAMA" 2>/dev/null || true
# Hentikan llama-server manual yang mungkin masih memakai port yang sama
if lsof -nP -iTCP:"$LLAMA_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Menghentikan llama-server manual di port $LLAMA_PORT (akan diganti layanan launchd)..."
  for pid in $(lsof -tiTCP:"$LLAMA_PORT" -sTCP:LISTEN 2>/dev/null || true); do
    kill "$pid" 2>/dev/null || true
  done
  sleep 1
fi
sleep 1
launchctl bootstrap "gui/$UID_NUM" "$AGENTS_DIR/$LABEL_APP.plist"
launchctl bootstrap "gui/$UID_NUM" "$AGENTS_DIR/$LABEL_BACKUP.plist"
launchctl bootstrap "gui/$UID_NUM" "$AGENTS_DIR/$LABEL_EVOLUTION.plist"
launchctl bootstrap "gui/$UID_NUM" "$AGENTS_DIR/$LABEL_LLAMA.plist"
launchctl enable "gui/$UID_NUM/$LABEL_APP"
launchctl enable "gui/$UID_NUM/$LABEL_BACKUP"
launchctl enable "gui/$UID_NUM/$LABEL_EVOLUTION"
launchctl enable "gui/$UID_NUM/$LABEL_LLAMA"

echo "Layanan terpasang:"
echo "  · Aplikasi : $LABEL_APP  (port 3000, mulai otomatis, restart bila crash)"
echo "  · WhatsApp : $LABEL_EVOLUTION (Evolution API port 8080, restart bila crash)"
echo "  · AI lokal : $LABEL_LLAMA (llama-server port $LLAMA_PORT)"
echo "  · Backup   : $LABEL_BACKUP (setiap hari 01:00 → $APP_DIR/backups)"
echo ""
echo "Kelola layanan: bash $APP_DIR/deploy/services.sh list"
echo "Cek status    : launchctl print gui/$UID_NUM/$LABEL_APP | head -30"
echo "Log server    : tail -f $APP_DIR/logs/launchd.out.log"
echo "Log backup    : tail -f $APP_DIR/logs/backup.log"
echo "Log AI        : tail -f $APP_DIR/logs/llama.out.log"
echo ""
echo "Catatan: bila muncul peringatan izin 'Background Items', aktifkan di"
echo "System Settings → General → Login Items → Allow in the Background."
