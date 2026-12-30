# 11 — COA (Chart of Accounts) & Kode Akuntansi untuk Bengkel Las & Fabrikasi Baja

> *Integrasi **Master COA 6-digit** (folder `master_coa/coa_master.csv`, 264 akun) ke sistem live `live/schema/005_master_coa.sql`. Jurnal engine `live/src/engine/journal.ts` menggunakan 26 kunci `ACC` yang memetakan ke 6 digit. COA lama 5-digit (`1-1100` dsb.) dihapus/diganti via migrasi.*

---

## 1. Struktur Kategori Akun Master (6 Digit)

| Kode Awal | Nama Kategori | Kelompok Utama | Normal Balance |
|-----------|---------------|----------------|----------------|
| **1** | Aset | Kas, Bank, Piutang, Persediaan, PPN/PPh Masukan, Aset Tetak, Investasi | **debit** |
| **2** | Liabilitas | Utang Usaha, PPN/PPh Keluaran, Utang Gaji, Akrual, Pinjaman | **kredit** |
| **3** | Ekuitas | Modal Pemilik, Laba Ditahan, Cadangan | **kredit** |
| **4** | Pendapatan | Konstruksi, Fabrikasi, Jasa, Sewa, Lain-lain, Diskon | **kredit** (diskon: debit) |
| **5** | Beban Proyek (COGS) | Material, Tenaga Kerja, Subkontrak, Transport, Sewa Alat, Konsumable, Lain-lain Proyek, Rework | **debit** |
| **6** | Beban Operasional | Administrasi, Umum, Pemasaran, Penelitian | **debit** |
| **7** | Beban Keuangan | Bunga, Selisih Kurs, Biaya Bank | **debit** |
| **8** | Non Operasional | Pendapatan/Beban Di Luar Usaha, Pajak Penghasilan | **debit/kredit** |

---

## 2. Kunci ACC (Jurnal Engine) — Peta 6 Digit Final

| Kunci `ACC` | Kode Master | Nama Akun | Tipe | Normal Balance | Catatan |
|-------------|-------------|-----------|------|----------------|---------|
| `kas` | `111002` | Kas Operasional | asset | debit | |
| `bank` | `112001` | Bank Operasional | asset | debit | |
| `ar` | `113001` | Piutang Customer | asset | debit | |
| `inventory` | `114099` | Persediaan Material (Umum) | asset | debit | **Bridge** agregat |
| `ppnIn` | `118001` | PPN Masukan | asset | debit | |
| `pphPrepaid` | `118002` | PPh Dibayar di Muka | asset | debit | |
| `fixedAsset` | `125001` | Peralatan Las | asset | debit | |
| `ap` | `211001` | Utang Supplier Material | liability | credit | |
| `grir` | `211099` | GR/IR Clearing (Umum) | liability | credit | **Bridge** agregat |
| `ppnOut` | `213001` | PPN Keluaran | liability | credit | |
| `pphPayable` | `213003` | PPh 23 Terutang | liability | credit | |
| `wages` | `212001` | Utang Gaji Karyawan | liability | credit | |
| `capital` | `310001` | Modal Pemilik | equity | credit | |
| `retained` | `320000` | Laba Ditahan | equity | credit | |
| `revenue` | `420099` | Pendapatan Usaha (Umum) | revenue | credit | **Bridge** agregat |
| `salesDiscount` | `419099` | Diskon Penjualan (Umum) | revenue | debit | **Bridge** kontra pendapatan |
| `cogsMaterial` | `510099` | Material Proyek (Umum) | expense | debit | **Bridge** agregat |
| `cogsLabor` | `520099` | Tenaga Kerja Langsung (Umum) | expense | debit | **Bridge** agregat |
| `subcontract` | `540011` | Subkontraktor | expense | debit | |
| `transport` | `540001` | Transportasi Material Proyek | expense | debit | |
| `equipRent` | `540005` | Sewa Alat Proyek | expense | debit | |
| `consumable` | `530006` | Perlengkapan Produksi | expense | debit | |
| `otherProject` | `540099` | Biaya Proyek Lain-lain (Umum) | expense | debit | **Bridge** agregat |
| `office` | `610099` | Operasional Kantor (Umum) | expense | debit | **Bridge** agregat |
| `rework` | `550003` | Produk Cacat | expense | debit | |
| `otherIncome` | `450003` | Pendapatan Lain-lain | revenue | credit | |
| `otherExpense` | `810007` | Beban Nonoperasional | expense | debit | |

> **Bridge accounts** (8 akun): ditambahkan secara manual karena COA master tidak memiliki akun agregat "umum" untuk konsep-konsep sistem lama. Kode bridge berada di range `XX99`/`XX099` (mis. `114099`, `211099`). Semua bridge `is_postable = true`.

---

## 3. Kode Biaya (Cost Codes) & Peta ke Akun Master

Format: **KATEGORI-KODE** (5 karakter). Digunakan di estimasi, job costing, transaksi langsung.

| Kode Biaya | Nama | Deskripsi | Akun COA Target (`ACC`) |
|------------|------|-----------|--------------------------|
| **daily** | Biaya Harian | Operasi harian (minyak, perlengkapan) | `office` (`610099`) |
| **material** | Bahan Baku | Profil, plat, pipa, baut, elektroda, gas | `cogsMaterial` (`510099`) |
| **labor** | Tenaga Kerja Langsung | Upah fitter, welder, operator | `cogsLabor` (`520099`) |
| **subcon** | Subkontrak | Galvanizing, machining, NDT, erection | `subcontract` (`540011`) |
| **transport** | Transport & Mobilisasi | Pengiriman, pengangkutan | `transport` (`540001`) |
| **equip_rent** | Sewa Alat | Kompresor, generator, peralatan angkut | `equipRent` (`540005`) |
| **consumable** | Konsumable Proyek | Mata potong, las, cat, finishing | `consumable` (`530006`) |
| **other_project** | Lain‑Lain Proyek | Izin, akomodasi, biaya tidak tertaksa | `otherProject` (`540099`) |
| **office** | Operasional Kantor | Listrik, telepon, kas bon, printing | `office` (`610099`) |
| **rework** | Rework / NCR | Pekerjaan ulang, material rusak, NCR | `rework` (`550003`) |
| **ppn_in** | PPN Masukan (pembelian) | PPN yang bisa dikreditkan | `ppnIn` (`118001`) |
| **pph_23** | PPh 23 Dipotong | PPh 23 dipotong saat bayar supplier | `pphPayable` (`213003`) / `pphPrepaid` (`118002`) |

---

## 4. Contoh Jurnal (Draft) per Transaksi

### 4.1 Penerimaan Material (GR/Receipt)
```ts
import { ACC, goodsReceiptJournal } from './src/engine/journal';

// Contoh: penerimaan barang 5.000.000 termasuk PPN
const lines = goodsReceiptJournal({ subtotal: 5_000_000, gr_number: 'GR-2026-047' });
/* Hasil:
   debit  114099 Persediaan Material (Umum)   5.000.000
   credit 211099 GR/IR Clearing (Umum)            5.000.000
*/
```

### 4.2 Faktur Supplier (Masuk)
```ts
import { ACC, supplierInvoiceJournal } from './src/engine/journal';

const lines = supplierInvoiceJournal({ 
  subtotal: 4_000_000, ppn: 560_000, pph: 200_000, total: 4_560_000, internal_number: 'FP-2026-018' 
});
/* Hasil (balance):
   debit  211099 GR/IR Clearing (Umum)   4.000.000
   debit  118001 PPN Masukan               560.000
   credit 211001 Utang Supplier Material  4.360.000 (netto)
   credit 213003 PPh 23 Terutang           200.000
*/
```

### 4.3 Pembayaran Supplier
```ts
import { ACC, supplierPaymentJournal } from './src/engine/journal';

const lines = supplierPaymentJournal({ 
  amount: 4_360_000, method: 'bank', payment_number: 'PL-2026-047' 
});
/* Hasil:
   debit  211001 Utang Supplier Material   4.360.000
   credit 112001 Bank Operasional            4.360.000
*/
```

### 4.4 Pemakaian Material ke Proyek
```ts
import { ACC, materialIssueJournal } from './src/engine/journal';

const lines = materialIssueJournal({ totalCost: 1_250_000, move_number: 'MOVE-2026-112' });
/* Hasil:
   debit  510099 Material Proyek (Umum)      1.250.000
   credit 114099 Persediaan Material (Umum)      1.250.000
*/
```

### 4.5 Upah Tenaga Kerja Langsung
```ts
import { ACC, laborJournal } from './src/engine/journal';

const lines = laborJournal({ cost: 3_500_000, role_name: 'Fitter', work_date: '2026-09-15' });
/* Hasil:
   debit  520099 Tenaga Kerja Langsung (Umum)   3.500.000
   credit 212001 Utang Gaji Karyawan             3.500.000
*/
```

### 4.6 Biaya Langsung Lain (sewa alat, transport)
```ts
import { ACC, DIRECT_COST_ACCOUNT, directCostJournal } from './src/engine/journal';

// Contoh: sewa kompresor 800.000 dibayar dari bank
const lines = directCostJournal({ 
  amount: 800_000, category: 'sewa_alat', 
  description: 'Sewa kompresor CNC minggu ini', paid_from: 'bank' 
});
/* Hasil:
   debit  540005 Sewa Alat Proyek     800.000
   credit 112001 Bank Operasional       800.000
*/
```

---

## 5. Penggunaan di Kode TypeScript (Ringkas)

```ts
// src/engine/journal.ts sudah mengemas ACC dan fungsi jurnal di atas.
// Hanya perlu import ACC untuk merujuk kode akun, lalu kirim baris jurnal ke ledger.

import { ACC, balanceOf, assertBalanced, manualJournal } from './engine/journal';

// Contoh: membuat jurnal manual seimbang
const userLines = [
  { accountCode: ACC.kas,     description: 'Penarikan modal pemilik',    debit: 500_000, credit: 0 },
  { accountCode: ACC.capital, description: 'Piutang pemilik terhadap usaha', debit: 0,     credit: 500_000 },
];
assertBalanced(userLines); // tidak error bila total debit = total credit

// Manual journal (validasi + filter baris tidak-nol)
const clean = manualJournal(userLines);
// clean siap dikirim ke ledger.ts untuk posting ke DB.
```

---

## 6. Migrasi & Seed COA ke Database

Sistem live menggunakan **PostgreSQL** dengan migrasi berurutan. COA master diintegrasikan via `live/schema/005_master_coa.sql` (dijalankan setelah `001_live.sql` s.d. `004_live.sql`).

### Alur migrasi idempoten:
1. **Alter `accounts`** → tambah kolom `parent_code`, `is_postable`, `status`, `notes`, index.
2. **Buat tabel referensi master**: `departments`, `cost_centers`, `transaction_types`, `daily_expense_categories`, `production_activities`, `asset_categories`, `assets`, `asset_depreciations`.
3. **Seed referensi** (departemen, jenis transaksi, kategori biaya harian, aktivitas produksi, kategori aset).
4. **Insert bridge accounts** (8 akun agregat: `114099`, `211099`, `419099`, `420099`, `510099`, `520099`, `540099`, `610099`).
5. **Insert Master COA** 264 akun dari `master_coa/coa_master.csv` (`ON CONFLICT DO NOTHING`).
6. **Hapus akun lama 5-digit** (`DELETE WHERE code LIKE '%-%'` — 27 akun `1-1100` dsb.).
7. **Sinkronisasi metadata** (nama, tipe, normal_balance, parent_code, status) dari master CSV ke semua akun.
8. **Set `is_postable = true`** untuk seluruh COA (engine tidak memvalidasi flag ini).

### Jalankan:
```bash
npm run db:migrate
```

Hasil akhir: **272 akun** (264 master + 8 bridge), 0 akun lama 5-digit, hierarki `parent_code` utuh (0 orphan refs).

---

## 7. Referensi & Kebijakan

- Semua posting jurnal harus **seimbang** (total debit = total kredit) sebelum diverifikasi manusia.
- Gunakan akun `118001` (PPN Masukan) hanya jika entitas terdaftar PKP dan memenuhi syarat PPN.
- Akun `213003` (PPh 23 Terutang) dipakai saat pemotongan PPh 23 pihak pembayar; akun `118002` (PPh 23 Dibayar Dimuka) dipakai bila perusahaan pemotong menampung PPh 23 hingga laporan bulanan.
- Akun `550003` (Produk Cacat / Rework) dipisahkan dari biaya proyek biasa untuk analisis kerusakan dan pengawasan kualitas.
- Kode biaya (`daily`, `material`, `labor`, …) disimpan di kolom `cost_code` tabel `direct_costs` atau `journal_lines` untuk analisis manajemen.
- **Bridge accounts** jangan dihapus; dipakai oleh fungsi jurnal otomatis `goodsReceiptJournal`, `supplierInvoiceJournal`, `materialIssueJournal`, `laborJournal`, `directCostJournal`.

> *Implementasi final: COA master 6-digit + 8 bridge. COA lama 5-digit dihapus via migrasi. Semua `ACC` di `journal.ts` mengacu ke kode 6-digit.*