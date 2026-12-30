# Panduan Deploy — SIM Bengkel Las (Live)

Sistem Informasi Manajemen **CV. Satria Kirana — Workshop Sakira** (bengkel las & konstruksi baja).
Panduan ini memasang aplikasi di **komputer server kantor (Mac atau Linux)** yang diakses dari jaringan lokal (LAN) lewat browser. Tidak memerlukan Docker maupun VPS.

---

## 1. Arsitektur singkat

```
Browser (PC/HP di LAN) ──HTTP:3000──▶  Server Node.js/TypeScript (live/src/server)
                                            │
                                            ├──▶ PostgreSQL lokal (database: bengkel_live)
                                            ├──▶ Ollama lokal (127.0.0.1:11434) — AI baca/klasifikasi
                                            └──▶ WAHA lokal (127.0.0.1:3001) ──WhatsApp Web──▶ +62 859-4400-0054
Email keluar ──SMTP──▶ kotak surat admin@workshopsakira.com
```

| Komponen | Keterangan |
|---|---|
| Aplikasi | Node.js + `tsx` (TypeScript), server HTTP native, SSR — tanpa build frontend |
| Database | PostgreSQL 14+ (diuji PostgreSQL 17), database `bengkel_live`, role aplikasi `bengkel_app` |
| Sesi & keamanan | Cookie `las_sid` (HttpOnly, SameSite=Lax), CSRF per sesi, RBAC 10 role, kunci login 5× gagal → 15 menit, audit log append-only |
| Layanan otomatis | macOS: `launchd` (`.plist`); Linux: `systemd` unit + timer backup |
| Backup | `pg_dump` format custom → `backups/bengkel_live-YYYYMMDD-HHMMSS.dump`, otomatis harian 01:00, retensi 30 hari |
| Email | SMTP via `nodemailer`; bila SMTP belum diisi, email dicatat `skipped` di menu **Log Email** |
| Asisten AI | Agen AI hanya membuat **draft** (lead, survei, BOM, estimasi, kontrak, PR, tagihan); semua angka uang dihitung engine deterministik; persetujuan akhir tetap oleh manusia (red line) |
| WhatsApp | Gateway **WAHA** lokal (self-hosted, Docker) untuk kirim/terima pesan; webhook masuk `POST /webhooks/waha/<WA_WEBHOOK_SECRET>`; bila belum diatur, pengiriman dicatat `skipped` dan UI tetap berfungsi |
| AI lokal | **Ollama** (opsional) untuk klasifikasi pesan & saran balasan; bila mati/kosong, klasifikasi tetap berjalan dengan aturan deterministik |

---

## 2. Prasyarat

- **Node.js 22 atau lebih baru** (diuji di Node 26) dan `npm`.
- **PostgreSQL 14+** yang berjalan di komputer server yang sama (port 5432), plus `psql`, `pg_dump`, `pg_restore` di `PATH`.
- Folder aplikasi `live/` (seluruh isi folder ini) sudah disalin ke server, mis. `/Users/hsk/bengkel-las/live` (Mac) atau `/opt/bengkel-las/live` (Linux).
- Port **3000** bebas dan diizinkan firewall untuk jaringan LAN.
- *(Opsional)* **Docker** untuk menjalankan gateway WhatsApp **WAHA** di server yang sama (bagian 8). Tanpa Docker/WAHA, aplikasi tetap berjalan normal; balasan WhatsApp hanya tercatat berstatus `Dilewati`.
- *(Opsional)* **Ollama** + model bahasa lokal untuk klasifikasi pesan & saran balasan AI (bagian 8). Tanpa Ollama, sistem memakai aturan deterministik.

Cek versi:

```bash
node -v
npm -v
psql --version
pg_dump --version
```

---

## 3. Instalasi pertama kali

Semua perintah dijalankan dari folder `live/`.

### 3.1 Pasang dependensi

```bash
cd /Users/hsk/bengkel-las/live     # sesuaikan lokasi di server Anda
npm ci
```

### 3.2 Siapkan database PostgreSQL

Masuk sebagai superuser PostgreSQL (`psql -d postgres`), lalu buat role aplikasi dan database:

```sql
CREATE ROLE bengkel_app LOGIN PASSWORD 'GANTI_DENGAN_PASSWORD_KUAT';
CREATE DATABASE bengkel_live OWNER bengkel_app ENCODING 'UTF8';
```

> Gunakan password acak yang kuat (mis. hasil `openssl rand -base64 24`) dan catat di `.env`.

### 3.3 Buat file `.env`

```bash
cp .env.example .env
chmod 600 .env
```

Isi minimal yang wajib diubah:

```dotenv
NODE_ENV=production
HOST=0.0.0.0
PORT=3000
APP_URL=http://192.168.1.6:3000          # alamat LAN server ini (lihat bagian 5)
COOKIE_SECURE=false                      # true hanya bila memakai HTTPS/reverse proxy
APP_SECRET=<hasil: openssl rand -hex 32>
DATABASE_URL=postgresql://bengkel_app:PASSWORD_DB@127.0.0.1:5432/bengkel_live
ADMIN_USERNAME=admin
ADMIN_FULLNAME=Administrator Workshop Sakira
ADMIN_EMAIL=admin@workshopsakira.com
ADMIN_PASSWORD=                          # kosongkan → sistem membuat password acak & menampilkannya sekali
WA_NUMBER=6285944000054
TZ=Asia/Jakarta
```

SMTP boleh dikosongkan dulu dan diisi belakangan (bagian 6). Untuk integrasi WhatsApp dua arah dan AI lokal (opsional), isi juga:

```dotenv
# Gateway WAHA (bagian 8). WAHA_URL kosong = pengiriman dinonaktifkan (tercatat skipped).
WAHA_URL=http://127.0.0.1:3001
WAHA_SESSION=default
WAHA_API_KEY=<sama dengan WAHA_API_KEY di .env WAHA>
WA_WEBHOOK_SECRET=<hasil: openssl rand -hex 24>   # rahasia di URL webhook
WA_WEBHOOK_SYNC=false
# Ollama (bagian 8). OLLAMA_MODEL kosong = hanya aturan deterministik.
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3.5-4b-64k:latest
OLLAMA_TIMEOUT_MS=45000
# Nomor staf internal (opsional, pisahkan dengan koma) — otomatis bertipe Internal.
WA_INTERNAL_NUMBERS=
WA_SCHEDULER_ENABLED=true
```

Jangan pernah membagikan isi `.env` atau meng-commit-nya; `.gitignore` sudah mengecualikannya (termasuk `.env.bak-*`).

### 3.4 Terapkan skema & seed data awal

```bash
npm run db:migrate        # menerapkan semua schema/*.sql berurutan (001_live + 002_whatsapp):
                          # 57 tabel, 27 akun COA, 10 role, gudang utama, 4 jadwal laporan WA (nonaktif)
npm run db:seed           # pengaturan perusahaan, tarif upah, 130 master item, akun owner
```

`db:seed` mencetak **password awal owner** satu kali di layar — catat dan serahkan ke owner secara aman. Password itu wajib diganti saat login pertama. Seed bersifat idempoten: menjalankannya ulang tidak menimpa password/setting yang sudah ada.

Master item berasal dari data Excel asli perusahaan (`scripts/data/master-items.json`: profil baja, harga contoh, jasa, consumable, kode BOM). Untuk sinkronisasi ulang master item tanpa mengubah transaksi:

```bash
npm run db:import
```

### 3.5 Uji sebelum dijalankan resmi

```bash
npm run typecheck
npm test                  # 12 file uji, 79 tes
npm start                 # uji manual: buka http://<IP-SERVER>:3000/login
```

Hentikan dengan `Ctrl+C` setelah memastikan halaman login terbuka dan bisa masuk.

---

## 4. Menjalankan sebagai layanan otomatis (disarankan)

### 4.1 macOS (server kantor berbasis Mac)

```bash
bash deploy/install-macos.sh
```

Skrip memasang dua layanan `launchd` untuk user saat ini:

| Layanan | Label | Fungsi |
|---|---|---|
| Aplikasi | `com.workshopsakira.sim` | Menjalankan server saat login, otomatis hidup kembali bila crash |
| Backup | `com.workshopsakira.sim.backup` | Menjalankan `deploy/backup.sh` setiap hari pukul 01:00 |

Perintah operasional:

```bash
launchctl print gui/$(id -u)/com.workshopsakira.sim | head -30   # status
tail -f logs/launchd.out.log                                      # log aplikasi
tail -f logs/launchd.err.log                                      # log error
tail -f logs/backup.log                                           # log backup
launchctl kickstart -k gui/$(id -u)/com.workshopsakira.sim        # restart paksa
bash deploy/install-macos.sh --uninstall                          # lepas layanan
```

> macOS 13+ dapat menampilkan notifikasi **Background Items Added**. Aktifkan izinnya di
> *System Settings → General → Login Items → Allow in the Background* (bagian `com.workshopsakira.sim`).
> Komputer server sebaiknya diatur tidak tidur otomatis (*System Settings → Energy/Battery → Prevent automatic sleeping*).

### 4.2 Linux (systemd)

```bash
sudo bash deploy/install-linux.sh
```

Skrip memasang `bengkel-las.service`, `bengkel-las-backup.service`, dan `bengkel-las-backup.timer` (harian 01:00), lalu mengaktifkannya. Default user layanan adalah pemilik folder aplikasi; ubah dengan `sudo APP_USER=nama_user bash deploy/install-linux.sh`.

```bash
systemctl status bengkel-las
journalctl -u bengkel-las -f
systemctl list-timers bengkel-las-backup.timer
sudo bash deploy/install-linux.sh --uninstall
```

> Jika Node dipasang lewat `nvm`, jalankan installer dengan `NODE_BIN=$(command -v node)` (path absolut, karena systemd tidak membaca profil shell).

---

## 5. Akses jaringan lokal (LAN) & firewall

1. Cari IP LAN server:
   - macOS: `ipconfig getifaddr en0` (atau `en1` untuk Wi-Fi).
   - Linux: `hostname -I`.
2. Pastikan `APP_URL` di `.env` memakai alamat tersebut, lalu restart layanan.
3. Dari PC/HP lain di jaringan kantor, buka `http://<IP-SERVER>:3000/login`.
4. Bila tidak bisa dibuka:
   - macOS: *System Settings → Network → Firewall* → izinkan koneksi masuk untuk `node` (atau matikan firewall untuk jaringan kantor).
   - Linux: `sudo ufw allow 3000/tcp` (atau aturan firewall setara).
5. Disarankan memberi **IP statis/DHCP reservation** untuk server di router agar alamat tidak berubah.
6. Bila di komputer server pernah ada aplikasi lain di port 3000 (mis. server pilot), hentikan aplikasi itu atau ganti `PORT` di `.env` (mis. `3001`), karena `localhost:3000` bisa mengarah ke proses lain. Akses lewat IP LAN selalu menuju server live.

> Untuk akses dari luar kantor, gunakan VPN kantor atau reverse proxy HTTPS (mis. Caddy/Nginx) dan setel `COOKIE_SECURE=true` + `APP_URL=https://...`. Jangan membuka port 3000 langsung ke internet.

---

## 6. Konfigurasi email SMTP

Isi bagian SMTP di `.env` (contoh untuk hosting email dengan domain `workshopsakira.com`):

```dotenv
SMTP_HOST=smtp.hostinger.com        # sesuaikan penyedia email Anda
SMTP_PORT=587
SMTP_SECURE=false                   # true untuk port 465 (SSL/TLS)
SMTP_USER=admin@workshopsakira.com
SMTP_PASS=password_email_anda
MAIL_FROM="Workshop Sakira <admin@workshopsakira.com>"
MAIL_REPLY_TO=admin@workshopsakira.com
```

Restart layanan, lalu uji dengan mengirim penawaran/invoice/digest dari aplikasi. Setiap pengiriman tercatat di menu **Admin → Log Email** (status `sent` / `failed` / `skipped` bila SMTP belum diisi). Selama SMTP kosong, dokumen tetap dapat dicetak dan diunduh sebagai PDF melalui dialog cetak browser.

---

## 7. Nomor WhatsApp

- `WA_NUMBER=6285944000054` di `.env` dipakai untuk tautan `wa.me`/`web.whatsapp.com` (format internasional tanpa `+`/spasi). Tautan ini tetap berfungsi untuk mengirim dokumen manual dari aplikasi.
- Nama perusahaan, alamat, telepon, email, dan nomor tampilan WhatsApp dapat diubah owner di menu **Admin → Pengaturan**.
- Untuk komunikasi dua arah otomatis (pertanyaan masuk, laporan terjadwal, input data dari lapangan), pasang gateway **WAHA** lokal dan **Ollama** seperti di bagian 8. Tidak ada API WhatsApp berbayar.

---

## 8. Integrasi WhatsApp (WAHA lokal) & AI lokal (Ollama)

Integrasi ini bersifat **opsional**: bila `WAHA_URL`/`OLLAMA_MODEL` kosong, aplikasi tetap berjalan normal. Menu baru muncul di sidebar grup **WhatsApp**:

| Menu | Izin | Fungsi |
|---|---|---|
| Kotak Masuk (`/whatsapp`) | `wa:inbox` | Percakapan WhatsApp; balas manual, kirim saran AI, ubah status, penugasan, matikan/aktifkan AI per percakapan |
| Draft Data (`/whatsapp/drafts`) | `wa:inbox` | Draft data dari WhatsApp (stok, biaya, laporan lapangan, survei, lead); **disetujui/ditolak manusia** sebelum mengubah data |
| Kontak (`/whatsapp/kontak`) | lihat `wa:inbox`, ubah `wa:manage` | Pemetaan nomor ke tipe Internal/Pelanggan/Supplier, blokir/aktifkan, catatan |
| Laporan (`/whatsapp/laporan`) | `wa:manage` | Jadwal laporan otomatis (digest, aging AR/AP, stok menipis), pratinjau, kirim sekarang, riwayat |
| Gateway & AI (`/whatsapp/gateway`) | `wa:manage` | Status WAHA, URL webhook, QR login, konfigurasi `.env`, tes kirim |

Peran dengan `wa:inbox`: owner, sales, finance, purchasing, gudang, supervisor, qc, akuntan. Peran dengan `wa:manage`: owner, sales, finance.

### 8.1 Prinsip: AI membaca, engine menghitung, manusia menyetujui

- **Pertanyaan read-only** dari kontak **Internal** (stok, status/biaya proyek, piutang, utang, laporan manajemen, bantuan) dijawab otomatis oleh AI/aturan.
- **Data masuk** (stok masuk/keluar + harga, biaya langsung proyek, laporan lapangan, survei, lead) **tidak langsung mengubah data**. Sistem membuat **draft** (`WAD-…`) berstatus `pending`; staf menyetujui/menolak di menu **Draft Data**. Saat disetujui, engine deterministik yang sama dengan aplikasi (mutasi stok, HPP rata-rata, jurnal seimbang, biaya proyek, laporan lapangan, survei/lead) yang menerapkannya dalam satu transaksi + audit `RED_LINE`. Penolakan wajib beralasan dan pengirim diberi tahu via WhatsApp.
- **Nomor belum dikenal** hanya boleh membuat draft **lead** (permintaan penawaran). Pertanyaan lain dari non-internal dieskalasi ke manusia (tidak ada data internal yang bocor).
- **Data kurang / item ambigu** → sistem membalas klarifikasi otomatis (tanpa membuat draft).
- **Perlu manusia** → percakapan ditandai `Perlu dijawab`, email notifikasi dikirim ke alamat admin (bila SMTP aktif), dan AI menyiapkan **saran balasan** yang tidak dikirim otomatis; petugas dapat menekan **Kirim Saran AI** atau membalas manual.
- **AI per percakapan bisa dimatikan**; semua pesan berikutnya dieskalasi manual.

### 8.2 Memasang Ollama (AI lokal)

1. Pasang Ollama di server (unduh dari situs resmi Ollama, atau `brew install ollama` di macOS). Pastikan layanan berjalan di `http://127.0.0.1:11434`.
2. Unduh model, misalnya:
   ```bash
   ollama pull qwen3.5-4b-64k:latest    # sesuaikan dengan model yang tersedia di server Anda
   ollama list
   ```
3. Isi `.env` aplikasi: `OLLAMA_URL=http://127.0.0.1:11434`, `OLLAMA_MODEL=qwen3.5-4b-64k:latest`, `OLLAMA_TIMEOUT_MS=45000`, lalu restart aplikasi.
4. Cek log startup: harus muncul `AI lokal (Ollama): AKTIF (...)`. Halaman **WhatsApp → Gateway & AI** juga menampilkan model & URL.
5. Bila Ollama mati/timeout, permintaan AI dilewati (ada jeda backoff 60 detik) dan klasifikasi memakai aturan deterministik; pesan tetap diproses.

> Aplikasi memakai endpoint native Ollama `POST /api/chat` (`stream:false`, `think:false`) dan **tidak** memakai parameter `format:"json"` (tidak didukung semua model). Model kecil 4B cukup untuk klasifikasi; jangan mengandalkan AI untuk angka—semua nominal dihitung engine.

### 8.3 Memasang WAHA (opsional, butuh Docker)

WAHA (WhatsApp HTTP API) adalah gateway self-hosted yang tertaut ke WhatsApp Web. Langkah pemasangan (contoh dengan Docker):

1. Buat folder khusus dan kredensial WAHA:
   ```bash
   mkdir -p ~/waha && cd ~/waha
   docker run --rm -v "$(pwd)":/app/env devlikeapro/waha init-waha /app/env
   ```
   Perintah ini menghasilkan `~/waha/.env` berisi `WAHA_API_KEY` dan password dashboard. Catat nilainya; perlakukan seperti kata sandi.
2. Jalankan WAHA **hanya di loopback** (`127.0.0.1:3001`) dengan sesi tersimpan di volume:
   ```bash
   docker run -d --name waha --restart unless-stopped \
     --env-file ~/waha/.env \
     -v ~/waha/sessions:/app/.sessions \
     -p 127.0.0.1:3001:3000 \
     devlikeapro/waha
   ```
   - **Mac Apple Silicon** gunakan image `devlikeapro/waha:arm`.
   - Jangan membuka port 3001 ke internet publik; cukup diakses aplikasi di mesin yang sama.
3. Buka dashboard `http://127.0.0.1:3001/dashboard`, masuk dengan kredensial dari `~/waha/.env`, buat/start sesi **`default`**.
4. Scan QR dari **WhatsApp nomor perusahaan** (Perangkat tertaut). Bisa juga lewat tombol **Tampilkan QR Login** di menu **WhatsApp → Gateway & AI** setelah aplikasi terhubung ke WAHA. Tunggu status sesi **WORKING**.
5. Isi `.env` aplikasi:
   ```dotenv
   WAHA_URL=http://127.0.0.1:3001
   WAHA_SESSION=default
   WAHA_API_KEY=<sama dengan WAHA_API_KEY di ~/waha/.env>
   WA_WEBHOOK_SECRET=<hasil: openssl rand -hex 24>
   WA_WEBHOOK_SYNC=false
   ```
   Restart aplikasi. Log startup harus menampilkan `WhatsApp (WAHA): ...` dan `webhook: aktif`.
6. Pasang **URL webhook** yang tampil di **WhatsApp → Gateway & AI** ke WAHA, pilih event **`message`**:
   - URL: `http://<APP_URL>/webhooks/waha/<WA_WEBHOOK_SECRET>` (mis. `http://192.168.1.6:3000/webhooks/waha/…`).
   - Bila WAHA di Docker tidak dapat menjangkau IP LAN server, gunakan `http://host.docker.internal:3000/...` (Mac/Windows) atau alamat host yang dapat dirutekan dari container.
   - Alternatif lewat variabel lingkungan container: `-e WHATSAPP_HOOK_URL="http://host.docker.internal:3000/webhooks/waha/<secret>" -e WHATSAPP_HOOK_EVENTS=message`.
7. Di halaman **Gateway & AI**, klik **Tes Kirim Pesan** ke nomor staf. Pesan harus masuk dan tercatat `Terkirim` di percakapan.
8. **Kontak internal**: daftarkan nomor staf yang boleh bertanya data di menu **Kontak WA** (tipe *Internal*) atau isi `WA_INTERNAL_NUMBERS=62812…,62813…` di `.env` (nomor otomatis bertipe Internal saat pertama menghubungi).
9. **Laporan otomatis**: buka **WhatsApp → Laporan Terjadwal**. Empat jadwal bawaan (nonaktif): digest manajemen (17:00 Senin–Jumat), aging piutang (08:00), aging utang (08:05), stok menipis (07:30 harian). Isi nomor penerima, aktifkan, atau uji dengan **Kirim Sekarang**. Penjadwal berjalan di dalam proses server (cek tiap 60 detik, zona Asia/Jakarta, sekali per hari); `WA_SCHEDULER_ENABLED=false` mematikannya. Setiap pengiriman tercatat di riwayat (`wa_schedule_runs`) dengan status `sent`/`failed`/`skipped`.

**Keamanan & risiko:**
- Endpoint webhook publik `/webhooks/waha/<secret>` hanya menerima `POST` dengan rahasia cocok (perbandingan timing-safe). Tanpa `WA_WEBHOOK_SECRET` endpoint mengembalikan 503; rahasia salah 401. Ganti rahasia bila pernah bocor, lalu perbarui di WAHA.
- **WAHA terhubung lewat WhatsApp Web (tidak resmi).** Ada risiko nomor dibatasi/diblokir WhatsApp. Gunakan nomor khusus operasional, bukan nomor pribadi utama, dan patuhi kebijakan WhatsApp.
- Webhook memproses `event: message` (juga `message.any`/`message.received`), mengabaikan pesan dari diri sendiri, grup, status/broadcast/newsletter, serta menduplikasi pesan berdasarkan ID WAHA (`wa_messages.wa_message_id`).

### 8.4 Contoh perintah WhatsApp

Kontak Internal dapat mengirim:

- `cek stok KAWAT-LAS-LB52` · `status proyek PRJ-2026-001` · `biaya proyek PRJ-2026-001`
- `cek piutang` · `cek utang supplier` · `laporan hari ini` · `menu`
- `stok masuk KAWAT-LAS-LB52 10 @ 25000` → draft stok masuk
- `stok keluar KAWAT-LAS-LB52 2 untuk PRJ-2026-001` → draft stok keluar (COGS proyek)
- `biaya transport Rp 150.000 proyek PRJ-2026-001` → draft biaya langsung
- `laporan lapangan PRJ-2026-001 progres 60%, pekerjaan: pemasangan rangka, 4 pekerja, cuaca cerah` → draft laporan lapangan
- `survei lokasi Cibinong, kanopi 6x8x3 m` → draft survei + lead

Nomor belum dikenal: `halo, saya butuh bikin kanopi baja ringan di Bogor` → draft lead.

### 8.5 Troubleshooting WhatsApp & AI

| Gejala | Pemeriksaan / solusi |
|---|---|
| Halaman gateway: **belum dikonfigurasi** | `WAHA_URL` kosong di `.env` atau server belum di-restart. Pengiriman tetap tercatat `Dilewati` |
| Gateway `unreachable`/`error` | Pastikan container WAHA hidup (`docker ps`, `docker logs waha`), port 3001 hanya di `127.0.0.1`, `WAHA_API_KEY` sama |
| Sesi WAHA `no_session` / tidak `WORKING` | Buat/start sesi `default` di dashboard WAHA lalu scan QR ulang dari WhatsApp (Perangkat tertaut) |
| Webhook dibalas 401 | Rahasia di URL WAHA tidak sama persis dengan `WA_WEBHOOK_SECRET` di `.env` aplikasi |
| Webhook dibalas 503 | `WA_WEBHOOK_SECRET` kosong; isi lalu restart aplikasi |
| Pesan masuk tidak diproses | Cek log server (`logs/server.log`/`launchd.err.log`); pastikan WAHA dapat menjangkau URL webhook (Docker → `host.docker.internal`), event `message` terpasang, dan firewall mengizinkan port 3000 |
| Balasan berstatus **Dilewati** | WAHA belum aktif/terkonfigurasi; pesan tercatat untuk audit, tidak terkirim ke WhatsApp |
| AI tidak memberi saran / klasifikasi hanya "rule" | Cek `ollama list`, `curl http://127.0.0.1:11434/api/tags`, `OLLAMA_MODEL` di `.env`; bila Ollama mati sistem memakai aturan deterministik (saran AI bisa kosong) |
| Nomor tampil `@lid` tanpa nomor telepon | Gateway belum mengirim nomor alternatif di payload; minta pengirim mengirim pesan ulang atau balas manual, lalu petakan kontak |
| Laporan terjadwal tidak terkirim | Pastikan jadwal **aktif** dan punya penerima; `WA_SCHEDULER_ENABLED` bukan `false`; cek riwayat di menu Laporan dan log server |

---

## 9. Backup & restore

### 9.1 Backup

- Otomatis: daily pukul 01:00 (launchd/systemd) → `backups/bengkel_live-YYYYMMDD-HHMMSS.dump` (retensi 30 hari, file mode 600). Backup mencakup seluruh database, termasuk tabel WhatsApp (`wa_contacts`, `wa_conversations`, `wa_messages`, `wa_drafts`, `wa_schedules`, `wa_schedule_runs`). Sesi WAHA (`~/waha/sessions`) dan model Ollama berada di luar database: keduanya tidak wajib di-backup (sesi bisa ditautkan ulang via QR; model bisa diunduh ulang), tetapi simpan salinan `~/waha/.env` dan `.env` aplikasi di tempat aman.
- Manual kapan saja (mis. sebelum upgrade):

```bash
npm run db:backup
# atau: BACKUP_RETENTION_DAYS=60 bash deploy/backup.sh
```

Ubah tujuan/retensi lewat `.env`: `BACKUP_DIR=/path/backup`, `BACKUP_RETENTION_DAYS=30`.

**Salin backup ke luar server** secara berkala (flashdisk/Google Drive/NAS), karena backup di disk yang sama tidak melindungi dari kerusakan perangkat. Simpan juga salinan `.env` di tempat aman terpisah (berisi kredensial database & SMTP). `backups/` dan `.env` tidak boleh dibagikan.

### 9.2 Restore

```bash
# 1) Hentikan aplikasi
launchctl bootout gui/$(id -u)/com.workshopsakira.sim    # macOS
# sudo systemctl stop bengkel-las                        # Linux

# 2) Pulihkan (ketik RESTORE saat diminta konfirmasi)
bash deploy/restore.sh backups/bengkel_live-20261222-010000.dump

# 3) Jalankan lagi aplikasi
bash deploy/install-macos.sh                             # atau: sudo systemctl start bengkel-las
```

Uji coba restore tanpa menyentuh data produksi: buat database kosong lain lalu jalankan dengan `DATABASE_URL` yang di-override.

```bash
createdb -O bengkel_app bengkel_live_uji
DATABASE_URL=postgresql://bengkel_app:PASSWORD@127.0.0.1:5432/bengkel_live_uji \
  bash deploy/restore.sh --yes backups/bengkel_live-20261222-010000.dump
dropdb bengkel_live_uji
```

---

## 10. Operasional harian

| Kebutuhan | Perintah / menu |
|---|---|
| Tambah pengguna | `npm run user:create -- <username> "<Nama Lengkap>" <email> <role[,role]>` → password acak tampil sekali |
| Owner lupa password / buka kunci login | `npm run user:reset-password -- <username>` |
| Ubah profil / ganti password | Menu **Akun** (semua pengguna) |
| Nonaktifkan pengguna | **Admin → Pengguna** (owner) |
| Lihat aktivitas | **Audit Log** (tidak dapat diubah/dihapus) |
| Log email keluar | **Admin → Log Email** |
| Pengaturan perusahaan & penomoran | **Admin → Pengaturan** |

Role tersedia: `owner`, `sales`, `estimator`, `engineer`, `purchasing`, `gudang`, `supervisor`, `qc`, `finance`, `akuntan`. Owner memiliki seluruh izin; role lain dibatasi matriks izin (mis. gudang boleh menyesuaikan stok tetapi tidak bisa posting jurnal manual atau mengelola pengguna).

Alur kerja lengkap (24 langkah): Lead/Inquiry → Kualifikasi → Survei → Proyek → BOM → Estimasi → Penawaran → Persetujuan Owner → Kirim → Terima → Kontrak → Invoice termin (DP/Termin II/III/Retensi) → Pembayaran & penagihan (AR) → Purchase Request → Purchase Order → Penerimaan Barang → Faktur Supplier (3-way match) → Pembayaran Supplier (AP) → Work Order & produksi → Inspeksi QC → NCR → Laporan lapangan → Punch list → BAST → Biaya proyek & material → Jurnal, periode akuntansi, laporan (Neraca Saldo, Laba Rugi, Arus Kas, Profitabilitas Proyek, Digest manajemen).

---

## 11. Upgrade aplikasi

```bash
cd /Users/hsk/bengkel-las/live
npm run db:backup                         # 1. selalu backup dulu
# 2. ganti kode dengan versi baru (tanpa menimpa .env dan backups/)
npm ci
npm run db:migrate                        # 3. terapkan skema/migrasi baru (aman dijalankan ulang)
npm run typecheck && npm test             # 4. verifikasi
# 5. restart layanan:
launchctl kickstart -k gui/$(id -u)/com.workshopsakira.sim    # macOS
# sudo systemctl restart bengkel-las                           # Linux
```

---

## 12. Troubleshooting

| Gejala | Pemeriksaan / solusi |
|---|---|
| Halaman tidak terbuka dari PC lain | Cek IP server (`ifconfig`/`hostname -I`), `HOST=0.0.0.0`, firewall port 3000, satu jaringan Wi-Fi/LAN |
| `localhost:3000` menampilkan aplikasi lain | Ada proses lain di port 3000; akses lewat IP LAN atau ubah `PORT` |
| Server gagal start: `EADDRINUSE` | Port dipakai proses lain → `lsof -nP -iTCP:3000 -sTCP:LISTEN` atau ganti `PORT` |
| `database belum siap` / gagal konek DB | Pastikan PostgreSQL berjalan (`pg_isready`), `DATABASE_URL` benar, password cocok |
| Email tidak terkirim | Periksa `.env` SMTP lalu restart; lihat **Admin → Log Email** untuk pesan error; pastikan `MAIL_FROM` diizinkan penyedia email |
| Lupa password owner | `npm run user:reset-password -- admin` (server tidak perlu dihentikan) |
| Terkunci karena salah password 5× | Tunggu 15 menit, atau reset password dengan perintah di atas |
| Layanan launchd tidak mau start | Lihat `logs/launchd.err.log`; pastikan path `node` di plist benar (`command -v node`) |
| Backup tidak muncul | Lihat `logs/backup.log` / `logs/backup.err.log`; pastikan `pg_dump` ada di `PATH` layanan |
| **Halaman Gateway: belum dikonfigurasi** | `WAHA_URL` kosong di `.env` atau server belum di-restart. Pengiriman tetap tercatat `Dilewati` |
| **Gateway `unreachable`/`error`** | Pastikan container WAHA hidup (`docker ps`, `docker logs waha`), port 3001 hanya di `127.0.0.1`, `WAHA_API_KEY` sama |
| **Sesi WAHA `no_session` / tidak `WORKING`** | Buat/start sesi `default` di dashboard WAHA lalu scan QR ulang dari WhatsApp (Perangkat tertaut) |
| **Webhook dibalas 401** | Rahasia di URL WAHA tidak sama persis dengan `WA_WEBHOOK_SECRET` di `.env` aplikasi |
| **Webhook dibalas 503** | `WA_WEBHOOK_SECRET` kosong; isi lalu restart aplikasi |
| **Pesan masuk tidak diproses** | Cek log server (`logs/server.log`/`launchd.err.log`); pastikan WAHA dapat menjangkau URL webhook (Docker → `host.docker.internal`), event `message` terpasang, dan firewall mengizinkan port 3000 |
| **Balasan berstatus `Dilewati`** | WAHA belum aktif/terkonfigurasi; pesan tercatat untuk audit, tidak terkirim ke WhatsApp |
| **AI tidak memberi saran / klasifikasi hanya `rule`** | Cek `ollama list`, `curl http://127.0.0.1:11434/api/tags`, `OLLAMA_MODEL` di `.env`; bila Ollama mati sistem memakai aturan deterministik (saran AI bisa kosong) |
| **Nomor tampil `@lid` tanpa nomor telepon** | Gateway belum mengirim nomor alternatif di payload; minta pengirim mengirim pesan ulang atau balas manual, lalu petakan kontak |
| **Laporan terjadwal tidak terkirim** | Pastikan jadwal **aktif** dan punya penerima; `WA_SCHEDULER_ENABLED` bukan `false`; cek riwayat di menu Laporan dan log server |

---

## 13. Checklist go-live

- [ ] `npm ci`, `npm run db:migrate`, `npm run db:seed` selesai tanpa error
- [ ] Password awal owner dicatat, login pertama memaksa ganti password
- [ ] `.env`: `APP_SECRET` acak, password DB kuat, `APP_URL` = alamat LAN, mode file 600
- [ ] SMTP diisi dan diuji kirim (penawaran/invoice/digest tercatat `sent`)
- [ ] Pengaturan perusahaan & nomor WA diverifikasi owner di **Admin → Pengaturan**
- [ ] Pengguna dan role dibuat (`npm run user:create`), akun uji coba tidak dipakai di produksi
- [ ] Layanan otomatis terpasang (`launchd`/`systemd`) dan hidup setelah restart komputer
- [ ] Backup harian berjalan dan **salinan backup disimpan di luar server**
- [ ] Uji restore ke database terpisah berhasil
- [ ] Aplikasi diakses dari PC/HP lain di LAN
- [ ] *(Bila memakai WhatsApp)* WAHA berjalan di `127.0.0.1:3001`, sesi `default` **WORKING**, URL webhook + event `message` terpasang, tes kirim berhasil, dan kontak staf sudah bertipe **Internal**
- [ ] *(Bila memakai AI lokal)* Ollama berjalan, model di `OLLAMA_MODEL` terunduh, log startup menampilkan `AI lokal (Ollama): AKTIF`; saran balasan & klasifikasi teruji
- [ ] Jadwal laporan WhatsApp yang diinginkan sudah aktif dengan nomor penerima yang benar; nomor operasional dipahami berisiko pembatasan WhatsApp (WAHA tidak resmi)
