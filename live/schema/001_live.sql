-- =====================================================================
-- SIM Bengkel Las — CV. Satria Kirana (Workshop Sakira)
-- Skema versi live (produksi) — PostgreSQL 14+
-- Mencakup siklus penuh 24 langkah: inquiry -> survey -> BOM -> estimasi
-- -> penawaran -> kontrak -> pengadaan -> gudang -> produksi -> QC
-- -> lapangan/BAST -> penagihan -> AP -> akuntansi -> manajemen.
--
-- Jalankan: psql "$DATABASE_URL" -f schema/001_live.sql  (database kosong)
-- =====================================================================

-- ============================================================
-- 0. Utilitas
-- ============================================================
CREATE TABLE IF NOT EXISTS sequences (
  prefix TEXT NOT NULL,
  year INTEGER NOT NULL,
  last_no INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (prefix, year)
);

CREATE OR REPLACE FUNCTION next_doc_number(p_prefix TEXT, p_year INTEGER DEFAULT NULL)
RETURNS TEXT AS $$
DECLARE
  v_year INTEGER := COALESCE(p_year, EXTRACT(YEAR FROM now())::INTEGER);
  v_no INTEGER;
BEGIN
  INSERT INTO sequences(prefix, year, last_no) VALUES (p_prefix, v_year, 1)
  ON CONFLICT (prefix, year) DO UPDATE SET last_no = sequences.last_no + 1
  RETURNING last_no INTO v_no;
  RETURN p_prefix || '-' || v_year || '-' || lpad(v_no::TEXT, 4, '0');
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- 1. Pengguna, akses, sesi, pengaturan
-- ============================================================
CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  last_login_at TIMESTAMPTZ,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_users_touch ON users;
CREATE TRIGGER trg_users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS user_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO roles (code, name) VALUES
  ('owner', 'Owner / Manajemen'),
  ('sales', 'Sales'),
  ('estimator', 'Estimator'),
  ('engineer', 'Engineer'),
  ('purchasing', 'Purchasing'),
  ('gudang', 'Gudang'),
  ('supervisor', 'Supervisor Produksi'),
  ('qc', 'QC Inspector'),
  ('finance', 'Finance'),
  ('akuntan', 'Akuntan')
ON CONFLICT (code) DO NOTHING;

-- ============================================================
-- 2. Master data
-- ============================================================
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  tax_id TEXT,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_customers_touch ON customers;
CREATE TRIGGER trg_customers_touch BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  tax_id TEXT,
  bank_account TEXT,
  bank_name TEXT,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_suppliers_touch ON suppliers;
CREATE TRIGGER trg_suppliers_touch BEFORE UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'material', -- material | jasa | upah | consumable | lainnya
  standard_price BIGINT, -- harga jual/acuan standar
  cost_price BIGINT, -- harga pokok standar (untuk estimasi & pengadaan)
  weight_kg NUMERIC(12,2),
  min_stock NUMERIC(14,3) NOT NULL DEFAULT 0,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_items_touch ON items;
CREATE TRIGGER trg_items_touch BEFORE UPDATE ON items FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS labor_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_name TEXT UNIQUE NOT NULL,
  rate_per_day BIGINT NOT NULL,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS warehouses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  location TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 3. Hulu: lead, survey, proyek, BOM, estimasi, penawaran
-- ============================================================
CREATE TABLE IF NOT EXISTS leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_number TEXT UNIQUE NOT NULL,
  source TEXT NOT NULL, -- whatsapp | email | walk_in | telepon
  customer_id UUID REFERENCES customers(id),
  contact_person TEXT,
  phone TEXT,
  inquiry_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | qualified | converted | lost
  estimated_value BIGINT,
  lost_reason TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_leads_touch ON leads;
CREATE TRIGGER trg_leads_touch BEFORE UPDATE ON leads FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);

CREATE TABLE IF NOT EXISTS surveys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_number TEXT UNIQUE NOT NULL,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  survey_date TIMESTAMPTZ NOT NULL,
  location TEXT NOT NULL,
  structure_type TEXT NOT NULL, -- kanopi | rak | baja_ringan | baja_berat | lainnya
  width_m NUMERIC(10,2) NOT NULL,
  length_m NUMERIC(10,2) NOT NULL,
  height_m NUMERIC(10,2) NOT NULL,
  area_m2 NUMERIC(12,2) NOT NULL,
  requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  risks JSONB NOT NULL DEFAULT '[]'::jsonb,
  recommended_next TEXT NOT NULL DEFAULT 'engineering',
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | approved | rejected
  created_by UUID REFERENCES users(id),
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_surveys_lead ON surveys(lead_id);

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_code TEXT UNIQUE NOT NULL,
  lead_id UUID REFERENCES leads(id),
  customer_id UUID REFERENCES customers(id),
  name TEXT NOT NULL,
  location TEXT,
  description TEXT,
  survey_id UUID REFERENCES surveys(id),
  contract_number TEXT,
  contract_date DATE,
  contract_notes TEXT,
  contract_value_dpp BIGINT,
  contract_value_ppn BIGINT,
  contract_value_pph BIGINT,
  contract_value_total BIGINT,
  ppn_rate NUMERIC(5,2) NOT NULL DEFAULT 11,
  pph_rate NUMERIC(5,2) NOT NULL DEFAULT 2,
  retention_percent NUMERIC(5,2) NOT NULL DEFAULT 5,
  penalty_per_mille NUMERIC(6,2) DEFAULT 1,
  penalty_cap_percent NUMERIC(5,2) DEFAULT 5,
  warranty_months INTEGER DEFAULT 12,
  margin_planned_percent NUMERIC(6,2),
  hpp_planned BIGINT,
  progress_percent INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | active | on_hold | completed | cancelled
  started_at DATE,
  completed_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_projects_touch ON projects;
CREATE TRIGGER trg_projects_touch BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);

CREATE TABLE IF NOT EXISTS project_termins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  label TEXT NOT NULL,
  percent NUMERIC(6,2) NOT NULL,
  invoice_type TEXT NOT NULL, -- dp | termin_ii | termin_iii | retensi
  trigger_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, seq)
);

CREATE TABLE IF NOT EXISTS bom_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_id UUID REFERENCES items(id),
  item_code TEXT,
  description TEXT,
  spec TEXT,
  quantity NUMERIC(14,3) NOT NULL,
  unit TEXT,
  unit_price BIGINT,
  total_price BIGINT,
  basis TEXT,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | approved
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bom_project ON bom_items(project_id);

CREATE TABLE IF NOT EXISTS estimates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  estimate_number TEXT UNIQUE NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  material_cost BIGINT NOT NULL DEFAULT 0,
  labor_cost BIGINT NOT NULL DEFAULT 0,
  consumable_cost BIGINT NOT NULL DEFAULT 0,
  overhead_percent NUMERIC(5,2) NOT NULL DEFAULT 5,
  overhead_cost BIGINT NOT NULL DEFAULT 0,
  hpp BIGINT NOT NULL,
  margin_percent NUMERIC(6,2) NOT NULL,
  discount_percent NUMERIC(6,2) NOT NULL DEFAULT 0,
  price BIGINT NOT NULL,
  ppn_rate NUMERIC(5,2) NOT NULL DEFAULT 11,
  ppn BIGINT NOT NULL DEFAULT 0,
  pph_rate NUMERIC(5,2) NOT NULL DEFAULT 2,
  pph BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL,
  validity_days INTEGER NOT NULL DEFAULT 14,
  exclusions TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | converted | rejected
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS estimate_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  estimate_id UUID NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
  line_type TEXT NOT NULL, -- material | upah | consumable
  item_id UUID REFERENCES items(id),
  description TEXT NOT NULL,
  spec TEXT,
  quantity NUMERIC(14,3) NOT NULL,
  unit TEXT NOT NULL,
  unit_cost BIGINT NOT NULL DEFAULT 0,
  total_cost BIGINT NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_number TEXT UNIQUE NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id),
  estimate_id UUID REFERENCES estimates(id),
  validity_days INTEGER NOT NULL DEFAULT 14,
  subtotal BIGINT NOT NULL DEFAULT 0,
  discount_percent NUMERIC(6,2) NOT NULL DEFAULT 0,
  discount_amount BIGINT NOT NULL DEFAULT 0,
  ppn_rate NUMERIC(5,2) NOT NULL DEFAULT 11,
  ppn BIGINT NOT NULL DEFAULT 0,
  pph_rate NUMERIC(5,2) NOT NULL DEFAULT 2,
  pph BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL DEFAULT 0,
  margin_percent NUMERIC(6,2),
  hpp BIGINT,
  exclusions TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending_approval', -- draft | pending_approval | approved | rejected | sent | accepted | expired
  valid_until DATE,
  created_by UUID REFERENCES users(id),
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_quotes_touch ON quotes;
CREATE TRIGGER trg_quotes_touch BEFORE UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status);

CREATE TABLE IF NOT EXISTS quote_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id UUID NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  item_id UUID REFERENCES items(id),
  description TEXT NOT NULL,
  spec TEXT,
  quantity NUMERIC(14,3) NOT NULL,
  unit TEXT NOT NULL,
  unit_price NUMERIC(16,2) NOT NULL,
  total_price BIGINT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 4. Pengadaan & gudang
-- ============================================================
CREATE TABLE IF NOT EXISTS purchase_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_number TEXT UNIQUE NOT NULL,
  project_id UUID REFERENCES projects(id),
  needed_date DATE,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | submitted | approved | rejected | closed
  created_by UUID REFERENCES users(id),
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_pr_touch ON purchase_requests;
CREATE TRIGGER trg_pr_touch BEFORE UPDATE ON purchase_requests FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS purchase_request_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_id UUID NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
  item_id UUID REFERENCES items(id),
  item_code TEXT,
  description TEXT NOT NULL,
  quantity NUMERIC(14,3) NOT NULL,
  unit TEXT NOT NULL,
  est_unit_price BIGINT NOT NULL DEFAULT 0,
  est_total BIGINT NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number TEXT UNIQUE NOT NULL,
  pr_id UUID REFERENCES purchase_requests(id),
  project_id UUID REFERENCES projects(id),
  supplier_id UUID NOT NULL REFERENCES suppliers(id),
  order_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expected_date DATE,
  subtotal BIGINT NOT NULL DEFAULT 0,
  ppn_rate NUMERIC(5,2) NOT NULL DEFAULT 11,
  ppn BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL DEFAULT 0,
  terms TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | pending_approval | approved | sent | partially_received | received | closed | cancelled
  created_by UUID REFERENCES users(id),
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_po_touch ON purchase_orders;
CREATE TRIGGER trg_po_touch BEFORE UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  item_id UUID REFERENCES items(id),
  item_code TEXT,
  description TEXT NOT NULL,
  quantity NUMERIC(14,3) NOT NULL,
  unit TEXT NOT NULL,
  unit_price BIGINT NOT NULL DEFAULT 0,
  total_price BIGINT NOT NULL DEFAULT 0,
  received_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS goods_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gr_number TEXT UNIQUE NOT NULL,
  po_id UUID NOT NULL REFERENCES purchase_orders(id),
  project_id UUID REFERENCES projects(id),
  supplier_id UUID REFERENCES suppliers(id),
  receipt_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | posted
  received_by UUID REFERENCES users(id),
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS goods_receipt_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gr_id UUID NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
  po_item_id UUID NOT NULL REFERENCES purchase_order_items(id),
  item_id UUID REFERENCES items(id),
  item_code TEXT,
  description TEXT NOT NULL,
  quantity_ordered NUMERIC(14,3) NOT NULL,
  quantity_received NUMERIC(14,3) NOT NULL,
  unit TEXT NOT NULL,
  unit_price BIGINT NOT NULL DEFAULT 0,
  variance_reason TEXT
);

CREATE TABLE IF NOT EXISTS supplier_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  internal_number TEXT UNIQUE NOT NULL,
  si_number TEXT NOT NULL, -- nomor faktur supplier
  supplier_id UUID NOT NULL REFERENCES suppliers(id),
  po_id UUID REFERENCES purchase_orders(id),
  project_id UUID REFERENCES projects(id),
  invoice_date DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date DATE NOT NULL,
  subtotal BIGINT NOT NULL DEFAULT 0,
  ppn_rate NUMERIC(5,2) NOT NULL DEFAULT 11,
  ppn BIGINT NOT NULL DEFAULT 0,
  pph_rate NUMERIC(5,2) NOT NULL DEFAULT 2,
  pph BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL DEFAULT 0, -- subtotal + ppn (bruto)
  paid_amount BIGINT NOT NULL DEFAULT 0, -- jumlah neto yang sudah dibayar
  status TEXT NOT NULL DEFAULT 'draft', -- draft | matched | variance | approved | partial | paid | disputed | cancelled
  match_note TEXT,
  notes TEXT,
  created_by UUID REFERENCES users(id),
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_si_touch ON supplier_invoices;
CREATE TRIGGER trg_si_touch BEFORE UPDATE ON supplier_invoices FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS supplier_invoice_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  si_id UUID NOT NULL REFERENCES supplier_invoices(id) ON DELETE CASCADE,
  po_item_id UUID REFERENCES purchase_order_items(id),
  item_id UUID REFERENCES items(id),
  description TEXT NOT NULL,
  quantity NUMERIC(14,3) NOT NULL,
  unit_price BIGINT NOT NULL DEFAULT 0,
  total_price BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_si_items_si ON supplier_invoice_items(si_id);

CREATE TABLE IF NOT EXISTS supplier_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_number TEXT UNIQUE NOT NULL,
  supplier_id UUID NOT NULL REFERENCES suppliers(id),
  si_id UUID NOT NULL REFERENCES supplier_invoices(id),
  project_id UUID REFERENCES projects(id),
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  amount BIGINT NOT NULL,
  method TEXT DEFAULT 'transfer',
  reference TEXT,
  notes TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stock_moves (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  move_number TEXT UNIQUE NOT NULL,
  item_id UUID NOT NULL REFERENCES items(id),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  project_id UUID REFERENCES projects(id),
  move_type TEXT NOT NULL, -- in | out | adjust | return
  quantity NUMERIC(14,3) NOT NULL, -- bertanda: + masuk, - keluar
  unit_cost BIGINT NOT NULL DEFAULT 0,
  total_cost BIGINT NOT NULL DEFAULT 0,
  reference_type TEXT, -- goods_receipt | work_order | adjustment | opening | return
  reference_id UUID,
  move_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stock_moves_item ON stock_moves(item_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_stock_moves_project ON stock_moves(project_id);

-- ============================================================
-- 5. Produksi, QC, lapangan, serah terima
-- ============================================================
CREATE TABLE IF NOT EXISTS work_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wo_number TEXT UNIQUE NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id),
  title TEXT NOT NULL,
  notes TEXT,
  planned_start DATE,
  planned_end DATE,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | released | in_progress | completed | cancelled
  progress_percent INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id),
  released_by UUID REFERENCES users(id),
  released_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_wo_touch ON work_orders;
CREATE TRIGGER trg_wo_touch BEFORE UPDATE ON work_orders FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS work_order_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wo_id UUID NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | in_progress | done
  planned_hours NUMERIC(8,2) DEFAULT 0,
  actual_hours NUMERIC(8,2) DEFAULT 0,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS work_order_materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wo_id UUID NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  item_id UUID REFERENCES items(id),
  item_code TEXT,
  description TEXT NOT NULL,
  quantity_planned NUMERIC(14,3) NOT NULL,
  quantity_issued NUMERIC(14,3) NOT NULL DEFAULT 0,
  unit TEXT NOT NULL,
  unit_cost BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS production_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wo_id UUID NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  report_date DATE NOT NULL DEFAULT CURRENT_DATE,
  step_id UUID REFERENCES work_order_steps(id),
  progress_percent INTEGER NOT NULL DEFAULT 0,
  hours NUMERIC(8,2) NOT NULL DEFAULT 0,
  quantity_output NUMERIC(14,3),
  notes TEXT,
  reported_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS labor_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id),
  wo_id UUID REFERENCES work_orders(id),
  role_name TEXT NOT NULL,
  worker_name TEXT,
  work_date DATE NOT NULL DEFAULT CURRENT_DATE,
  days NUMERIC(6,2) NOT NULL DEFAULT 1,
  rate BIGINT NOT NULL DEFAULT 0,
  cost BIGINT NOT NULL DEFAULT 0,
  notes TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS inspections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inspection_number TEXT UNIQUE NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id),
  wo_id UUID REFERENCES work_orders(id),
  inspection_date DATE NOT NULL DEFAULT CURRENT_DATE,
  stage TEXT NOT NULL DEFAULT 'in_process', -- in_process | final | site
  status TEXT NOT NULL DEFAULT 'draft', -- draft | passed | failed
  checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
  result_notes TEXT,
  inspected_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ncrs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ncr_number TEXT UNIQUE NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id),
  inspection_id UUID REFERENCES inspections(id),
  description TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium', -- low | medium | high
  disposition TEXT, -- rework | repair | reject | use_as_is | return
  status TEXT NOT NULL DEFAULT 'open', -- open | in_progress | closed
  cost BIGINT NOT NULL DEFAULT 0,
  corrective_action TEXT,
  created_by UUID REFERENCES users(id),
  closed_by UUID REFERENCES users(id),
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS site_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_number TEXT UNIQUE NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id),
  report_date DATE NOT NULL DEFAULT CURRENT_DATE,
  weather TEXT,
  workers_count INTEGER DEFAULT 0,
  work_done TEXT NOT NULL,
  issues TEXT,
  progress_percent INTEGER NOT NULL DEFAULT 0,
  reported_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS punch_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'medium',
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'open', -- open | closed
  closed_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS basts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bast_number TEXT UNIQUE NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id),
  bast_date DATE NOT NULL DEFAULT CURRENT_DATE,
  handover_type TEXT NOT NULL DEFAULT 'final', -- partial | final
  work_description TEXT,
  progress_percent INTEGER NOT NULL DEFAULT 100,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | signed
  client_signer_name TEXT,
  client_signer_title TEXT,
  company_signer_name TEXT,
  signed_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 6. Billing, AR, AP
-- ============================================================
CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number TEXT UNIQUE NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id),
  quote_id UUID REFERENCES quotes(id),
  termin_id UUID REFERENCES project_termins(id),
  type TEXT NOT NULL, -- dp | termin_ii | termin_iii | retensi | lainnya
  percent NUMERIC(6,2),
  subtotal BIGINT NOT NULL DEFAULT 0,
  discount BIGINT NOT NULL DEFAULT 0,
  ppn_rate NUMERIC(5,2) NOT NULL DEFAULT 11,
  ppn BIGINT NOT NULL DEFAULT 0,
  pph_rate NUMERIC(5,2) NOT NULL DEFAULT 2,
  pph BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL DEFAULT 0, -- jumlah yang ditagihkan (subtotal-diskon+ppn-pph)
  due_date DATE NOT NULL,
  due_days INTEGER NOT NULL DEFAULT 14,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | sent | partial | paid | cancelled
  paid_amount BIGINT NOT NULL DEFAULT 0,
  notes TEXT,
  sent_at TIMESTAMPTZ,
  paid_at DATE,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_invoices_touch ON invoices;
CREATE TRIGGER trg_invoices_touch BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
CREATE INDEX IF NOT EXISTS idx_invoices_project ON invoices(project_id);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_number TEXT UNIQUE NOT NULL,
  invoice_id UUID NOT NULL REFERENCES invoices(id),
  project_id UUID NOT NULL REFERENCES projects(id),
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  amount BIGINT NOT NULL,
  method TEXT NOT NULL DEFAULT 'transfer', -- transfer | tunai | giro | lainnya
  reference TEXT,
  notes TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS collection_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  action_date DATE NOT NULL DEFAULT CURRENT_DATE,
  channel TEXT NOT NULL DEFAULT 'whatsapp', -- whatsapp | email | telepon | kunjungan
  note TEXT NOT NULL,
  follow_up_date DATE,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 7. Akuntansi (double-entry)
-- ============================================================
CREATE TABLE IF NOT EXISTS accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL, -- asset | liability | equity | revenue | expense
  normal_balance TEXT NOT NULL, -- debit | credit
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS accounting_periods (
  period TEXT PRIMARY KEY, -- YYYY-MM
  status TEXT NOT NULL DEFAULT 'open', -- open | closed
  closed_by UUID REFERENCES users(id),
  closed_at TIMESTAMPTZ,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_number TEXT UNIQUE NOT NULL,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  description TEXT NOT NULL,
  reference_type TEXT, -- invoice | payment | goods_receipt | supplier_invoice | supplier_payment | material_issue | labor | direct_cost | manual | opening
  reference_id UUID,
  project_id UUID REFERENCES projects(id),
  status TEXT NOT NULL DEFAULT 'posted', -- posted | void
  posted_by UUID REFERENCES users(id),
  posted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_journal_ref ON journal_entries(reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_journal_date ON journal_entries(entry_date);
CREATE UNIQUE INDEX IF NOT EXISTS uq_journal_ref_once ON journal_entries(reference_type, reference_id) WHERE reference_id IS NOT NULL AND status = 'posted';

CREATE TABLE IF NOT EXISTS journal_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id UUID NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id),
  description TEXT,
  debit BIGINT NOT NULL DEFAULT 0,
  credit BIGINT NOT NULL DEFAULT 0,
  project_id UUID REFERENCES projects(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (debit >= 0 AND credit >= 0),
  CHECK (NOT (debit > 0 AND credit > 0))
);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_project ON journal_lines(project_id);

CREATE TABLE IF NOT EXISTS bank_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period TEXT NOT NULL,
  account_id UUID NOT NULL REFERENCES accounts(id),
  statement_balance BIGINT NOT NULL,
  book_balance BIGINT NOT NULL,
  difference BIGINT NOT NULL,
  notes TEXT,
  reconciled_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS direct_costs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id),
  cost_date DATE NOT NULL DEFAULT CURRENT_DATE,
  category TEXT NOT NULL DEFAULT 'lainnya', -- subkon | transport | sewa_alat | consumable | lain-lain
  description TEXT NOT NULL,
  amount BIGINT NOT NULL,
  paid_from TEXT NOT NULL DEFAULT 'bank', -- bank | cash | utang
  reference TEXT,
  notes TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 8. Audit log append-only + email log
-- ============================================================
CREATE TABLE IF NOT EXISTS audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_run_id TEXT,
  actor_type TEXT NOT NULL, -- agent | human | system
  actor_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  old_values JSONB,
  new_values JSONB,
  source_citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  skill_version TEXT,
  policy_check TEXT, -- PASS | RED_LINE | SKIPPED
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_agent_run ON audit_log(agent_run_id);

CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_log bersifat append-only: % tidak diizinkan', TG_OP;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_audit_log_immutable ON audit_log;
CREATE TRIGGER trg_audit_log_immutable BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

CREATE TABLE IF NOT EXISTS email_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_preview TEXT,
  status TEXT NOT NULL DEFAULT 'sent', -- sent | failed | skipped
  error TEXT,
  reference_type TEXT,
  reference_id UUID,
  sent_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_email_log_created ON email_log(created_at);

-- ============================================================
-- 9. Bagan akun standar (koperasi/jasa konstruksi)
-- ============================================================
INSERT INTO accounts (code, name, type, normal_balance) VALUES
  ('1-1100', 'Kas', 'asset', 'debit'),
  ('1-1200', 'Bank', 'asset', 'debit'),
  ('1-1300', 'Piutang Usaha', 'asset', 'debit'),
  ('1-1400', 'Persediaan Material', 'asset', 'debit'),
  ('1-1500', 'PPN Masukan', 'asset', 'debit'),
  ('1-1600', 'PPh 23 Dibayar Dimuka', 'asset', 'debit'),
  ('1-1700', 'Peralatan & Mesin', 'asset', 'debit'),
  ('2-1100', 'Utang Usaha', 'liability', 'credit'),
  ('2-1150', 'Penerimaan Barang Belum Ditagih (GR/IR)', 'liability', 'credit'),
  ('2-1200', 'PPN Keluaran', 'liability', 'credit'),
  ('2-1300', 'PPh 23 Terutang', 'liability', 'credit'),
  ('2-1500', 'Utang Gaji', 'liability', 'credit'),
  ('3-1100', 'Modal Disetor', 'equity', 'credit'),
  ('3-1200', 'Laba Ditahan', 'equity', 'credit'),
  ('4-1100', 'Pendapatan Jasa Konstruksi', 'revenue', 'credit'),
  ('4-1200', 'Diskon Penjualan', 'revenue', 'debit'),
  ('5-1100', 'Beban Material Proyek', 'expense', 'debit'),
  ('5-1200', 'Beban Tenaga Kerja Langsung', 'expense', 'debit'),
  ('5-1300', 'Beban Subkontrak', 'expense', 'debit'),
  ('5-1400', 'Beban Transport & Mobilisasi', 'expense', 'debit'),
  ('5-1500', 'Beban Sewa Alat', 'expense', 'debit'),
  ('5-1600', 'Beban Consumable Proyek', 'expense', 'debit'),
  ('5-1700', 'Beban Lain-lain Proyek', 'expense', 'debit'),
  ('5-2100', 'Beban Operasional Kantor', 'expense', 'debit'),
  ('5-2200', 'Beban Rework / NCR', 'expense', 'debit'),
  ('6-1100', 'Pendapatan Lain-lain', 'revenue', 'credit'),
  ('6-2100', 'Beban Lain-lain', 'expense', 'debit')
ON CONFLICT (code) DO NOTHING;

-- Gudang default
INSERT INTO warehouses (code, name, location) VALUES
  ('GDG-UTAMA', 'Gudang Utama Workshop', 'Sukahati, Cibinong')
ON CONFLICT (code) DO NOTHING;
