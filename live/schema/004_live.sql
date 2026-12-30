-- 004_live.sql: Opsi penerimaan barang langsung di lokasi proyek (site receiving)
-- Jalankan setelah 001_live.sql, 002_whatsapp.sql, dan 003_live.sql.
-- Idempoten.

-- 1. Tandai gudang virtual lokasi proyek & kaitkan ke satu proyek
ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS is_site BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouses_site_project ON warehouses(project_id) WHERE is_site = true;
COMMENT ON COLUMN warehouses.is_site IS 'true = gudang virtual lokasi proyek, bukan gudang fisik perusahaan.';
COMMENT ON COLUMN warehouses.project_id IS 'proyek yang dimiliki gudang lokasi (SITE-xxx).';

-- 2. Gudang tujuan penerimaan pada goods_receipt (null = gudang default perusahaan)
ALTER TABLE goods_receipts ADD COLUMN IF NOT EXISTS warehouse_id UUID REFERENCES warehouses(id);
CREATE INDEX IF NOT EXISTS idx_goods_receipts_warehouse ON goods_receipts(warehouse_id);
COMMENT ON COLUMN goods_receipts.warehouse_id IS 'Gudang tujuan stok saat posting GR; null berarti gudang default perusahaan.';

-- 3. defaultWarehouseId di layanan stok di-update agar tidak memilih gudang lokasi proyek.
