# Tahap 01 · CRM awal

## Analisis · 25 Desember 2026

- [x] Telusuri PRD bagian 5–6 dan prototipe CRM.
- [x] Temukan semua jalur pembuatan lead. Form sales dan draf WhatsApp yang disetujui sama-sama menulis ke leads. Kontak baru dapat muncul melalui draf survei.
- [x] Tinjau konversi. Pemeriksaan status dan proyek sebelumnya berlangsung sebelum transaksi. Dua permintaan bersamaan berpotensi membuat dua pelanggan dan proyek.
- [x] Identifikasi pembatasan akses. Izin lead:manage dimiliki sales dan owner.

## Rancangan

- [x] Jadikan setiap lead aktif sumber satu tugas awal. Gunakan pemicu database untuk mencakup semua jalur masuk dan migrasi ulang yang aman. Tidak ada pengiriman otomatis.
- [x] Pisahkan profil CRM dari master pelanggan. Tautkan otomatis hanya melalui customer_id yang sudah pasti. Jangan menggabungkan orang berdasarkan kemiripan nama atau nomor.
- [x] Serialkan konversi dengan kunci baris dan periksa ulang status di dalam transaksi. Konversi atau pembatalan menghentikan tugas aktif.
- [x] Tambah migrasi, antrean berizin, tindakan ambil dan jadwal ulang beserta catatan.
- [x] Uji migrasi berulang, alur perubahan status, akses dan persaingan transaksi pada PostgreSQL terisolasi.
- [x] Verifikasi tipe dan regresi. Catat hasil dan batas implementasi.

## Implementasi

- [x] [Migrasi 007](../../live/schema/007_crm.sql) menambah crm_profiles dan crm_followups. Lead lama dipetakan tanpa mengirim pesan. Satu tugas awal per lead, termasuk lead baru dari jalur draf WA setelah disetujui. Filter status mengeluarkan lead batal atau dikonversi dari antrean aktif.
- [x] [Modul CRM](../../live/src/server/modules/crm.ts) menyediakan pencarian, filter per profil, daftar aktif, milik saya, belum ditugaskan, terlambat, hari ini, serta riwayat. Halaman menampilkan 50 entri dan tautan ke halaman berikutnya.
- [x] [Navigasi](../../live/src/server/ui.ts) dan [registrasi rute](../../live/src/server/routes/index.ts) menambahkan /crm. Sales dan owner dapat melihat antrean tim. Hanya pemegang tugas bisa menjadwalkan ulang. Owner dapat memindahkan tugas ke sales atau owner aktif tanpa mengubah tenggat. Perubahan dan audit menggunakan transaksi yang sama.
- [x] [Konversi lead](../../live/src/server/modules/sales.ts) memeriksa ulang prospek, proyek dan survei di bawah kunci transaksi. Konversi berulang membuka proyek yang sudah ada. Pembatalan dan kualifikasi memakai kondisi status saat penulisan.
- [x] Tenggat awal memakai 15 menit kerja sejak lead dibuat. Senin–Jumat 08.00–17.00 dan Sabtu 08.00–15.00 WIB mengacu pada [jam bengkel](../../web/README.md). Tanggal lama sengaja tidak diubah menjadi hari ini. Filter terlambat dapat memuat banyak lead lama.

## Verifikasi · 25 Desember 2026

| Pemeriksaan | Hasil |
|---|---|
| npm --prefix live run typecheck | Lulus. TypeScript memeriksa src, skrip integrasi dijalankan terpisah. |
| npm --prefix live test | Lulus 115 tes dalam 25 berkas, termasuk [8 tes CRM](../../live/src/server/modules/crm.test.ts). Peringatan kompatibilitas konfigurasi Vitest dengan pemuat Vite mendatang masih ada. |
| [Integrasi HTTP dan PostgreSQL](../../live/scripts/test-crm.ts) | Lulus di PostgreSQL 17.11. Skema 001–006, satu lead sebelum migrasi, kemudian 007 dua kali. Jumlah profil dan tugas tetap satu. Sabtu 14.55 menghasilkan tenggat Senin 08.10 WIB. |
| Akses dan konflik | Gudang dan token CSRF salah mendapatkan HTTP 403. Dua pengambil bersamaan hanya menghasilkan satu klaim. Revisi lama ditolak. Pengalihan oleh sales ditolak, owner berhasil, pemilik lama tidak dapat mengedit. |
| Konversi | Dua POST bersamaan kembali ke proyek yang sama. Tepat satu pelanggan dan satu proyek. Kebutuhan baru dengan customer_id yang sama mempertahankan satu profil dan membuat tugas kedua. Pembatalan dan konversi tidak tampil di antrean aktif. |

Lingkungan uji pertama gagal membuat shared memory dan mengakses soket dari sandbox. Pengujian kemudian memakai proses lokal terisolasi dengan izin eksekusi di luar sandbox. Pengujian negatif menghasilkan log penolakan yang disengaja. PostgreSQL uji dihentikan setelah pengujian. Tidak ada deploy atau migrasi database operasional.

### Menjalankan ulang dari folder workshop

Gunakan PostgreSQL lokal khusus pengujian. Skrip membuat database baru setiap kali dijalankan. Cluster sementara tidak boleh digunakan bersama data perusahaan.

~~~sh
mkdir -p .local
TEST_DIR=$(mktemp -d "$PWD"/.local/sakira-dev.XXXXXX)
initdb -D "$TEST_DIR/pg" -U postgres -A trust --encoding=UTF8 --locale=C
pg_ctl -D "$TEST_DIR/pg" -l "$TEST_DIR/pg.log" -o "-k $TEST_DIR -p 54587 -c listen_addresses=''" start
CRM_TEST_SOCKET="$TEST_DIR" live/node_modules/.bin/tsx live/scripts/test-crm.ts
pg_ctl -D "$TEST_DIR/pg" stop -m fast
~~~

## Belum dirilis

- [ ] Uji pada salinan data lama. Periksa duplikasi dengan kueri di bawah. Jika ada hasil, rekonsiliasi dengan owner sebelum membuat indeks unik. Migrasi tidak menghapus catatan ganda.
- [ ] Uji tampilan ponsel dan desktop bersama sales. Konfirmasi jam kerja, hari libur, serta aturan akses antarpetugas.
- [ ] Lengkapi tahap 02–03. Saat ini profil belum otomatis dibuat dari setiap pesan mentah. Belum ada penyatuan lintas kanal, penghentian kontak, pemindahan janji ke proyek, eskalasi atau jadwal H+1/H+3 otomatis.
- [ ] Sebelum rilis, simpan cadangan teruji, jalankan migrasi pada lingkungan tujuan sebelum mengaktifkan kode baru, periksa jumlah dan tenggat tugas, lalu uji akses owner dan sales. Jika gagal, hentikan rilis dan gunakan aplikasi sebelumnya. Pertahankan tabel tambahan untuk pemeriksaan. Jangan menghapus riwayat CRM.

~~~sql
SELECT lead_id, count(*) FROM projects
WHERE lead_id IS NOT NULL
GROUP BY lead_id HAVING count(*) > 1;
~~~
