#!/bin/bash
# ============================================================
# Restore database SIM Bengkel Las dari file backup (.dump)
#
# PERINGATAN: seluruh tabel di database tujuan akan diganti dengan isi backup.
# Hentikan aplikasi (server) terlebih dahulu agar tidak ada koneksi aktif.
#
# Pemakaian:
#   bash deploy/restore.sh backups/bengkel_live-20261222-010000.dump
#   bash deploy/restore.sh --yes backups/bengkel_live-20261222-010000.dump
#
# Uji coba ke database lain (tidak menyentuh produksi):
#   DATABASE_URL=postgresql://bengkel_app:pass@127.0.0.1:5432/bengkel_live_uji \
#     bash deploy/restore.sh --yes backups/bengkel_live-20261222-010000.dump
# ============================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

read_env() {
  local val
  val="$(grep -E "^${1}=" .env 2>/dev/null | tail -1 | sed "s/^${1}=//" | sed "s/^[\"']//; s/[\"']$//" || true)"
  if [ -n "$val" ]; then printf '%s' "$val"; else printf '%s' "${2:-}"; fi
}

ASSUME_YES=0
if [ "${1:-}" = "--yes" ] || [ "${1:-}" = "-y" ]; then
  ASSUME_YES=1
  shift
fi
FILE="${1:-}"
if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then
  echo "Pemakaian: bash deploy/restore.sh [--yes] <file-backup.dump>" >&2
  exit 1
fi

DBURL="${DATABASE_URL:-$(read_env DATABASE_URL)}"
if [ -z "$DBURL" ]; then
  echo "Gagal: DATABASE_URL tidak ditemukan di .env maupun environment." >&2
  exit 1
fi

command -v pg_restore >/dev/null 2>&1 || { echo "Gagal: pg_restore tidak ditemukan di PATH." >&2; exit 1; }
pg_restore --list "$FILE" >/dev/null

SAFE_URL="$(printf '%s' "$DBURL" | sed -E 's#(://[^:]+):[^@]+@#\1:***@#')"
echo "Database tujuan : $SAFE_URL"
echo "File backup     : $FILE"
if [ "$ASSUME_YES" -ne 1 ]; then
  echo ""
  echo "PERINGATAN: SEMUA DATA saat ini di database tujuan akan diganti."
  printf "Ketik 'RESTORE' untuk melanjutkan: "
  read -r answer
  [ "$answer" = "RESTORE" ] || { echo "Dibatalkan."; exit 1; }
fi

echo "Memulihkan database (pg_restore --clean --if-exists) ..."
# --single-transaction tidak dipakai agar objek yang tidak ada (DROP ... IF EXISTS) tidak menggagalkan restore.
pg_restore --clean --if-exists --no-owner --no-acl --exit-on-error --dbname="$DBURL" "$FILE"

echo "Restore selesai. Verifikasi jumlah tabel & akun:"
psql "$DBURL" -Atc "SELECT 'jumlah tabel: ' || count(*) FROM information_schema.tables WHERE table_schema = 'public';"
psql "$DBURL" -Atc "SELECT 'akun aktif: ' || count(*) FROM users WHERE is_active = true;"
echo "Jalankan ulang aplikasi, lalu login dan periksa dashboard/laporan."
