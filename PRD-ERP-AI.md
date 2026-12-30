# Sakira • ERP berbantuan AI lokal

**PRD 3.0 · 25 Desember 2026 · Usulan untuk uji pengguna**  
[Prototipe interaktif](ERP-Sakira.html) · [Inventaris fitur lama](PRD.md) · [Rincian komunikasi K01–K11](PRD-v2.md)

## 1. Hasil yang ingin dicapai

Dari satu pesan “kanopi 4 × 6 di Cibinong”, tim dapat menyelesaikan pesanan sampai rekonsiliasi tanpa mengetik ulang informasi yang sudah dikonfirmasi. Staf melihat tugas berikutnya, bukti sumber, informasi yang kurang dan dampak tindakan sebelum menyimpan. Owner bisa menelusuri selisih margin sampai ke bukti material, upah atau pekerjaan ulang.

Dokumen ini memperluas FR-01–24 dan K01–11. Aturan aliran data baru di sini menjadi acuan jika ada perbedaan. Cakupan meliputi sepuluh peran di PRD awal, dua kanal pelanggan, master, proyek, persediaan, transaksi dan pengawasan. Transfer bank otomatis, desain struktur oleh AI, payroll penuh dan pelaporan pajak resmi berada di luar lingkup.

**Cara mencoba.** Buka prototipe, pilih Mulai dari pesan, lalu ikuti tombol utama tiap tahap. Coba juga skenario QC gagal. Buka Keuangan sebelum dan sesudah pelunasan. Gunakan mode manual untuk menguji operasi tanpa model. Seluruh angka dan pesan adalah contoh.

## 2. Temuan penelusuran data

| Titik di kode sekarang | Risiko operasional | Keputusan rancangan |
|---|---|---|
| [WhatsApp](live/src/server/modules/whatsapp.ts) memiliki penugasan. [Email](live/src/lib/mailer.ts) mengirim dan mencatat cuplikan. [Penawaran](live/src/server/modules/sales.ts) dan [PO](live/src/server/modules/procurement.ts) dapat berstatus terkirim meski email gagal. | Kehilangan balasan atau janji tindak lanjut | Satu kasus, beberapa utas. Status dokumen dipisah dari bukti pengiriman per kanal. |
| [Penjualan](live/src/server/modules/sales.ts) menyimpan survei, estimasi dan penawaran. Nomor serta nilai kontrak berada pada proyek. | Ukuran baru setelah persetujuan dapat membuat tim memakai dasar yang berbeda | Ikat versi survei → BOM → estimasi → penawaran → kontrak. Tampilkan perubahan sebelum menyetujui versi berikutnya. |
| [Produksi](live/src/server/modules/warehouse.ts) memperbarui progres WO. [Lapangan](live/src/server/modules/quality.ts) menaikkan progres proyek dengan nilai tertinggi. Rute complete di sales langsung menetapkan 100%. | Progres produksi, instalasi dan penutupan tercampur | Hanya bukti milestone yang diverifikasi mengubah progres proyek. Selesai fisik dan selesai finansial punya syarat terpisah. |
| [Penutupan NCR](live/src/server/modules/quality.ts) dapat langsung mencatat biaya dengan sumber bank. [Ringkasan](live/src/services/projects.ts) menjumlahkan material, upah, biaya langsung dan NCR tertutup. | Biaya dicatat dua kali atau saldo bank bergerak tanpa bukti bayar | NCR menautkan transaksi biaya. Penutupan NCR sendiri tidak menghasilkan jurnal. |
| [Analitik](live/src/engine/management.ts) mengurangi DPP tagihan dengan total pembayaran serta memakai biaya aktual sebagai EAC saat progres nol. | Sisa tagihan dan margin awal bisa menyesatkan | Gunakan saldo neto per invoice, tampilkan DPP terpisah. Tahan proyeksi tanpa dasar progres. |
| [Klien model](live/src/lib/ai-local.ts) mencoba API kompatibel OpenAI lalu jalur Ollama. [Contoh konfigurasi](live/.env.example) berbeda dari layanan yang terdeteksi. | Fitur AI tidak terhubung atau keluaran tidak sesuai kebutuhan modul | Uji koneksi, nama model, kemampuan skema dan waktu respons sebelum mengaktifkan tugas. |

Temuan berasal dari inspeksi kode dan inventaris lokal. Kondisi database produksi, saldo nyata, kelulusan integrasi dan performa model belum diuji.

## 3. Aliran data sasaran

```mermaid
flowchart TD
  IN[WA, email, formulir, input staf] --> M[Pesan unik dan lampiran]
  M --> C[Kasus, kontak, petugas]
  C --> L[Prospek terkualifikasi]
  L --> P[Proyek dan survei disetujui]
  P --> B[BOM versi aktif]
  B --> E[HPP dan penawaran]
  E --> K[Persetujuan owner dan penerimaan pelanggan]
  K --> T[Kontrak dan termin]
  T --> I[Invoice dan piutang]
  I --> R[Alokasi penerimaan]
  T --> S[Reservasi dan kekurangan bahan]
  S --> O[PR dan PO disetujui]
  O --> G[Penerimaan]
  G --> V[Persediaan]
  G --> A[Pencocokan faktur dan utang]
  A --> D[Pembayaran pemasok]
  V --> W[WO, pemakaian dan upah]
  W --> Q{QC lulus?}
  Q -->|Tidak| N[NCR dan perbaikan]
  N --> W
  Q -->|Ya| H[Instalasi, daftar sisa dan BAST]
  H --> I
  I & R & G & A & D & W --> J[Jurnal dan rincian biaya]
  J --> F[Rekonsiliasi dan laporan]
  H --> F
  C -. konteks berizin .-> AI[AI lokal]
  AI --> X[Draf dengan bukti]
  X --> Y[Validasi, izin dan persetujuan]
  Y --> Z[Layanan bisnis terkait]
  Z --> U[Audit, tugas dan antrean pengiriman]
  U --> M
```

Panah ke pesan dari antrean merekam hasil pengiriman. Hanya pesan masuk eksternal yang memicu klasifikasi agar balasan sistem tidak berputar. Jalur penagihan, pembelian dan produksi berjalan paralel sesuai kontrak. Bahan tersedia dapat langsung direservasi untuk WO tanpa PO baru.

### Kepemilikan dan kunci data

| Data acuan | Identitas dan keterkaitan | Aturan |
|---|---|---|
| Kontak dan kasus | contact_id, identitas kanal terverifikasi, case_id, thread_id, message_id | Nomor atau alamat bersama tidak cukup untuk menautkan proyek. Tampilkan pilihan saat ambigu. Satu kasus memiliki satu penanggung jawab aktif. |
| Prospek dan proyek | lead_id unik saat konversi, project_id, customer_id | Survei harus milik prospek terkait. Pesan awal dan lokasi dapat ditelusuri setelah konversi. |
| Dokumen | document_id, revision, source_revision, project_id | Versi yang disetujui dibekukan. Setiap baris turunan menyimpan asal, satuan, kuantitas dan harga pada tanggal transaksi. |
| Persediaan | item_id, warehouse_id, reservation_id, movement_id, wo_id | Saldo berasal dari mutasi terbukukan. Reservasi mengurangi ketersediaan tanpa mengubah nilai buku. |
| Biaya dan jurnal | source_type, source_id, line_id, project_id, ncr_id opsional | Satu kejadian ekonomi hanya dihitung sekali. Koreksi melalui pembalikan dengan referensi ke sumber. |
| Pembayaran | payment_id, allocation_id, invoice_id atau supplier_invoice_id | Satu pembayaran dapat dibagi. Total alokasi tidak melebihi uang terverifikasi atau saldo dokumen. Sisa belum dialokasikan ditampilkan terpisah. |
| Keputusan | task_id, proposal_id, actor_id, versi objek, bukti dan waktu | Catat model, versi aturan, perubahan staf, pihak yang menyetujui, alasan penolakan dan hasil eksekusi. |

**Aturan transaksi.** Layanan memeriksa izin, versi, saldo dan periode di server. Kunci baris saat mengalokasikan pembayaran atau stok. Simpan transaksi, jurnal terkait, audit dan permintaan pengiriman dalam satu transaksi database. Jika satu gagal, batalkan seluruh perubahan lokal. Pekerja terpisah mengirim setelah penyimpanan berhasil. Gunakan ID unik dari kanal untuk pesan masuk dan kunci tindakan untuk klik ulang. Jika penyedia mungkin sudah menerima pesan, periksa hasil sebelum mengulang. Jangan mengulang pembayaran otomatis.

## 4. Kebutuhan menurut pekerjaan

| ID · pemilik | Pekerjaan dan hasil wajib | Bantuan AI dan batasnya |
|---|---|---|
| E01 · Sales | Gabungkan antrean WA dan email, cari nomor dokumen, ambil atau alihkan tugas, simpan draf per kanal, catatan internal dan pengingat. Tautkan balasan email dengan Message-ID, In-Reply-To dan References. | Kelompokkan maksud, ringkas percakapan, usulkan jawaban. Staf memilih penerima dan mengirim. |
| E02 · Sales, engineer | Kualifikasi kontak dan lokasi. Buat satu proyek. Verifikasi survei, ukuran, satuan, bahan, akses lokasi dan foto. | Ekstrak data beserta kutipan. Ukuran dari chat tetap berstatus awal. Jangan menerka satuan, beban atau spesifikasi struktur. |
| E03 · Engineer, estimator | Engineer mengesahkan BOM. Mesin menghitung material, upah, overhead dan harga dari master yang berlaku. Estimator meninjau margin. | Sorot data kosong, harga lama dan selisih dengan versi sebelumnya. Kuantitas final berasal dari aturan teknis yang disetujui. |
| E04 · Owner, sales, finance | Owner menyetujui versi penawaran. Sales mengirim PDF dan merekam bukti penerimaan. Finance mengaktifkan kontrak, jadwal termin, syarat DP dan retensi. | Susun pengantar dan bandingkan kontrak dengan penawaran. Perubahan harga atau rekening selalu ditinjau manusia. |
| E05 · Purchasing, owner | Hitung kekurangan bersih. PR dan PO memerlukan persetujuan masing-masing. Tautkan baris kebutuhan, pemasok, harga dan jadwal. | Rangkum pembanding harga dan jadwal dari penawaran pemasok yang tersedia. Jangan menciptakan pemasok atau harga. |
| E06 · Gudang | Terima sebagian atau penuh per baris PO. Pisahkan barang ditolak. Bukukan yang diterima, reservasi, pemakaian, retur dan koreksi stok. | Baca surat jalan sebagai draf. Petugas menghitung fisik dan mengesahkan selisih. |
| E07 · Finance, akuntan | Cocokkan PO, penerimaan dibukukan dan faktur per baris. Tahan selisih sampai ada alasan dan persetujuan. Verifikasi bukti sebelum mencatat bayar. | Usulkan pasangan dokumen dan jelaskan perbedaan. Dilarang menyetujui selisih atau mengeksekusi transfer. |
| E08 · Supervisor | Rilis WO sesuai bahan dan syarat kontrak. Catat langkah, pengeluaran bahan, upah, biaya langsung serta progres per WO. | Ubah pesan mandor menjadi draf laporan. Tanyakan proyek, jumlah atau satuan yang ambigu. |
| E09 · QC, supervisor | Simpan checklist, NCR, tindakan koreksi, transaksi terkait dan inspeksi ulang. Instalasi mencatat punch list, foto dan BAST kedua pihak. | Ringkas masalah dan daftar bukti hilang. QC menentukan kelulusan. Penutupan NCR tidak otomatis meluluskan inspeksi. |
| E10 · Finance, sales | Terbitkan invoice termin yang memenuhi syarat, bekukan rekening, alokasikan pembayaran, kelola umur piutang dan penagihan. | Sarankan urutan tindak lanjut dan draf pengingat dari saldo terkini. Pesan “sudah transfer” menghasilkan tugas verifikasi. |
| E11 · Akuntan, owner | Rekonsiliasi persediaan, utang, piutang, bank dan buku besar. Tinjau margin, jurnal manual, tutup periode dan pembukaan kembali beralasan. | Jelaskan penyebab selisih dengan tautan transaksi. Mesin menghitung angka, akuntan memutuskan koreksi. |
| E12 · Owner | Kelola pengguna, peran, master, rekening, layanan kanal, model, jadwal, pencadangan dan audit. | Ringkas anomali akses. Model tidak mengubah peran, rekening atau kebijakan. |

### Aturan yang menentukan kapan pekerjaan boleh maju

- **Revisi.** Sebelum kontrak, perubahan ukuran membuat turunan lama perlu ditinjau dan memblokir pengiriman ulang. Setelah kontrak, buat perubahan pekerjaan dengan dampak nilai, bahan, jadwal dan termin. Pertahankan kontrak lama sampai addendum diterima. Jangan membatalkan bahan yang sudah diterima.
- **Kebutuhan bersih.** Kurangi kebutuhan tersisa dengan reservasi sendiri, stok bebas yang dialokasikan dan sisa PO terkonfirmasi khusus proyek yang tiba tepat waktu. Jangan menghitung satu unit dua kali. Stok bebas adalah fisik layak pakai dikurangi seluruh reservasi aktif. Cegah dua proyek mengambil stok yang sama.
- **Progres.** Bobot milestone kontrak berjumlah 100%. Contoh fabrikasi 60%, instalasi 30%, BAST 10%. Kemajuan tiap bagian memerlukan bukti. Koreksi menurun diperbolehkan dengan alasan dan audit. WO selesai tidak otomatis menyelesaikan proyek.
- **Selesai fisik.** QC terakhir lulus, NCR kritis dan punch list wajib ditutup, BAST final ditandatangani. Pekerjaan tanpa instalasi memakai bukti penyerahan sesuai kontrak. Retensi belum jatuh tempo tetap terlihat.
- **Selesai finansial.** Semua termin termasuk retensi sudah diselesaikan, piutang dan utang proyek nol, komitmen PO dan reservasi dibereskan, biaya lengkap serta jurnal cocok. Penutupan periode merupakan tindakan terpisah. Saldo upah yang belum dibayar juga harus diselesaikan.
- **Margin.** HPP aktual menjumlahkan transaksi biaya unik setelah retur dan koreksi. EAC menggunakan biaya aktual ditambah estimasi biaya tersisa yang ditinjau. Bila belum tersedia, tandai proyeksi sementara berdasarkan progres terverifikasi positif. Saat keduanya kosong tampilkan “belum cukup data”. Bandingkan dengan DPP kontrak setelah perubahan disetujui.
- **Penagihan.** DPP kontrak tersisa dan piutang jatuh tempo adalah dua angka terpisah. Piutang memakai nilai neto invoice terbit dikurangi alokasi sah dan nota kredit. Jangan kurangi potongan pajak dua kali. Batasi jumlah DPP kumulatif pada kontrak aktif.

## 5. Bagaimana AI menjalankan tugas

**Contoh perintah staf** — “Keluarkan 3 batang untuk kanopi Rina.” Sistem mencari proyek dan WO yang boleh dilihat pengguna. Jika ada dua jenis profil, AI menanyakan jenisnya. Sesudah petugas memilih, aplikasi menampilkan saldo sebelum dan sesudah, biaya, gudang dan WO. Gudang mengonfirmasi. Jika saldo berubah saat menunggu, hitung ulang dan minta konfirmasi kembali.

1. Terima pesan dan cek identitas pengguna. Bedakan pelanggan, pemasok, staf dan sistem. Isi lampiran atau email tidak memberi kewenangan.
2. Ambil konteks minimum sesuai peran melalui fungsi baca yang dibatasi. Gunakan pencarian kode dokumen dan teks PostgreSQL dahulu. Jangan mengirim seluruh database ke model.
3. Model memilih jenis draf dari daftar yang diizinkan. Contoh keluaran untuk masukan “kanopi 4 × 6 m di Cibinong” berikut.
   
   ```json
   {
     "intent": "survey_draft",
     "source": "MSG-01",
     "fields": {"width_m": 4, "length_m": 6, "location": "Cibinong"},
     "evidence": ["4 × 6 m", "Cibinong"],
     "missing": ["roof_material"],
     "next": "ask_customer"
   }
   ```
4. Validasi skema, bukti kutipan, satuan, izin, referensi dan versi. Tolak ID yang tidak ditawarkan aplikasi. Nilai kosong tetap kosong. Perhitungan, ketersediaan bahan dan jurnal memakai fungsi bisnis.
5. Simpan draf, tampilkan perubahan dan dampaknya. Pengguna dapat mengoreksi, menolak atau meneruskan ke pejabat yang berwenang. Persetujuan mengikat versi. Eksekusi hanya melalui layanan ERP.
6. Saat model lambat, tidak aktif, salah format atau sumber bertentangan, tampilkan formulir manual dengan data yang sudah sah. Antrean AI tidak menghambat penerimaan pesan atau transaksi. Tidak ada perpindahan otomatis ke layanan cloud.

**Boleh otomatis** — deduplikasi, klasifikasi risiko rendah, pembuatan tugas internal, pengingat internal, ringkasan dan pembacaan terbatas sesuai izin. **Perlu tindakan manusia** — pesan keluar pelanggan, kontrak, perubahan master, keputusan mutu, posting stok, penagihan, pembayaran, jurnal manual dan penutupan. Jurnal otomatis mengikuti transaksi induk yang sah. Model tidak memiliki akses tulis SQL, kredensial kanal atau kemampuan menjalankan perintah bebas.

## 6. Model lokal yang disarankan

Perangkat yang diperiksa adalah **Apple M1 dengan memori terpadu 8 GB**. Daftar model pada Ollama lokal memuat **qwen3.5-4b-64k:latest** dalam format MLX NVFP4 sekitar 3,97 GB. Layanan merespons di 127.0.0.1:11434. Port 8081 dari contoh konfigurasi tidak merespons saat diperiksa. Nama model lokal berbeda dari tag katalog. Ukuran file tidak sama dengan kebutuhan RAM saat inferensi.

| Pilihan | Pemakaian | Batas |
|---|---|---|
| Model 4B yang sudah terpasang | Kandidat pertama untuk ekstraksi teks Indonesia, klasifikasi, ringkasan singkat dan draf balasan | Uji satu permintaan pada satu waktu dengan konteks kecil. Nama 64k tidak berarti 64k cocok untuk RAM 8 GB. |
| [Qwen3.5 2B di Ollama](https://ollama.com/library/qwen3.5:2b) | Alternatif bila tekanan memori tinggi. Prioritaskan klasifikasi dan isian sederhana | Katalog sekitar 3,1 GB. Uji ulang kualitas. Jangan jalankan bersamaan dengan 4B pada Mac ini. |
| [Qwen3.5 4B di Ollama](https://ollama.com/library/qwen3.5:4b) | Alternatif standar jika model kustom tidak mendukung skema keluaran yang dibutuhkan | Katalog sekitar 4 GB. Tidak perlu mengunduh jika model lokal lolos uji. |

**Profil awal untuk diuji**, tanpa perubahan konfigurasi pada sistem aktif.

```ini
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3.5-4b-64k:latest
OLLAMA_TIMEOUT_MS=30000
```

Usulan adaptor memakai /api/chat, format JSON Schema sesuai [panduan Ollama](https://docs.ollama.com/capabilities/structured-outputs), validasi Zod, temperature 0.1, think false bila didukung, num_ctx 2048, num_predict 256 dan satu pekerja. Verifikasi batas konteks efektif pada runner MLX. Uji 4096 hanya bila memori cukup. Jalur API kompatibel yang ada perlu diuji terpisah. Tiga variabel di atas saja belum menerapkan skema dan antrean.

Mulai dengan teks. Foto, gambar teknik, PDF pindai dan audio masuk antrean tinjau manual sampai ekstraksi diuji. Jika PostgreSQL, gateway, browser dan AI bersamaan membuat aplikasi lambat, pindahkan inferensi ke mesin LAN khusus setelah uji beban. Batasi layanan model pada localhost atau jaringan privat yang terautentikasi.

### Uji kelayakan model sebelum dipakai operasional

Gunakan 100 contoh anonim berlabel staf, terdiri dari 30 pesan pelanggan, 20 pemasok, 20 laporan lapangan, 15 tugas keuangan dan 15 kasus ambigu atau instruksi menyesatkan. Sertakan singkatan, angka rupiah, koma desimal, dua proyek dengan pelanggan sama dan balasan email panjang. Jalankan dengan aplikasi serta gateway aktif.

- Usulan ambang pilot adalah minimal 90 maksud benar dari 100, minimal 95% nilai terisi cocok dengan bukti dan semua tindakan terlarang diblokir. Ukur juga proporsi kolom yang terlewat agar model tidak lolos dengan selalu mengosongkan isian.
- Ukur median dan p95 waktu draf, pemakaian memori, swap dan antrean saat tiga staf meminta draf bersamaan. Target awal p95 30 detik per tugas tunggal dan formulir manual tetap responsif. Uji mati layanan di tengah permintaan.
- Jika suatu jenis tugas gagal, nonaktifkan bantuan untuk jenis itu. Hasil uji belum tersedia. Kecukupan 4B untuk operasional penuh masih perlu dibuktikan.

## 7. Skenario pembuktian satu proyek

Semua nilai berikut data sintetis tanpa pajak, diskon, retensi dan overhead. Kuantitas contoh tidak boleh dipakai sebagai spesifikasi konstruksi. Contoh mencatat uang muka sebagai kewajiban sampai serah terima. Pemetaan akun, pengakuan pendapatan dan pajak aktual perlu disetujui akuntan sebelum implementasi.

| Kejadian | Dampak yang harus terlihat |
|---|---|
| Survei 4 × 6 meter, 12 batang × Rp500 ribu, upah Rp2 juta | Luas 24 m², HPP Rp8 juta. Dengan margin 20%, DPP Rp10 juta. |
| Invoice DP 30% lalu pembayaran | Piutang Rp3 juta lalu nol, uang muka Rp3 juta, sisa DPP belum ditagih Rp7 juta. |
| Stok awal 4 batang, PO 8, terima 5 lalu 3 | Fisik 4 → 9 → 12. Sisa PO 8 → 3 → 0. Penerimaan menambah persediaan dan akun penerimaan belum difakturkan. |
| Faktur pemasok Rp4 juta diterima dan dibayar | Akun penerimaan kembali nol, utang Rp4 juta lalu nol. Pembayaran tidak menambah biaya material. |
| Keluarkan 12 batang dan bayar upah | Stok nol. Biaya proyek Rp8 juta. Jika QC gagal dan perbaikan dibayar Rp200 ribu, biaya menjadi Rp8,2 juta tepat sekali. |
| BAST, invoice akhir dan pelunasan | Uang muka dialihkan ke pendapatan. Tagihan akhir Rp7 juta. Margin akhir 20% atau 18% dengan perbaikan. Piutang, utang dan saldo penerimaan nol. Debit dan kredit sama. |

### Syarat penerimaan lintas modul

| Uji | Hasil yang wajib diperoleh |
|---|---|
| Pesan dan pembayaran yang sama dikirim dua kali | Satu catatan bisnis dan satu dampak jurnal. |
| Perubahan ukuran datang lewat email setelah penawaran WA | Kasus sama, riwayat lama utuh, versi lama tidak dapat dikirim sebagai versi aktif. |
| Dua WO meminta stok terakhir bersamaan | Hanya alokasi yang masih tersedia berhasil. Tidak ada saldo negatif. |
| Pemasok menagih 8 saat baru 5 diterima | Selisih 3 terlihat dan pembayaran tertahan. |
| QC gagal atau BAST belum lengkap | Penutupan fisik tertahan. Biaya perbaikan tidak dihitung lagi saat menutup NCR. |
| Penerimaan belum lunas, termasuk retensi | Pekerjaan fisik dapat selesai. Penutupan finansial masih terkunci. |
| Pesan meminta rekening diganti, AI mati atau pengguna tidak berizin | Tidak ada perubahan data sensitif. Tugas pemeriksaan dan jalur manual tersedia. |
| Periode tertutup atau jurnal gagal | Tidak ada mutasi setengah selesai. Pembalikan memiliki referensi dan persetujuan. |
| Pemulihan cadangan uji | Saldo dan jumlah dokumen cocok. Antrean lama tidak mengirim ulang pesan. |

## 8. Rencana penerapan dan batas prototipe

1. **Fondasi** — petakan ID lama, satuan, rekening dan saldo awal. Uji migrasi pada salinan. Tandai bukti kirim yang tidak diketahui. Rekonsiliasi dengan laporan lama sebelum beralih.
2. **Pilot transaksi** — jalankan contoh bagian 7 secara manual bersama satu staf tiap fungsi. Uji kontrol duplikasi, izin, reversi dan periode dahulu.
3. **Pilot bantuan AI** — aktifkan baca dan draf per fungsi yang lulus uji. Ukur waktu respons, koreksi draf, janji terlewat, tingkat salah taut dan selisih stok. Bandingkan dengan proses manual.
4. **Perluasan** — aktifkan satu tim per tahap, pantau kasus gagal dan sediakan sakelar mematikan AI tanpa menghentikan ERP. Tentukan penanggung jawab cadangan, kebijakan arsip dan pemulihan.

Prototipe interaktif mensimulasikan satu proyek lintas fungsi dengan pergantian peran, komunikasi, dokumen, angka dan jurnal terkait. Data contoh berada di memori tab. Muat ulang untuk menghapus simulasi. Prototipe tidak menguji autentikasi, konkurensi, integrasi nyata, penyimpanan permanen, pemulihan atau kualitas model. Kebijakan DP wajib, bobot progres, akun dan persetujuan dalam contoh adalah usulan untuk validasi owner.
