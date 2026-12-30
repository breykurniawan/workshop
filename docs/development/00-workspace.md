# Pemusatan pengembangan · 25 Desember 2026

## Analisis dan keputusan

Pekerjaan awal tersebar di akar proyek, docs/development, live dan workshop. Folder workshop menjadi akar tunggal untuk pengembangan ERP. Prototipe tetap di index.html agar alamat yang sudah digunakan tidak berubah. Jalur live dalam dokumentasi di folder ini mengacu pada workshop/live.

## Checklist perubahan

- [x] Pindahkan tiga PRD, dua prototipe awal, catatan dan checklist.
- [x] Salin fondasi aplikasi ke live di dalam workshop dengan dependensi tersendiri. Pindahkan modul CRM, migrasi 007, tes serta perubahan navigasi dan konversi. Pulihkan bagian yang sebelumnya diubah di aplikasi lama berdasarkan isi yang tercatat sebelum perubahan. Tidak ada riwayat Git untuk membandingkan seluruh versi lama.
- [x] Salin referensi yang diperlukan, termasuk master COA dan skrip deployment. Abaikan database operasional, cadangan, berkas rahasia dan log operasional. Contoh konfigurasi dev menggunakan nama database dan port tersendiri.
- [x] Pindahkan skrip uji prototipe, hasil pengujian lokal dan cluster PostgreSQL khusus uji. Abaikan .local dan hasil uji lokal dari version control.
- [x] Perbarui tautan dan perintah di panduan dan checklist.

## Verifikasi

- [x] TypeScript lulus di workshop/live dan aplikasi lama.
- [x] 115 tes dalam 25 berkas lulus dari workshop/live.
- [x] Migrasi dan integrasi CRM lulus pada PostgreSQL uji di workshop/.local. Cluster dihentikan sesudah tes.
- [x] Playwright lulus untuk inventori, kasus proyek, HR dan onsite. Pemeriksaan lebar 390 piksel tidak menemukan luapan horizontal.
- [x] Tautan lokal Markdown pada PRD, panduan utama dan catatan pengembangan diperiksa.
- [ ] Lanjutkan [tahap 02](02-identitas.md) dari folder workshop. Belum ada perubahan database operasional atau deployment.
