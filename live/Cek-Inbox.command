#!/bin/zsh
set -eu
CDPATH= cd -P -- "$(dirname -- "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! lsof -nP -tiTCP:8080 -sTCP:LISTEN >/dev/null; then
  if ! lsof -nP -tiTCP:3100 -sTCP:LISTEN >/dev/null; then
    echo "Gateway dan ERP berhenti. Menjalankan keduanya dan memeriksa riwayat 24 jam. Biarkan Terminal terbuka."
    exec /bin/zsh ./Start-Sakira.command
  fi
  echo "Gateway berhenti, ERP masih aktif. Jalankan zsh Start-Sakira.command untuk memulai ulang."
  exit 1
fi
node -r dotenv/config -r tsx/cjs -e '
const g=require("./src/lib/wa-gateway");
if(g.gatewayUrl()!=="http://127.0.0.1:8080" || g.waProvider()!=="evolution" || !g.waConfigured()) throw Error("Periksa konfigurasi Evolution lokal");
const {closePool}=require("./src/lib/db");
console.log("Memeriksa riwayat Evolution 24 jam terakhir tanpa mengirim balasan...");
require("./src/services/wa-recovery").recoverReplies(Date.now(),24)
.then(n=>console.log("Percakapan diperbarui:",n,"— muat ulang inbox ERP."))
.catch(e=>{ console.error("Pemeriksaan gagal:",e.cause?.code||e.code||e.message); process.exitCode=1 })
.finally(()=>closePool());
'
