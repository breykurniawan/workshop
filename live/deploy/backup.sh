#!/bin/bash
# ============================================================
# Backup database PostgreSQL SIM Bengkel Las (CV. Satria Kirana)
# - Format custom (pg_dump -Fc), siap dipulihkan dengan restore.sh
# - Menyimpan N hari terakhir (default 30) di folder backups/
#
# Pemakaian:
#   bash deploy/backup.sh
#   BACKUP_RETENTION_DAYS=60 bash deploy/backup.sh
#
# Untuk backup otomatis harian di server kantor, lihat DEPLOY.md.
# ============================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

read_env() { # key default
  local val
  val="$(grep -E "^${1}=" .env 2>/dev/null | tail -1 | sed "s/^${1}=//" | sed "s/^[\"']//; s/[\"']$//" || true)"
  if [ -n "$val" ]; then printf '%s' "$val"; else printf '%s' "${2:-}"; fi
}

# DATABASE_URL dari environment (bisa di-override untuk uji restore) atau dari .env
DBURL="${DATABASE_URL:-$(read_env DATABASE_URL)}"
if [ -z "$DBURL" ]; then
  echo "Gagal: DATABASE_URL tidak ditemukan di .env maupun environment." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-$(read_env BACKUP_DIR "$APP_DIR/backups")}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-$(read_env BACKUP_RETENTION_DAYS 30)}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/bengkel_live-$STAMP.dump"

command -v pg_dump >/dev/null 2>&1 || { echo "Gagal: pg_dump tidak ditemukan di PATH." >&2; exit 1; }
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

echo "[$(date '+%Y-%m-%d %H:%M:%S')] Backup database ke $OUT ..."
pg_dump --format=custom --no-owner --no-acl --compress=6 --file="$OUT" "$DBURL"
chmod 600 "$OUT"

# Verifikasi arsip dapat dibaca (toc listing)
pg_restore --list "$OUT" >/dev/null

SIZE="$(du -h "$OUT" | awk '{print $1}')"
echo "[$(date '+%Y-%m-%d %H:%M:%S')] Backup selesai ($SIZE)."

# Hapus backup lebih tua dari RETENTION_DAYS hari
if [ "$RETENTION_DAYS" -gt 0 ] 2>/dev/null; then
  find "$BACKUP_DIR" -maxdepth 1 -type f -name 'bengkel_live-*.dump' -mtime +"$((RETENTION_DAYS - 1))" -print -delete | while read -r old; do
    echo "  · hapus backup lama: $(basename "$old")"
  done
fi

echo "  · total backup tersimpan: $(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'bengkel_live-*.dump' | wc -l | tr -d ' ')"
