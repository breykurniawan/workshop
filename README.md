# Workshop Sakira • Pengembangan ERP

Seluruh pekerjaan pengembangan berada di folder ini. Jalankan perintah berikut dari folder workshop.

| Tujuan | Lokasi |
|---|---|
| Status dan checklist | [Catatan pengembangan](docs/development/README.md) |
| Kebutuhan | [PRD awal](PRD.md), [PRD v2](PRD-v2.md), [PRD ERP dan AI](PRD-ERP-AI.md) |
| Aplikasi TypeScript dan PostgreSQL | [live](live/README.md) dengan kode di live/src, migrasi di live/schema dan pengujian di live/scripts |
| Prototipe utama | [Buka demo](index.html) |
| Versi awal | [Inbox](inbox-demo.html) dan [ERP](ERP-Sakira.html) |
| Uji prototipe | [Skrip Playwright](tests/prototype.cjs) |

~~~sh
npm --prefix live run typecheck
npm --prefix live test
node tests/prototype.cjs
~~~

Gunakan basis data pengembangan terpisah. Contoh konfigurasi di live/.env.example memakai port 3100 dan database bengkel_workshop_dev. Jangan gunakan kredensial operasional. Panduan aplikasi lama di live/README.md dan skrip deployment adalah referensi untuk peninjauan sebelum rilis. Folder web dan pilot hanya menyimpan dokumen referensi.

## Email CRM

[Konfigurasi IMAP hosting sendiri dan pengujian](docs/development/03-inbox.md). Sinkronisasi terjadwal nonaktif secara bawaan.

## Pengujian PostgreSQL native dan browser

Dari folder workshop, jalankan di Terminal macOS atau Linux dengan Node 22+, paket live, PostgreSQL (`initdb` dan `pg_ctl` di PATH), Playwright dan Chrome atau Chromium. Untuk memasang Playwright secara lokal bila belum tersedia, jalankan `npm install --prefix tests --no-save --package-lock=false playwright@1.62.1`. Bila perlu jalankan `tests/node_modules/.bin/playwright install chromium` atau atur `CHROME_BIN` ke lokasi Chrome.

~~~sh
npm --prefix live run test:native
~~~

Untuk menjalankan satu bagian, pilih perintah berikut.

| Perintah | Cakupan |
|---|---|
| `bash tests/native.sh postgres` | HTTP CRM, migrasi pelanggan fiktif, pencadangan dan pemulihan dengan pg_dump, createdb dan pg_restore |
| `bash tests/native.sh live` | Migrasi dan pemulihan, HTTP CRM, layar identitas serta akses owner/sales ke pesan proyek di browser |
| `bash tests/native.sh browser` | Prototipe statis di Playwright |

 [Skrip](tests/native.sh) membuat cluster privat di folder sementara dengan soket Unix tanpa port TCP PostgreSQL, menjalankan pengujian HTTP di loopback lalu menghentikan dan membersihkan cluster. Pengujian browser memakai profil sementara untuk prototipe. Perintah gabungan gagal jika ada bagian yang gagal. Jangan menjalankan sebagai root.

Bila sandbox menolak shared memory, loopback atau peluncuran browser, gunakan Terminal lokal dengan izin normal. Jika proyek disimpan di GitHub, [workflow manual](.github/workflows/native-tests.yml) menyediakan tiga job terpisah melalui Actions → Uji native Sakira → Run workflow. Tidak memerlukan kredensial database perusahaan.

## Prototipe ERP

Buka [index.html](index.html) di browser modern. Tidak diperlukan server, paket npm atau koneksi internet. Bila dipindahkan, salin seluruh folder bersama file CSS dan JavaScript.

## Alur uji

1. Di **Beranda**, buka kartu stok untuk melihat 5 dari 8 batang yang sudah diterima dari pemasok. Stok awal 4 batang membuat saldo fisik menjadi 9 batang. Lanjutkan penerimaan untuk memperbarui kartu stok dan jurnal.
2. Pilih **Pilih skenario → Mulai dari pesan** untuk menelusuri 24 tahap kasus Rina dari WA sampai penutupan. Perubahan skenario mengganti data demo. Beberapa tahap meminta verifikasi bukti. Periksa ulang setelah perubahan nilai.
3. Coba **CRM & Follow-up** untuk mencatat prospek, membuat janji, mengirim balasan simulasi, menandai batal atau mengonversi prospek terkualifikasi. Prospek tambahan sampai pada proyek draf. Hanya Rina memiliki alur produksi lengkap.
4. Pilih **Inspeksi gagal**, catat perbaikan Rp200.000, lakukan inspeksi ulang dan lanjut hingga BAST. Periksa perubahan margin di **Laporan** dan akun terkait di **Bagan akun**.
5. Di **SPPT PBB**, verifikasi dokumen contoh lalu catat pembayaran. Periksa utang PBB dan bank. **Pajak & SPT** memakai data ilustratif terpisah. **Keuangan** menyediakan unduhan jurnal CSV.
6. Pilih peran di bagian atas untuk mengubah fokus beranda. Tekan Ctrl+K atau Cmd+K untuk mencari menu atau dokumen.

## Batas simulasi

Gunakan data fiktif. Data disimpan di localStorage bila browser mengizinkan. Pengaturan privasi atau perubahan lokasi folder dapat menghilangkan akses ke data tersebut. Tidak ada akun sungguhan, pembatasan akses, pengiriman pesan, pemrosesan AI, pembayaran atau pelaporan pajak. Kontrol AI menggunakan teks contoh dan aturan lokal. Harga, jadwal, pajak dan saldo adalah ilustrasi. Proyeksi kas menggunakan asumsi mingguan relatif terhadap tanggal buka.

Sumber kebutuhan ada di [PRD v2](PRD-v2.md) dan [PRD ERP](PRD-ERP-AI.md). Daftar COA merupakan salinan master dan akun tambahan dari migrasi proyek. Dua kode PBB demo hanya contoh. File project.js memuat simulasi kasus Rina dan workshop.js memuat antarmuka, modul pendukung dan penyimpanan.

## SDM & HR

Buka menu **SDM & HR** atau pilih peran **HR** untuk ringkasan kehadiran, cuti dan penggajian. Tambahkan karyawan fiktif, catat absensi lalu sahkan jam lembur. Pengajuan cuti satu hari tidak dapat bertumpuk dengan absensi.

Di **Penggajian**, tinjau absensi sah per bulan, setujui batch dan masukkan nomor bukti pembayaran simulasi. Pilih **Lihat** untuk mencetak rekap atau slip per karyawan. Jurnal mencatat beban saat disetujui, kemudian pembayaran mengurangi utang gaji dan bank. Upah borongan WO-01 tetap terpisah. Tarif, absensi harian dan lembur menggunakan angka contoh sebelum pajak, BPJS dan potongan lain. Pergantian peran hanya mengubah tampilan. Jangan masukkan data pribadi atau gaji asli.

## Inventori

Buka [Inventori](index.html#inventory) atau pilih menu Inventori. Saat pertama kali dimuat, prototipe menambahkan enam SKU stok umum berikut jurnal saldo awal contoh. SKU SK-01 dan PO-01 tetap khusus proyek Rina. Nilai persediaan di beranda merupakan gabungan kedua kelompok. Jumlah fisik per gudang tidak menyertakan transit.

1. Pilih **Stok → HL-40 → Kelola → Pembelian**. Ajukan enam batang seharga Rp550.000 per batang. Setujui PR dan PO. Masukkan nomor surat jalan contoh, terima lima batang, lalu periksa satu batang karantina melalui tombol QC. Setelah semuanya lolos, nilai 10 batang menjadi Rp5.300.000.
2. Reservasi tiga batang untuk WO-G01. Di **Reservasi & WO**, pilih **Pakai**, lalu retur satu batang. Sisa delapan batang bernilai Rp4.240.000. Nomor WO umum berupa referensi simulasi. Biaya bahan masuk ke WIP fabrikasi.
3. Dari kartu yang sama, transfer dua batang. Terima satu per satu di tab **Transfer**. Nilai total kedua gudang termasuk transit tetap sama.
4. Pilih **Potong** pada satu batang 600 cm di gudang utama. Masukkan pemakaian 400 cm dan susut 5 cm. Sisa 195 cm dicatat dengan SKU baru. Nilai induk dialokasikan ke WIP, susut dan sisa.
5. **Opname** mencatat hasil hitung dan membandingkannya dengan saldo saat penyimpanan. Tinjau selisih di tab Opname. Bila ada mutasi baru setelah hitung, minta opname ulang. Identitas pemeriksa disimulasikan tanpa autentikasi.
6. Periksa **Mutasi** untuk mencocokkan nilai stok dengan akun 114099. Ekspor CSV menyertakan semua SKU dan lokasi tanpa mengikuti filter.

Pembelian umum berakhir pada penerimaan dan retur sebelum faktur. Barang karantina belum masuk nilai buku. Simulasi ini menggunakan dua gudang dan satuan bulat. Penggantian skenario juga mengatur ulang transaksi inventori.

## Proyek onsite

Buka [Proyek onsite](index.html#onsite). Semarang dan Solo berada dalam satu proyek contoh dengan bobot 60% dan 40%. Pilih lokasi di bagian atas. Lokasi tambahan dapat memakai proyek baru atau proyek draf hasil konversi CRM. Untuk proyek baru dengan beberapa lokasi, sisakan bobot untuk lokasi berikutnya.

1. **Kru & alat** — tugaskan Yuni dari Solo ke Semarang pada hari ini. Catat briefing K3 dan mobilisasi alat. Absensi, cuti atau tugas penuh pada tanggal yang sama akan memblokir penugasan.
2. **Gudang site** — ajukan dan setujui PO langsung untuk 10 batang HL-40. Terima delapan dan karantina dua. Periksa dua sisanya. Stok pusat tidak berubah. Buka **Kas & LPJ** untuk mencocokkan faktur.
3. **Kas & LPJ** — cairkan Rp1 juta, catat nota dan sahkan LPJ. Gunakan jenis Material lokal bila bahan dibeli langsung dari uang muka. Gunakan salah satu jalur untuk setiap pembelian agar tidak dicatat dua kali.
4. **Laporan mandor** — baca contoh pesan, pilih kru, periksa bahan dan isi bukti. Persetujuan membuat absensi sah di HR serta mutasi gudang. Biaya di teks pesan perlu dimasukkan dengan nota terpisah. Satu laporan contoh mendukung satu SKU dan satu absensi per orang per hari.
5. **Progres & BAST** — lengkapi bukti hingga progres 100%, selesaikan insiden dan persetujuan perubahan, lalu catat BAST. Kembalikan atau pindahkan bahan dan alat, pulangkan kru, selesaikan LPJ dan setorkan sisa uang sebelum menutup lokasi. Faktur pemasok dapat diselesaikan setelah lokasi ditutup.

Prototipe menyimpan referensi bukti dalam bentuk teks. Pembacaan pesan memakai format contoh. Tombol luring menyimulasikan penundaan persetujuan laporan di browser yang sama. Tidak ada sinkronisasi antarperangkat, unggahan foto, autentikasi pemeriksa, pengiriman WhatsApp atau pembayaran nyata. Jadwal memakai tanggal pilihan pengguna dan label zona waktu. PO site menggunakan satu faktur penuh tanpa pajak. Biaya sewa dan perjalanan dicatat lewat nota. Kontrak onsite merupakan ilustrasi manajemen biaya dan tidak otomatis menghasilkan penagihan pelanggan.
