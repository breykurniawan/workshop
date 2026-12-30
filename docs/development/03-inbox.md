# Tahap 03 · Kotak masuk WA dan email

Status implementasi awal K02, K03 dan K07; navigasi halaman pesan dan uji akses browser selesai. Belum dirilis.

## Alur dan akses

- Terapkan [010_project_messages.sql](../../live/schema/010_project_messages.sql) setelah 009. Buka CRM & Follow-up → Batal & dikonversi → Pesan proyek. [Halaman riwayat](../../live/src/server/modules/project-messages.ts) hanya tersedia untuk owner dan petugas CRM terkait.
- Email keluar harus merujuk penawaran proyek dan alamat master terverifikasi. Tampilkan cuplikan sesuai log, termasuk percobaan gagal atau dilewati. Status terkirim tidak membuktikan pesan telah dibaca.
- Hanya owner yang dapat meninjau dan menautkan pesan WhatsApp dari kontak pelanggan aktif dengan nomor terverifikasi dan ID pelanggan yang sama. Pastikan isi pesan menyebut pekerjaan yang dimaksud. Jangan memilih berdasarkan nama. Pemilihan eksplisit berlaku juga ketika hanya ada satu proyek.
- Satu pesan WA hanya boleh masuk satu proyek. Tautan dan pelepasan dicatat di audit. Pencabutan verifikasi menyembunyikan pesan terkait. Tidak ada pengiriman pesan dari halaman ini.

## Pengujian dan pekerjaan tersisa

- [x] Pemeriksaan tipe dan 115 tes Vitest lulus. [Skenario integrasi](../../live/scripts/identity-cases.ts) lulus di PGlite dengan dua proyek, nomor belum diverifikasi, akses sales tanpa penugasan, pesan yang sama ditautkan ulang, isi HTML, email gagal, pelepasan tautan dan audit.
- [x] Implementasikan pembacaan IMAP manual dan terjadwal, posisi per folder dan pemantauan owner. Empat tes simulasi Python lulus.
- [x] Uji migrasi 011 di PGlite, termasuk deduplikasi, balasan berantai, penyaringan balasan otomatis dan pemulihan posisi setelah gagal sinkronisasi.
- [x] Uji di PGlite bahwa penawaran tetap berstatus disetujui saat SMTP dilewati dan permintaan ditolak saat pengiriman sedang berjalan.
- [x] Pengguna mengonfirmasi uji ulang browser prototipe untuk inventori, alur bisnis, HR dan onsite. Daftar overflow pada lebar 390 piksel kosong.
- [x] Konfirmasi hasil PostgreSQL native dan browser CRM live setelah migrasi 011. Pada 25 Desember 2026, `bash tests/native.sh live` lulus: migrasi 001–011, pemulihan `pg_dump`/`pg_restore`, HTTP CRM, serta browser identitas.
- [x] Periksa akses owner dan sales di halaman pesan proyek melalui browser. [Uji browser pesan proyek](../../tests/messages.cjs) lulus: owner dapat membuka riwayat dan kandidat, menautkan lalu melepas pesan; sales yang ditugaskan hanya melihat riwayat tanpa tombol tautan; sales yang tidak ditugaskan mendapat halaman 400.
- [x] Tambahkan navigasi untuk riwayat di atas 100 pesan tertaut dan 50 kandidat WhatsApp. Halaman pesan memakai `start` untuk riwayat (100 baris) dan `pstart` untuk kandidat WA (50 baris), saling mempertahankan posisi halaman lain. Uji memakai 106 pesan riwayat dan 56 kandidat lulus di PostgreSQL native.
- [x] K08/K17: Fixed alasan pengingat reason text from 'Permintaan berhenti dihubungi' to 'Kontak berhenti dihubungi' in `live/src/services/crm-inbox.ts` to match DB trigger output.
- [x] K18 — Perbaiki parameter kanal pada kueri penawaran dan normalisasi tanggal SQL. Hapus kueri debug yang mencari kolom id pada crm_followups dengan ID penawaran. Kunci tabel ini adalah lead_id.
- [x] Pisahkan pengujian janji aktif dari janji yang sudah jatuh tempo. Setelah masa tunggu berakhir, dua penjadwal harus menghasilkan tepat satu draf.
- [ ] Validasi koneksi TLS dan sinkronisasi dengan mailbox uji pada hosting sendiri — tidak dapat diselesaikan tanpa akses/konfigurasi mailbox uji nyata; jangan klaim selesai.
- [ ] Verifikasi: `startFakeSmtp()` dalam test, pembacaan IMAP `syncFolder`, dan route `/quotes/:id/send`/`/invoices/:id/send-email` dengan env fake SMTP.
- [ ] Simpan draf per petugas, kasus dan kanal — perlu verifikasi setelah assertion K06–K19 lulus.
- [ ] Ulangi K01–K19 termasuk pengingat, pembatalan, eskalasi dan pengiriman PDF pada PostgreSQL native dengan migrasi 012.
- Pada 26 Desember 2026, pemeriksaan tipe termasuk scripts, 141 tes Vitest dan 4 tes Python IMAP lulus. Tes baru memakai simulasi database. Uji native terhenti saat initdb ditolak membuat shared memory dan Chrome berhenti dengan SIGABRT.
- Jika perlu kembali ke aplikasi sebelumnya, pertahankan tabel referensi dan audit. Pesan asli tetap berada di wa_messages dan email_log.

## Halaman pesan proyek

- [project-messages.ts](../../live/src/server/modules/project-messages.ts) membatasi riwayat 100 baris per halaman dan kandidat WhatsApp 50 baris per halaman. Tautan `Sebelumnya`/`Berikutnya` mempertahankan halaman kanal lainnya; nilai `start` atau `pstart` yang tidak valid diabaikan dan dibulatkan ke kelipatan ukuran halaman.
- Halaman ini tidak mengubah cakupan akses: owner melihat semua proyek, sales hanya proyek yang tugasnya ditugaskan kepadanya. Tombol tautkan dan lepas tautan hanya dirender untuk owner dan tetap diperiksa di server.

## IMAP hosting sendiri · migrasi 011

1. Jalankan migrasi hingga [011_imap.sql](../../live/schema/011_imap.sql) sebelum memakai kode baru. Pastikan Python 3.10+ tersedia pada komputer server. [Pembaca IMAP](../../live/scripts/imap_reader.py) memakai pustaka standar.
2. Gunakan satu mailbox khusus CRM yang boleh dibaca owner. Di live/.env isi IMAP_HOST dengan nama host sertifikat, IMAP_PORT=993, IMAP_USER dan IMAP_PASS. Isi IMAP_SENT_FOLDER dengan nama folder terkirim dari penyedia bila dibutuhkan. Gunakan nama folder ASCII. IMAP_PYTHON bisa berupa lokasi absolut executable Python. Jangan tempel kredensial dalam dokumentasi atau chat.
3. Mulai dengan IMAP_INTERVAL_MINUTES=0 dan mulai ulang server. Owner membuka CRM & Follow-up → Email CRM → Sinkronkan sekarang. Periksa waktu sukses tiap folder. Satu putaran membaca maksimum 20 email per folder dari UID paling awal yang belum diproses. Bila masih ada pesan, ulangi atau atur interval 1–1440 menit pada satu instance server lalu mulai ulang. TLS langsung dengan pemeriksaan sertifikat wajib. STARTTLS port 143 belum didukung.
4. Uji memakai akun fiktif. Verifikasi email master di Identitas & izin, lalu uji balasan penawaran dengan subjek berbeda. Pengiriman penawaran memerlukan SMTP aktif dan alamat terverifikasi. Jika SMTP dilewati atau gagal, dokumen tetap disetujui. Jika status pengiriman menggantung setelah server berhenti, rekonsiliasi folder terkirim dan log sebelum membuka pengiriman ulang.

### Batas dan pemulihan

- [Sinkronisasi](../../live/src/services/imap.ts) memakai UIDVALIDITY dan UID per folder, serta Message-ID per mailbox. Perubahan posisi dan impor berada di transaksi yang sama. Jika koneksi gagal, periksa konfigurasi kemudian ulangi. Menonaktifkan interval menghentikan jadwal setelah restart dan mempertahankan riwayat.
- Hanya rantai In-Reply-To atau References ke penawaran SMTP dengan alamat master terverifikasi dan satu proyek yang muncul otomatis dalam riwayat proyek. Log lama tanpa Message-ID tetap berupa cuplikan. Pesan tanpa referensi yang cukup masuk filter Perlu pemeriksaan. Header bukan bukti autentikasi pengirim. Tidak ada persetujuan atau transaksi otomatis.
- Folder dibuka hanya baca. Maksimum 2 MB per pesan untuk pemrosesan dan 50.000 karakter teks per isi. HTML dan lampiran tidak ditampilkan. Email terbatas perlu dibaca di klien asal. Klasifikasi otomatis dan gagal kirim menggunakan header dan pola umum. Belum ada pembatalan tugas atau eskalasi otomatis.
- Jalankan `python3 -B live/scripts/test_imap.py` dari workshop untuk uji IMAP simulasi. Pengujian ini tidak membuat koneksi. Migrasi 011 sudah lulus di PGlite dan PostgreSQL native; koneksi TLS dan sinkronisasi dengan mailbox uji masih diperlukan.
