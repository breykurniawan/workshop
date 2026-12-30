-- Bukti verifikasi hanya berlaku untuk alamat master yang sedang ditampilkan.
CREATE TABLE IF NOT EXISTS crm_verified_addresses (
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK(channel IN ('wa','email')),
  address text NOT NULL,
  verified_by uuid NOT NULL REFERENCES users(id),
  verified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(customer_id,channel)
);

CREATE OR REPLACE VIEW crm_master_addresses AS
SELECT c.id AS customer_id,a.channel,a.address,v.verified_at,v.verified_by
FROM customers c CROSS JOIN LATERAL (VALUES
  ('wa',crm_phone(c.phone)),('email',nullif(lower(trim(c.email)),''))
) a(channel,address)
LEFT JOIN crm_verified_addresses v ON v.customer_id=c.id AND v.channel=a.channel AND v.address=a.address
WHERE a.address IS NOT NULL;

CREATE OR REPLACE FUNCTION crm_invalidate_address() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM crm_verified_addresses WHERE customer_id=NEW.id AND
    (NOT NEW.is_active OR address IS DISTINCT FROM
      CASE WHEN channel='wa' THEN crm_phone(NEW.phone) ELSE nullif(lower(trim(NEW.email)),'') END);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_address_change ON customers;
CREATE TRIGGER crm_address_change AFTER UPDATE OF phone,email,is_active ON customers
FOR EACH ROW EXECUTE FUNCTION crm_invalidate_address();
