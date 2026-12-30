-- Rekening perusahaan: migrasi rekening tunggal dari settings, idempoten.
CREATE TABLE IF NOT EXISTS company_bank_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  account_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT company_bank_nonempty CHECK (length(trim(bank_name)) > 0 AND length(trim(account_number)) > 0 AND length(trim(account_name)) > 0),
  CONSTRAINT company_bank_default_active CHECK (NOT is_default OR is_active)
);
CREATE UNIQUE INDEX IF NOT EXISTS company_bank_one_default ON company_bank_accounts(is_default) WHERE is_default = true;
CREATE UNIQUE INDEX IF NOT EXISTS company_bank_unique_active ON company_bank_accounts(lower(bank_name), account_number) WHERE is_active = true;
DROP TRIGGER IF EXISTS trg_company_bank_touch ON company_bank_accounts;
CREATE TRIGGER trg_company_bank_touch BEFORE UPDATE ON company_bank_accounts FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

INSERT INTO company_bank_accounts (bank_name, account_number, account_name, is_default)
SELECT trim(value->>'bankName'), regexp_replace(value->>'bankAccount', '[^0-9]', '', 'g'), trim(value->>'bankAccountName'), true
FROM settings
WHERE key = 'company' AND length(trim(coalesce(value->>'bankName', ''))) > 0
  AND length(regexp_replace(coalesce(value->>'bankAccount', ''), '[^0-9]', '', 'g')) > 0
  AND length(trim(coalesce(value->>'bankAccountName', ''))) > 0
  AND NOT EXISTS (SELECT 1 FROM company_bank_accounts);

-- Detail rekening pada invoice dibekukan saat penerbitan, agar dokumen lama tidak
-- berubah bila rekening utama perusahaan berganti atau dinonaktifkan.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS payment_bank_name TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS payment_account_number TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS payment_account_name TEXT;
UPDATE invoices i SET
  payment_bank_name = trim(s.value->>'bankName'),
  payment_account_number = regexp_replace(s.value->>'bankAccount', '[^0-9]', '', 'g'),
  payment_account_name = trim(s.value->>'bankAccountName')
FROM settings s
WHERE s.key = 'company' AND i.status <> 'draft' AND i.payment_account_number IS NULL
  AND length(trim(coalesce(s.value->>'bankName', ''))) > 0
  AND length(regexp_replace(coalesce(s.value->>'bankAccount', ''), '[^0-9]', '', 'g')) > 0
  AND length(trim(coalesce(s.value->>'bankAccountName', ''))) > 0;

-- Jangan biarkan pengaturan lama memunculkan kembali rekening yang sudah dinonaktifkan.
UPDATE settings SET value = value - 'bankName' - 'bankAccount' - 'bankAccountName'
WHERE key = 'company' AND (value ? 'bankName' OR value ? 'bankAccount' OR value ? 'bankAccountName');
