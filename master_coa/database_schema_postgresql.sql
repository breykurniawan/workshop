-- PostgreSQL starter schema. Review constraints and accounting policies before production use.
CREATE TABLE chart_of_accounts (
  account_code VARCHAR(6) PRIMARY KEY,
  account_name VARCHAR(150) NOT NULL,
  account_type VARCHAR(20) NOT NULL CHECK (account_type IN
    ('ASSET','CONTRA_ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')),
  normal_balance VARCHAR(6) NOT NULL CHECK (normal_balance IN ('DEBIT','CREDIT')),
  parent_code VARCHAR(6) REFERENCES chart_of_accounts(account_code),
  is_postable BOOLEAN NOT NULL DEFAULT TRUE,
  status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE',
  notes TEXT
);

CREATE TABLE departments (
  department_code VARCHAR(10) PRIMARY KEY,
  department_name VARCHAR(100) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE cost_centers (
  cost_center_code VARCHAR(20) PRIMARY KEY,
  cost_center_name VARCHAR(120) NOT NULL,
  department_code VARCHAR(10) REFERENCES departments(department_code),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE customers (
  customer_code VARCHAR(30) PRIMARY KEY,
  customer_name VARCHAR(180) NOT NULL,
  tax_id_optional VARCHAR(40),
  address TEXT,
  phone VARCHAR(40),
  email VARCHAR(180),
  payment_terms_days INTEGER,
  status VARCHAR(20) DEFAULT 'ACTIVE'
);

CREATE TABLE suppliers (
  supplier_code VARCHAR(30) PRIMARY KEY,
  supplier_name VARCHAR(180) NOT NULL,
  tax_id_optional VARCHAR(40),
  address TEXT,
  phone VARCHAR(40),
  email VARCHAR(180),
  payment_terms_days INTEGER,
  status VARCHAR(20) DEFAULT 'ACTIVE'
);

CREATE TABLE projects (
  project_code VARCHAR(30) PRIMARY KEY,
  project_name VARCHAR(200) NOT NULL,
  customer_code VARCHAR(30) REFERENCES customers(customer_code),
  contract_no VARCHAR(80),
  start_date DATE,
  planned_end_date DATE,
  actual_end_date DATE,
  project_status VARCHAR(30) NOT NULL DEFAULT 'DRAFT',
  contract_value NUMERIC(18,2) DEFAULT 0 CHECK (contract_value >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'IDR',
  project_manager VARCHAR(120),
  notes TEXT
);

CREATE TABLE journal_entries (
  journal_id BIGSERIAL PRIMARY KEY,
  journal_date DATE NOT NULL,
  document_no VARCHAR(80) NOT NULL UNIQUE,
  description TEXT NOT NULL,
  source_module VARCHAR(40) NOT NULL,
  project_code VARCHAR(30) REFERENCES projects(project_code),
  department_code VARCHAR(10) REFERENCES departments(department_code),
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','APPROVED','POSTED','REVERSED')),
  created_by VARCHAR(100) NOT NULL,
  approved_by VARCHAR(100),
  posted_at TIMESTAMP,
  reversal_of BIGINT REFERENCES journal_entries(journal_id),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE journal_lines (
  journal_line_id BIGSERIAL PRIMARY KEY,
  journal_id BIGINT NOT NULL REFERENCES journal_entries(journal_id) ON DELETE RESTRICT,
  line_no INTEGER NOT NULL,
  account_code VARCHAR(6) NOT NULL REFERENCES chart_of_accounts(account_code),
  debit NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  description TEXT,
  project_code VARCHAR(30) REFERENCES projects(project_code),
  department_code VARCHAR(10) REFERENCES departments(department_code),
  cost_center_code VARCHAR(20) REFERENCES cost_centers(cost_center_code),
  party_type VARCHAR(20),
  party_code VARCHAR(30),
  tax_code VARCHAR(30),
  UNIQUE (journal_id, line_no),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
-- Enforce balanced journal at posting time in application/service or a deferred constraint trigger:
-- SUM(debit) must equal SUM(credit) for every journal_id being posted.

CREATE TABLE daily_expenses (
  expense_id BIGSERIAL PRIMARY KEY,
  expense_date DATE NOT NULL,
  document_no VARCHAR(80) NOT NULL UNIQUE,
  description TEXT NOT NULL,
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  payment_account_code VARCHAR(6) NOT NULL REFERENCES chart_of_accounts(account_code),
  expense_account_code VARCHAR(6) NOT NULL REFERENCES chart_of_accounts(account_code),
  category_code VARCHAR(10) NOT NULL,
  department_code VARCHAR(10) REFERENCES departments(department_code),
  project_code VARCHAR(30) REFERENCES projects(project_code),
  vendor_code VARCHAR(30) REFERENCES suppliers(supplier_code),
  receipt_reference TEXT,
  entered_by VARCHAR(100) NOT NULL,
  approval_status VARCHAR(20) DEFAULT 'PENDING'
);

CREATE TABLE inventory_items (
  item_code VARCHAR(40) PRIMARY KEY,
  item_name VARCHAR(180) NOT NULL,
  item_category VARCHAR(80),
  unit VARCHAR(20) NOT NULL,
  warehouse_code VARCHAR(30),
  default_account_code VARCHAR(6) REFERENCES chart_of_accounts(account_code),
  minimum_stock NUMERIC(18,4) DEFAULT 0,
  active_status BOOLEAN DEFAULT TRUE
);

CREATE TABLE inventory_transactions (
  inventory_txn_id BIGSERIAL PRIMARY KEY,
  txn_date DATE NOT NULL,
  document_no VARCHAR(80) NOT NULL,
  item_code VARCHAR(40) NOT NULL REFERENCES inventory_items(item_code),
  warehouse_code VARCHAR(30),
  txn_type VARCHAR(20) NOT NULL,
  quantity_in NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (quantity_in >= 0),
  quantity_out NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (quantity_out >= 0),
  unit_cost NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  project_code VARCHAR(30) REFERENCES projects(project_code),
  production_order_code VARCHAR(40),
  notes TEXT,
  CHECK ((quantity_in > 0 AND quantity_out = 0) OR (quantity_out > 0 AND quantity_in = 0))
);

CREATE TABLE production_orders (
  production_order_code VARCHAR(40) PRIMARY KEY,
  project_code VARCHAR(30) REFERENCES projects(project_code),
  product_description TEXT NOT NULL,
  planned_qty NUMERIC(18,4) DEFAULT 0,
  actual_qty NUMERIC(18,4) DEFAULT 0,
  start_date DATE,
  planned_finish_date DATE,
  actual_finish_date DATE,
  status VARCHAR(30) DEFAULT 'PLANNED',
  supervisor VARCHAR(120)
);

CREATE TABLE production_costs (
  cost_id BIGSERIAL PRIMARY KEY,
  production_order_code VARCHAR(40) REFERENCES production_orders(production_order_code),
  project_code VARCHAR(30) REFERENCES projects(project_code),
  cost_date DATE NOT NULL,
  cost_type VARCHAR(30) NOT NULL,
  account_code VARCHAR(6) NOT NULL REFERENCES chart_of_accounts(account_code),
  item_code VARCHAR(40) REFERENCES inventory_items(item_code),
  employee_code VARCHAR(40),
  activity_code VARCHAR(10),
  quantity NUMERIC(18,4),
  unit_cost NUMERIC(18,2),
  total_cost NUMERIC(18,2) NOT NULL CHECK (total_cost >= 0),
  notes TEXT
);

CREATE TABLE assets (
  asset_code VARCHAR(40) PRIMARY KEY,
  asset_name VARCHAR(180) NOT NULL,
  asset_category_code VARCHAR(20),
  acquisition_date DATE NOT NULL,
  acquisition_cost NUMERIC(18,2) NOT NULL CHECK (acquisition_cost >= 0),
  residual_value NUMERIC(18,2) DEFAULT 0 CHECK (residual_value >= 0),
  useful_life_months INTEGER,
  depreciation_method VARCHAR(30),
  asset_account_code VARCHAR(6) NOT NULL REFERENCES chart_of_accounts(account_code),
  accumulated_depreciation_account_code VARCHAR(6) REFERENCES chart_of_accounts(account_code),
  depreciation_expense_account_code VARCHAR(6) REFERENCES chart_of_accounts(account_code),
  location VARCHAR(150),
  custodian VARCHAR(120),
  status VARCHAR(20) DEFAULT 'ACTIVE'
);

CREATE TABLE asset_depreciations (
  depreciation_id BIGSERIAL PRIMARY KEY,
  asset_code VARCHAR(40) NOT NULL REFERENCES assets(asset_code),
  period_month DATE NOT NULL,
  depreciation_amount NUMERIC(18,2) NOT NULL CHECK (depreciation_amount >= 0),
  journal_id BIGINT REFERENCES journal_entries(journal_id),
  UNIQUE (asset_code, period_month)
);

CREATE TABLE transaction_categories (
  category_code VARCHAR(10) PRIMARY KEY,
  category_name VARCHAR(100) NOT NULL,
  description TEXT,
  default_account_code VARCHAR(6) REFERENCES chart_of_accounts(account_code)
);
