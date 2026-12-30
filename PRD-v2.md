# PRD v2 — ERP Workshop Sakira

**Usulan pengembangan · 25 Desember 2026** · [PRD awal](PRD.md) · [Alur ERP](PRD-ERP-AI.md) · [Prototipe komunikasi](inbox-demo.html)

## Peta dokumen

- Bagian 1–7 mengatur komunikasi, CRM, konversi prospek, tindak lanjut dan pilot sales.
- [Bagian 8](#8-alur-erp-dan-sumber-data) menghubungkan proyek dengan [inventori](#9-inventori-dan-gudang), [COA](#10-coa-dan-pembukuan), [pajak dan SPT](#11-pajak-dan-spt) serta [SPPT](#12-sppt-pbb-p2).
- [Bagian 13](#13-dashboard-dan-tindakan-per-peran) menetapkan dashboard, diikuti kontrol AI, urutan implementasi dan uji penerimaan.
- [Bagian 16](#16-manajemen-proyek-luar-kota-dan-onsite) mengatur pekerjaan langsung di lokasi, dari perencanaan biaya sampai demobilisasi dan penutupan.

## Keputusan produk

Saat membuka SIM, staf layanan perlu langsung melihat siapa yang menunggu, pekerjaan yang dibahas, dan satu tindakan berikutnya. Jadikan **Kotak Masuk** halaman awal sales. Finance dan purchasing melihat percakapan yang relevan di beranda masing-masing. Pertahankan modul transaksi dan batas kewenangan di PRD awal.

**Simpan calon pelanggan sejak pertanyaan penjualan pertama diterima.** Satu profil CRM dapat memiliki banyak kebutuhan. Setiap kebutuhan memiliki prospek, petugas, riwayat dan tindakan berikutnya sendiri. Sales atau owner tetap mengonversi prospek terkualifikasi menjadi proyek. Pada saat itulah sistem menautkan atau membuat data di master pelanggan.

Uji keberhasilan pertama cukup dengan satu pesanan. Pelanggan bertanya lewat WhatsApp, meminta penawaran melalui email, kemudian membalas email untuk mengubah ukuran. Staf berikutnya harus bisa melanjutkan pekerjaan tanpa meminta pelanggan mengulang cerita atau mengirim ulang penawaran lama.

## 1. Temuan dari sistem sekarang

| Bukti | Risiko bagi staf | Perubahan |
|---|---|---|
| [FR-22–24](PRD.md) dan [modul WhatsApp](live/src/server/modules/whatsapp.ts) sudah menyediakan penugasan, filter, balasan manual dan saran AI. Daftar dan detail dibuka terpisah. | Staf bolak-balik untuk memilih pesan berikutnya. | Tampilkan antrean, percakapan, dan konteks proyek berdampingan. Pertahankan penugasan staf lewat WA. |
| [Pengirim email](live/src/lib/mailer.ts) memakai SMTP dan menyimpan cuplikan 500 karakter. [Log email](live/src/server/ui.ts) berada di administrasi. Belum ditemukan sinkronisasi email masuk. | Balasan pelanggan di mailbox tidak muncul sebagai tugas di SIM. | Hubungkan satu mailbox bersama, simpan utas lengkap dan buat tugas dari balasan masuk. |
| [Penawaran](live/src/server/modules/sales.ts) dan [PO](live/src/server/modules/procurement.ts) bisa ditandai terkirim walaupun email gagal atau dilewati. | Staf dapat menunggu jawaban atas dokumen yang belum sampai. | Pisahkan status dokumen, upaya pengiriman per kanal dan status pekerjaan staf. |
| [Mailer](live/src/lib/mailer.ts) menangani pengiriman dan penyimpanan log dalam blok kesalahan yang sama. | Jika pencatatan gagal setelah server menerima email, mengirim ulang berisiko membuat duplikat. | Simpan permintaan kirim terlebih dahulu. Tampilkan hasil yang belum pasti untuk diperiksa. |
| [Hak akses](live/src/server/auth.ts) membedakan akses inbox, pengelolaan WA dan transaksi. | Menggabungkan kanal dapat memperlihatkan data yang tidak diperlukan. | Batasi daftar, pencarian, lampiran, kutipan dan konteks AI sesuai tim serta izin dokumen. |

Temuan berasal dari penelusuran kode. Waktu respons dan kesulitan staf belum diukur langsung.

## 2. Pengalaman pengguna yang dituju

**Desktop** menampilkan daftar di kiri, riwayat dan kolom balasan di tengah, serta pelanggan, proyek, dokumen dan tindak lanjut di kanan. **Ponsel** menampilkan satu panel per layar dengan tombol kembali, ringkasan proyek yang dapat dibuka dan kolom balasan yang tetap mudah dijangkau. Saat kembali, posisi daftar, filter dan draf dipertahankan.

- Beranda menampilkan **Perlu dibalas**, **Belum ditugaskan**, **Milik saya**, **Jatuh tempo**, **Gagal kirim** dan **Selesai**. Dahulukan pesan gagal dan janji yang terlewat, lalu pesan yang paling lama menunggu. Cari lewat nama, nomor, alamat email atau nomor dokumen.
- Setiap baris menunjukkan kanal terakhir, cuplikan, waktu tunggu, petugas dan proyek. Percakapan internal, pemasok dan pelanggan dipisahkan agar catatan operasional tidak ikut terkirim.
- Balas melalui kanal pesan masuk terakhir secara default. Pindah kanal memerlukan pemilihan penerima yang sudah diverifikasi. Tampilkan alamat lengkap, subjek email, versi dokumen dan tombol eksplisit seperti **Kirim email ke Rina**. Jangan mengirim ke kedua kanal otomatis.
- Tampilkan satu tindakan sesuai tahap pekerjaan, misalnya **Tinjau prospek**, **Jadwalkan survei**, **Konversi ke proyek**, **Tinjau revisi** atau **Buka invoice**. Isi data yang sudah tersedia. Minta staf melengkapi informasi yang hilang saja.
- Setelah balasan berhasil, tawarkan **Ingatkan saya**, **Tunggu pelanggan**, atau **Selesai**. Pesan masuk baru mengaktifkan kembali pekerjaan. Catatan internal punya kolom terpisah dan tidak pernah masuk kutipan keluar.

### Contoh percakapan

> **Rina · WhatsApp** — Bisa hitungkan kanopi 4 × 6 di Cibinong?
>
> **Draf sales** — Selamat siang, Bu Rina. Untuk kanopi 4 × 6 meter di Cibinong, apakah Ibu sudah memilih jenis atap? Kalau ada, boleh kirim foto lokasi pemasangannya?

Sales menyimpan ukuran dan lokasi sebagai data awal. Setelah penawaran disetujui, Rina meminta PDF lewat email. Sales memilih alamat terverifikasi dan melihat pratinjau dokumen. Jika Rina membalas “ubah panjang menjadi 7 meter”, sistem membuka kembali tugas sales, menandai permintaan revisi dan menampilkan ukuran lama serta usulan baru. Engineer memvalidasi perubahan sebelum estimasi dan persetujuan harga berikutnya.

## 3. Kebutuhan dan uji penerimaan

P0 menjadi syarat pilot dua kanal. P1 ditambahkan setelah alur dasar stabil.

| ID | Prioritas | Skenario yang harus lulus |
|---|---|---|
| K01 | P0 | Dua staf mengambil tugas yang sama bersamaan. Satu menjadi penanggung jawab, staf lain melihat nama petugas dan dapat meminta pengalihan. |
| K02 | P0 | Pesan WA dan email dari kontak terverifikasi untuk proyek yang sama terlihat dalam satu riwayat dengan label kanal. Bila ada dua proyek aktif tanpa referensi jelas, minta staf memilih. Jangan gabungkan berdasarkan nama saja. |
| K03 | P0 | Balasan email dengan subjek berubah tetap masuk utas asal melalui referensi pesan. Sinkronisasi ulang tidak menggandakan pesan. Email otomatis dan pemberitahuan gagal kirim tidak dianggap jawaban pelanggan. |
| K04 | P0 | Draf tersimpan per staf, kasus dan kanal. Pindah dari WA ke email tidak menyalin isi atau penerima secara diam-diam. Pesan baru saat mengetik memunculkan peringatan sebelum kirim. |
| K05 | P0 | Templat permintaan ukuran, konfirmasi survei, pengantar penawaran dan pengingat tagihan dapat diedit. Kolom wajib yang kosong memblokir pengiriman. |
| K06 | P0 | Kirim PDF penawaran yang disetujui atau invoice terbit sesuai izin. Server memeriksa lagi penerima, proyek, versi dan status saat kirim. Blokir revisi kedaluwarsa, dokumen lintas pelanggan dan lampiran internal. |
| K07 | P0 | SMTP mati, gateway mati atau klik ganda tidak menghasilkan klaim sukses palsu. Kegagalan muncul di antrean petugas. Keberhasilan WA tidak menghapus riwayat kegagalan email. |
| K08 | P0 | Saat tugas ditunda sampai waktu tertentu, tugas kembali saat jatuh tempo atau ketika pelanggan membalas lebih dulu. Pengalihan petugas membawa riwayat, janji dan draf tim yang dibagikan secara eksplisit. |
| K09 | P0 | Pengguna tanpa akses ke finance tidak dapat membuka data bank internal atau laporan margin lewat pencarian, URL langsung, lampiran maupun saran AI. Catatan internal tidak ikut terkirim saat balas atau teruskan. |
| K10 | P1 | AI merangkum permintaan, menandai informasi kurang dan menyarankan balasan berdasarkan sumber yang boleh dilihat staf. Jika AI tidak tersedia, balas manual dan templat tetap berfungsi. |
| K11 | P0 | Pertanyaan penjualan pertama otomatis menghasilkan profil dan prospek baru atau terhubung ke catatan yang sesuai. Petugas dapat melengkapi data dan membuat prospek manual. Klik ulang membuka catatan yang sama. Perubahan ukuran tidak langsung mengubah survei atau harga yang disetujui. |

## 4. Aturan kerja dan integrasi

**Kasus** adalah satu kebutuhan pelanggan atau pemasok. Satu kontak dapat memiliki beberapa kasus. Satu kasus dapat menautkan beberapa utas kanal serta satu prospek atau proyek utama. Simpan hubungan pesan asli ketika tautan dikoreksi dan audit siapa yang mengoreksinya.

| Objek | Status dan aturan |
|---|---|
| Pekerjaan staf | Perlu dibalas → sedang ditangani → menunggu pelanggan atau tim → selesai. Menunggu tim wajib memiliki petugas dan tenggat. Gagal kirim tetap memerlukan tindakan. |
| Pengiriman | Antre → diproses → diterima penyedia, gagal, dilewati atau belum pasti. Tampilkan sampai atau dibaca hanya bila ada bukti kanal. Pengiriman manual memerlukan konfirmasi petugas, kanal dan waktu. |
| Dokumen | Pertahankan alur persetujuan asli. Simpan bukti kirim per versi dan kanal. Status historis tanpa bukti diberi label “belum terverifikasi”. Jangan mengirim ulang otomatis saat migrasi. |

### Implementasi bertahap

1. **Benahi bukti kirim.** Tambahkan tabel permintaan kirim dan percobaan pengiriman di PostgreSQL. Simpan kunci unik per tindakan. Pisahkan hasil penyedia dari kegagalan pencatatan. Jika hasil belum pasti, periksa bukti penyedia sebelum mencoba lagi. Pertahankan status bisnis invoice yang digunakan untuk pembayaran.
2. **Satukan antrean.** Gunakan kembali gateway WA, identitas staf dan penugasan lama. Tambahkan kasus, identitas kontak terverifikasi, utas, pesan, lampiran, pengingat dan catatan internal. Hubungkan riwayat lama melalui referensi. Jangan menebak isi email yang hanya tersimpan sebagai cuplikan.
3. **Hubungkan satu mailbox.** Pilih API penyedia atau IMAP setelah jenis akun diketahui. Gunakan SMTP yang ada bila kompatibel. Sinkronkan masuk dan terkirim, simpan posisi sinkronisasi, ID penyedia, Message-ID, In-Reply-To dan References. Tampilkan waktu sinkronisasi terakhir dan peringatan koneksi terputus.
4. **Tambahkan bantuan staf.** Mulai dengan templat dan pengingat. Aktifkan draf AI setelah pengujian izin. Harga, rincian rekening, tanggal pemasangan dan status pembayaran harus berasal dari data yang disetujui. Balasan komersial eksternal memerlukan tindakan manusia. Pisahkan otomasi pertanyaan internal yang sudah ada.

Batasi ukuran dan tipe lampiran, karantina berkas mencurigakan, bersihkan HTML email dan blokir pemuatan gambar eksternal otomatis. Perlakukan pesan serta lampiran sebagai data pelanggan. Isi pesan tidak boleh mengubah izin atau menjalankan perintah sistem.

## 5. Database calon pelanggan dan konversi proyek

### 5.1 Dari pesan masuk ke profil CRM

1. Simpan pesan masuk beserta ID penyedia, kanal, waktu dan pengirim. Formulir situs yang hanya membuka WhatsApp belum dihitung sebagai pertanyaan masuk. Catat saat pesan benar-benar diterima atau formulir dikirim langsung ke SIM.
2. Untuk pertanyaan penjualan yang jelas, cari profil berdasarkan identitas terverifikasi. Normalisasi nomor telepon dan alamat email. Jika belum ada, simpan profil awal meski nama, lokasi atau anggaran belum diketahui. Biarkan kolom yang belum diketahui kosong.
3. Cari kebutuhan aktif yang sama. Pesan lanjutan mengenai kanopi yang sama masuk ke kasus lama. Permintaan pagar untuk lokasi lain menjadi prospek baru di bawah profil yang sama. Pelanggan lama juga bisa memiliki prospek baru.
4. Bila identitas atau maksud meragukan, simpan pengirim dan pesan di antrean **Perlu verifikasi**. Staf memilih tautkan, buat baru, atau klasifikasikan sebagai nonpenjualan. Jangan menggabungkan profil hanya berdasarkan nama. Pesan staf, pemasok, spam, balasan otomatis dan notifikasi pengiriman tidak membuat prospek penjualan.
5. Simpan profil, prospek, tautan pesan dan tugas awal secara atomik. Jika AI mati, pesan tetap tersimpan dan aturan sederhana atau petugas melakukan klasifikasi. Pemrosesan ulang memakai ID sumber yang sama agar tidak membuat data ganda.

### 5.2 Struktur data minimum

| Data | Isi dan aturan |
|---|---|
| Profil CRM | ID tetap, nama orang atau perusahaan bila diketahui, kanal asal, sumber promosi bila tersedia, waktu kontak pertama dan terakhir, preferensi komunikasi, serta tautan opsional ke master pelanggan. |
| Identitas kontak | ID profil, nomor WA atau email, nilai normalisasi, status verifikasi, izin menghubungi per kanal, waktu dan sumber perubahan. Tandai nomor bersama untuk pemeriksaan manual. |
| Prospek (`leads`) | ID profil, ID kasus, nomor prospek, kebutuhan, lokasi, perkiraan nilai bila diketahui, status, petugas, alasan batal dan tautan pelanggan bila sudah tersedia. Gunakan tabel prospek yang ada. |
| Tugas tindak lanjut | ID tugas, kasus, prospek atau proyek, tujuan, pemilik, kanal, tenggat, status, nomor percobaan, sumber pemicu, versi dokumen bila ada, hasil dan waktu selesai. |
| Riwayat aktivitas | Pesan, catatan telepon, keputusan, perubahan petugas, penjadwalan ulang, penggabungan profil dan bukti hasil kirim. Simpan pelaku serta waktu. |

Sales mengelola prospek sesuai penugasan. Owner dapat mengalihkan tugas dan meninjau penggabungan. Tampilkan pratinjau sebelum menggabungkan, pertahankan ID lama untuk penelusuran dan sediakan koreksi salah taut. Saat migrasi, tautkan prospek lama lewat referensi pelanggan yang sudah ada. Kirim kecocokan ambigu ke antrean pemeriksaan dan jangan memicu pesan massal.

### 5.3 Konversi tetap melalui prospek

Pertahankan [alur konversi aplikasi](live/src/server/modules/sales.ts) dan [izin sales serta owner](live/src/server/auth.ts).

| Status prospek | Tindakan berikutnya |
|---|---|
| `open` · Baru | Sales memeriksa kebutuhan, lokasi dan cara menghubungi. Lengkapi data, kualifikasi atau tandai batal. |
| `qualified` · Terkualifikasi | Sales atau owner dapat memilih **Konversi ke proyek**. Survei boleh menyusul. Jika dipilih, survei harus milik prospek tersebut dan telah disetujui. |
| `converted` · Jadi proyek | Tampilkan **Buka proyek**. Riwayat prospek tetap tersedia. Lanjutkan survei bila perlu, BOM, estimasi dan penawaran pada proyek. |
| `lost` · Batal | Wajib catat alasan, misalnya harga, jadwal, lokasi atau tidak ada respons. Hentikan tugas penjualan aktif. Bila pelanggan kembali, tampilkan riwayat dan minta sales menilai apakah kebutuhan lama dibuka kembali atau dibuat prospek baru. |

Pada konversi, tampilkan ringkasan profil, calon kecocokan master pelanggan, nama proyek dan survei. Gunakan pelanggan yang sudah tertaut. Bila belum tertaut, cek kecocokan sebelum membuat pelanggan baru. Jika ada beberapa kandidat, minta petugas memilih. Jangan menimpa data pelanggan terverifikasi dengan hasil ekstraksi AI.

Dalam satu transaksi, tautkan atau buat pelanggan, buat proyek berstatus draf, perbarui prospek menjadi `converted`, tautkan kasus dan pindahkan janji yang masih relevan ke proyek. Batalkan pengingat pra-konversi yang sudah tidak diperlukan. Pertahankan satu proyek per prospek melalui batas unik dan pemeriksaan saat penyimpanan. Bila dua petugas menekan konversi bersamaan, keduanya memperoleh proyek yang sama. Kegagalan tidak boleh menyisakan pelanggan baru tanpa proyek.

**Konversi ke proyek belum berarti penjualan berhasil.** Ukur keberhasilan penjualan dari kontrak aktif agar proyek yang masih dalam tahap penawaran tidak dihitung sebagai pesanan pasti.

## 6. Sistem follow-up

### 6.1 Antrean harian sales

Sediakan tampilan **Belum ditugaskan**, **Perlu dibalas**, **Hari ini**, **Terlambat**, **Menunggu pelanggan**, **Gagal kirim** dan **Selesai**. Setiap kartu memuat nama, kebutuhan, lokasi, pesan terakhir, petugas, tenggat, alasan pengingat serta satu tombol tindakan utama. Tampilkan riwayat lintas kanal sebelum staf membalas.

Setiap prospek aktif harus memiliki petugas atau berada di antrean penugasan dengan tenggat. Tugas yang dialihkan membawa tenggat asli. Kartu memungkinkan staf membalas, mencatat telepon, menjadwalkan survei, menunda dengan alasan, mengalihkan, mengonversi atau membatalkan sesuai izin.

### 6.2 Pemicu dan jadwal awal

Jadwal berikut adalah **usulan yang dapat diubah owner**. Gunakan zona waktu Asia/Jakarta, kalender kerja bengkel dan hari libur. Janji eksplisit pelanggan mengalahkan jadwal standar. Pengingat di luar jam kerja bergeser ke jam kerja berikutnya. H+N dihitung dalam hari kerja dari kejadian acuan.

| Pemicu | Tenggat usulan | Tindakan sistem |
|---|---|---|
| Pertanyaan baru | 15 menit kerja sejak masuk | Tugaskan ke sales yang bertugas. Jika lewat tenggat tanpa respons manusia, beri tahu koordinator atau owner sekali. |
| Sales meminta data yang kurang | H+1 dan H+3 dari permintaan yang berhasil dikirim | Siapkan draf yang hanya menanyakan informasi yang masih kurang. Hentikan jika sudah dijawab. |
| Jadwal survei disepakati | Satu hari kerja sebelum survei | Ingatkan petugas untuk mengonfirmasi waktu, lokasi dan akses. Jika jadwal dibuat mendadak, tampilkan tugas segera. |
| Survei sudah dilakukan | Hari kerja berikutnya | Ingatkan engineer bila hasil belum disahkan atau sales bila prospek siap dikonversi. |
| Proyek sudah terbentuk dan penawaran berhasil dikirim | H+2, H+5 dan H+10 dari pengiriman pertama versi aktif | Minta konfirmasi penerimaan, tawarkan klarifikasi, lalu minta keputusan. Jika masa berlaku berakhir lebih dahulu, arahkan ke tinjauan harga. |
| Pelanggan meminta dihubungi pada tanggal tertentu | Tanggal dan waktu yang disepakati | Tunda pengingat rutin untuk tujuan yang sama dan tampilkan kutipan janji. |
| Jadwal terakhir terlewat tanpa respons | Hari kerja berikutnya | Buat tugas evaluasi bagi sales. Pilih tunda dengan alasan atau tandai batal. Sistem tidak menandai batal sendiri. |

### 6.3 Aturan pengiriman dan penghentian

- Sistem membuat tugas dan draf secara otomatis. **Sales memeriksa dan mengirim setiap pesan keluar** melalui satu kanal yang diizinkan. Jangan mengirim pesan yang sama melalui WA dan email secara bersamaan.
- Gunakan satu tugas aktif per kasus, tujuan dan versi dokumen. Jadwalkan tahap berikutnya setelah upaya sebelumnya berhasil atau petugas mencatat hasil telepon. Bila beberapa tenggat sudah terlewat, tampilkan satu tugas evaluasi tanpa mengejar semua pesan yang tertunda.
- Cek ulang balasan terbaru, izin kontak, status prospek dan versi dokumen tepat sebelum kirim. Pesan masuk baru menghentikan urutan pengingat terkait dan memunculkan tugas **Perlu dibalas**. Tinjau ulang draf lama.
- Pengiriman gagal, dilewati atau belum pasti tidak dihitung sebagai upaya berhasil. Tampilkan alasannya. Hasil belum pasti harus diperiksa sebelum kirim ulang.
- Penawaran direvisi, ditolak, diterima atau kedaluwarsa menghentikan pengingat versi lama. Kontrak aktif mengakhiri tindak lanjut penjualan untuk kebutuhan itu. Penagihan invoice menggunakan antrean finance terpisah.
- Jika pelanggan meminta berhenti dihubungi, catat cakupan permintaan dan blokir tindak lanjut penjualan terkait, termasuk tugas yang sudah terjadwal. Jangan berpindah kanal untuk menghindari permintaan tersebut. Akses, masa simpan dan penghapusan data mengikuti kebijakan perusahaan yang perlu ditetapkan sebelum pilot.

### 6.4 Bantuan AI dan contoh tindakan

AI merangkum percakapan, menyarankan data profil, mendeteksi janji, menyebutkan sumber kutipan dan menyiapkan draf sesuai kanal. Jika tanggal ambigu seperti “Jumat depan”, minta staf memastikan tanggal sebelum membuat janji. AI tidak menggabungkan profil, menjanjikan harga, mengonversi prospek atau menutup peluang secara mandiri.

> **Permintaan data lewat WhatsApp** — Selamat siang, Bu Rina. Untuk kanopi 4 × 6 meter di Cibinong, apakah Ibu sudah memilih jenis atap? Jika memungkinkan, boleh kirim foto area pemasangannya?
>
> **Tindak lanjut penawaran lewat email** — Selamat siang, Bu Rina. Apakah penawaran QUO-01 untuk kanopi di Cibinong sudah Ibu terima? Jika ada bagian spesifikasi atau jadwal yang ingin dibahas, saya siap membantu.

### 6.5 Kriteria penerimaan tambahan

| ID | Uji wajib sebelum pilot | Hasil yang diharapkan |
|---|---|---|
| K12 | Pesan WA pertama diterima dua kali saat model tidak tersedia | Pesan bertahan setelah layanan dimulai ulang. Setelah klasifikasi, hanya ada satu profil, satu prospek dan satu tugas awal. Master pelanggan belum bertambah. |
| K13 | Rina melanjutkan lewat email terverifikasi, kemudian meminta pagar untuk lokasi lain | Satu profil, dua prospek, riwayat kanopi dan pagar terpisah. |
| K14 | Dua pelanggan bernama sama atau memakai nomor bersama | Tidak ada penggabungan otomatis. Staf dapat mengoreksi tautan dan memeriksa audit. |
| K15 | Konversi prospek baru, lalu konversi kebutuhan lain pelanggan yang sama | Satu master pelanggan, dua proyek. Konversi ulang prospek pertama membuka proyek pertama. |
| K16 | Konversi saat belum terkualifikasi, survei salah atau penyimpanan proyek gagal | Tidak ada perubahan sebagian pada pelanggan, prospek atau pengingat. |
| K17 | Pelanggan membalas satu menit sebelum pengingat atau meminta berhenti dihubungi | Draf terjadwal diblokir. Balasan biasa masuk antrean petugas. Permintaan berhenti dihormati. |
| K18 | Petugas berganti saat libur, penjadwal berjalan dua kali, lalu email gagal | Tenggat mengikuti kalender kerja, satu tugas aktif, upaya gagal tidak menaikkan nomor tahap. |
| K19 | Prospek dikonversi lalu penawaran versi baru menggantikan versi lama | Janji yang relevan berpindah ke proyek. Pengingat prospek dan versi lama berhenti. Jadwal versi baru dimulai setelah bukti kirim berhasil. |

## 7. Pilot dan ukuran keberhasilan

Uji dengan sales, finance dan purchasing menggunakan kontak uji. Bandingkan pekerjaan yang sama di sistem lama dan baru, termasuk penggunaan ponsel. Mulai dengan satu nomor WA dan satu mailbox bersama. Pertahankan akses ke alur lama selama transisi dan aktifkan hanya satu jalur pengiriman untuk setiap permintaan.

| Metrik | Definisi dan target awal usulan |
|---|---|
| Waktu respons pertama | Median dan persentil ke-90 dari pesan pertama yang belum dijawab hingga balasan manusia diterima penyedia, dalam jam kerja. Pisahkan WA dan email. Target median turun 30% dari kondisi awal. |
| Kemudahan membalas | Dari kasus terbuka, pilih templat lalu kirim dalam maksimal dua tindakan untuk balasan sederhana dengan penerima lengkap, tanpa pindah halaman. |
| Tindak lanjut terlewat | Jumlah tugas lewat tenggat yang belum ditangani dibagi tugas jatuh tempo. Bandingkan mingguan. |
| Cakupan prospek aktif | Persentase prospek aktif dengan petugas dan tindakan berikutnya bertenggat. Tampilkan daftar pengecualian setiap hari. |
| Konversi prospek | Jumlah prospek yang menjadi proyek dibagi jumlah prospek masuk dari kelompok bulan yang sama. Pisahkan per sumber. |
| Keberhasilan penjualan | Jumlah proyek dengan kontrak aktif dibagi proyek yang dibuat dari kelompok prospek yang sama. Tampilkan alasan batal dan lama waktu menuju kontrak. |
| Respons follow-up | Kasus unik yang mendapat jawaban pelanggan dalam tujuh hari setelah tindak lanjut berhasil dibagi kasus unik yang ditindaklanjuti dengan masa pengamatan lengkap. |
| Ketepatan pengiriman | Nol salah penerima, duplikasi akibat klik ulang, kebocoran catatan internal dan sukses palsu pada skenario uji P0. |

**Keputusan sebelum integrasi** mencakup penyedia email dan mailbox yang boleh diakses, pembagian akses antartim, jam layanan dan eskalasi, masa simpan pesan serta lampiran, dan siapa yang berhak mengonfirmasi pengiriman manual.

[Prototipe](inbox-demo.html) hanya menyimulasikan pengalaman memilih kasus, berpindah kanal, membalas, menangani kegagalan dan membuat pengingat. Data contoh hilang saat halaman dimuat ulang. Prototipe tidak terhubung ke akun, database, AI atau layanan pengiriman.

## 8. Alur ERP dan sumber data

**Tujuan operasional.** Dari satu angka di dashboard, pengguna berwenang dapat membuka daftar transaksi, dokumen asal, persetujuan dan jurnal terkait. Setiap transaksi dimasukkan satu kali. Sistem memakai referensi yang sama untuk stok, biaya proyek, pembukuan dan pajak.

Bagian 8–15 melengkapi [alur proyek E01–E12](PRD-ERP-AI.md) dan mempertahankan konversi pada bagian 5. Angka contoh dan aturan baru merupakan usulan untuk validasi. Keberadaan tabel atau kode akun belum menjamin fitur siap digunakan.

| Fondasi yang ditemukan | Kebutuhan tambahan |
|---|---|
| [Mesin biaya rata-rata](live/src/engine/stock.ts) dan [layanan stok](live/src/services/stock.ts) | Reservasi per proyek, bahan sisa potong, transfer, opname dan rekonsiliasi nilai stok. |
| [Master COA](master_coa/coa_master.csv), [migrasi](live/schema/005_master_coa.sql) dan [mesin jurnal](live/src/engine/journal.ts) | Pemetaan akun berversi, pilihan perlakuan DP dan pekerjaan dalam proses, buku pembantu serta kontrol tutup buku. |
| [Mesin tagihan](live/src/engine/billing.ts) dan [jurnal](live/src/engine/journal.ts) memakai komponen PPN dan PPh | Profil perpajakan, dokumen pendukung, rekonsiliasi, SPT, SPPT dan kalender kewajiban. |
| [Layanan laporan](live/src/services/reports.ts) menghitung kas, laba, umur piutang dan utang serta proyeksi | Tampilan khusus per peran, pembanding periode, penelusuran sumber dan tindakan langsung. |

~~~mermaid
flowchart TD
  A[Profil CRM] --> B[Prospek terkualifikasi]
  B --> C[Konversi ke proyek dan master pelanggan]
  C --> D[Survei sah dan BOM berversi]
  D --> E[RAB, penawaran disetujui dan kontrak]
  E --> F[Reservasi bahan]
  F -->|Kekurangan| G[PR, PO dan penerimaan]
  G --> H[Persediaan]
  G --> I[Pencocokan faktur dan utang]
  F -->|Stok tersedia| J[Pengeluaran ke WO]
  H --> J
  J --> K[Produksi, QC, instalasi dan BAST]
  E --> L[DP dan termin sesuai kontrak]
  K --> L
  L --> M[Piutang dan alokasi pembayaran]
  I --> N[Register pajak transaksi]
  L --> N
  N --> O[Rekonsiliasi dan SPT]
  P[Objek tanah dan bangunan] --> Q[SPPT per tahun]
  Q --> R[Verifikasi kewajiban dan pembayaran]
  I & M & R --> S[Kas dan bank]
  S & H & J & N & K --> T[Buku besar sesuai kebijakan]
  T --> U[Laporan dan dashboard]
~~~

Panah menunjukkan keterkaitan data. SPT, BAST dan laporan tidak memposting ulang transaksi yang sudah dibukukan. Tanggal dokumen, kejadian fisik, pembukuan, masa pajak dan jatuh tempo disimpan terpisah. Periode laporan harus menyebut tanggal yang digunakan.

**Kunci lintas modul.** Setiap baris transaksi menyimpan ID sumber dan baris asal, versi dokumen, tanggal efektif, cabang bila ada, petugas dan status. Tambahkan proyek, lokasi kerja (site_id), WO, gudang, pusat biaya, akun dan kode pajak sesuai jenis transaksi. Untuk pekerjaan onsite, lokasi wajib mengikuti penugasan dan dokumen sumber pada bagian 16. Biaya kantor tidak dipaksakan ke proyek. Satu faktur untuk beberapa proyek memakai rincian alokasi yang totalnya harus sama dengan nilai sumber.

## 9. Inventori dan gudang

**Pengguna utama** adalah gudang, purchasing, engineer dan supervisor. Menu mencakup stok per lokasi, reservasi proyek, penerimaan, pengeluaran, retur, transfer, sisa potong, opname dan perencanaan pembelian.

### 9.1 Master dan saldo

| Objek | Data wajib atau aturan |
|---|---|
| Item | SKU unik, nama, kategori, spesifikasi, ukuran, ketebalan, panjang standar bila relevan, satuan dasar, satuan beli, faktor konversi, status aktif, akun persediaan dan biaya. |
| Lokasi | Gudang, rak atau lokasi proyek, penanggung jawab, area karantina dan lokasi transit. Pisahkan stok milik pelanggan dari aset bengkel. |
| Unit fisik | ID batang, lembar atau lot bila dilacak, panjang atau dimensi tersisa, kondisi, sumber penerimaan dan label QR opsional. |
| Saldo awal | Tanggal cutover, kuantitas, nilai, bukti hitung dan persetujuan. Cocokkan dengan saldo awal COA tanpa membuat jurnal pembukaan kedua. |
| Perencanaan | Pemasok utama, waktu pasok, stok pengaman, jumlah minimum pembelian, kelipatan kemasan dan tanggal kebutuhan proyek. |

Gunakan satu satuan dasar per SKU. Contoh satu batang standar sepanjang 6 m dapat dibeli dalam batang dan dikelola dalam meter. Konversi kilogram ke meter memerlukan faktor yang disahkan per profil. Potongan 2 m dan 3 m tidak otomatis memenuhi kebutuhan satu batang utuh 5 m.

- **Stok fisik di lokasi** = saldo awal + seluruh mutasi masuk dibukukan − seluruh mutasi keluar dibukukan. Tampilkan karantina dan transit terpisah.
- **Stok bebas** = fisik layak pakai milik bengkel − reservasi aktif. Reservasi tidak mengubah nilai buku.
- **Kekurangan proyek** = maksimum nol dari kebutuhan BOM yang belum dipakai dikurangi reservasi sendiri, stok bebas yang baru dialokasikan dan sisa PO khusus proyek yang diperkirakan tiba tepat waktu. Hitung tiap unit hanya sekali.
- **Titik pesan ulang** = rata-rata pemakaian harian × waktu pasok dalam hari + stok pengaman. Beri peringatan jika stok bebas ditambah pasokan bebas yang tiba tepat waktu mencapai atau melewati batas bawah. Tampilkan dasar perhitungan dan PO terbuka sebelum membuat PR.

### 9.2 Alur transaksi

| ID | Proses | Kontrol dan hasil |
|---|---|---|
| INV-01 | Reservasi | Gunakan BOM yang disahkan. Kunci saldo saat dua proyek meminta item yang sama. Lepaskan sisa saat revisi atau pembatalan dengan alasan. |
| INV-02 | Penerimaan PO | Catat surat jalan, jumlah datang, diterima, karantina dan ditolak. Hanya jumlah diterima yang tersedia. Sisakan PO terbuka untuk kekurangan. Cegah penerimaan ganda. |
| INV-03 | Pengeluaran dan retur | Pindai atau pilih item, WO dan lokasi. Tolak stok negatif. Retur dari WO harus merujuk pengeluaran asal dan membalik biaya sesuai nilai asal, maksimal jumlah yang belum dikembalikan. |
| INV-04 | Pemotongan | Catat bahan induk, hasil terpakai, sisa layak pakai dan susut. Jumlah panjang dan nilai harus dapat direkonsiliasi. Sisa bernilai tetap tersedia dengan ID baru yang merujuk induk. |
| INV-05 | Transfer | Gudang asal mengirim ke transit. Gudang tujuan mengonfirmasi jumlah diterima. Selisih tetap dalam pemeriksaan. Transfer internal tidak menghasilkan omzet atau beban proyek. |
| INV-06 | Opname | Simpan saldo saat hitung dimulai. Petugas menghitung tanpa melihat saldo buku. Pisahkan mutasi setelah waktu acuan, hitung ulang selisih, minta persetujuan pihak lain, lalu bukukan penyesuaian. |
| INV-07 | Retur pemasok | Kaitkan penerimaan, kondisi barang, jumlah dikembalikan dan nota kredit atau pengganti. Perbarui stok, utang dan dokumen pajak terkait sesuai hasil pemeriksaan. |

**Penilaian.** Pertahankan rata-rata bergerak per item dan gudang. Saat masuk, bagi nilai saldo sebelumnya ditambah nilai masuk dengan kuantitas baru. Saat keluar, gunakan biaya rata-rata saat transaksi. Simpan presisi internal dan alokasikan sisa pembulatan pada pengeluaran terakhir agar kuantitas nol tidak menyisakan nilai. Mutasi mundur yang mengubah harga pokok memerlukan simulasi dampak dan persetujuan akuntan.

**Contoh uji.** Empat batang senilai Rp500.000 per batang ditambah enam batang senilai Rp550.000 per batang menghasilkan 10 batang senilai Rp5.300.000. Setelah tiga batang dipakai, biaya WO Rp1.590.000 dan saldo tujuh batang Rp3.710.000. Retur satu batang dari transaksi itu mengubah saldo menjadi delapan batang senilai Rp4.240.000.

## 10. COA dan pembukuan

### 10.1 Bagan akun dan pemetaan

Gunakan [bagan akun enam digit](11_coa_dan_kode_akuntansi.md) sebagai titik awal. Kelompokkan aset, liabilitas, ekuitas, pendapatan, biaya langsung, beban operasional dan pos lainnya sesuai hierarki master. Akun kontra mempertahankan saldo normal masing-masing. Gunakan dimensi proyek dan pusat biaya untuk analisis tanpa membuat akun baru untuk setiap pelanggan.

| Peristiwa | Debit contoh | Kredit contoh |
|---|---|---|
| Penerimaan material sah | 114099 Persediaan | 211099 Penerimaan belum difakturkan |
| Faktur pemasok cocok | 211099 dan 118001 bila PPN masukan memenuhi syarat | 211001 Utang pemasok serta akun potongan yang sesuai bila berlaku |
| Pelunasan pemasok | 211001 Utang pemasok | 112001 Bank operasional |
| Bahan keluar langsung ke beban | 510099 Material proyek | 114099 Persediaan |
| Upah langsung terutang | 520099 Tenaga kerja langsung | 212001 Utang gaji |
| Penagihan DP yang diperlakukan sebagai kewajiban | 113001 Piutang pelanggan | 215001 DP pelanggan |
| Penerimaan uang | 112001 Bank operasional | 113001 Piutang pelanggan |
| Pelepasan DP saat pendapatan diakui | 215001 DP pelanggan | 420099 Pendapatan usaha |
| Penagihan sisa yang telah menjadi pendapatan | 113001 Piutang pelanggan | 420099 Pendapatan usaha |
| Reklasifikasi retensi yang semula masuk piutang biasa | 113002 Piutang retensi | 113001 Piutang pelanggan |

Contoh selain baris pajak memakai nilai tanpa pajak. Kode agregat mengikuti [migrasi COA](live/schema/005_master_coa.sql). Gunakan akun rinci yang disahkan bila tersedia. Pemetaan DP di atas adalah rancangan untuk skenario PRD ERP. Mesin jurnal saat ini mengkredit pendapatan pada jurnal invoice sehingga perlakuan DP harus dipisahkan sebelum diterapkan.

- **COA-01.** Simpan kode unik, induk, tipe, saldo normal, izin posting, mata uang dasar, tanggal efektif dan status. Tolak siklus induk, akun tidak aktif serta jurnal ke akun kelompok. Akun yang pernah dipakai hanya boleh dinonaktifkan untuk transaksi baru.
- **COA-02.** Pemetaan per jenis transaksi, kategori item dan kode pajak memiliki versi, tanggal berlaku, pembuat serta penyetuju. Tampilkan simulasi jurnal sebelum aktivasi. Tahan transaksi jika akun belum disahkan, termasuk selisih opname, susut dan PBB.
- **COA-03.** Bila kebijakan memakai barang dalam proses, kumpulkan biaya sesuai tahap di 115001 Fabrikasi, 115002 Konstruksi atau 115003 Instalasi. Pindahkan ke HPP sesuai kebijakan pengakuan. Jangan mendebit HPP langsung sekaligus mengkapitalisasi biaya yang sama. Akuntan menentukan perlakuan sebelum proyek dimulai.
- **COA-04.** Wajibkan jurnal seimbang, periode terbuka, referensi unik dan izin sesuai peran. Jurnal manual ke akun kendali stok, utang atau piutang memerlukan referensi buku pembantu dan pemeriksaan khusus. Koreksi melalui jurnal balik yang tertaut.

### 10.2 Kas, aset, upah dan penutupan

| Area | Alur dan hasil wajib |
|---|---|
| Kas dan bank | Impor mutasi rekening dengan deteksi duplikat, cocokkan ke satu atau beberapa pembayaran, tandai transaksi belum dikenal, rekonsiliasi saldo awal hingga akhir per rekening. Transfer antarbank tidak dihitung sebagai pendapatan. |
| Kas kecil dan uang muka | Catat penerima, tujuan, proyek, batas pertanggungjawaban, bukti belanja dan pengembalian sisa. Tampilkan uang muka yang belum diselesaikan. |
| Upah | Sumber jam atau hari kerja dan tarif disetujui supervisor. Finance memverifikasi rekap, potongan dan pembayaran. Cegah biaya ganda antara log WO dan rekap upah. |
| Aset tetap | Kartu aset, nomor inventaris, lokasi, perolehan, umur manfaat, nilai residu, metode, pemeliharaan dan pelepasan. Pisahkan jadwal penyusutan komersial dan fiskal. Maksimal satu posting per aset dan periode untuk setiap buku. |
| Laporan | Buku besar, neraca saldo, posisi keuangan, laba rugi, perubahan ekuitas, arus kas, biaya per proyek, umur utang dan piutang, pergerakan persediaan dan rincian pajak. Tampilkan periode pembanding dan ekspor sesuai izin. |

**Tutup bulan.** Akuntan mencocokkan kartu stok dengan persediaan, penerimaan dengan akun 211099, umur tagihan dengan akun kendali, bank dengan rekening koran, serta biaya proyek dengan WIP atau HPP. Tinjau penyusutan, kewajiban pajak dan jurnal tertunda. Tampilkan nilai selisih, pemilik dan bukti penyelesaian. Blokir penutupan bila jurnal tidak seimbang atau selisih material belum diselesaikan. Pembukaan kembali memerlukan alasan, persetujuan owner dan jejak versi laporan. Periode pembukuan dan status pelaporan pajak tetap terpisah.

## 11. Pajak dan SPT

**SPT** di bagian ini adalah Surat Pemberitahuan untuk administrasi pajak pusat. **SPPT PBB-P2** dikelola pada bagian 12. Status PKP, kewajiban, tarif, dasar pengenaan dan fasilitas perusahaan belum diverifikasi. Akuntan atau petugas pajak menentukan profil yang berlaku. Jangan memakai angka bawaan mesin lama sebagai kebijakan otomatis.

### 11.1 Profil dan register pajak

| ID | Kebutuhan | Kontrol |
|---|---|---|
| TAX-01 | Profil entitas, identitas pajak, status PKP beserta tanggal efektif, tahun buku, jenis kegiatan dan kewajiban aktif | Setiap aturan memiliki dasar rujukan, periode berlaku, tarif, metode DPP, cara pembulatan dan penyetuju. Blokir aturan tumpang tindih atau kosong. |
| TAX-02 | Klasifikasi per baris untuk penjualan barang, fabrikasi, pemasangan, jasa konstruksi, sewa, upah dan subkontrak | Petugas menilai kontrak, pihak lawan dan dokumen pendukung. Jangan menetapkan jenis pajak dari kata “bengkel” atau “konstruksi” saja. |
| TAX-03 | Register PPN masukan dan keluaran bila relevan | Simpan nomor dokumen, tanggal, masa, DPP, nilai pajak, status pengkreditan, invoice dan pembetulan. Pisahkan transaksi dengan perlakuan pajak berbeda. |
| TAX-04 | Register PPh yang dipotong pihak lain dan yang dipotong perusahaan | Sediakan kategori PPh 21, 23, final dan lainnya sesuai profil. Catat objek, lawan transaksi, bukti potong, status final, nilai dan akun. Pisahkan potongan yang dapat dikreditkan dari pajak final. |
| TAX-05 | Rekonsiliasi komersial dan fiskal | Bandingkan register dengan akun 118001, 118002, 213001–213004 sesuai pemetaan. Telusuri transaksi tanpa bukti, salah masa, beda nominal dan koreksi fiskal. |
| TAX-06 | Kalender dan arsip | Simpan tenggat bayar dan lapor secara terpisah, PIC, bukti setor, referensi penerimaan, bukti lapor dan riwayat pembetulan. Perubahan tenggat harus memiliki sumber dan persetujuan. |

**Pemisahan nilai.** Tampilkan nilai kontrak, subtotal setelah diskon, DPP pajak, PPN, potongan PPh, retensi, jumlah yang wajib ditransfer dan pembayaran aktual dalam kolom terpisah. Uji menggunakan contoh sintetis dengan nilai komersial Rp10 juta, tambahan pajak Rp1 juta dan potongan sah Rp200 ribu. Jika tidak ada retensi, jumlah transfer Rp10,8 juta. Saat pembayaran itu diterima, saldo tagihan nol. Jika bukti potong belum diterima, buat tugas dokumen tertunda tanpa mengurangi tagihan untuk kedua kalinya. Nilai contoh tidak menetapkan tarif.

### 11.2 Persiapan SPT Masa dan Tahunan

1. **Buka periode.** Buat daftar kerja hanya untuk kewajiban yang aktif. Ambil transaksi relevan dan tampilkan tanggal pembaruan sumber.
2. **Rekonsiliasi.** Untuk SPT Masa, cocokkan register faktur, pemotongan dan penyetoran dengan dokumen resmi. Untuk SPT Tahunan Badan, sediakan neraca, laba rugi, rekonsiliasi fiskal, penyusutan, kredit pajak dan lampiran sesuai profil.
3. **Tinjau.** Petugas menyelesaikan pengecualian. Pemeriksa menyetujui paket kerja berversi. Ekspor rekap CSV dan lampiran. Ekspor khusus Coretax hanya diaktifkan setelah format resmi yang berlaku lolos pengujian.
4. **Bayar dan lapor.** Petugas berwenang melakukan proses resmi melalui kanal DJP. Catat hasil bayar bila diperlukan dan arsipkan bukti penerimaan pelaporan. Ekspor atau pembayaran saja tidak mengubah status menjadi sudah dilaporkan.
5. **Pembetulan.** Simpan versi terdahulu, alasan, selisih nilai, dokumen pengganti dan bukti baru. Hindari penjumlahan versi lama dan baru pada dashboard.

Rujukan proses resmi DJP untuk validasi implementasi adalah [SPT Masa PPN](https://pajak.go.id/id/coretaxpedia/cara-buat-spt-masa-ppn) dan [SPT Tahunan Badan](https://www.pajak.go.id/id/coretaxpedia/lapor-spt-tahunan-badan). Tinjau ulang ketentuan saat konfigurasi dan setiap perubahan aturan.

## 12. SPPT PBB-P2

Untuk rancangan ini, SPPT berarti **Surat Pemberitahuan Pajak Terutang** atas Pajak Bumi dan Bangunan Perdesaan dan Perkotaan. Modul mengelola dokumen yang diterima untuk tanah atau bangunan terkait usaha. Verifikasi kewajiban perusahaan per objek, terutama bila bengkel menyewa lokasi. Acuan daerah untuk lokasi Cibinong adalah [FAQ Bappenda Kabupaten Bogor](https://bappenda.bogorkab.go.id/faq). Untuk lokasi lain, gunakan sumber pemerintah daerah yang sesuai.

| Tahap | Data dan tindakan |
|---|---|
| PBB-01 · Daftar objek | Simpan Nomor Objek Pajak (NOP) sebagai teks agar nol awal terjaga, wilayah, alamat, luas tanah dan bangunan, hubungan ke kartu aset atau kontrak sewa, nama wajib pajak sesuai dokumen, pihak penanggung pembayaran dan petugas. |
| PBB-02 · Terima SPPT | Unggah dokumen dan catat tahun pajak, nomor, tanggal, NJOP sesuai dokumen, nilai terutang, jatuh tempo serta sumber. Satu versi aktif per wilayah, NOP dan tahun pajak. Simpan versi pengganti dan alasan perubahan. |
| PBB-03 · Verifikasi | Bandingkan NOP, nama, luas, nominal dan penanggung pembayaran dengan data tahun sebelumnya serta perjanjian sewa. Kesalahan atau keberatan masuk antrean pemeriksaan. Tenggat tidak berubah tanpa dasar resmi. |
| PBB-04 · Anggarkan dan bayar | Masukkan kewajiban perusahaan yang telah diverifikasi ke proyeksi kas. Finance mengunggah bukti bayar, nomor transaksi dan tanggal. Akuntan mencocokkan mutasi bank dan bukti pelunasan. Pisahkan pokok, penyesuaian dan denda bila tercantum. |
| PBB-05 · Tutup dan arsip | Status lunas memerlukan nilai tersisa nol dan bukti terverifikasi. Tampilkan objek tanpa SPPT tahun berjalan, belum diverifikasi, mendekati jatuh tempo, menunggak, dalam pemeriksaan dan lunas. |

**Pengingat internal usulan** pada H-30, H-14, H-7 dan H-1 berdasarkan jatuh tempo di dokumen. Saat melewati tenggat, eskalasi ke finance dan owner. Jika dokumen baru direkam menjelang jatuh tempo, buat satu tugas terkini. Hentikan pengingat setelah pelunasan terverifikasi. Untuk objek yang dibayar pemilik gedung, simpan bukti pemantauan tanpa membentuk utang perusahaan secara otomatis.

**Jurnal.** Jika kewajiban perusahaan diakui lebih dahulu, debit akun beban atau alokasi yang disetujui dan kredit utang PBB. Saat dibayar, debit utang PBB dan kredit bank. Jika sudah tercatat lewat transaksi lain, tautkan bukti tersebut. Akuntan harus memetakan akun khusus sebelum posting. Jangan memakai akun PPh atau PPN sebagai pengganti.

## 13. Dashboard dan tindakan per peran

### 13.1 Tampilan awal owner

| Posisi | Informasi | Tindakan |
|---|---|---|
| Atas | Periode, tanggal posisi saldo, proyek, cabang, gudang, pembanding, waktu pembaruan dan kondisi sinkronisasi | Simpan filter pribadi, kembali ke hari ini, buka data yang belum sinkron. |
| Baris 1 | Kas dan bank, kas terendah proyeksi 13 minggu, piutang lewat tempo, utang jatuh tempo 30 hari, pajak segera jatuh tempo | Buka daftar penyusun saldo dan petugas terkait. |
| Baris 2 | Grafik mingguan kas masuk dan keluar, garis saldo, pendapatan versus HPP dan laba kotor bulanan | Pilih minggu atau bulan untuk membuka transaksi dan membandingkan periode setara. |
| Baris 3 | Daftar proyek menurut risiko margin, progres, hambatan bahan, NCR dan termin berikutnya | Buka proyek, lihat perubahan terakhir dan tugaskan tindak lanjut. |
| Baris 4 | Tahapan penjualan, follow-up terlambat, barang kritis, SPPT belum lengkap, SPT belum dilaporkan dan persetujuan tertunda | Ambil tugas atau buka bukti. Persetujuan tetap melalui layar detail. |

Tampilkan maksimal empat indikator prioritas sebelum menggulir di ponsel. Urutkan tindakan menurut tenggat dan dampak. Gunakan teks status serta ikon agar makna tidak bergantung pada warna. Tampilkan jumlah dokumen dan nilai rupiah bersama bila relevan.

### 13.2 Dashboard operasional

| Peran | Angka dan visual utama | Tindakan dari dashboard |
|---|---|---|
| Owner | Laba, kas, proyek berisiko, komitmen pembelian, kewajiban pajak dan antrean persetujuan | Buka rincian penawaran, PR, PO atau pengecualian. |
| Sales | Prospek per sumber, waktu respons WA/email, janji hari ini, umur penawaran, konversi proyek dan kontrak | Balas, jadwalkan survei, tinjau prospek, buka alasan batal. |
| Engineer | Survei tertunda, BOM menunggu pengesahan, revisi yang memengaruhi proyek dan bahan belum lengkap | Bandingkan versi dan verifikasi ukuran. |
| Estimator | RAB tertunda, harga belum diperbarui, penawaran di bawah batas margin dan revisi belum dihitung | Buka rincian harga, ubah simulasi, ajukan persetujuan. |
| Purchasing | PR belum diproses, PO terlambat, nilai sisa pesanan, ketepatan pemasok dan perbedaan harga | Tinjau PO, hubungi pemasok atau minta koreksi faktur. |
| Gudang | Stok fisik, bebas, dipesan, transit, karantina, stok kritis, umur stok dan selisih opname | Buka kartu per SKU dan lokasi, terima, transfer, hitung ulang atau buat usulan PR. |
| Supervisor | WO per tahap, progres berbobot, jam kerja, pemakaian versus BOM, jadwal instalasi dan punch list | Buka WO, catat hambatan dan perbarui bukti progres. |
| QC | Inspeksi menunggu, kelulusan pertama, NCR terbuka menurut umur dan tingkat kritis, biaya perbaikan | Jadwalkan inspeksi ulang dan verifikasi tindakan korektif. |
| Finance | Saldo per rekening, piutang dan utang menurut umur, retensi, uang muka, mutasi belum cocok, jatuh tempo pajak dan PBB | Cocokkan mutasi, tindak lanjuti invoice dan unggah bukti. |
| Akuntan | Neraca saldo, selisih buku pembantu, saldo penerimaan belum difakturkan, WIP, penyusutan, register pajak, SPT dan tutup bulan | Telusuri jurnal, temukan dokumen hilang, siapkan pembetulan dan tinjau periode. |

### 13.3 Kamus indikator

| Indikator | Perhitungan, sumber dan batas interpretasi |
|---|---|
| Kas dan bank | Saldo awal ditambah debit dikurangi kredit akun kas dan bank sampai tanggal posisi. Pisahkan rekening belum direkonsiliasi dan dana terbatas. |
| Proyeksi kas 13 minggu | Saldo awal minggu + penerimaan terjadwal − pembayaran terjadwal. Saldo akhir menjadi awal minggu berikutnya. Pisahkan invoice pasti dari peluang penjualan. Ganti komitmen PO dengan faktur saat tersedia agar tidak dihitung dua kali. |
| Piutang dan utang | Nilai neto dokumen terbuka pada tanggal posisi setelah alokasi dan koreksi efektif. Kelompokkan belum jatuh tempo, jatuh tempo hari ini, terlambat 1–30, 31–60, 61–90 dan lebih dari 90 hari. Tampilkan retensi terpisah. |
| Pendapatan dan laba | Pendapatan bersih dari jurnal setelah diskon dan retur. Laba kotor = pendapatan bersih − HPP diakui. Margin kotor = laba kotor ÷ pendapatan bersih positif. Tampilkan laba bersih setelah pos lain dan pajak sesuai buku. |
| Margin proyeksi proyek | (DPP kontrak aktif − estimasi biaya akhir) ÷ DPP kontrak positif. Utamakan biaya aktual ditambah sisa biaya yang sudah ditinjau. Sorot potensi rugi dan penurunan terhadap rencana dalam poin persentase. |
| Nilai stok | Jumlah nilai kartu stok milik perusahaan pada tanggal posisi, termasuk transit satu kali. Tampilkan barang karantina dan selisih terhadap buku besar. |
| Umur stok | Hari sejak penerimaan setiap lapisan stok yang masih ada berdasarkan alokasi kuantitas tertua dahulu untuk analisis umur. Biaya buku tetap rata-rata bergerak. Jika asal saldo awal tidak diketahui, tampilkan umur tidak diketahui. |
| Akurasi opname | Baris SKU dan lokasi yang sesuai toleransi dibagi seluruh baris dihitung. Tampilkan juga nilai absolut selisih agar kelebihan dan kekurangan tidak saling meniadakan. |
| Ketepatan pemasok | Baris PO yang diterima lengkap sesuai tanggal janji awal dibagi baris yang sudah jatuh tempo pada periode, kecuali pembatalan sah. |
| Kelulusan QC pertama | WO yang lulus inspeksi pertama dibagi WO dengan inspeksi pertama selesai. Inspeksi ulang tidak menambah penyebut. |
| Kepatuhan pajak | Jumlah kewajiban dengan bukti lapor tepat waktu dibagi kewajiban lapor yang jatuh tempo. Ukur pembayaran tepat waktu secara terpisah. Tampilkan bukti potong hilang dan selisih register. |
| SPPT tahunan | Jumlah objek relevan tanpa dokumen aktif, nilai kewajiban perusahaan yang belum dibayar, nominal tertunggak dan objek dengan bukti lunas. Objek tanpa dokumen tidak dianggap bernilai nol. |

Saldo diukur pada satu tanggal. Arus dihitung sepanjang periode. Pembanding bulan berjalan menggunakan jumlah hari setara. Jika penyebut nol atau data belum lengkap, tampilkan “Belum tersedia” beserta alasannya. Semua kartu memakai filter dan izin yang sama dengan tabel rincian serta ekspor. Jika pengguna tidak berhak melihat biaya, sembunyikan juga angka turunan yang dapat mengungkap biaya.

### 13.4 Peringatan dan eskalasi

- **Kritis** — saldo kas proyeksi negatif, transaksi stok tidak seimbang, kewajiban lewat tempo, NCR kritis atau jurnal gagal. Tampilkan nilai dampak, pemilik dan tautan sumber.
- **Perlu ditinjau** — stok mencapai titik pesan ulang, harga lama, margin turun, dokumen pajak hilang atau persetujuan mendekati tenggat. Ambang ditetapkan owner sesuai jenis pekerjaan.
- **Penyelesaian** — satu peringatan per objek dan aturan aktif. Saat kondisi pulih, simpan waktu penyelesaian. Menunda peringatan memerlukan alasan dan tenggat baru tanpa mengubah tanggal jatuh tempo resmi.

## 14. AI lokal, hak akses dan penerapan

**Contoh pertanyaan owner** — “Mengapa saldo kas minggu depan turun?” Asisten membandingkan jadwal penerimaan dan pembayaran, menampilkan tiga penyebab terbesar, nominal, tanggal dan tautan sumber. Jika bank belum direkonsiliasi, asisten menyebutkan keterbatasan tersebut. Petugas gudang yang bertanya tentang stok hanya menerima data lokasi sesuai izinnya.

Gunakan profil model lokal dan pengujian pada [PRD ERP bagian 6](PRD-ERP-AI.md). Mesin laporan menghitung seluruh angka. AI hanya membaca hasil berizin, menjelaskan selisih, mengekstrak draf dari dokumen uji dan menyarankan tindakan. Verifikasi manual wajib untuk NOP, NPWP, nomor rekening, masa pajak dan nominal. Model tidak boleh menyetujui penyesuaian stok, mengganti COA, menentukan kewajiban pajak, melakukan pembayaran atau menyampaikan SPT. Jangan masukkan kredensial dan tanda tangan elektronik ke konteks model.

- **P0 sebelum pilot transaksi** — validasi master, saldo awal, penomoran unik, akun kendali, unit stok, akses, jejak audit, cadangan dan mekanisme pemulihan. Uji satu proyek sampai rekonsiliasi.
- **P0 sebelum pemakaian operasional** — aktifkan register dan kalender kewajiban yang relevan, laporan inti dan daftar pengecualian. Jalankan satu penutupan bulan paralel dengan pembukuan lama. Pastikan petugas mengesahkan selisih dan hasil migrasi.
- **P1 sesudah angka tervalidasi** — QR, analisis umur bahan, proyeksi kas lanjutan, ringkasan AI dan integrasi ekspor resmi yang telah diuji.

## 15. Uji penerimaan ERP

| ID | Skenario | Hasil wajib |
|---|---|---|
| U01 | Prospek lama memesan lagi | Profil tetap satu. Proyek baru hanya terjadi setelah konversi. Dashboard memisahkan jumlah proyek dari kontrak aktif. |
| U02 | Dua proyek masing-masing meminta enam dari delapan batang tersedia | Total reservasi paling banyak delapan. Kekurangan empat terlihat dan tidak membentuk PR ganda. |
| U03 | Penerimaan parsial, retur dan transfer antargudang | Contoh nilai bagian 9 cocok dengan kartu stok dan buku besar. Transfer tidak menggandakan nilai saat transit. |
| U04 | Batang 6 m dipotong untuk 4 m pekerjaan, sisa 1,95 m dan susut 0,05 m | Total 6 m terlacak. Nilai bahan induk sama dengan alokasi terpakai, sisa dan susut. |
| U05 | Posting ke induk 115000, akun nonaktif atau periode terkunci | Ditolak tanpa perubahan jurnal maupun stok. Posting ulang ID sumber yang sama tidak menciptakan jurnal kedua. |
| U06 | Kontrak Rp10 juta, DP Rp3 juta dengan kebijakan kewajiban | DP tidak menambah pendapatan saat diterima. Setelah serah terima dan pengakuan penuh, pendapatan total Rp10 juta dan saldo DP nol. |
| U07 | Biaya melalui WIP kemudian dipindah ke HPP | WIP berkurang sebesar biaya yang dialihkan. Angka biaya proyek tidak bertambah dua kali. |
| U08 | Invoice dengan pajak dan potongan pada contoh bagian 11 | Transfer Rp10,8 juta melunasi nilai neto. Bukti potong belum diterima tetap muncul sebagai tugas dokumen. |
| U09 | Ekspor SPT, bayar, lapor, lalu pembetulan | Ekspor tidak dianggap pelaporan. Versi lama dapat dibuka dan hanya versi aktif masuk rekap. |
| U10 | SPPT sama diunggah dua kali dan tahun berikutnya sekali | Dua kewajiban tahunan yang berbeda, tanpa duplikasi tahun pertama. Objek yang ditanggung pemilik gedung tidak menambah utang perusahaan. |
| U11 | Invoice dibayar bulan berikutnya | Dashboard posisi akhir bulan sebelumnya masih menunjukkan piutang. Posisi setelah pembayaran menunjukkan saldo berkurang. |
| U12 | Periksa filter laporan, hak akses dan AI mati | Jumlah rincian sesuai kartu. Pengguna gudang tidak melihat saldo pajak atau margin melalui pencarian, ekspor maupun AI. Transaksi manual tetap berjalan. |
| U13 | Pulihkan cadangan ke lingkungan uji | Saldo per akun, SKU, dokumen terbuka, arsip pajak dan riwayat cocok. Tidak terjadi kirim ulang pesan atau transaksi pembayaran. |

**Keputusan sebelum konfigurasi produksi.** Owner dan akuntan mengesahkan perlakuan DP dan WIP, status perpajakan, daftar kewajiban dan objek SPPT, pemetaan akun yang belum tersedia, kalender tenggat, toleransi opname, batas materialitas dan kewenangan pengganti saat petugas utama tidak tersedia.

## 16. Manajemen proyek luar kota dan onsite

**Tujuan.** Pekerja dapat berangkat langsung dari tempat asal ke lokasi pelanggan. Pemasok dapat mengirim bahan langsung ke lokasi tersebut. Kantor pusat tetap dapat memeriksa siapa yang bekerja, bahan yang tersedia, uang yang sudah dipakai, progres yang disahkan dan estimasi laba per lokasi.

**Contoh utama.** Untuk proyek di Semarang, purchasing memesan baja dari pemasok lokal. Mandor menerima pekerja di Semarang dan petugas gudang proyek memeriksa kiriman. Tidak perlu membuat perjalanan pekerja melalui Cibinong atau mutasi fiktif di gudang pusat. Seluruh kejadian menggunakan proyek hasil konversi prospek pada bagian 5.

### 16.1 Pengaturan proyek dan lokasi

Pertahankan tiga nilai pada [pengaturan tipe pekerjaan](live/src/server/modules/sales.ts). Pisahkan lokasi pengerjaan, lingkup kontrak dan asal bahan agar satu proyek dapat memakai beberapa cara pengadaan.

| Pilihan pengguna | Pengaturan dan dampak |
|---|---|
| Bengkel saja | Gunakan `bengkel`. Produksi di workshop dan bukti penyerahan sesuai kontrak. |
| Bengkel dan pemasangan | Gunakan `bengkel_lapangan`. Fabrikasi di bengkel, transfer hasil dan instalasi di site. |
| Full onsite | Gunakan `lapangan`. Fabrikasi, QC dan pemasangan di lokasi pelanggan. |
| Hybrid | Tambahkan lokasi pada setiap WO atau langkah. Sebagian fabrikasi bisa dikerjakan di bengkel dan sisanya di site. |
| Pasokan saja | Lingkup kontrak berupa pengadaan dan penyerahan. Gunakan bukti pengiriman dan penerimaan tanpa memaksakan WO produksi atau instalasi. |
| Jasa tenaga kerja | Lingkup kontrak berupa jasa. Dokumen menetapkan pihak penyedia bahan dan alat. Material pelanggan disimpan terpisah. |

- Satu proyek dapat memiliki beberapa lokasi. Setiap lokasi memiliki kode unik, alamat dan titik temu, zona waktu, kontak pelanggan, PIC, jadwal, gudang, pusat biaya, batas belanja dan syarat serah terima. Tandai kebutuhan perjalanan luar kota secara terpisah dari tipe pekerjaan.
- Setiap penempatan pekerja, WO, PO, surat jalan, mutasi, nota, laporan dan BAST lapangan merujuk lokasi yang sah pada proyek tersebut. Dokumen untuk beberapa lokasi wajib memiliki rincian alokasi per baris. Total lokasi harus cocok dengan total proyek.
- Status lokasi bergerak dari **Rencana → Mobilisasi → Aktif → Demobilisasi → Ditutup**. Status ditunda menyimpan alasan dan tanggal evaluasi. Pengeluaran baru saat penundaan membutuhkan otorisasi sesuai kebijakan. Retur, pelaporan insiden dan pertanggungjawaban dana tetap tersedia.

### 16.2 Aliran data dan tanggung jawab

~~~mermaid
flowchart TD
  A[Kontrak dan RAB disetujui] --> B[Lokasi, jadwal, anggaran dan PIC]
  B --> C[PO langsung ke site]
  B --> D[Transfer pusat atau antarproyek]
  B --> E[Surat tugas, perjalanan dan alat]
  B --> F[Uang muka dan batas kas]
  C --> G[Penerimaan gudang site]
  D --> G
  G --> H[Pemakaian per WO]
  E --> I[Absensi dan jam kerja]
  F --> J[Nota dan LPJ]
  H & I & J --> K[Laporan harian dan verifikasi]
  K --> L[Progres, biaya dan estimasi akhir]
  L --> M[QC, pekerjaan tersisa dan BAST]
  M --> N[Demobilisasi dan rekonsiliasi site]
  M --> O[Tagihan sesuai termin]
  N & O --> P[Penutupan finansial proyek]
~~~

Laporan harian mengumpulkan referensi transaksi yang sudah dicatat. Hanya data baru yang menghasilkan draf transaksi. Termin DP atau progres tetap dapat ditagih lebih awal bila syarat kontrak terpenuhi.

| Peran tambahan | Tanggung jawab | Batas kewenangan |
|---|---|---|
| Project Manager | Menetapkan rencana, memeriksa progres, biaya, keterlambatan dan perubahan kontrak | Eskalasi pengeluaran di atas batas dan perubahan nilai kontrak ke owner. |
| Site Supervisor / Mandor | Mengatur kru, mengajukan bahan, mengonfirmasi pekerjaan dan melaporkan kendala | Tidak mengesahkan sendiri lembur atau LPJ miliknya. |
| Site Storekeeper | Memeriksa kiriman, mengelola stok, alat, retur dan opname | Tidak menyetujui pembayaran pemasok atau selisih opname sendiri. |
| Site Admin | Menyiapkan perjalanan, bukti pengeluaran, kas dan LPJ | Finance memeriksa transaksi. Pembayaran tetap melalui petugas berwenang. |

Batasi akses berdasarkan peran, lokasi dan masa penugasan. Satu orang dapat merangkap fungsi pada proyek kecil. Jika pembuat dan pemeriksa sama, alihkan persetujuan ke petugas lain di kantor pusat. Simpan riwayat penugasan dan cabut akses lokasi setelah serah tugas.

### 16.3 Kebutuhan operasional

P0 wajib tersedia sebelum pilot onsite. P1 merupakan pengembangan lanjutan. Jika lokasi pilot tidak memiliki koneksi andal, kemampuan luring menjadi P0 untuk lokasi tersebut.

| ID | Prioritas | Kebutuhan dan hasil yang dapat diperiksa |
|---|---|---|
| SITE-01 | P0 | Buat rencana per lokasi berisi lingkup, RAB, jadwal, bobot progres, tim, pemasok, alat dan penerima barang. Tampilkan kekurangan data sebelum mobilisasi. |
| SITE-02 | P0 | Surat tugas per pekerja memuat asal aktual, lokasi tujuan, tanggal berangkat dan pulang, shift, tarif, tunjangan serta akomodasi. Tolak penempatan dengan jam tumpang tindih, termasuk lintas zona waktu. |
| SITE-03 | P0 | PO memilih alamat kirim dan gudang site per baris. Catat surat jalan, foto, penerima, waktu, kuantitas diterima, ditolak dan karantina. Hanya barang lolos pemeriksaan masuk stok tersedia. Finance mencocokkan PO, penerimaan site dan faktur. |
| SITE-04 | P0 | Transfer dari pusat atau site lain menggunakan status transit sampai penerimaan. Transfer antarproyek memerlukan persetujuan kedua penanggung jawab dan pelepasan reservasi asal. Saldo dan nilai perusahaan tidak bertambah. |
| SITE-05 | P0 | Pembelian lokal oleh mandor mencatat pemasok, bukti, sumber dana dan batas belanja. Jika dibayar dengan uang muka, tautkan penerimaan barang ke LPJ yang sama. Jangan menciptakan utang pemasok kedua. |
| SITE-06 | P0 | Catat stok bahan milik perusahaan dan pelanggan secara terpisah. Kaitkan pemakaian, hasil potong, sisa bahan, susut dan retur dengan WO serta pemilik. Rekonsiliasi barang pelanggan dalam satuan fisik. |
| SITE-07 | P0 | Absensi per orang atau kelompok memakai daftar kru aktual, tanggal, shift, kerja normal, lembur, izin dan persetujuan. Lokasi perangkat opsional dengan izin pengguna. Sediakan verifikasi manual. HR mengalokasikan biaya menurut waktu kerja di tiap proyek. |
| SITE-08 | P0 | Catat tiket, kendaraan, BBM, tol, mess, konsumsi, tunjangan perjalanan, kasbon dan perjalanan pulang. Cegah klaim ganda atas komponen yang telah dibayar perusahaan. Bedakan kasbon pribadi dari dana operasional site. |
| SITE-09 | P0 | Setiap alat memiliki ID, kondisi, foto, penanggung jawab, lokasi, tanggal keluar dan target kembali. Catat alat sewa, biaya per hari, pengembalian, kehilangan atau kerusakan. Biaya sewa berhenti sesuai bukti akhir sewa. |
| SITE-10 | P0 | Laporan harian mencatat tanggal lokal, kru, WO, volume dan satuan hasil, bahan, alat, biaya, cuaca, foto, masalah, pekerjaan berikutnya dan PIC. Supervisor meninjau. Project Manager mengesahkan progres dengan bukti. |
| SITE-11 | P0 | Catat persyaratan kompetensi, pemeriksaan perlengkapan, briefing K3, insiden, penanggung jawab dan tindakan koreksi. Pekerjaan yang diblokir karena risiko hanya dapat dilanjutkan setelah petugas berwenang mengonfirmasi penyelesaian. |
| SITE-12 | P0 | Perubahan pekerjaan menyimpan permintaan pelanggan, lingkup, versi gambar, dampak material, biaya, waktu dan nilai jual. Pisahkan usulan, persetujuan internal dan persetujuan pelanggan. Hanya perubahan sah memperbarui kontrak, anggaran dan termin. |
| SITE-13 | P0 | Demobilisasi mencakup pemulangan kru, alat dan sisa material, akhir sewa, BAST, penyelesaian LPJ serta daftar kewajiban tersisa. Sertakan bukti dan PIC untuk setiap butir. |
| SITE-14 | P1 | Tampilan ponsel mendukung draf luring, antrean foto, penanda belum sinkron dan pengiriman ulang dengan ID kejadian yang sama. Konflik stok atau versi diarahkan ke pemeriksaan. Pembukuan dan persetujuan final hanya terjadi setelah validasi server. |

### 16.4 RAB, pengendalian biaya dan kas mandor

Pisahkan material, bahan habis pakai, upah, lembur, subkontrak, perjalanan kru, angkutan material, penginapan, konsumsi, tunjangan, mobilisasi dan demobilisasi, sewa alat, operasional lokasi, K3 serta kontingensi. Setiap baris memiliki lokasi, volume, satuan, tarif, sumber harga, tanggal, akun dan penanggung jawab. Kontingensi merupakan cadangan anggaran hingga ada biaya yang sah.

**Contoh RAB satu lokasi** dalam juta rupiah, tanpa pajak. Nominal hanya untuk uji pengguna.

| Komponen | Rencana | Aktual akhir | Selisih aktual dikurangi rencana |
|---|---:|---:|---:|
| Material | 100 | 103 | +3 |
| Upah | 30 | 32 | +2 |
| Transportasi | 8 | 8 | 0 |
| Penginapan | 10 | 12 | +2 |
| Konsumsi | 7 | 8 | +1 |
| Sewa alat | 10 | 10 | 0 |
| Operasional | 5 | 6 | +1 |
| **Total** | **170** | **179** | **+9** |

Dengan DPP kontrak Rp220 juta, laba turun dari Rp50 juta menjadi Rp41 juta. Margin turun dari 22,73% menjadi 18,64%. Selama pekerjaan berlangsung, tampilkan anggaran awal, perubahan sah, anggaran berjalan, aktual, komitmen belum terealisasi dan estimasi akhir. EAC = biaya aktual + komitmen tersisa yang diperkirakan menjadi biaya + estimasi sisa pekerjaan di luar komitmen. Saat PO direalisasikan, kurangi komitmen terkait. Bahan yang sudah diterima tetapi belum dipakai tetap terlihat sebagai persediaan dan masuk estimasi pemakaian tersisa sekali.

**Alur kas dan laporan pertanggungjawaban (LPJ)**

1. Mandor mengajukan jumlah, tujuan, lokasi, periode dan rincian kebutuhan. Finance memeriksa uang muka sebelumnya. Persetujuan mengikuti batas kewenangan owner.
2. Pencairan menggunakan contoh debit 117002 Uang Muka Karyawan dan kredit 112001 Bank Operasional. Pencairan belum menambah HPP. Jika memakai rekening kas site milik perusahaan, perlakukan pengiriman sebagai transfer internal sesuai pemetaan akuntan.
3. Setiap nota mencatat tanggal, pemasok, nilai, kategori, proyek, bukti dan cara bayar. Deteksi nomor bukti atau foto berulang. Tahan duplikat untuk verifikasi. Nota yang ditolak harus diperbaiki atau dananya dikembalikan.
4. Finance menyetujui LPJ per baris. Debit persediaan, biaya atau WIP sesuai transaksi, kredit uang muka. Bila penerimaan sebelumnya sudah mendebit persediaan dan mengkredit akun 211099, LPJ mendebit 211099 dan mengkredit uang muka. Jangan membukukan persediaan dua kali.
5. Tampilkan kas fisik, bukti yang belum disetujui dan saldo uang muka buku secara terpisah. Pengembalian dana mengurangi saldo uang muka. Pengisian kembali memerlukan persetujuan dan referensi LPJ sebelumnya.

Contoh dana awal Rp10 juta dikurangi material Rp2,5 juta, konsumsi Rp1,2 juta, BBM Rp500 ribu dan sewa Rp1,5 juta menyisakan kas fisik Rp4,3 juta. Jika seluruh bukti belum disetujui, saldo uang muka buku tetap Rp10 juta. Setelah LPJ disahkan, saldo buku Rp4,3 juta dan menjadi nol setelah pengembalian sisa.

### 16.5 Laporan WhatsApp dan bantuan AI

> Mandor — Proyek Semarang hari ini hadir 8 orang, lembur 2 jam. Hollow 40 × 40 terpakai 12 batang, elektroda 3 kg, bensin Rp250 ribu, makan Rp400 ribu. Pemasangan 65%.

1. Identifikasi pengirim melalui kontak internal dan penugasan aktif. Jika ada lebih dari satu lokasi atau WO yang cocok, minta pilihan. Tafsirkan “hari ini” menggunakan tanggal pengiriman asli dan zona waktu site.
2. Siapkan satu draf laporan dengan rincian terpisah untuk HR, gudang, LPJ dan progres. Tampilkan kutipan sumber setiap nilai. Usulkan total pengeluaran Rp650.000 dari mesin hitung.
3. Minta daftar hadir dan nama pekerja lembur. Jangan mengalikan dua jam dengan delapan orang tanpa bukti. Konfirmasi SKU, ketebalan dan satuan. Jika stok elektroda memakai kotak, minta konversi ke kilogram yang telah disahkan.
4. Minta nota dan sumber dana. Pastikan 65% merujuk progres pemasangan, bukan otomatis progres seluruh proyek. Minta bukti volume atau foto dan hitung kontribusi sesuai bobot bagian pekerjaan.
5. Tampilkan **Konfirmasi**, **Koreksi** dan **Batalkan** pada draf. Arahkan tiap baris ke pemeriksa sesuai izin. Kolom yang belum lengkap tetap tertunda. Laporan menunjukkan jumlah baris dibukukan, menunggu dan ditolak. Baris yang sudah dibukukan hanya dapat diperbaiki dengan koreksi tertaut.
6. Gunakan kunci unik pesan, lokasi, jenis transaksi dan baris sumber. Kiriman ulang atau sinkronisasi draf ponsel yang sama tidak boleh menggandakan stok, upah atau biaya. Jika AI lokal tidak tersedia, sediakan formulir ringkas dan pertahankan pesan asli.

### 16.6 Dashboard lokasi dan penutupan

| Tampilan | Indikator dan tindakan |
|---|---|
| Owner lintas lokasi | Bandingkan kota, proyek, progres rencana dan aktual, selisih dalam poin persentase, EAC, margin akhir, dana belum dipertanggungjawabkan, bahan kritis, alat terlambat kembali dan waktu sinkronisasi terakhir. Buka bukti penyebab selisih. |
| Project Manager | Kurva S kumulatif dengan rencana awal dan revisi sah, pekerjaan terlambat, biaya per kategori, komitmen PO, kendala, perubahan kontrak dan termin berikutnya. |
| Mandor di ponsel | Kru dan shift hari ini, bahan siap pakai, alat, kas, tugas K3, foto perkembangan dan status laporan. Sediakan tombol **Absen kru**, **Terima barang**, **Catat biaya** dan **Kirim laporan** sesuai izin. |
| Kantor pusat | HR melihat benturan jadwal serta lembur. Purchasing melihat pengiriman berikutnya. Finance melihat LPJ, bukti tertunda, saldo dan jatuh tempo. Gudang melihat barang transit, karantina dan kewajiban retur. |

Progres proyek merupakan jumlah progres tiap paket terverifikasi dikalikan bobot paket pada versi rencana yang sah. Total bobot seluruh lokasi harus 100%. Hitung margin gabungan dari total laba dibagi total DPP positif. Data yang belum sinkron diberi penanda waktu dan tidak dianggap nol.

**Gerbang penutupan.** BAST fisik mengikuti kontrak dan persyaratan QC. Lokasi baru ditutup setelah stok tersisa dialihkan atau dikembalikan dengan bukti, barang pelanggan direkonsiliasi, alat dan kru tercatat pulang atau pindah, sewa diakhiri, LPJ selesai serta laporan tersinkron. Penutupan satu lokasi tidak menutup lokasi lain. Piutang, utang, upah atau retensi tersisa tetap dipantau kantor pusat sampai syarat penutupan finansial proyek terpenuhi.

### 16.7 Uji penerimaan tambahan

| ID | Skenario | Hasil yang wajib terbukti |
|---|---|---|
| OS-01 | Delapan pekerja berangkat langsung ke Semarang. Pemasok mengirim sepuluh batang ke site, delapan diterima dan dua dikarantina. | Delapan penugasan tercatat tanpa perjalanan fiktif. Stok tersedia site bertambah delapan. Gudang pusat tidak berubah. Selisih faktur sepuluh batang tertahan untuk pemeriksaan. |
| OS-02 | Lima batang dikirim antarproyek dan baru tiga tiba. | Tiga tersedia di tujuan, dua masih transit. Nilai persediaan perusahaan tidak berubah. |
| OS-03 | Pekerja dijadwalkan di dua site pada jam yang sama. | Penugasan bentrok ditolak. Setelah jadwal diperbaiki, biaya dibagi berdasarkan waktu aktual tanpa upah ganda. |
| OS-04 | LPJ Rp5,7 juta mencakup pembelian bahan yang sudah diterima gudang. | Saldo uang muka sesuai contoh bagian 16.4. Material dan biaya hanya tercatat sekali. |
| OS-05 | Pesan contoh dikirim ulang saat koneksi pulih. | Satu laporan, nominal Rp650.000, lembur dan progres tetap menunggu bukti. Tidak ada posting ganda. |
| OS-06 | Lokasi A berbobot 60% selesai 80% dan lokasi B berbobot 40% selesai 50%. | Progres gabungan 68%. Pekerjaan tambahan yang belum disetujui tidak mengubah bobot atau kontrak. |
| OS-07 | BAST ditandatangani tetapi alat sewa belum kembali dan LPJ belum selesai. | Status fisik tercatat. Penutupan lokasi tertahan dengan daftar tindakan dan PIC. |
| OS-08 | Semua site selesai tetapi retensi belum lunas. | Lokasi dapat ditutup setelah seluruh syarat operasional terpenuhi. Proyek tetap terbuka secara finansial. |

**Keputusan pilot.** Tetapkan batas belanja lokal, batas uang muka dan tenggat LPJ, pemberi persetujuan pengganti, tarif perjalanan, aturan akomodasi, bukti kehadiran yang diizinkan, persyaratan K3, bobot progres serta lokasi yang membutuhkan akses luring. Uji satu proyek full onsite dan satu proyek hybrid sebelum perluasan.
