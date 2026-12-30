# Tahap 04 · Versi survei, BOM, estimasi, penawaran dan kontrak

Status terbuka. Pengujian kotak masuk K04–K19 dicatat di [tahap 03](03-inbox.md). Kelulusan tes CRM saja belum membuktikan alur versi dokumen.

## Fondasi yang tersedia

- Migrasi `001_live.sql` mendefinisikan `surveys`, `bom_items`, `estimates`, `estimate_lines`, `quotes`, `quote_items` dan `projects`.
- Periksa konversi prospek dan referensi survei di `live/src/server/modules/sales.ts`. Migrasi `012_crm_inbox.sql` menambahkan informasi janji pelanggan pada proyek.

## Kriteria yang masih perlu dibuktikan

- [ ] Telusuri satu proyek dari survei hingga kontrak dan cocokkan setiap versi dengan dokumen sumber.
- [ ] Uji dua petugas menyunting versi yang sama. Tolak penyimpanan kedua jika versi sudah berubah.
- [ ] Ubah ukuran dan hitung ulang BOM, estimasi, margin serta penawaran. Pastikan versi lama tetap dapat diaudit dan pengingatnya berhenti.
- [ ] Uji persetujuan perubahan pekerjaan setelah kontrak, pembatalan, izin per peran dan pemulihan data uji.

Jalankan `bash tests/native.sh postgres` untuk regresi CRM dan buat bukti pengujian tersendiri untuk alur di atas sebelum menutup tahap ini.
