#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
umask 077
unset DATABASE_URL PGHOST PGPORT PGSERVICE PGDATABASE PGPASSWORD PGOPTIONS
export NODE_ENV=test

test_postgres() (
  set -eu
  for bin in initdb pg_ctl pg_dump pg_restore createdb node; do
    command -v "$bin" >/dev/null || { echo "Tidak ditemukan: $bin" >&2; exit 1; }
  done
  dir=$(mktemp -d /tmp/sakira-dev.XXXXXXXX)
  cleanup() {
    if [ -f "$dir/pg/postmaster.pid" ]; then
      pg_ctl -D "$dir/pg" -m fast -w stop || { echo "Periksa cluster sementara $dir" >&2; exit 1; }
    fi
    rm -rf -- "$dir"
  }
  trap cleanup EXIT
  trap 'exit 130' INT TERM
  initdb -D "$dir/pg" -U postgres --auth-local=trust --auth-host=reject --encoding=UTF8 --locale=C
  pg_ctl -D "$dir/pg" -l "$dir/pg.log" -o "-k $dir -p 54587 -c listen_addresses=''" -w start || {
    tail -20 "$dir/pg.log" >&2
    exit 1
  }
  export CRM_TEST_SOCKET="$dir"
  if [ "${1:-all}" = postgres ]; then
    node --import tsx scripts/test-crm.ts
    echo 'PostgreSQL + HTTP CRM lulus'
    node --import tsx scripts/test-crm.ts --legacy
  else
    node --import tsx scripts/test-crm.ts --live-browser
    echo 'PostgreSQL + HTTP CRM lulus'
    node --import tsx scripts/test-crm.ts --legacy --live-browser
  fi
)

status=0
case "${1:-all}" in
  all|postgres|live|browser) ;;
  *) echo 'Pilihan: all, postgres, live, browser' >&2; exit 2 ;;
esac
if [ "${1:-all}" != browser ]; then
  set +e
  (cd live && test_postgres "${1:-all}")
  result=$?
  set -e
  if [ "$result" -ne 0 ]; then echo 'Uji CRM gagal, periksa langkah terakhir di atas' >&2; status=1; fi
fi
if [ "${1:-all}" = browser ] || [ "${1:-all}" = all ]; then
  if node tests/prototype.cjs; then echo 'Browser prototipe lulus'
  else echo 'Browser prototipe gagal' >&2; status=1; fi
fi
exit "$status"
