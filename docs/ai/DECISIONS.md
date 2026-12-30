# Keputusan Tahap 0 · 26 Desember 2026

Rencana integrasi berdasarkan [audit](AUDIT.md). Belum ada persetujuan deployment.

1. Pertahankan ERP Node sebagai sumber transaksi, sesi dan izin. Gunakan struktur ai-engine yang tersedia untuk FastAPI internal. Browser hanya memanggil ERP. Backend menetapkan actor, scope dan request ID dari sesi terverifikasi. Tolak scope kosong, gunakan autentikasi antarlayanan, batasi waktu dan laju permintaan. Jangan memberi model akses SQL, pengiriman atau posting.
2. Pertahankan lib/ai-local.ts dan alur WA. Uji runtime lama secara terisolasi lebih dulu. Port 8081 sudah pulih pada sesi lokal (lihat IMPLEMENTATION_STATUS.md). Tunda pemilihan model sampai ID, checksum, lisensi, template, RAM dan performa terukur. Pisahkan inference dan training. Konfigurasi YAML termasuk active_tools kosong masih rancangan.
3. Gunakan service ERP melalui adapter typed setelah tahap gateway. Jangan mengambil halaman HTML sebagai API. Terapkan ACL sebelum retrieval dan saat membuka sumber karena RLS belum aktif. Tahap 2 dapat menguji pencarian teks staging. Schema ai dan vector menunggu keputusan DBA. Tidak ada DDL oleh runtime.
4. Pertahankan audit_log dan deduplikasi CRM. Catat ID, versi, keputusan, durasi dan status tanpa prompt, respons mentah atau identitas pelanggan. Aksi baru hanya draft dengan approval manusia, hash payload, scope, expiry dan idempotensi. Promosi dan rollback model manual.

## File kandidat Tahap 1

- Tambahkan ai-engine/pyproject.toml dan lockfile setelah uji versi Python. Isi api/main.py, api/schemas.py, api/runtime.py dan guardrails/auth.py. Sesuaikan config/models.yaml, config/policy.yaml, .env.example dan README.md tanpa rahasia.
- Tambahkan scripts/benchmark.py, tests/test_health.py, tests/test_chat.py dan tests/test_policy.py. Gunakan fixture sintetis dan runtime palsu untuk uji kegagalan.
- Bila menghubungkan staging, tambah live/src/lib/ai-gateway.ts dan server/modules/ai.ts di bawah live/src. Daftarkan di server/routes/index.ts dengan pemeriksaan server/auth.ts dan server/menu-access.ts. Tinjau redaksi lib/ai-local.ts dan tambah tes regresi. Nonaktif secara default. AI Center menunggu Tahap 6.

## Acceptance test Tahap 1

- GET /health/live tetap 200 saat proses sehat. /health/ready 200 hanya jika model yang diharapkan siap, 503 bila offline. Tanpa rahasia. POST /v1/chat terautentikasi menghasilkan schema valid, request_id dan versi model. Uji keluaran cacat, timeout, pembatalan, rate limit dan unavailable tanpa memblokir ERP.
- Uji kredensial internal hilang/salah, actor palsu, scope silang, injeksi prompt dan CSRF jalur ERP. Target nol kebocoran, kiriman, posting dan mutasi. Periksa log dengan penanda sintetis. Pastikan jalur WA lama tetap berfungsi ketika gateway dinonaktifkan.
- Catat hardware, model, parameter, jumlah prompt Indonesia, p50/p95, token/detik, puncak RAM/VRAM bila tersedia, validitas JSON dan kualitas terhadap aturan lama. Mulai concurrency 1, context 2048 bila didukung. Jangan memilih model sebelum hasil ditinjau.
- Ulang build dan Vitest dengan baseline 196 tes, tambah tes gateway dan UAT staging CRM/browser setelah diizinkan. Uji mematikan integrasi dan kembali ke alur lama. Catat hasil aktual di IMPLEMENTATION_STATUS.md.

## Backup dan pemulihan sebelum migrasi

Belum dijalankan. Dengan persetujuan operator, verifikasi target dan ruang, gunakan live/deploy/backup.sh (pg_dump custom, pg_restore --list), enkripsi arsip, batasi akses, simpan checksum dan salinan terpisah. Pulihkan hanya ke database staging kosong terisolasi dengan kanal keluar nonaktif. restore.sh memakai --clean --if-exists sehingga target harus diverifikasi secara independen. Periksa schema, jumlah agregat, keseimbangan jurnal, stok, sesi dan laporan, catat durasi serta hasil. Hentikan rilis jika restore atau rekonsiliasi gagal. Minta persetujuan terpisah untuk migrasi produksi.

## Hasil Tahap 1

Gunakan gateway stateless khusus draf sintetis dan satu worker. Pertahankan ruleClassify untuk ERP karena baseline sudah benar pada enam contoh dan model tanpa definisi salah membedakan piutang dari utang. Uji definisi domain pada holdout terpisah sebelum mempertimbangkan routing. Tunda koneksi browser dan ERP sampai identitas serta scope dari backend dapat diuji di staging. Gateway tidak menerima identitas atau scope dari payload.

## Pengecualian UI untuk Playground lokal

Permintaan pengguna memajukan antarmuka uji sebelum AI Center. Gunakan izin settings:manage (Owner), sesi ERP dan CSRF, gateway stateless tanpa akses data atau tool. Satu model terdeteksi, tanpa perpindahan model aktif. Riwayat dan penilaian hanya di DOM halaman. Tidak ada penggunaan feedback untuk training. Pengujian browser memakai sesi tiruan.
