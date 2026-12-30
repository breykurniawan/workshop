# Master COA — Bengkel Las & Konstruksi Baja (Hybrid)

## Konfigurasi yang ditetapkan
- Model bisnis: hybrid (bengkel las/fabrikasi + kontraktor konstruksi baja)
- Skala: medium (asumsi operasional 15–50 pekerja untuk rancangan awal; angka aktual perlu dikonfirmasi)
- Metode: accrual basis
- Mata uang default: IDR
- Costing yang disarankan: job order costing per proyek/perintah produksi

## Isi paket
- `coa_master.csv`: master akun.
- `departments.csv`: master departemen.
- `transaction_types.csv`: jenis transaksi.
- `daily_expense_categories.csv`: kategori biaya harian.
- `production_activities.csv`: aktivitas produksi.
- `asset_categories.csv`: kategori aset.
- File `*_template.csv`: template input awal.
- `database_schema_postgresql.sql`: skema awal PostgreSQL.
- `master_coa_template.xlsx`: workbook dengan sheet master dan template.

## Aturan penting
1. Kode akun 6 digit adalah identitas COA. Kode kategori, departemen, proyek, cost center, dan aktivitas disimpan terpisah.
2. Akun header/non-postable tidak boleh menerima jurnal langsung.
3. Setiap jurnal yang diposting harus seimbang: total debit = total kredit.
4. Pembelian material yang disimpan dicatat sebagai persediaan. Biaya material produksi diakui saat material dikonsumsi/dikeluarkan ke produksi.
5. WIP menampung biaya produksi yang belum selesai. Saat barang/pekerjaan selesai, lakukan transfer sesuai kebijakan akuntansi dan model kontraknya.
6. DP pelanggan dicatat sebagai liabilitas kontrak/pendapatan diterima di muka sampai kewajiban pelaksanaan dipenuhi sesuai kebijakan pengakuan pendapatan.
7. Untuk kontrak konstruksi, pengakuan pendapatan perlu dinilai berdasarkan ketentuan kontrak dan standar akuntansi yang berlaku; jangan otomatis mengakui seluruh nilai kontrak saat invoice/DP diterima.
8. Kapitalisasi aset dilakukan jika memenuhi kriteria pengakuan aset dan ambang kapitalisasi internal; pembelian alat kecil dapat dibebankan sesuai kebijakan.
9. PPN/PPh dan perlakuan pajak harus divalidasi dengan status wajib pajak, jenis transaksi, serta aturan yang berlaku.
10. Jangan menghapus jurnal posted. Gunakan jurnal pembalik/koreksi dengan audit trail.

## Contoh jurnal
### Pembelian material tunai untuk stok Rp5.000.000
- Debit 114001 Persediaan Besi dan Baja Rp5.000.000
- Kredit 111001 Kas Kecil Rp5.000.000

### Pengeluaran material ke proyek Rp2.000.000
Untuk desain sederhana berbasis akun biaya:
- Debit 510001 Material Besi dan Baja Rp2.000.000
- Kredit 114001 Persediaan Besi dan Baja Rp2.000.000
- Project code: proyek terkait

Jika implementasi memakai WIP terintegrasi, debit WIP 115001/115002 saat material dikonsumsi, lalu pindahkan ke HPP saat pendapatan/penyelesaian diakui sesuai kebijakan. Hindari mencatat debit biaya 510xxx dan WIP sekaligus untuk biaya yang sama.

### Upah welder dibayar tunai Rp500.000
- Debit 520001 Upah Welder Rp500.000 (atau WIP bila dikapitalisasi ke pekerjaan berjalan)
- Kredit 111002 Kas Operasional Rp500.000

### DP customer diterima Rp10.000.000
- Debit 112003 Bank Penerimaan Customer Rp10.000.000
- Kredit 215001 DP Customer Rp10.000.000

## Peringatan desain
Skema SQL adalah starter schema, bukan sistem produksi final. Tambahkan kontrol akses, audit log, periode akuntansi, approval matrix, idempotency, validasi posting jurnal, rekonsiliasi bank, nomor dokumen, multi-gudang, costing method, dan backup sebelum go-live.
