# Pengembangan ERP Sakira

Mulai 25 Desember 2026. Aplikasi sasaran berada di [live](../../live/README.md). [Prototipe](../../README.md) adalah acuan interaksi. [PRD v2](../../PRD-v2.md) dan [PRD ERP](../../PRD-ERP-AI.md) menjadi acuan penerimaan.

- [x] [Pemusatan file pengembangan ke workshop](00-workspace.md)

## Checklist lintas tahap

Centang hanya setelah ada implementasi dan bukti pengujian sesuai lingkup. Status rilis dicatat terpisah. Setiap tahap menyimpan analisis, rancangan, perubahan kode, pengujian, risiko dan sisa pekerjaan dalam Markdown.

- [x] 00 · Inventaris fondasi TypeScript, PostgreSQL, migrasi, izin dan jalur masuk prospek.
- [x] 01 · [CRM awal, antrean follow-up dan konversi](01-crm.md).
- [ ] 02 · [Identitas lintas kanal, validasi duplikat, persetujuan kontak dan migrasi pelanggan lama](02-identitas.md). Uji PostgreSQL + HTTP CRM dan browser prototipe lulus secara lokal. Migrasi data fiktif dan pemulihan PGlite lulus. Pemulihan native dan browser live lulus untuk 009. Uji salinan data operasional dan keputusan retensi masih terbuka.
- [ ] 03 · [Kotak masuk WA dan email](03-inbox.md). Uji sebelumnya sampai migrasi 011. Konfirmasi ulang migrasi 012, pengiriman dokumen, pengingat dan TLS mailbox masih terbuka.
- [ ] 04 · [Versi survei, BOM, estimasi, penawaran dan kontrak](04-survei-bom-komplek.md). Fondasi tersedia, pengujian versi dan perubahan pekerjaan belum lengkap.
- [ ] 05 · [Inventori dan pengadaan](05-inventori-reservasi-dan-lainnya.md). Perlu verifikasi kesetaraan fitur prototipe dengan aplikasi live.
- [ ] 06 · COA, uang muka, WIP, kas, bank, aset, utang dan piutang.
- [ ] 07 · SDM, absensi, cuti, lembur, upah, persetujuan dan jurnal.
- [ ] 08 · Produksi, QC, NCR, BAST, progres dan penutupan terpisah.
- [ ] 09 · Lokasi onsite, kru, pengiriman langsung, alat, K3, LPJ dan laporan mandor SITE-01–14.
- [ ] 10 · Register pajak, SPT, SPPT dan kalender kewajiban.
- [ ] 11 · Dashboard per peran, penelusuran indikator dan ekspor.
- [ ] 12 · AI lokal untuk draf berizin, validasi sumber, uji beban dan operasi manual.
- [ ] 13 · Uji lintas modul U01–13 dan OS-01–08, pemulihan, migrasi percobaan dan pilot pengguna.
- [ ] 14 · Rilis terkendali, pemantauan dan verifikasi saldo setelah migrasi.

## Checklist proses tahap 01

- [x] Sebelum tiap perubahan, petakan kebutuhan ke jalur kode, tabel, izin, kasus gagal dan kriteria penerimaan.
- [x] Catat keputusan dan batas pekerjaan, lalu implementasikan beserta tes.
- [x] Jalankan pemeriksaan tipe, tes otomatis dan skenario database terisolasi bila menyentuh transaksi.
- [x] Catat hasil aktual termasuk kegagalan, perbaikan, rencana pemulihan dan tugas berikutnya. Jangan menyimpan kredensial atau data pribadi di log.

## Verifikasi transaksi 26 Desember 2026

Skenario [inboxCases dan transactionCases](../../live/scripts/inbox-cases.ts) dipanggil oleh `bash tests/native.sh postgres`. Pengujian alternatif lokal menggunakan PGlite 0.5.8 dalam memori dengan migrasi 001–012, pemanggilan langsung handler dan transport email simulasi. Hasil lulus mencakup hal berikut.

- 03 — Draf WA dan email, pembatalan pengingat, konversi dengan janji, PDF penawaran dan faktur, penolakan serta percobaan ulang pengiriman.
- 04 — Survei kanopi 4 × 5 m, persetujuan BOM, penolakan penghapusan baris yang sudah disetujui, estimasi, satu penawaran dari dua permintaan, persetujuan dan penerimaan penawaran, satu aktivasi kontrak dengan dua termin dan satu catatan audit aktivasi.
- 05 — Dua draf penerimaan masing-masing 6 batang untuk PO 10 batang. Posting kedua dan posting ulang ditolak. Penerimaan sisa 4 batang menghasilkan stok 10, PO diterima penuh dan jurnal debit serta kredit masing-masing Rp100.000.

PGlite menjalankan transaksi secara berurutan. Pengujian ini belum membuktikan penguncian antarkoneksi, HTTP, jaringan SMTP atau perilaku browser. Uji native ulang berhenti saat initdb tidak diizinkan membuat shared memory. Chrome berhenti dengan SIGABRT. Tahap 03–05 tetap terbuka.
