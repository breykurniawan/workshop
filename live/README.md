# SIM Bengkel Las — Versi Live

**AI Business Management System untuk CV. Satria Kirana — Workshop Sakira**
Bengkel las & konstruksi baja · bahasa Indonesia · server lokal (LAN) · PostgreSQL

Versi ini adalah aplikasi produksi yang menggantikan pilot/simulasi. Seluruh alur kerja 24 langkah berjalan hulu–hilir dalam satu sistem: lead & survei → BOM & estimasi → penawaran & kontrak → produksi, QC, BAST → pengadaan & gudang → penagihan & pembayaran → jurnal, laporan keuangan, dan digest manajemen.

**Prinsip inti:** AI adalah *draft engine* (usulan yang harus ditinjau manusia); semua perhitungan uang dihitung engine deterministik; keputusan berisiko (harga, kontrak, PO, pembayaran, jurnal) tetap di tangan manusia sebagai *red line* dengan jejak audit.

---

## Ringkasan fitur

| Bidang | Cakupan |
|---|---|
| **Komersial** | Lead/Inquiry (kanal WhatsApp/form), kualifikasi, survei + persetujuan, konversi ke proyek, penawaran (QUO) dengan cetak/PDF, kirim email, terima/tolak |
| **Engineering & Estimasi** | Generate BOM dari data survei (AG-03) termasuk opsi pondasi, persetujuan BOM, estimasi HPP + overhead + margin + diskon (AG-04), penawaran otomatis dari estimasi, kontrak (DP/Termin II/Termin III/Retensi, PPN 11%, PPh 2%) |
| **Penjualan & AR** | Invoice termin (DP, II, III, retensi), penerbitan dengan jurnal AR, cetak/PDF, kirim email, pembayaran sebagian/penuh, tindakan penagihan, aging piutang, ekspor CSV |
| **Pengadaan** | Purchase Request dari BOM atau agen (AG-06), PO, cetak/kirim PO, penerimaan barang (GR) + posting stok, faktur supplier dengan **3-way match** (PO–GR–faktur), persetujuan (wajib alasan bila selisih), pembayaran supplier (SPAY) |
| **Gudang** | Master item (130 item hasil ekstraksi data Excel: profil baja, jasa, consumable, kode BOM), kartu & mutasi stok, penyesuaian stok, HPP rata-rata bergerak |
| **Produksi & QC** | Work Order + langkah produksi, pemakaian material, upah harian (6 tarif acuan: Fitter, Welder, Helper, Rigger, Tim Hilti, Tim Drilling), laporan produksi, inspeksi (checklist), NCR + tindakan korektif + biaya rework |
| **Lapangan & BAST** | Laporan lapangan, punch list, BAST dengan tanda tangan & cetak/PDF |
| **Akuntansi** | Bagan akun 27 akun, jurnal otomatis + jurnal manual, buku besar, neraca saldo, laba rugi, arus kas, tutup/buka periode akuntansi, ekspor CSV |
| **Manajemen** | Profitabilitas proyek (kontrak, ditagih/diterima, biaya aktual, EAC, proyeksi laba, margin, status kesehatan), digest manajemen + kirim email |
| **AP & Kas** | Aging hutang usaha, daftar pembayaran masuk/keluar, ekspor CSV |
| **WhatsApp & AI lokal** | Kotak masuk WAHA, balasan otomatis pertanyaan internal, **draft data dari WhatsApp** (stok, biaya, laporan lapangan, survei, lead) yang disetujui manusia, eskalasi + saran balasan AI, kontak internal/pelanggan/supplier, laporan terjadwal (digest, aging AR/AP, stok menipis), gateway & AI lokal Ollama |
| **Administrasi** | Pengguna & 10 role RBAC, pengaturan perusahaan, log email (SMTP), audit log append-only, ganti password wajib saat login pertama |

### Alur 24 langkah yang diuji end-to-end

Lead → kualifikasi → survei → setujui survei → proyek → BOM → setujui BOM → estimasi → draft penawaran → setujui penawaran (owner) → kirim → terima → kontrak → invoice DP → terbitkan → bayar → penagihan → PR → setujui PR → PO → setujui PO → kirim PO → terima barang → faktur supplier → 3-way match → setujui → bayar supplier → work order → material & upah → laporan produksi → selesai → inspeksi → NCR → laporan lapangan → punch list → BAST → invoice termin berikutnya → jurnal & laporan → tutup/buka periode.

Skrip uji alur penuh (100 langkah curl terhadap server berjalan) dijalankan saat pengembangan dan lulus seluruhnya, termasuk pemeriksaan neraca saldo seimbang dan penolakan jurnal pada periode tutup. Integrasi WhatsApp juga diuji end-to-end (165 pemeriksaan pada database klon dengan webhook WAHA disimulasikan): keamanan webhook, jawaban otomatis, draft + persetujuan/penolakan, mutasi stok + jurnal seimbang, laporan lapangan, survei/lead, eskalasi + saran AI, laporan terjadwal, RBAC, dan audit `RED_LINE`.

---

## Teknologi & struktur

TypeScript / Node.js 22+ (diuji Node 26), server `http` native dengan SSR, PostgreSQL (`pg`), Zod, Vitest, `tsx`, `nodemailer`. Tanpa framework frontend dan tanpa langkah build.

```
live/
├── README.md
├── deploy/
│   ├── DEPLOY.md                  # panduan deploy lengkap (Indonesia)
│   ├── backup.sh / restore.sh     # backup & restore PostgreSQL
│   ├── install-macos.sh           # layanan launchd + backup harian
│   ├── launchd/*.plist.template
│   ├── install-linux.sh           # layanan systemd + timer backup
│   └── systemd/*.template, *.timer
├── schema/
│   ├── 001_live.sql               # skema produksi (57 tabel, COA, role, trigger audit)
│   └── 002_whatsapp.sql           # tabel WhatsApp (kontak, percakapan, pesan, draft, jadwal, riwayat)
├── scripts/
│   ├── _lib.ts                    # helper bersama & tarif upah acuan
│   ├── migrate.ts                 # terapkan skema
│   ├── seed.ts                    # pengaturan, tarif, master item, akun owner
│   ├── import-master.ts           # sinkronisasi master item dari Excel
│   ├── reset.ts                   # reset database (butuh --force)
│   ├── create-user.ts             # tambah pengguna
│   ├── reset-password.ts          # reset password & buka kunci login
│   └── data/master-items.json     # 130 item hasil ekstraksi Excel asli
├── src/
│   ├── engine/                    # engine deterministik: pricing, estimasi, billing,
│   │                              #   jurnal, stok, 3-way match, manajemen (+ unit test)
│   ├── agents/                    # agen draft: intake, survey, engineering, estimating,
│   │                              #   contract, billing, procurement (+ unit test)
│   ├── services/                  # stock, posting, projects, reports
│   │                              # + WhatsApp: wa-inbound, wa-ai, wa-resolve, wa-drafts,
│   │                              #   wa-store, wa-reports, wa-scheduler (+ unit test)
│   ├── lib/                       # db, ledger, docnum, mailer, config, csv, wa, audit, password, logger
│   │                              # + wa-gateway (WAHA), ai-local (Ollama)
│   ├── server/
│   │   ├── index.ts               # entry: dotenv, listen 0.0.0.0:3000, graceful shutdown
│   │   ├── app.ts                 # router, sesi, CSRF, security headers
│   │   ├── auth.ts                # login, lockout, sesi, RBAC (Permission + PERMISSIONS)
│   │   ├── ctx.ts / ui.ts / http.ts / print.ts
│   │   ├── views/project.ts       # workspace proyek
│   │   ├── routes/index.ts        # agregasi semua route
│   │   └── modules/               # core, master, admin, sales, procurement, warehouse,
│   │                              #   quality, billing, accounting, whatsapp
│   └── types/index.ts
├── public/app.css, app.js
├── logs/                          # log aplikasi (dibuat saat berjalan)
├── backups/                       # hasil backup database (dibuat saat berjalan)
├── .env.example                   # contoh konfigurasi
└── package.json
```

---

## Instalasi cepat

Panduan lengkap (layanan otomatis, firewall, SMTP, backup/restore, upgrade, troubleshooting) ada di **[`deploy/DEPLOY.md`](deploy/DEPLOY.md)**. Ringkasnya:

```bash
# 1. Prasyarat: Node 22+, PostgreSQL 14+ (psql/pg_dump/pg_restore)
npm ci

# 2. Buat role & database (sebagai superuser PostgreSQL)
#    CREATE ROLE bengkel_app LOGIN PASSWORD '...';
#    CREATE DATABASE bengkel_live OWNER bengkel_app ENCODING 'UTF8';

# 3. Konfigurasi
cp .env.example .env && chmod 600 .env
#    isi DATABASE_URL, APP_SECRET (openssl rand -hex 32), APP_URL, ADMIN_EMAIL, WA_NUMBER, dst.

# 4. Skema + data awal (password awal owner tampil sekali di layar)
npm run db:migrate
npm run db:seed

# Sebelum menerbitkan invoice, isi dan verifikasi rekening penerima di
# Admin → Pengaturan → Rekening Perusahaan. Rekening tidak tersimpan di source code.

# 5. Uji lalu jalankan
npm run typecheck && npm test
npm start                        # http://<IP-LAN>:3000  (login di /login)

# 6. Pasang sebagai layanan otomatis (opsional, disarankan)
bash deploy/install-macos.sh     # macOS (launchd + backup harian 01:00)
# sudo bash deploy/install-linux.sh   # Linux (systemd + timer backup)
```

### Skrip npm

| Perintah | Fungsi |
|---|---|
| `npm start` / `npm run dev` | Jalankan server (produksi / watch) |
| `npm run typecheck` | Pemeriksaan tipe TypeScript |
| `npm test` | Unit test Vitest (12 file, 79 tes) |
| `npm run db:migrate` | Terapkan semua `schema/*.sql` berurutan (001 + 002) secara idempoten |
| `npm run db:seed` | Pengaturan, tarif upah, 130 master item, akun owner |
| `npm run db:import` | Impor/sinkronisasi master item dari `scripts/data/master-items.json` |
| `npm run db:backup` | Backup database ke `backups/` (`deploy/backup.sh`) |
| `npm run db:restore -- <file.dump>` | Restore database (`deploy/restore.sh`) |
| `npm run db:reset -- --force` | **Hapus seluruh data** lalu pasang skema kosong |
| `npm run user:create -- <username> "<Nama>" <email> <role[,role]>` | Tambah pengguna (password acak tampil sekali) |
| `npm run user:reset-password -- <username>` | Reset password & buka kunci login |

---

## Akun & role

Tidak ada akun demo. `db:seed` membuat satu akun owner dari `.env` (`admin` / `admin@workshopsakira.com`) dengan password acak yang ditampilkan sekali; login pertama wajib mengganti password.

Role: `owner` (semua izin), `sales`, `estimator`, `engineer`, `purchasing`, `gudang`, `supervisor`, `qc`, `finance`, `akuntan`. Hak akses diperiksa per permission (`src/server/auth.ts`) di setiap route; percobaan tanpa izin mendapat halaman 403 dan tercatat di log.

### Rekening perusahaan

Owner dapat menambah, mengedit, menonaktifkan rekening, dan memilih rekening utama melalui **Admin → Pengaturan → Rekening Perusahaan**. Nomor rekening hanya boleh berisi angka (spasi/tanda hubung pada input akan dihapus); rekening duplikat aktif ditolak. Menghapus rekening berarti **menonaktifkan**, bukan menghapus riwayat. Jika rekening utama dinonaktifkan, rekening aktif lain menjadi utama; jika tidak ada, penerbitan invoice ditolak sampai rekening utama baru tersedia. Setiap aksi tercatat di audit log sebagai `RED_LINE`.

Jalankan `npm run db:migrate` **sebelum** menjalankan kode versi ini. Migrasi `006_company_bank_accounts.sql` memindahkan rekening lama dari pengaturan dan mengisi invoice lama berdasarkan **rekening yang tersimpan saat migrasi** (bukan rekonstruksi riwayat rekening sebelumnya; verifikasi invoice lama bila rekening pernah berganti). Invoice baru menyimpan rekening saat diterbitkan; penggantian atau penonaktifan rekening utama tidak mengubah invoice tersebut. Invoice lama yang tidak memiliki data rekening asal tidak akan otomatis memakai rekening baru.

Keamanan: password scrypt, sesi server-side + cookie `las_sid` (HttpOnly, SameSite=Lax, Secure bila `COOKIE_SECURE=true`), CSRF token per sesi (disisipkan otomatis ke semua form POST), validasi Origin, lockout 5 percobaan gagal → 15 menit, security headers, audit log append-only lewat trigger database.

---

## Integrasi

- **Email SMTP** — diatur di `.env` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `MAIL_REPLY_TO`). Dipakai untuk penawaran, PO, invoice, dan digest manajemen. Bila belum diisi, pengiriman dicatat `skipped` di menu **Admin → Log Email**; semua dokumen tetap bisa dicetak (PDF via browser).
- **WhatsApp** — tautan `wa.me` / `web.whatsapp.com` memakai nomor perusahaan `+62 859-4400-0054` (`WA_NUMBER=6285944000054` di `.env`; tampilan dapat diubah di **Admin → Pengaturan**). Untuk komunikasi dua arah otomatis, pasang gateway lokal **WAHA** dan AI lokal **Ollama** (lihat bagian berikut). Tidak memerlukan API WhatsApp berbayar.
- **Data awal** — 130 master item berasal dari file Excel perusahaan (`analisa master.xlsx`, `Template_Penawaran_RAB_SatriaKirana.xlsx`) yang diekstraksi ke `scripts/data/master-items.json`: 98 profil baja, 4 sampel baja template, 17 jasa, 6 consumable, 6 kode BOM (harga contoh dapat disesuaikan di menu **Item**).

---

## WhatsApp & AI lokal (WAHA + Ollama)

Integrasi bersifat opsional: tanpa `WAHA_URL`/`OLLAMA_MODEL`, aplikasi berjalan normal; balasan WhatsApp tercatat `Dilewati` dan klasifikasi memakai aturan deterministik. Panduan pemasangan lengkap ada di **[`deploy/DEPLOY.md`](deploy/DEPLOY.md) bagian 8**.

| Menu (grup sidebar **WhatsApp**) | Izin | Fungsi |
|---|---|---|
| Kotak Masuk (`/whatsapp`) | `wa:inbox` | Percakapan, balas manual, kirim saran AI, status, penugasan, toggle AI per percakapan |
| Draft Data (`/whatsapp/drafts`) | `wa:inbox` + izin per tipe | Draft data dari WhatsApp; **Setujui & Terapkan** atau **Tolak** (wajib alasan) |
| Kontak (`/whatsapp/kontak`) | lihat `wa:inbox`, ubah `wa:manage` | Petakan nomor → Internal/Pelanggan/Supplier, blokir/aktifkan |
| Laporan (`/whatsapp/laporan`) | `wa:manage` | Jadwal laporan otomatis, pratinjau, kirim sekarang, riwayat |
| Gateway & AI (`/whatsapp/gateway`) | `wa:manage` | Status WAHA, URL webhook, QR login, konfigurasi `.env`, tes kirim |

**Cara kerja (red line tetap dijaga):**

- **Pertanyaan read-only** dari kontak **Internal** dijawab otomatis: `cek stok <kode>`, `status proyek <kode>`, `biaya proyek <kode>`, `cek piutang`, `cek utang supplier`, `laporan hari ini`, `menu`/sapaan.
- **Input data** (`stok masuk/keluar`, `biaya <kategori> Rp … proyek <kode>`, `laporan lapangan …`, `survei lokasi …`, lead) tidak langsung mengubah data. AI/aturan mengekstrak menjadi **draft** (`WAD-…`, status `pending`). Petugas menyetujui di menu **Draft Data**; baru saat itu engine deterministik (mutasi stok + HPP rata-rata, jurnal seimbang, biaya langsung, laporan lapangan, survei/lead) menerapkannya dalam satu transaksi dengan audit `RED_LINE`. Penolakan wajib beralasan dan pengirim dihubungi via WhatsApp.
- **Data kurang/ambigu** → klarifikasi otomatis tanpa membuat draft. **Nomor belum dikenal** hanya boleh membuat draft lead; pertanyaan lain dieskalasi. **Pesan perlu manusia** → notifikasi email + saran balasan AI (tidak dikirim otomatis; petugas dapat menekan *Kirim Saran AI* atau membalas manual). AI dapat dimatikan per percakapan.
- **Kontak internal** diatur lewat menu Kontak atau `WA_INTERNAL_NUMBERS=62812…` (otomatis Internal saat pertama menghubungi). Data internal tidak pernah dibocorkan ke non-internal.
- **Laporan terjadwal** (bawaan nonaktif): digest manajemen 17:00 Senin–Jumat, aging piutang 08:00, aging utang 08:05, stok menipis 07:30 harian. Penjadwal berjalan di proses server (cek tiap 60 detik, Asia/Jakarta); `WA_SCHEDULER_ENABLED=false` mematikannya.

**Kunci `.env`:** `WAHA_URL` (mis. `http://127.0.0.1:3001`), `WAHA_SESSION=default`, `WAHA_API_KEY`, `WA_WEBHOOK_SECRET` (rahasia di URL `POST {APP_URL}/webhooks/waha/<secret>`; kosong = webhook nonaktif), `WA_WEBHOOK_SYNC=false`, `OLLAMA_URL=http://127.0.0.1:11434`, `OLLAMA_MODEL` (mis. `qwen3.5-4b-64k:latest`), `OLLAMA_TIMEOUT_MS=45000`, `WA_INTERNAL_NUMBERS`, `WA_SCHEDULER_ENABLED=true`.

**Keamanan & risiko:** webhook diverifikasi dengan perbandingan timing-safe; WAHA cukup di-bind di `127.0.0.1:3001` dan jangan dibuka ke internet. WAHA tertaut via WhatsApp Web (tidak resmi) sehingga **risiko pembatasan nomor WhatsApp tetap ada** — gunakan nomor operasional khusus. AI lokal (Ollama) hanya untuk klasifikasi/ekstraksi/saran; semua angka uang dan jurnal dihitung engine; bila Ollama mati, sistem jatuh ke aturan deterministik. Sesi WAHA (`~/waha/sessions`) dan model Ollama berada di luar database; backup database sudah mencakup seluruh tabel WhatsApp.

### Sub-channel staf (satu nomor bisnis, banyak staf)

Pelanggan tetap melihat **nomor bisnis yang terhubung ke gateway**, bukan nomor pribadi staf. Staf dapat membalas dari Kotak Masuk aplikasi atau WhatsApp pribadi dengan mengirim perintah **ke nomor bisnis**. Tidak perlu memasang instance/nomor bisnis tambahan.

1. Owner menambahkan staf sebagai pengguna dengan peran yang memiliki izin Kotak Masuk WhatsApp.
2. Di **WhatsApp → Kontak → Tambah Kontak Staf**, masukkan nomor pribadi (mis. `081234567890`), nama, dan akun pengguna yang ditautkan. Kontak Internal lama dapat ditautkan melalui tombol **Ubah**. `WA_INTERNAL_NUMBERS` saja tidak memberi izin membalas pelanggan.
3. Owner mengaktifkan **Admin → Pengaturan → Sub-channel WhatsApp staf**. Fitur ini **nonaktif secara default**.
4. Pengelola WhatsApp menugaskan chat ke staf di detail Kotak Masuk. Staf dapat pula menugaskan chat yang belum dipegang siapa pun kepada dirinya. Penugasan mematikan AI otomatis untuk chat itu agar staf dan AI tidak membalas bersamaan.
5. Dari WhatsApp pribadi, staf mengirim **`TUGAS SAYA`** ke nomor bisnis untuk melihat kode dan ringkasan pesan pelanggan yang ditugaskan, lalu **`BALAS <kode 8 karakter> <isi balasan>`**. Misal `BALAS a1b2c3d4 Baik Pak, kami cek jadwalnya.` Sistem meneruskan melalui nomor bisnis dan mengirim konfirmasi berhasil/gagal ke staf. Dari aplikasi, gunakan tombol Balas Manual seperti biasa.

Kode hanya berlaku untuk percakapan yang ditugaskan kepada staf tersebut. Akun harus aktif, punya izin Kotak Masuk, dan nomor staf harus tertaut sebagai kontak Internal aktif. Balasan pelanggan dan jejak audit tersimpan di percakapan. Bila pengiriman gagal atau konfirmasi tidak muncul, **cek status pesan di aplikasi sebelum mengulangi balasan**. Fitur ini tidak mengubah pengaturan nomor bisnis pada gateway.

---

## Backup, keamanan data & operasional

- Backup otomatis harian 01:00 ke `backups/` (retensi 30 hari, mode 600) saat layanan `launchd`/`systemd` terpasang; manual dengan `npm run db:backup`. Restore dengan `bash deploy/restore.sh <file.dump>` (konfirmasi ketik `RESTORE`). **Salin backup ke luar server secara berkala.**
- `.env` berisi kredensial dan tidak boleh dibagikan/di-commit (sudah di `.gitignore`).
- Jurnal tidak dapat diposting ke periode yang sudah ditutup; posting jurnal idempoten per referensi (unique partial index).
- Semua mutasi penting tercatat di **Audit Log** dengan pengguna, waktu, IP, dan nilai lama/baru.
- Tanpa akses internet, fungsi inti, AI lokal (Ollama), dan gateway WAHA di jaringan lokal tetap berjalan, tetapi koneksi WhatsApp ke server WhatsApp dan pengiriman email (SMTP) membutuhkan internet.

Lihat **[`deploy/DEPLOY.md`](deploy/DEPLOY.md)** untuk detail pemasangan, akses LAN, SMTP, backup/restore, upgrade, dan troubleshooting.

## Tiga proyek simulasi tertutup

Dari folder live, jalankan `npm run db:demo:local` sesudah migrasi 001–012, lalu `npm run db:check`. Skrip khusus bengkel_workshop_dev lokal ini menulis riwayat transaksi fiktif tanpa mengirim pesan atau memproses transfer. Semua nominal tanpa pajak. Gunakan akun yang sudah disiapkan untuk melihat menu Proyek dan laporan profitabilitas. Cari kode DEMO-01 hingga DEMO-03.

| Kode | Kondisi | Kontrak | Biaya | Laba proyek |
|---|---|---:|---:|---:|
| DEMO-01 | Rak arsip, DP 50%, pelunasan 50% | 12.000.000 | 9.000.000 | 3.000.000 |
| DEMO-02 | Kanopi, DP 40%, dua penerimaan, NCR cat Rp2 juta, pelunasan 60% | 32.000.000 | 25.000.000 | 7.000.000 |
| DEMO-03 | Gudang, termin 30/40/25/5%, pembayaran kedua dicicil dan terlambat, retensi 30 hari | 180.000.000 | 140.000.000 | 40.000.000 |

Ketiganya memuat prospek, survei, BOM, estimasi, penawaran, kontrak, PR, PO, penerimaan, faktur pemasok, mutasi, WO, upah, QC, BAST, penagihan, pembayaran dan jurnal. Tanggal dihitung mundur dari hari impor. Enam material dan tiga gudang khusus demo berstatus nonaktif untuk transaksi baru. Saldo bank, omzet, biaya dan laporan gabungan development ikut berubah. Data lama tidak dihapus. Skrip memeriksa proyek yang sudah ada dan membatalkan transaksi jika menemukan konflik atau periode tertutup. Skrip ini tidak menjalankan seluruh alur persetujuan UI.
