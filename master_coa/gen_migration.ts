import fs from 'node:fs';

const raw = fs.readFileSync('/Users/hsk/bengkel-las/master_coa/coa_master.csv', 'utf8');
const text = raw.replace(/^\uFEFF/, '');
const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
const rows = lines.slice(1).map(l => {
  const cols: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (ch === '"') {
      if (inQ && i + 1 < l.length && l[i + 1] === '"') { cur += '"'; i++; continue; }
      inQ = !inQ;
    } else if (ch === ',' && !inQ) { cols.push(cur); cur = ''; }
    else cur += ch;
  }
  cols.push(cur);
  return cols.map(c => c.trim());
});

function sqlStr(s: string): string { return "'" + String(s ?? '').replace(/'/g, "''") + "'"; }

// Parse master CSV rows into VALUES for INSERT/UPDATE
const accountVals = rows.map(r => {
  const [code, name, type, nb, parent, postable, status, notes] = r;
  let pgType = type.toLowerCase();
  if (pgType === 'contra_asset') pgType = 'asset';
  let pgNb = nb.toLowerCase();
  let pgParent = parent ? sqlStr(parent) : 'NULL';
  let pgPostable = postable === 'YES';
  let pgStatus = status;
  let pgNotes = notes ? sqlStr(notes) : 'NULL';
  return `(${sqlStr(code)},${sqlStr(name)},'${pgType}','${pgNb}',${pgParent},${pgPostable},'${pgStatus}',${pgNotes})`;
}).join(',\n');

// ============================================================
// Build the full SQL migration file
// ============================================================

let sql = `-- ============================================================
-- 005_master_coa.sql — Integrasi Master COA 6-digit dari folder master_coa
-- Dijalankan setelah 001_live.sql / 002_whatsapp.sql / 003_live.sql / 004_live.sql.
-- Idempoten: ON CONFLICT / IF NOT EXISTS untuk keseluruhan.
-- ============================================================

-- 1. Perpanjang tabel accounts dengan atribut hierarki COA master
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS parent_code VARCHAR(6);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS is_postable BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS notes TEXT;

CREATE INDEX IF NOT EXISTS idx_accounts_parent_code ON accounts(parent_code);
CREATE INDEX IF NOT EXISTS idx_accounts_postable ON accounts(is_postable);

-- 2. Tabel referensi master (dari folder master_coa)

CREATE TABLE IF NOT EXISTS departments (
  department_code VARCHAR(10) PRIMARY KEY,
  department_name VARCHAR(100) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS cost_centers (
  cost_center_code VARCHAR(20) PRIMARY KEY,
  cost_center_name VARCHAR(120) NOT NULL,
  department_code VARCHAR(10) REFERENCES departments(department_code),
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS transaction_types (
  transaction_type_code VARCHAR(10) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS daily_expense_categories (
  category_code VARCHAR(10) PRIMARY KEY,
  category_name VARCHAR(100) NOT NULL,
  description TEXT,
  default_account_code VARCHAR(6) REFERENCES accounts(code),
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS production_activities (
  activity_code VARCHAR(10) PRIMARY KEY,
  activity_name VARCHAR(100) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS asset_categories (
  asset_category_code VARCHAR(10) PRIMARY KEY,
  asset_category_name VARCHAR(100) NOT NULL,
  default_account_code VARCHAR(6) REFERENCES accounts(code),
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS assets (
  asset_code VARCHAR(40) PRIMARY KEY,
  asset_name VARCHAR(180) NOT NULL,
  asset_category_code VARCHAR(10) REFERENCES asset_categories(asset_category_code),
  acquisition_date DATE NOT NULL,
  acquisition_cost NUMERIC(18,2) NOT NULL CHECK (acquisition_cost >= 0),
  residual_value NUMERIC(18,2) DEFAULT 0 CHECK (residual_value >= 0),
  useful_life_months INTEGER,
  depreciation_method VARCHAR(30),
  asset_account_code VARCHAR(6) NOT NULL REFERENCES accounts(code),
  accumulated_depreciation_account_code VARCHAR(6) REFERENCES accounts(code),
  depreciation_expense_account_code VARCHAR(6) REFERENCES accounts(code),
  location VARCHAR(150),
  custodian VARCHAR(120),
  status VARCHAR(20) DEFAULT 'ACTIVE'
);

CREATE TABLE IF NOT EXISTS asset_depreciations (
  depreciation_id BIGSERIAL PRIMARY KEY,
  asset_code VARCHAR(40) NOT NULL REFERENCES assets(asset_code),
  period_month DATE NOT NULL,
  depreciation_amount NUMERIC(18,2) NOT NULL CHECK (depreciation_amount >= 0),
  journal_id UUID REFERENCES journal_entries(id),
  UNIQUE (asset_code, period_month)
);

-- Seed: Departemen
INSERT INTO departments (department_code, department_name) VALUES
  ('ADM','Administrasi'),('FIN','Finance & Accounting'),('PRD','Produksi'),('WLD','Welding'),
  ('FAB','Fabrication'),('QC','Quality Control'),('WHS','Warehouse'),('PUR','Purchasing'),
  ('ENG','Engineering'),('CST','Construction'),('MKT','Marketing & Sales'),('HRD','Human Resources'),
  ('LOG','Logistics'),('MNT','Maintenance')
ON CONFLICT (department_code) DO NOTHING;

-- Seed: Jenis Transaksi
INSERT INTO transaction_types (transaction_type_code, name, description) VALUES
  ('EXP','Expense','Pengeluaran biaya'),
  ('INC','Income','Penerimaan pendapatan'),
  ('PUR','Purchase','Pembelian'),
  ('SAL','Sales','Penjualan'),
  ('PAY','Payment','Pembayaran'),
  ('REC','Receipt','Penerimaan uang'),
  ('PRD','Production','Transaksi produksi'),
  ('INV','Inventory','Persediaan'),
  ('AST','Asset','Aset tetap'),
  ('DEP','Depreciation','Penyusutan'),
  ('TRF','Transfer','Transfer dana'),
  ('ADJ','Adjustment','Penyesuaian'),
  ('PRJ','Project','Transaksi proyek'),
  ('PAYR','Payroll','Penggajian'),
  ('TAX','Tax','Perpajakan')
ON CONFLICT (transaction_type_code) DO NOTHING;

-- Seed: Kategori Biaya Harian
INSERT INTO daily_expense_categories (category_code, category_name, description) VALUES
  ('D001','Material','Pembelian material'),
  ('D002','Consumable','Elektroda, mata gerinda, consumable'),
  ('D003','Fuel','BBM'),
  ('D004','Transportation','Ongkos angkut'),
  ('D005','Meal','Konsumsi pekerja'),
  ('D006','Tools','Alat kerja kecil'),
  ('D007','Maintenance','Perbaikan/perawatan mesin'),
  ('D008','Electricity','Listrik'),
  ('D009','Water','Air'),
  ('D010','Salary','Upah harian'),
  ('D011','Overtime','Lembur'),
  ('D012','Accommodation','Penginapan'),
  ('D013','Parking','Parkir'),
  ('D014','Toll','Tol'),
  ('D015','Office Supplies','ATK'),
  ('D016','Safety','APD'),
  ('D017','Cleaning','Kebersihan'),
  ('D018','Communication','Internet/telepon'),
  ('D019','Rental','Sewa alat'),
  ('D020','Other','Pengeluaran lain')
ON CONFLICT (category_code) DO NOTHING;

-- Seed: Aktivitas Produksi
INSERT INTO production_activities (activity_code, activity_name) VALUES
  ('PR001','Material Receiving'),('PR002','Material Cutting'),('PR003','Material Preparation'),
  ('PR004','Drilling'),('PR005','Bending'),('PR006','Fitting'),('PR007','Welding'),('PR008','Grinding'),
  ('PR009','Assembly'),('PR010','Painting'),('PR011','Finishing'),('PR012','Quality Inspection'),
  ('PR013','Packing'),('PR014','Loading'),('PR015','Installation'),('PR016','Commissioning')
ON CONFLICT (activity_code) DO NOTHING;

-- Seed: Kategori Aset
INSERT INTO asset_categories (asset_category_code, asset_category_name) VALUES
  ('AST001','Tanah'),('AST002','Bangunan'),('AST003','Mesin Las'),('AST004','Mesin Cutting'),
  ('AST005','Mesin Bubut'),('AST006','Mesin Bor'),('AST007','Mesin Bending'),('AST008','Gerinda'),
  ('AST009','Kompresor'),('AST010','Kendaraan'),('AST011','Komputer'),('AST012','Peralatan Produksi'),
  ('AST013','Furniture'),('AST014','Peralatan Keselamatan')
ON CONFLICT (asset_category_code) DO NOTHING;

-- 3. Akun "bridge" lokal untuk konsep yang tidak ada di COA master (mis. diskon, clearing GR/IR),
--    agar akun agregat sistem lama tetap bisa diposting ke jurnal.
INSERT INTO accounts (code, name, type, normal_balance, parent_code, is_postable, status, notes) VALUES
  ('114099','Persediaan Material (Umum)','asset','debit','114000',true,'ACTIVE','Akun agregat persediaan untuk sistem lama'),
  ('211099','GR/IR Clearing (Umum)','liability','credit','211000',true,'ACTIVE','Akun clearing penerimaan barang belum ditagih'),
  ('419099','Diskon Penjualan (Umum)','revenue','debit','400000',true,'ACTIVE','Akun kontra pendapatan untuk diskon penjualan'),
  ('420099','Pendapatan Usaha (Umum)','revenue','credit','420000',true,'ACTIVE','Akun agregat pendapatan untuk sistem lama'),
  ('510099','Material Proyek (Umum)','expense','debit','510000',true,'ACTIVE','Akun agregat biaya material proyek'),
  ('520099','Tenaga Kerja Langsung (Umum)','expense','debit','520000',true,'ACTIVE','Akun agregat upah tenaga kerja langsung'),
  ('540099','Biaya Proyek Lain-lain (Umum)','expense','debit','540000',true,'ACTIVE','Akun agregat biaya pelaksanaan proyek lainnya'),
  ('610099','Operasional Kantor (Umum)','expense','debit','610000',true,'ACTIVE','Akun agregat beban operasional kantor')
ON CONFLICT (code) DO NOTHING;

-- 4. Masukkan seluruh Master COA dari coa_master.csv (264 akun).
--    Akun yang sudah ada (hasil bridge di atas) tidak ditimpa oleh INSERT, lalu dikoreksi nilainya pada langkah 6.
INSERT INTO accounts (code, name, type, normal_balance, parent_code, is_postable, status, notes) VALUES
${accountVals}
ON CONFLICT (code) DO NOTHING;

-- 5. Hapus akun lama berformat "5-1100" (lebih tidak dipakai; COA sudah diganti ke 6 digit).
--    Aman idempoten: bila skema baru dijalankan, baris ini tidak menemukan yang cocok.
DELETE FROM accounts WHERE code LIKE '%-%';

-- 6. Sinkronkan nama, tipe, normal_balance, parent_code, dan status dari master COA ke semua akun
--    agar akun bridge dan akun baru sesuai definisi master (akun bridge tidak ada di master CSV,
--    sehingga tidak terpengaruh oleh sinkronisasi ini).
UPDATE accounts a SET
  name = m.account_name,
  type = CASE WHEN m.account_type = 'CONTRA_ASSET' THEN 'asset' ELSE lower(m.account_type) END,
  normal_balance = lower(m.normal_balance),
  parent_code = m.parent_code,
  status = m.status
FROM (VALUES
${accountVals}
) AS m(account_code, account_name, account_type, normal_balance, parent_code, postable, status, notes)
WHERE a.code = m.account_code;

-- 7. Pastikan semua akun bisa diposting ke jurnal (engine tidak cek flag postable).
UPDATE accounts SET is_postable = true;

-- 8. Catatan
COMMENT ON COLUMN accounts.parent_code IS 'Kode akun induk menurut hierarki COA master (6 digit).';
COMMENT ON COLUMN accounts.is_postable IS 'Semua akun COA bisa diterima jurnal (engine tidak cek postable flag).';
COMMENT ON COLUMN accounts.status IS 'Status akun: ACTIVE / INACTIVE.';
`;

fs.writeFileSync('/Users/hsk/bengkel-las/live/schema/005_master_coa.sql', sql.trim() + '\n');
console.log('Wrote live/schema/005_master_coa.sql');
console.log('Account VALUES generated:', rows.length);