#!/bin/zsh
set -eu
CDPATH= cd -P -- "$(dirname -- "$0")"
if [[ ! -f src/lib/wa-gateway.ts && -f workshop/live/src/lib/wa-gateway.ts ]]; then
  cd workshop/live
fi
if [[ ! -f src/lib/wa-gateway.ts || ! -f node_modules/dotenv/config.js ]]; then
  echo "Jalankan peluncur dari folder workshop/live yang memiliki node_modules." >&2
  exit 1
fi
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
umask 077
mkdir -p logs
node -r dotenv/config -r tsx/cjs -e 'const g=require("./src/lib/wa-gateway");if(!g.waConfigured()||g.gatewayUrl()!=="http://127.0.0.1:8080")process.exit(1)'
if [[ ${1:-} == --check ]]; then
  echo "Konfigurasi ERP dan modul Node OK di $PWD"
  exit 0
fi
# Tunggu PostgreSQL sebelum Prisma membuka sesi Evolution.
node -r dotenv/config scripts/wait-local-db.cjs
if node -r dotenv/config -e 'process.exit(process.env.WA_CUSTOMER_AUTO==="true" && process.env.OLLAMA_URL==="http://127.0.0.1:8081" && process.env.OLLAMA_MODEL==="qwen3.5-4b" ? 0 : 1)' &&
   ! lsof -tiTCP:8081 -sTCP:LISTEN >/dev/null; then
  models=("$HOME"/.cache/huggingface/hub/models--unsloth--Qwen3.5-4B-GGUF/snapshots/*/Qwen3.5-4B-UD-Q4_K_XL.gguf(N))
  if (( ${#models} )) && command -v llama-server >/dev/null; then
    llama-server -m "$models[1]" --host 127.0.0.1 --port 8081 --alias qwen3.5-4b -c 8192 --reasoning off --log-disable &
    model_pid=$!
    TRAPEXIT() { kill "$model_pid" 2>/dev/null || true; }
  fi
fi
if ! lsof -tiTCP:8080 -sTCP:LISTEN >/dev/null; then
  echo "Menjalankan Evolution API..."
  (cd ../../evolution-api && export LOG_LEVEL=ERROR,WARN,INFO,LOG,DARK && exec node --import tsx src/main.ts) >>logs/evolution-local.log 2>&1 &
  evolution=$!
  TRAPEXIT() {
    kill "$evolution" 2>/dev/null || true
    if [[ -n "${model_pid:-}" ]]; then kill "$model_pid" 2>/dev/null || true; fi
  }
fi
for i in {1..45}; do
  if curl -s --max-time 2 -o /dev/null http://127.0.0.1:8080/; then break; fi
  if [[ -n "${evolution:-}" ]] && ! kill -0 "$evolution" 2>/dev/null; then
    echo "Evolution berhenti saat startup. Periksa logs/evolution-local.log."
    exit 1
  fi
  sleep 1
done
node -r dotenv/config -r tsx/cjs -e 'require("./src/lib/wa-gateway").getWahaStatus().then(s=>{console.log("Evolution",s.state);if(!s.reachable||s.state==="error")process.exit(1)})'
# Siapkan hanya tabel baru, tanpa memutar ulang migrasi data lama.
node -r dotenv/config -e '
  const client = new (require("pg").Client)({connectionString:process.env.DATABASE_URL});
  client.connect().then(() => client.query(require("node:fs").readFileSync("schema/013_workshop_registers.sql","utf8")))
    .catch(err => { console.error("Persiapan tabel workshop gagal:", err.message); process.exitCode=1; })
    .finally(() => client.end());
'
pid=$(lsof -tiTCP:3100 -sTCP:LISTEN || true)
if [[ -n "$pid" ]]; then
  [[ "$(lsof -a -p "$pid" -d cwd -Fn | grep '^n')" == "n$PWD" && "$(ps -p "$pid" -o comm:)" == *node ]] || { echo "Port 3100 dipakai proses lain"; exit 1; }
  kill -TERM "$pid"
  for i in {1..15}; do
    if ! lsof -tiTCP:3100 -sTCP:LISTEN >/dev/null; then break; fi
    sleep 1
  done
fi
echo "ERP http://127.0.0.1:3100/whatsapp/gateway — biarkan Terminal terbuka"
HOST=127.0.0.1 PORT=3100 APP_URL=http://127.0.0.1:3100 COOKIE_SECURE=false WA_SCHEDULER_ENABLED=false node --require tsx/cjs -e '
  const {server} = require("./src/server/index.ts");
  server.once("listening", () => {
    const child = require("node:child_process").spawn(process.execPath, ["scripts/sync-local-webhook.cjs"], {stdio:"inherit"});
    child.on("error", err => console.error("Sinkronisasi webhook gagal dimulai:", err.code));
  });
'
