# Implementation status

| Tahap | Status | Bukti |
|---|---|---|
| Struktur awal | PREPARED | Paket struktur dan konfigurasi draft tersedia |
| 0 Audit | PARTIAL · runtime lokal aktif | Source dan katalog tersedia. Build dan 196 tes lulus. ERP dan AI pulih, smoke test lulus. UAT dan restore belum diuji. |
| 1 Runtime dan gateway | PARTIAL · Playground lokal aktif | Browser dengan sesi sintetis lulus. UAT staging tersisa. |
| 2 RAG | NOT STARTED | Belum ada ingestion/ACL |
| 3 ERP tools | NOT STARTED | Belum ada adapter |
| 4 Feedback/dataset | NOT STARTED | Belum ada data approved |
| 5 Training/export/eval | NOT STARTED | Belum ada model terlatih |
| 6 AI Center/registry/security | NOT STARTED | Playground tersedia, AI Center lengkap belum dibangun |
| 7 UAT/deployment | NOT STARTED | Memerlukan persetujuan |

Tidak ada data produksi, model weights, atau kredensial yang disertakan.

## 26 Desember 2026 WIB · Tahap 0

- PASS · preflight.py --root ., inspeksi registri 207 rute dan 43 izin. PostgreSQL 17.11 READ ONLY, 79 nama tabel sesuai SQL. Schema ai dan vector belum tersedia.
- PASS · live, npm run build exit 0 dan npm test 196/196 dalam 35 berkas (1,73 detik). Playwright node tests/prototype.cjs pada salinan sementara exit 0. Hasil prototipe tidak mencakup UI live.
- Awal audit · GET 3100/healthz, 8081/health dan 8081/v1/models menghasilkan ECONNREFUSED. Untuk verifikasi dibutuhkan endpoint staging aktif tanpa scheduler keluar dan akses health/metadata model. MSI belum terverifikasi.
- Belum diuji · native CRM/legacy yang menyiapkan schema, restore staging, benchmark, otorisasi end-to-end dan integrasi eksternal. Tidak menjalankan migrasi, pengiriman, instalasi model atau deployment.
- Perubahan terbatas pada [AUDIT.md](AUDIT.md), [DECISIONS.md](DECISIONS.md) dan IMPLEMENTATION_STATUS.md. Rencana file, backup dan kriteria Tahap 1 ada di DECISIONS.md. Tahap 1 belum dimulai sesuai CODEX_NEXT.md.

### Pemulihan lokal · 26 Desember 2026, 21.44 WIB

Kedua port semula tanpa listener. launchctl submit untuk sesi pengguna, hanya 127.0.0.1. Job local.sakira.workshop.erp3100 menjalankan createAppServer dari workshop/live tanpa startup recovery, scheduler, IMAP atau pengingat. Job local.sakira.workshop.llama8081 memakai GGUF lokal Qwen3.5-4B-UD-Q4_K_XL, alias qwen3.5-4b, context 8192, parallel 1. Tidak memasang autostart permanen. Untuk menghentikan masing-masing gunakan launchctl remove dengan label job terkait.

PASS · lsof mengonfirmasi kedua listener. GET /healthz (DB ok), /login, /health dan /v1/models semuanya HTTP 200. POST /v1/chat/completions menjawab SIAP dalam 552 ms. Klien live/src/lib/ai-local.ts aiChatText menjawab SIAP dalam 711 ms. Satu sampel per jalur, bukan benchmark. Belum menguji login autentik, workflow pesan atau restart Mac. Tahap 1 belum dimulai.

## Tahap 1 · 26 Desember 2026 WIB

- Implementasi di ai-engine memakai Python 3.13.18, pyproject.toml, uv.lock, api/{main,runtime,schemas}.py, guardrails/auth.py, tests/unit/test_gateway.py, scripts/benchmark.py, .env.example dan README terkait. Tidak ada perubahan live, migrasi atau aktivasi gateway permanen.
- PASS · .venv/bin/python -m pytest -q menghasilkan 15 lulus dalam 0,30 detik. Auth, penolakan actor/role/scope, draf tanpa tools, batas ukuran, rate limit, konkurensi, pembatalan task, offline, timeout, model salah, respons rusak dan log sintetis. Di live npm run build exit 0, npm test 196/196 lulus (1,74 detik).
- Uji HTTP nyata memakai Uvicorn sementara dan qwen3.5-4b lokal Apple M1, context server 8192, concurrency 1, temperature 0, maksimum 256 token. Perintah dari ai-engine memakai .venv/bin/python scripts/benchmark.py dengan opsi berikut. Sampel sintetis dua per kelas. p95 nearest rank sama dengan maksimum untuk n=6. Laju memasukkan waktu seluruh permintaan.

| Opsi | Exact | JSON valid | p50 / p95 detik | Token keluaran/detik | RSS llama maksimum tersampel |
|---|---|---|---|---|---|
| Tanpa opsi, penawaran/tagihan/pengiriman | 6/6 | 6/6 | 0,819 / 1,551 | 7,83 | tidak diukur |
| --wa | 4/6 | 6/6 | 0,786 / 0,930 | 8,62 | 1034 MiB |
| --wa --glossary | 6/6 | 6/6 | 0,787 / 0,876 | 8,74 | 1036 MiB |

Urutan kelas stock_check, ar_check, ap_check. Matriks WA baris aktual dan kolom prediksi [[2,0,0],[0,0,2],[0,0,2]], F1 per kelas 1/0/0,667 dan macro F1 0,556. Dengan definisi eksplisit dan pada ruleClassify lama matriks diagonal 2/2/2, seluruh F1 1. Definisi disesuaikan setelah melihat kesalahan pada contoh yang sama. Belum ada holdout independen, belum memenuhi bukti rilis. RSS sampling 100 ms tidak mencakup seluruh memori GPU.

Sisa gate meliputi verifikasi artefak dan lisensi, holdout representatif, pengukuran memori GPU, otorisasi ERP end-to-end termasuk CSRF dan scope, UAT offline serta rollback staging. Gateway dimatikan setelah benchmark. Alur WA lama tetap berlaku. Tidak ada promosi model.

### 26 Desember 2026 · AI Playground aktif lokal

Tambahan Tahap 1 atas permintaan pengguna. live/src/server/modules/playground.ts, routes/index.ts, app.ts, ui.ts dan live/public/playground.{js,css}. Gateway api/main.py, schemas.py, runtime.py mendukung temperature dan max_tokens. Tidak mengubah klasifikasi WA atau skema PostgreSQL.

- PASS · npm run build, npm test 196/196 dan .venv/bin/python -m pytest -q 19/19.
- PASS · node -r tsx/cjs ../tests/playground.cjs dari live dengan sesi sintetis dan pg mock, gateway nyata. Owner berhasil klasifikasi piutang 1533 ms, ekstraksi ukuran 2978 ms, chat 6217 ms. Sales 403, tanpa sesi 303, CSRF kosong 403, input tak dikenal 422. Penilaian, reset, lebar 1360/390 dan simulasi status offline lulus.
- Gateway sesi local.sakira.workshop.gateway8090 kini berjalan dengan token sementara privat. Web ERP lokal dimuat ulang tanpa scheduler. Cek port 3100 healthz 200, Playground tanpa login 303, JS dan CSS 200. Readiness 8090 tanpa token 401 dan dengan token 200 qwen3.5-4b. Health model 8081 200.
- Belum login dengan akun produksi. UAT staging, autostart, feedback persisten, banyak model, konteks lintas pesan, unggah dokumen dan AI Center lengkap belum termasuk. Gunakan data sintetis saja.

### Launcher macOS · 26 Desember 2026

Start-Sakira.command, Stop-Sakira.command dan Status-Sakira.command di root memakai live/scripts/sakira-local.py. Enter memilih layanan inti. Start memastikan PostgreSQL berjalan. Stop melepas job Sakira termasuk Evolution bila dikelola launcher. SEMUA juga mengelola layanan Homebrew bersama dan Start mengaktifkan Evolution. Tidak menjalankan migrasi atau sinkronisasi webhook. Setelah sesi lama berhenti, Start membuat token privat ai-engine/.env.launcher yang diabaikan Git.

Pemeriksaan sintaks zsh dan simulasi Start/Stop inti, SEMUA, start berulang, mode file 0600 dan konflik port lulus. Status nyata menemukan ERP 3100, gateway 8090 (401 tanpa token sesi lama), Qwen 8081, PostgreSQL, Redis dan Ollama. Port Evolution kosong. Siklus stop/start nyata belum diuji.

### Revisi launcher macOS

Stop --all sebelumnya berhasil menghentikan layanan dan ketujuh port kosong. Setelah itu Ollama dikeluarkan dari Start, Stop dan Status di live/scripts/sakira-local.py. Simulasi SEMUA memverifikasi hanya PostgreSQL dan Redis yang dikelola melalui Homebrew. Qwen tetap melalui llama.cpp. Tidak ada layanan dinyalakan untuk pengujian ini.
