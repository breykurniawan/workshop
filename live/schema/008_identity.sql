ALTER TABLE crm_profiles ADD COLUMN IF NOT EXISTS consent text NOT NULL DEFAULT 'unknown'
  CHECK (consent IN ('unknown','allowed','stopped','wa_only','email_only'));
ALTER TABLE crm_followups ADD COLUMN IF NOT EXISTS original_profile uuid REFERENCES crm_profiles(id);
ALTER TABLE crm_followups ADD COLUMN IF NOT EXISTS reviewed boolean NOT NULL DEFAULT false;
ALTER TABLE crm_followups ADD COLUMN IF NOT EXISTS contact_email text;

CREATE OR REPLACE FUNCTION crm_phone(raw text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN raw ~ '^[+0-9 ().-]+$' AND digits ~ '^[0-9]{8,15}$'
    THEN CASE WHEN digits LIKE '8%' THEN '62'||digits
              ELSE regexp_replace(digits,'^(620|0)','62') END END
  FROM (SELECT regexp_replace(raw,'[^0-9]','','g') AS digits) s
$$;

-- Referensi master selalu terkini, termasuk pelanggan lama tanpa lead.
CREATE OR REPLACE VIEW crm_contacts AS
 SELECT id AS customer_id,crm_phone(phone) AS phone,nullif(lower(trim(email)),'') AS email,false AS verified
 FROM customers
 UNION ALL
 SELECT l.customer_id,crm_phone(l.phone),f.contact_email,f.reviewed
 FROM leads l JOIN crm_followups f ON f.lead_id=l.id WHERE l.customer_id IS NOT NULL;

CREATE OR REPLACE FUNCTION crm_candidates(lid uuid) RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
 SELECT DISTINCT c.customer_id FROM leads l JOIN crm_followups f ON f.lead_id=l.id
 JOIN crm_contacts c ON c.phone=crm_phone(l.phone) OR c.email=f.contact_email
 WHERE l.id=lid
$$;
CREATE OR REPLACE FUNCTION crm_stopped(lid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM crm_followups f JOIN crm_profiles p ON p.id=f.profile_id
               WHERE f.lead_id=lid AND p.consent='stopped')
 OR EXISTS (
   -- Nomor bersama ditahan sampai owner mengonfirmasi profil berbeda.
   SELECT FROM crm_followups f JOIN leads l ON l.id=f.lead_id
   JOIN crm_followups other ON other.profile_id<>f.profile_id
   JOIN crm_profiles p ON p.id=other.profile_id AND p.consent='stopped'
   JOIN leads src ON src.id=other.lead_id
   LEFT JOIN customers c ON c.id=p.customer_id
   WHERE l.id=lid AND l.customer_id IS NULL AND NOT f.reviewed
     AND (crm_phone(l.phone) IN (crm_phone(src.phone),crm_phone(c.phone))
       OR f.contact_email IN (other.contact_email,lower(trim(c.email))))
 )
$$;

-- Izin terbatas hanya dicatat berdasarkan permintaan eksplisit.
CREATE OR REPLACE FUNCTION crm_blocked(lid uuid, channel text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT crm_stopped(lid) OR EXISTS(
   SELECT FROM crm_followups f JOIN crm_profiles p ON p.id=f.profile_id
   WHERE f.lead_id=lid AND p.consent IN ('wa_only','email_only')
     AND p.consent<>channel||'_only'
 )
$$;
