# SIM Bengkel Las — Instalasi Windows

Sistem manajemen CV. Satria Kirana (Workshop Sakira) untuk Windows. Skrip ini memindahkan sistem dari macOS ke Windows secara otomatis, memeriksa komponen sistem, dan meng-instal modul/engine yang hilang.

---

## Daftar Isi
1. [Arsitektur Sistem di Windows](#arsitektur-sistem-di-windows)
2. [Apa yang Di-Check & Di-Install Otomatis](#apa-yang-di-check--di-install-otomatis)
3. [Prerequisites (Persyaratan)](#prerequisites-persyaratan)
4. [Struktur Folder](#struktur-folder)
5. [Langkah Migrasi dari macOS](#langkah-migrasi-dari-macOS)
6. [Menjalankan Instalasi](#menjalankan-instalasi)
7. [Mengelola Layanan Windows](#mengelola-layanan-windows)
8. [Backup & Restore Database](#backup--restore-database)
9. [Konfigurasi Penting (.env)](#konfigurasi-penting-env)
10. [Troubleshooting](#troubleshooting)
11. [Menghapus Instalasi](#menghapus-instalasi)

---

## Arsitektur Sistem di Windows

Sistem ini berjalan sebagai aplikasi Node.js yang ter-host di Windows:

| Komponen | Port | Service Windows | Catatan |
|----------|------|-----------------|---------|
| **Live App** (SIM Bengkel Las) | 3000 | `BengkelLasLive` (Task Scheduler) | Mulai saat logon user |
| **Evolution API** (WhatsApp) | 8080 | `BengkelLasEvolution` (Task Scheduler) | Evolution API WhatsApp |
| **Ollama** (AI Lokal) | 11434 | Auto (Ollama tray) | AI model qwen3.5-4b |
| **Backup Harian** | N/A | `BengkelLasBackup` (Task Scheduler) | 01:00 setiap hari |
| **PostgreSQL** | 5432 | Service Windows | Otomatis didetect & start |

---

## Apa yang Di-Check & Di-Install Otomatis

Script `install.ps1` akan secara otomatis:

1. **Winget** — Memastikan App Installer terinstall (menginstall jika perlu dari Microsoft Store)
2. **Node.js LTS v22+** — Memeriksa versi; install via winget jika kurang dari v22
3. **PostgreSQL 17** — Memeriksa `psql`; install via winget jika belum ada; membuat service & database
4. **Ollama + model AI** — Memeriksa `ollama`; install via winget; menarik model `qwen3.5-4b`; memulai server jika perlu
5. **Database & Role PostgreSQL** — Membuat role `bengkel_app`/`evolution_app` dan database `bengkel_live`/`evolution_db`
6. **Restore dump dari macOS** — Jika file `.dump` ada di folder `data/`, akan direstore ke database (live + evolution)
7. **npm ci** — Memasang dependensi di `live/` dan `evolution-api/`
8. **Migrasi & Seed** — Menjalankan migrasi skema live + seed data + migrasi Prisma Evolution API
9. **File .env** — Menciptakan/memperbarui `.env` dari template; menyelaraskan `OLLAMA_URL` ke port 11434
10. **Layanan Windows** — Mendaftarkan 3 tugas Task Scheduler (live, evolution, backup harian 01:00)
11. **Firewall** — Membuka port 3000 TCP (jaringan private/domain)

---

## Prerequisites (Persyaratan)

### Hardware
- Windows 10 (build 19041+) atau Windows 11
- Minimal 4GB RAM (8GB disarankan untuk Ollama + PostgreSQL)
- Minimal 2GB ruang disk kosong

### Software (Opsional — akan di-install otomatis)
- Pengakses internet untuk `winget` dan `ollama pull`

### File dari Mac (harus disalin ke PC Windows)
- Folder `live/` (isi aplikasi SIM Bengkel Las)
- Folder `evolution-api/` (isi Evolution API + Prisma schema)
- File backup `.dump` (opsional, diletakkan di `data/`)

---

## Struktur Folder di Windows

Setelah instalasi, struktur yang diharapkan:

```
C:\bengkel-las\
├── live/                 (Aplikasi SIM - disalin dari macOS)
│   ├── src/
│   ├── .env              (dibuat ulang oleh installer)
│   ├── logs/
│   └── backups/          (backup harian)
├── evolution-api/        (Evolution API - disalin dari macOS)
│   ├── src/
│   ├── prisma/
│   │   ├── postgresql-schema.prisma
│   │   └── migrations/   (akan dibuat ulang installer)
│   ├── .env              (dibuat ulang oleh installer)
│   └── logs/
├── deploy-windows/       (skrip ini)
│   ├── install.ps1       (pemeriksa & installer utama)
│   ├── services.ps1      (kelola layanan)
│   ├── restore.ps1       (restore database)
│   └── scripts/
│       └── backup.ps1    (backup harian 01:00)
├── data/                 (dump database dari macOS)
│   ├── bengkel_live-*.dump
│   └── evolution_db-*.dump
└── backups/              (folder backup, dibuat ulang installer)
```

---

## Langkah Migrasi dari macOS

### 1. Persiapan File dari macOS

Salin folder berikut dari Mac ke PC Windows:

```powershell
# Dari terminal Mac, copy folder ke Windows (via network share atau USB)
# Contoh: cp -a /Users/hsk/bengkel-las/live /Volumes/WIN/live
# Contoh: cp -a /Users/hsk/bengkel-las/evolution-api /Volumes/WIN/evolution-api

# Atau via shared folder Windows:
# \\WIN-IP\share\live
# \\WIN-IP\share\evolution-api
```

Lalu tempatkan file backup di `C:\bengkel-las\data\`:
- `bengkel_live-YYYYMMDD-HHMMSS.dump` — backup database live (wajib untuk data lama)
- `evolution_db-YYYYMMDD-HHMMSS.dump` — backup database evolution (opsional)

### 2. Pastikan Folder Target

```powershell
# Pastikan folder ada di C:\bengkel-las\
cd C:\bengkel-las
if (-not (Test-Path .\live)) { Write-Host "Missing: live folder"; exit 1 }
if (-not (Test-Path .\evolution-api)) { Write-Host "Missing: evolution-api folder"; exit 1 }
```

### 3. Jalankan Installer sebagai Administrator

```powershell
# Buka PowerShell sebagai Administrator
cd C:\bengkel-las\deploy-windows
powershell -ExecutionPolicy Bypass -File .\install.ps1
# Atau dengan opsi password PostgreSQL (jika auth superuser tidak trust):
powershell -ExecutionPolicy Bypass -File .\install.ps1 -PostgresPassword "password_postgres"
```

Setelah selesai, installer akan menampilkan daftar langkah yang sudah dan peringatan (jika ada).

---

## Mengelola Layanan Windows

Setelah instalasi selesai, layanan terdaftar di Task Scheduler. Kelola dengan:

```powershell
# Buka PowerShell (bisa bukan Admin untuk view/status)
cd C:\bengkel-las\deploy-windows

# Cek status semua layanan
powershell -File services.ps1 list

# Cek status detail
powershell -File services.ps1 status all

# Mulai layanan
powershell -File services.ps1 start all

# Hentikan layanan
powershell -File services.ps1 stop all

# Restart semua
powershell -File services.ps1 restart all

# Lihat log
powershell -File services.ps1 logs live
powershell -File services.ps1 logs evolution
powershell -File services.ps1 logs backup
powershell -File services.ps1 logs ollama
```

### Daftar Layanan

| Tugas Task Scheduler | Deskripsi | Port |
|---------------------|-----------|------|
| `BengkelLasLive` | Aplikasi SIM (server Node.js) | 3000 |
| `BengkelLasEvolution` | Evolution API WhatsApp | 8080 |
| `BengkelLasBackup | Backup database harian | 01:00 |
| `Ollama` | AI lokal (server otomatis) | 11434 |

### Manual Control Tanpa Task Scheduler

Jika perlu menjalankan secara manual (bukan melalui logon):

```powershell
# Start live app manual
& node C:\bengkel-las\live\node_modules\tsx\dist\cli.mjs C:\bengkel-las\live\src\server\index.ts

# Start evolution API manual
& node C:\bengkel-las\evolution-api\node_modules\tsx\dist\cli.mjs C:\bengkel-las\evolution-api\src\main.ts
```

---

## Backup & Restore Database

### Backup Harian

Backup otomatis berjalan setiap hari pukul 01:00 (Task Scheduler `BengkelLasBackup`). File disimpan di `live\backups\`.

Untuk backup manual:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\backup.ps1
# Atau dengan path kustom:
powershell -ExecutionPolicy Bypass -File .\scripts\backup.ps1 -AppPath "C:\bengkel-las" -BackupDir "C:\my\backups\"
```

Retensi default: 30 hari (atur di `live\.env` dengan `BACKUP_RETENTION_DAYS`).

### Restore Database

Script `restore.ps1` memulihkan database dari file `.dump`.

```powershell
# Restore dengan konfirmasi interaktif
powershell -File .\restore.ps1 bengkel_live-20261223-163213.dump

# Restore otomatis (tanpa konfirmasi)
powershell -File .\restore.ps1 -Yes bengkel_live-20261223-163213.dump

# Restore dengan URL database khusus
powershell -File .\restore.ps1 bengkel_live-20261223-163213.dump -DbUrl "postgresql://user:pass@host:5432/db"
```

### Restore Evolution Database

Jika perlu memulihkan database Evolution (WhatsAPI instance):

```powershell
# Langsung pakai pg_restore dengan URL evolution
$env:PGPASSWORD="evolution_app_password"
pg_restore --clean --if-exists --no-owner --no-acl ^
    "postgresql://evolution_app:evolution_app_password@127.0.0.1:5432/evolution_db" ^
    "C:\bengkel-las\data\evolution_db-20261223.dump"
```

---

## Konfigurasi Penting (.env)

### Live `.env`

Setelah instalasi, periksa file `live\.env`:

- `DATABASE_URL` — pastikan `postgresql://bengkel_app:bengkel_app@127.0.0.1:5432/bengkel_live`
- `APP_SECRET` — acak 32 karakter (di-generate otomatis dari `.env.example`)
- `OLLAMA_URL` — **penting**: `http://127.0.0.1:11434` (Ollama Windows, bukan port 8081 lama)
- `WAHA_URL` — jika menggunakan WAHA Docker, sesuaikan alamat
- `PORT` — biasanya 3000

Isi `live\.env` **dipelihara** installer jika file sudah ada. Jika belum ada, dibuat dari `.env.example` dengan `APP_SECRET` acak.

### Evolution `.env`

Periksa file `evolution-api\.env`:

- `DATABASE_CONNECTION_URI` — `postgresql://evolution_app:evolution_app_password@127.0.0.1:5432/evolution_db?schema=evolution_api`
- `EVOLUTION_API_URL` — `http://127.0.0.1:8080`
- `INSTANCE_NAME` — `workshop-sakira` (sesuaikan)
- API keys untuk Evolution API (dapat dari dashboard Evolution SaaS)

---

## Troubleshooting

### Umum

| Masalah | Solusi |
|---------|--------|
| `winget tidak ditemukan` | Install Microsoft Store/App Installer, atau install winget manual |
| `Node.js tidak terdeteksi` | Tutup & buka ulang PowerShell (PATH diperbarui) |
| `PostgreSQL tidak ditemukan di PATH` | Cek `C:\Program Files\PostgreSQL\17\bin` atau jalankan ulang installer |
| `Ollama command not found` | Pastikan di `C:\Users\%USER%\AppData\Local\Programs\Ollama\ollama.exe` |
| `psql: command not found` | Pastikan PostgreSQL 17 terinstall dan PATH ter-setup |
| `npm ci gagal` | Jalankan `npm install` sebagai fallback (sudah di-handle di skrip) |
| `Migrasi Prisma gagal` | Pastikan `DATABASE_CONNECTION_URI` di `.env` benar & `prisma/migrations` ada |
| `Restore database gagal` | Periksa password `PGPASSWORD` dan format file `.dump` |

### Port & Firewall

Pastikan firewall Windows membuka port berikut (sudah di-handle installer):

- `3000` — Live app (TCP, Private/Domain)
- `8080` — Evolution API (TCP, dibutuhkan untuk WhatsAPI)
- `8081` — **Lama port macOS**; pada Windows gunakan `11434` untuk Ollama

### Service tidak mulai saat boot

1. Pastikan Task Scheduler berjalan: ` Get-ScheduledTask -TaskName "BengkelLasLive" `
2. Cek Policy eksekusi: `Get-ExecutionPolicy -Scope LocalMachine`
3. Coba reboot setelah instalasi pertama kalinya

### Database connection error

1. Cek PostgreSQL service: `Get-Service postgresql`
2. Cek password: pastikan `PGPASSWORD` di-set jika superuser butuh auth
3. Cek `.env`: `DATABASE_URL` dan `DATABASE_CONNECTION_URI` harus match
4. Cek role/database sudah dibuat: `psql -U postgres -c "\l"`

---

## Menghapus / Uninstall

Jika perlu menghapus instalasi Windows:

```powershell
# 1. Hapus tugas Task Scheduler
schtasks /Query /TN "BengkelLasLive" /FO LIST
schtasks /Query /TN "BengkelLasEvolution" /FO LIST
schtasks /Query /TN "BengkelLasBackup" /FO LIST

schtasks /Delete /TN "BengkelLasLive" /F
schtasks /Delete /TN "BengkelLasEvolution" /F
schtasks /Delete /TN "BengkelLasBackup" /F

# 2. Hapus service PostgreSQL (jika ingin total uninstall)
Remove-Service -Name postgresql -ErrorAction SilentlyContinue

# 3. Hapus folder aplikasi (opsional)
Remove-Item -Recurse -Force "C:\bengkel-las"

# 4. Opsional: bersihkan winget history
winget uninstall --id OpenJS.NodeJS.LTS
winget uninstall --id PostgreSQL.PostgreSQL
winget uninstall --id Ollama.Ollama
```

---

## Catatan Penting

### Tentang Ollama & AI

- Port Windows Ollama: `http://127.0.0.1:11434` (beda dengan macOS lama yang pakai 8081)
- Model: `qwen3.5-4b` (di-download otomatis pertama kali)
- Jika model gagal di-download, jalankan manual: `ollama pull qwen3.5-4b`
- Tanpa Ollama, aplikasi tetap berjalan dengan aturan deterministik; WhatsApp pesan akan dilabel "skipped"

### Tentang Evolution API & WhatsApp

- Evolution API terhubung ke database `evolution_db` dengan schema `evolution_api`
- Instance nama: `workshop-sakira` (sesuaikan di `.env` jika berbeda)
- Tanpa WAHA/Docker, WhatsApp messages akan ditandai "skipped" dan diproses via aturan lokal

### Tentang PostgreSQL

- Superuser: `postgres` (password opsional, default kosong jika trust auth)
- Role aplikasi: `bengkel_app` (password: `bengkel_app`) dan `evolution_app` (password: `evolution_app_password`)
- Database: `bengkel_live` dan `evolution_db`
- Jika superuser butuh password, jalankan installer dengan `-PostgresPassword "password"`

### File dump dari macOS

- File `.dump` dari `pg_dump` format custom (binary) bisa dipindahkan langsung ke Windows
- Letakkan di `C:\bengkel-las\data\` dan jalankan installer — data Akan DI-restored
- Jika tidak ada file dump, database akan dibuat baru (dengan seed data default)
- File dump **tidak boleh** diedit atau diubah ekstensi — harus valid pg_dump custom format

---

**Catatan terakhir**: Script instalasi dirancang untuk dijalankan sekali. Jalankan ulang hanya jika ada perubahan konfigurasian atau ingin mereset komponen tertentu.