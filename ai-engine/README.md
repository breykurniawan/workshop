# AI Engine — Workshop Sakira

Service lokal terpisah. Gateway Tahap 1 tersedia untuk uji lokal. Jalur ERP produksi tetap terpisah.
Baca ../AI_ENGINE_MASTERPLAN.md, ../docs/ai/AUDIT.md dan ../docs/ai/CODEX_NEXT.md.

## Urutan
1. Audit existing system (termasuk AI model aktif historis pada port 8081).
2. Reuse runtime yang sudah tersedia; jangan mengganti gateway tanpa benchmark.
3. Sambungkan read-only ERP tools dan RAG setelah otorisasi.
4. Feedback review, dataset approved, fine-tuning model kecil dan evaluasi.
5. AI Center mengikuti UI/UX ERP existing; deployment hanya setelah approval.

## Folder
- api: gateway internal FastAPI (belum dibuat).
- config: konfigurasi draft; bukan konfigurasi aktif.
- rag, knowledge: ingestion dan retrieval dokumen ber-ACL.
- tools: adapter API ERP typed, read-only default.
- pipelines, datasets: sanitization, review, versioning dan grouped split.
- training, checkpoints: LoRA/QLoRA dan export GGUF.
- feedback, guardrails: validasi, review, approval dan policy.
- migrations: catatan desain schema; migrasi aktual mengikuti framework ERP.
- model_registry: metadata versi dan promosi/rollback.
- workers: job queue dan scheduler; training dan inference tidak bersamaan pada GPU kecil.
- tests: test unit, integration, security dan eval.
- scripts: alat preflight yang tidak mengubah data.
- logs: log lokal yang tidak memuat rahasia/PII.

Dataset, model, log, dan rahasia tidak boleh masuk Git; aturan ignore tersedia
pada .gitignore folder ini. Atur permission dan lokasi SSD setelah audit.
Jangan gunakan data pelanggan sebenarnya sebelum kebijakan penggunaan disetujui.

## Gateway lokal Tahap 1

Dari folder ai-engine gunakan Python 3.13 dan uv. Perintah berikut membuat token acak untuk sesi shell tanpa mencetaknya. Gunakan satu worker. Jangan membuka port ke LAN.

```sh
uv sync --locked --python 3.13
.venv/bin/python -m pytest -q
.venv/bin/python scripts/benchmark.py --wa
.venv/bin/python scripts/benchmark.py --wa --glossary
export AI_INTERNAL_TOKEN="$(.venv/bin/python -c 'import secrets;print(secrets.token_hex(32))')"
export AI_ENABLED=true
.venv/bin/python -m uvicorn api.main:app --host 127.0.0.1 --port 8090 --workers 1 --no-access-log
```

Benchmark memulai gateway sementara dengan token acak sendiri. Model lokal port 8081 harus sudah siap. Untuk sampling RSS pada macOS, set LLAMA_PID ke PID listener model. Mode --wa membutuhkan Node dan dependensi live. Tidak mengirim WA. Ctrl+C menghentikan server manual. Hapus variabel sesi dengan `unset AI_INTERNAL_TOKEN AI_ENABLED`. ERP tetap memakai klien lama.

Lihat [kontrak internal](api/README.md). Pengaturan dibaca dari environment proses sesuai .env.example. YAML adalah rancangan untuk tahap berikutnya. Tidak ada pemuatan .env otomatis.

## AI Playground ERP

Buka /ai/playground sebagai Owner melalui Master & AI. Gunakan contoh fiktif saja. Panel model menampilkan satu alias dari readiness. Klik Cek ulang setelah gateway dipulihkan. Setiap kiriman independen. Teks, hasil dan nilai hanya ada di halaman. Ekstraksi menerima teks, tanpa unggahan dokumen.

Saat menjalankan ulang, ERP dan gateway memerlukan AI_INTERNAL_TOKEN yang sama di environment server. Jangan menaruhnya di browser atau perintah sebagai nilai literal. Setelah mengekspor token seperti di atas, jalankan Uvicorn di latar belakang shell yang sama dengan menambahkan &. Jika port 3100 kosong, dari live gunakan perintah berikut untuk menjalankan web saja tanpa scheduler.

```sh
APP_URL=http://127.0.0.1:3100 COOKIE_SECURE=false node -r dotenv/config -r tsx/cjs -e 'require("./src/server/app.ts").createAppServer().listen(3100,"127.0.0.1")'
```

Tes browser terpisah dari live dengan token gateway di environment dan Playwright tersedia memakai `node -r tsx/cjs ../tests/playground.cjs`. Tes menggunakan port acak, sesi sintetis, mock pg, dan model nyata. Untuk menonaktifkan Playground lokal hentikan gateway sesi dengan `launchctl remove local.sakira.workshop.gateway8090` jika dijalankan melalui launchctl. ERP tetap bisa digunakan. Model lama juga dipakai ERP, jangan hentikan model untuk mematikan Playground.
