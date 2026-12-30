# PRD SIM Bengkel Las — Workshop Sakira

**CV Satria Kirana · Versi 1.0 · 25 Desember 2026 · Draf untuk validasi operasional**

Dokumen ini merangkum kebutuhan produk berdasarkan kode dan skema [aplikasi utama](live/README.md). Kriteria penerimaan di bawah menjadi panduan uji pengguna. Status kelulusannya belum diverifikasi pada instalasi yang berjalan.

## 1. Masalah dan tujuan

Satu pesanan kanopi, pagar, tangga, atau konstruksi baja melewati beberapa tim. Jika ukuran hasil survei, bahan yang dibeli, pemakaian aktual, dan pembayaran sulit ditelusuri ke pesanan yang sama, pemilik sulit mengetahui apakah pekerjaan masih menguntungkan dan siapa yang harus bertindak.

Produk ini menjadikan **proyek sebagai penghubung antara janji kepada pelanggan, pekerjaan bengkel, dan arus uang**. Setiap tim perlu bisa menjawab tiga pertanyaan berikut.

1. Pekerjaan apa yang siap dilanjutkan dan persetujuan siapa yang masih dibutuhkan?
2. Berapa biaya yang sudah terjadi dan berapa perkiraan laba saat proyek selesai?
3. Berapa nilai yang sudah ditagih, diterima, dan masih harus dibayar kepada pemasok?

### Batas produk

- Aplikasi internal di [live](live/) mencakup penjualan, pengadaan, produksi, mutu, lapangan, keuangan, dan administrasi.
- [Situs publik](web/README.md) memperkenalkan layanan dan membuka WhatsApp dengan pesan terisi. Membuka formulir belum berarti calon pelanggan sudah tercatat di SIM.
- [Pilot](pilot/README.md) dan [rancangan agen](09_ai_agents_and_skills.md) memberi konteks pengembangan. Fitur konseptual di sana perlu diperiksa sebelum dianggap tersedia.
- Persetujuan harga, komitmen pembelian, dan otorisasi pembayaran tetap menjadi tanggung jawab manusia. Pencatatan pembayaran di SIM tidak membuktikan transfer bank telah dilakukan.

## 2. Pengguna dan kewenangan

Ringkasan [izin aplikasi](live/src/server/auth.ts) berikut menunjukkan pembagian kerja utama. Pengguna dengan beberapa peran memperoleh gabungan izinnya.

| Peran | Tugas dan keputusan utama |
|---|---|
| Owner | Menyetujui penawaran, permintaan pembelian (PR), dan pesanan pembelian (PO). Mengelola pengguna, pengaturan dan rekening. Memantau risiko proyek. |
| Sales | Mengelola prospek, survei, dan proyek, mengirim penawaran serta menindaklanjuti tagihan. |
| Engineer | Membuat dan menyetujui survei serta daftar kebutuhan bahan (BOM), mengelola perintah kerja. |
| Estimator | Menyusun estimasi harga pokok pekerjaan (HPP) dan draf penawaran. |
| Purchasing | Menyiapkan PR dan PO, mengirim PO, mencatat penerimaan dan faktur pemasok. |
| Gudang | Membukukan penerimaan dan mengelola mutasi persediaan. |
| Supervisor | Mengelola perintah kerja, produksi, biaya langsung, pekerjaan lapangan dan serah terima. |
| QC | Memeriksa hasil kerja dan mengelola laporan ketidaksesuaian (NCR). |
| Finance | Mengaktifkan kontrak, mengelola tagihan, penerimaan uang, persetujuan faktur dan pembayaran pemasok. |
| Akuntan | Memeriksa kecocokan faktur, membuat jurnal, mengelola periode dan meninjau laporan serta audit. |

Owner juga memiliki izin operasional. Sales dapat menyetujui survei. Sistem izin ini memungkinkan pembuat dan penyetuju menjadi orang yang sama pada sebagian proses.

## 3. Alur utama dan kriteria penerimaan

Contoh perjalanan satu pesanan kanopi dimulai saat pelanggan mengirim ukuran awal melalui WhatsApp. Sales mengonfirmasi kebutuhan dan mengatur survei. Engineer memakai ukuran yang sudah disetujui untuk menghitung bahan. Setelah harga disepakati, finance mengaktifkan kontrak. Tim dapat menagih DP dan menyiapkan material sesuai kesepakatan. Pemakaian bahan dan upah masuk ke biaya proyek. QC memeriksa pekerjaan, supervisor mencatat pemasangan dan serah terima, lalu finance menindaklanjuti sisa termin.

Urutan ini menggambarkan proses kerja yang diharapkan. Kolom terakhir merinci kondisi yang perlu diuji secara terpisah.

### 3.1 Dari permintaan sampai kontrak

| ID | Kebutuhan pengguna | Kriteria penerimaan |
|---|---|---|
| FR-01 | Sales mencatat kontak, kanal, lokasi dan kebutuhan, lalu menilai kelayakan prospek. | Hanya prospek terkualifikasi dapat dikonversi. Percobaan konversi kedua tidak menghasilkan proyek baru. |
| FR-02 | Petugas merekam ukuran dan spesifikasi survei untuk proyek. | Survei yang dipilih saat konversi harus milik prospek tersebut dan sudah disetujui. Pembuatan BOM otomatis ditolak bila survei belum disetujui. |
| FR-03 | Engineer meninjau daftar material sebelum dijadikan dasar biaya dan pembelian. | Setelah BOM disetujui, pembuatan ulang tidak menimpa daftar tersebut. PR dari BOM memerlukan BOM yang disetujui. |
| FR-04 | Estimator menghitung HPP, margin, harga jual dan pajak untuk penawaran. | Dengan HPP Rp8 juta dan margin 20%, harga sebelum pajak Rp10 juta. Margin 100% ditolak. |
| FR-05 | Owner memutuskan kelayakan penawaran. Sales mengirim dan mencatat penerimaan pelanggan. | Estimator tanpa peran owner tidak bisa menyetujui. Penerimaan pelanggan hanya dapat dicatat untuk penawaran disetujui atau terkirim. |
| FR-06 | Finance mengaktifkan kontrak dan menentukan dasar penagihan. | Nilai dasar pengenaan pajak (DPP) harus positif. Aktivasi kedua pada proyek yang sudah memiliki nomor kontrak ditolak. |

### 3.2 Dari kebutuhan bahan sampai pembayaran pemasok

| ID | Kebutuhan pengguna | Kriteria penerimaan |
|---|---|---|
| FR-07 | Purchasing menyusun PR, memilih pemasok dan mengajukan PO kepada owner. | Pembuatan PO dari PR menolak PR yang belum disetujui, PR yang sudah dijadikan PO, atau harga satuan nol. |
| FR-08 | Gudang mencatat barang yang diterima bertahap terhadap PO. | PO yang baru diterima sebagian tetap dapat dipilih untuk penerimaan berikutnya. Setelah dibukukan, mutasi dapat ditelusuri ke penerimaan. |
| FR-09 | Gudang memantau saldo dan biaya rata-rata bahan. | Bila tersedia 5 batang, permintaan keluar 6 batang ditolak tanpa mengurangi saldo. Harga masuk wajib positif. |
| FR-10 | Finance atau akuntan membandingkan PO, penerimaan dan faktur pemasok. | Faktur yang belum diperiksa tidak bisa disetujui. Jika ada selisih, penyetuju wajib mengisi alasan pengecualian. |
| FR-11 | Finance mencatat pembayaran utang penuh atau sebagian. | Hanya faktur disetujui atau dibayar sebagian yang dapat dibayar. Pembayaran melebihi sisa utang neto ditolak. |

### 3.3 Dari bengkel sampai serah terima

| ID | Kebutuhan pengguna | Kriteria penerimaan |
|---|---|---|
| FR-12 | Supervisor membagi pekerjaan dalam perintah kerja (WO), mencatat bahan, upah dan progres. | Pemakaian bahan mengurangi saldo dan masuk biaya material proyek. Upah tercatat terpisah agar selisih biaya dapat ditelusuri. |
| FR-13 | QC merekam hasil inspeksi dan perbaikan. | Hasil lulus ditolak bila satu butir gagal. Hanya inspeksi gagal yang dapat menghasilkan NCR. NCR kedua untuk inspeksi yang sama ditolak. |
| FR-14 | Supervisor mencatat kegiatan lapangan dan daftar pekerjaan tersisa (punch list). | Laporan tanpa uraian ditolak. Butir yang sudah selesai tidak dapat ditutup dua kali. |
| FR-15 | Supervisor menerbitkan berita acara serah terima (BAST). | Nama penanda tangan pelanggan dan perusahaan wajib diisi. BAST yang sudah ditandatangani tidak dapat ditandatangani ulang. |

### 3.4 Penagihan, pembukuan dan pengawasan

| ID | Kebutuhan pengguna | Kriteria penerimaan |
|---|---|---|
| FR-16 | Finance menyiapkan invoice DP, termin lanjutan, retensi atau tagihan lain. | Kontrak aktif diperlukan. Termin kontrak yang sudah ditagih tidak dapat dipilih lagi untuk membuat tagihan ganda. |
| FR-17 | Finance menerbitkan dan mengirim invoice dengan rekening yang benar. | Tanpa rekening utama, penerbitan ditolak. Setelah rekening utama diganti, cetak ulang invoice lama tetap menampilkan rekening saat terbit. |
| FR-18 | Finance mencatat pembayaran dan sales mencatat tindak lanjut. | Dari tagihan Rp10 juta, pembayaran Rp4 juta menyisakan Rp6 juta. Pembayaran berikutnya Rp7 juta ditolak. Catatan penagihan kosong ditolak. |
| FR-19 | Akuntan meninjau jurnal otomatis dan manual, buku besar, neraca saldo dan laporan keuangan. | Debit dan kredit seimbang. Posting ulang referensi yang sama tidak menggandakan jurnal. Periode tertutup menolak posting baru. |
| FR-20 | Owner meninjau biaya, proyeksi margin, umur piutang dan utang. | Rincian biaya proyek cocok dengan transaksi sumber. Uji contoh perhitungan di bagian 4 menghasilkan indikator yang sesuai. |
| FR-21 | Admin mengelola data master dan akses. Pemeriksa menelusuri perubahan penting. | Pengguna tanpa izin ditolak saat menjalankan tindakan terbatas. Pemeriksa dapat menemukan pelaku, waktu, objek dan perubahan melalui log audit. |

### 3.5 WhatsApp dan bantuan AI

| ID | Kebutuhan pengguna | Kriteria penerimaan |
|---|---|---|
| FR-22 | Tim menangani pesan pelanggan, pemasok dan staf dari satu kotak masuk. | Balasan staf melalui kode percakapan memerlukan akun aktif, kontak internal tertaut, izin kotak masuk dan penugasan yang sesuai. |
| FR-23 | Petugas memeriksa draf prospek, survei, stok, biaya atau laporan lapangan dari pesan. | Draf yang ditolak tidak mengubah transaksi. Uji persetujuan draf stok harus menghasilkan satu mutasi yang dapat diaudit. |
| FR-24 | Pengelola menerima ringkasan terjadwal dan menangani pertanyaan yang dieskalasi. | Uji laporan umur piutang, utang dan stok menipis dengan penerima uji. Pastikan saran balasan dapat ditinjau dan status pengiriman dapat diperiksa. |

## 4. Aturan hitung dan interpretasi laporan

- **Harga jual** dihitung dengan membagi HPP dengan satu dikurangi fraksi margin, lalu dibulatkan ke atas ke kelipatan Rp1.000. Tarif pajak dan diskon perlu dikonfirmasi untuk transaksi yang bersangkutan.
- **Biaya aktual** menjumlahkan material keluar, upah, biaya langsung, dan biaya NCR yang telah ditutup. Periksa agar biaya perbaikan yang sama tidak dicatat kembali sebagai biaya langsung.
- **Estimasi biaya akhir (EAC)** menggunakan biaya aktual dibagi fraksi progres. Saat progres nol, aplikasi memakai biaya aktual sehingga margin awal belum layak dijadikan dasar keputusan.
- **Margin proyeksi** dihitung dari selisih DPP kontrak dan EAC dibagi DPP kontrak positif. Indikator merah (`risk`) berlaku untuk margin negatif. Status `watch` berlaku jika margin lain di bawah 8% atau turun lebih dari 5 poin persentase dari rencana. Selebihnya `ok`.

**Contoh uji FR-20.** Kontrak Rp100 juta, HPP rencana Rp80 juta, progres 50%, biaya aktual Rp47 juta. EAC Rp94 juta dan laba proyeksi Rp6 juta. Margin turun dari 20% menjadi 6%, sehingga statusnya `watch`.

**Catatan rekonsiliasi.** Ringkasan proyek mengurangi DPP yang ditagih dengan total pembayaran. Jika pembayaran mencakup pajak atau potongan, hasilnya bisa berbeda dari saldo invoice. Gunakan rincian invoice untuk memeriksa sisa tagihan sebelum menghubungi pelanggan.

## 5. Kebutuhan operasional

- Aplikasi utama menggunakan Node.js 22+, TypeScript dan PostgreSQL 14+. Tim perlu dapat mengakses fungsi inti di jaringan lokal saat koneksi internet terputus.
- Pengiriman email memakai SMTP. Konfigurasi WhatsApp mendukung Evolution API atau WAHA. Ollama digunakan untuk AI lokal. Uji pengiriman dengan kontak uji sebelum mengaktifkan laporan terjadwal.
- Batasi akses berdasarkan peran, wajibkan penggantian kata sandi awal, dan simpan kredensial di luar dokumen maupun repositori.
- Panduan instalasi menyebut pencadangan harian pukul 01.00 dengan retensi 30 hari bila layanan terpasang. Verifikasi jadwal pada server tujuan, salin cadangan ke luar server, dan uji pemulihan pada basis data terpisah.

## 6. Usulan validasi sebelum penggunaan penuh

Prioritas dan ukuran keberhasilan berikut merupakan usulan untuk disepakati dengan pemilik.

| Prioritas | Skenario uji pengguna | Bukti kelulusan |
|---|---|---|
| P0 | Jalankan satu proyek dari prospek sampai BAST dan pelunasan, termasuk dua penerimaan bahan, satu inspeksi gagal dan pembayaran parsial. | Nomor dokumen saling tertaut, saldo stok dan tagihan sesuai hitungan manual, jurnal seimbang. |
| P0 | Ulangi tindakan tanpa izin, ajukan faktur berselisih tanpa alasan, ulangi tagihan termin dan posting pada periode tutup. | Semua percobaan ditolak tanpa transaksi tambahan. |
| P0 | Pulihkan cadangan ke lingkungan uji. | Jumlah dokumen, saldo stok, piutang, utang dan neraca saldo cocok dengan data saat pencadangan. |
| P1 | Uji pesan masuk, draf ditolak, kode staf salah, gangguan gateway dan pengiriman ulang. | Tidak ada transaksi ganda atau balasan ke percakapan yang salah. |

### Indikator setelah pilot

| Indikator | Cara ukur | Penanggung jawab usulan |
|---|---|---|
| Waktu penawaran | Median waktu dari persetujuan survei sampai penawaran pertama dikirim | Sales |
| Selisih margin | Margin aktual proyek selesai dikurangi margin rencana, dalam poin persentase | Owner |
| Piutang lewat jatuh tempo | Saldo invoice jatuh tempo yang belum lunas dibagi seluruh saldo piutang terbuka | Finance |
| Akurasi stok | Jumlah item dengan saldo sesuai hitungan fisik dibagi jumlah item yang diperiksa | Gudang |

Kumpulkan data awal selama satu siklus proyek sebelum menetapkan target bisnis. Tandai rasio tanpa penyebut sebagai tidak tersedia.

### Keputusan yang masih diperlukan

1. **Owner dan finance** — Apakah DP harus lunas sebelum PO atau WO dapat diterbitkan? Siapa yang dapat memberi pengecualian?
2. **Owner dan QC** — Apakah NCR atau punch list terbuka harus menghalangi BAST dan penagihan termin tertentu?
3. **Finance dan akuntan** — Bagaimana menyamakan dasar nilai pembayaran dan DPP pada ringkasan proyek? Bagaimana mencegah biaya perbaikan dihitung dua kali?
4. **Owner** — Apakah ambang margin di bagian 4 sesuai untuk seluruh jenis pekerjaan? Kapan pembuat dan penyetuju wajib berbeda?

## 7. Rujukan implementasi

| Area | Sumber |
|---|---|
| Alur dan dokumen | [Penjualan](live/src/server/modules/sales.ts), [pembelian](live/src/server/modules/procurement.ts), [gudang](live/src/server/modules/warehouse.ts), [mutu dan lapangan](live/src/server/modules/quality.ts) |
| Keuangan | [Tagihan](live/src/server/modules/billing.ts), [akuntansi](live/src/server/modules/accounting.ts), [rekening invoice](live/schema/006_company_bank_accounts.sql) |
| Perhitungan | [Harga](live/src/engine/pricing.ts), [stok](live/src/services/stock.ts), [biaya proyek](live/src/services/projects.ts), [proyeksi](live/src/engine/management.ts) |
| Integrasi | [Konfigurasi contoh](live/.env.example), [pesan masuk](live/src/services/wa-inbound.ts), [draf](live/src/services/wa-drafts.ts), [jadwal laporan](live/src/services/wa-scheduler.ts) |
| Operasional | [Skema utama](live/schema/001_live.sql), [panduan pemasangan](live/deploy/DEPLOY.md), [rencana pilot](10_rencana_implementasi_dan_pilot.md) |
