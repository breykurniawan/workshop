# Tahap 02 · Identitas dan persetujuan kontak

Implementasi awal 25 Desember 2026. Belum dirilis. Rujukan [PRD bagian 5 dan 6](../../PRD-v2.md).

## Analisis dan rancangan
- [x] Petakan kontak lama, nomor bersama, perbedaan format nomor dan email serta sumber verifikasi.
- [x] Definisikan bukti yang cukup untuk menautkan identitas. Nama yang sama saja tidak cukup.
- [ ] Tetapkan kebijakan akses, pembatasan kontak per kanal, arsip dan koreksi salah taut.

## Implementasi
- [x] Tambahkan daftar identitas dan status verifikasi serta antrean pemeriksaan manual.
- [x] Tambahkan riwayat tautan, persetujuan dan penghentian kontak yang dapat diaudit.
- [x] Hubungkan pemilihan master pelanggan saat konversi tanpa membuat duplikat jika sudah terverifikasi.

## Uji dan rilis
- [x] Uji dua nomor untuk orang yang sama, satu nomor bersama dan dua pekerjaan berbeda.
- [x] Uji pembatalan penggabungan, permintaan berhenti dihubungi dan migrasi berulang.
- [x] Catat hasil pengujian, uji pemulihan dan status rilis.

## Keputusan dan alur

- Jalankan [008_identity.sql](../../live/schema/008_identity.sql) dan [009_contact_review.sql](../../live/schema/009_contact_review.sql) sesudah 007 sebelum mengaktifkan kode. Referensi lama tetap mengikuti customer_id. View crm_contacts membaca master dan nomor serta email dari lead tanpa mengirim pesan atau menyalin master. Format 08, 8 dan +62 dicocokkan, email dibersihkan dari spasi tepi dan perbedaan kapitalisasi.
- Buka **CRM & Follow-up → Perlu verifikasi → Identitas & izin**. Petugas yang ditugaskan dapat memasukkan email atau menghentikan kontak. Owner meninjau daftar kandidat, memeriksa konfirmasi langsung dari pelanggan atau referensi dokumen, lalu mencatat bukti dan memilih pelanggan atau mengonfirmasi pelanggan berbeda. Jangan memasukkan isi dokumen pribadi dalam alasan. Bukti dinilai manusia.
- [Keputusan identitas](../../live/src/server/modules/identity.ts) menyimpan ID profil asal, revisi dan audit dalam transaksi. Koreksi tautan baru tersedia sebelum lead ditutup. Profil asal tetap disimpan. Jika izin terbatas saat tautan dibatalkan, profil asal diblokir sampai ditinjau. Penautan tidak memindahkan izin penuh secara otomatis.
- [Konversi](../../live/src/server/modules/sales.ts) mengunci kunci kontak selama transaksi dan menolak pembuatan master ketika ada kecocokan yang belum diputuskan. Setiap pekerjaan tetap memiliki lead dan proyek tersendiri.
- Penghentian kontak berlaku untuk seluruh profil. Antrean aktif, klaim dan jadwal ulang ditahan. Nomor atau email yang cocok dengan profil berhenti juga ditahan untuk pemeriksaan pada lead baru tanpa master. Izin terbatas mengatur tautan WA penjualan dan pengiriman email penawaran. Status belum tercatat masih mengikuti perilaku lama. Belum ada penegakan di gateway WA umum.

### Peninjauan data lama

- Owner membuka **Perlu verifikasi** untuk memeriksa prospek aktif termasuk yang sudah tertaut ke master. Konfirmasi tautan, verifikasi alamat dan izin penjualan merupakan keputusan terpisah. Pisahkan tautan lama hanya pada lead aktif. Proyek yang sudah dikonversi tidak diubah.
- Verifikasi WhatsApp dan email berlaku untuk nilai normalisasi yang ditampilkan. Perubahan alamat atau penonaktifan pelanggan membatalkan verifikasi terkait. Formulir dengan alamat atau status lama ditolak. Pencabutan verifikasi tidak menghapus audit keputusan.
- Saat memisahkan prospek, profil baru tidak mewarisi izin penuh. Pembatasan kontak terdahulu menghasilkan blokir sampai owner meninjau kembali.

## Bukti uji dan batas

- Pemeriksaan tipe berhasil. Vitest lulus 115 tes. [Kasus integrasi](../../live/scripts/identity-cases.ts) dipanggil dari test-crm.ts. Uji lokal memakai PGlite 0.5.8 sementara dengan adaptor query dan pemanggilan handler langsung. Skema 001–008 serta pengulangan 008 berhasil. Uji mencakup tampilan antrean dan kandidat, nomor bersama, dua nomor melalui email, koreksi, penolakan akses, penghentian dan izin ulang, pembatasan kanal, audit dan dua proyek untuk satu master.
- [x] Pengguna mengonfirmasi hasil lokal “PostgreSQL + HTTP CRM lulus” dan “Browser prototipe lulus” setelah kedua pengujian terhambat di sandbox. [Skrip uji native](../../tests/native.sh) menjalankan pengujian CRM termasuk konkurensi dan HTTP, serta Playwright untuk prototipe.
- [ ] Sebelum pilot, jalankan migrasi pada salinan data lama.
- [x] [Skenario migrasi](../../live/scripts/legacy-cases.ts) memakai dua master fiktif dengan nomor sama dan tiga prospek sebelum 007. Pengulangan migrasi 007–009, penolakan formulir usang, pemisahan tautan dan pemulihan snapshot PGlite berhasil. Data uji ini tidak mewakili keseluruhan data operasional.
- [x] Pengguna mengonfirmasi “Browser CRM live lulus” dan server berhenti normal. Dalam alur uji setelah 009, migrasi dan pemulihan wajib berhasil sebelum Playwright dijalankan. [Pemulihan native](../../live/scripts/restore-case.ts) memakai pg_dump dan pg_restore ke database kedua. [Playwright live](../../tests/live.cjs) menguji verifikasi, penghentian, muat ulang dan pemisahan melalui layar CRM. Sandbox masih menolak shmget saat initdb.
- Kebijakan masa simpan dan penghapusan perlu disepakati sebelum pilot. Pesan mentah dan integrasi gateway masuk tahap 03. Saat rollback hentikan pengiriman dan follow-up agar versi lama tidak melewati blokir. Simpan tabel serta audit dan rekonsiliasi daftar berhenti sebelum membuka akses kembali.
