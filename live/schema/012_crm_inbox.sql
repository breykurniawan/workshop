-- =====================================================================
-- 012_crm_inbox.sql — draf per petugas/kasus/kanal, templat, pengingat,
-- pembatalan, eskalasi, dan bukti kirim CRM. Idempoten.
-- =====================================================================

ALTER TABLE crm_followups ADD COLUMN IF NOT EXISTS task_state text NOT NULL DEFAULT 'open';
ALTER TABLE crm_followups DROP CONSTRAINT IF EXISTS crm_followups_task_state_check;
ALTER TABLE crm_followups ADD CONSTRAINT crm_followups_task_state_check CHECK (task_state IN ('open','waiting'));
ALTER TABLE crm_followups ADD COLUMN IF NOT EXISTS waiting_until timestamptz;
ALTER TABLE crm_followups ADD COLUMN IF NOT EXISTS promise_note text NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS promise_note text NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS promise_at timestamptz;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS email_started_at timestamptz;

-- Templat pesan yang dapat diedit owner. Placeholder {{nama}} dsb. diisi dari data kasus.
CREATE TABLE IF NOT EXISTS crm_templates (
  code text PRIMARY KEY,
  name text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('wa','email')),
  subject text NOT NULL DEFAULT '',
  body text NOT NULL,
  required_vars text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO crm_templates (code,name,channel,subject,body,required_vars) VALUES
  ('size_request','Permintaan ukuran','wa','',
   'Halo {{nama}}, untuk {{proyek}} boleh kami tahu ukuran panjang, lebar, dan tinggi area yang diinginkan? Foto lokasi juga membantu. Terima kasih.',
   '{nama,proyek}'),
  ('survey_confirm','Konfirmasi survei','wa','',
   'Halo {{nama}}, kami akan melakukan survei untuk {{proyek}} pada {{tanggal}}. Mohon konfirmasi waktu, lokasi, dan akses masuk. Terima kasih.',
   '{nama,proyek,tanggal}'),
  ('quote_intro','Pengantar penawaran','email','Penawaran {{dokumen}} — {{proyek}}',
   E'Yth. {{nama}},\n\nBersama ini kami sampaikan penawaran {{dokumen}} untuk {{proyek}}. Kami siap membantu bila ada bagian yang perlu dijelaskan.\n\nHormat kami,\n{{petugas}}',
   '{nama,proyek,dokumen,petugas}'),
  ('billing_reminder','Pengingat tagihan','email','Pengingat tagihan {{dokumen}}',
   E'Yth. {{nama}},\n\nBersama ini kami ingatkan tagihan {{dokumen}} untuk {{proyek}}. Mohon abaikan pesan ini bila pembayaran sudah dilakukan.\n\nHormat kami,\n{{petugas}}',
   '{nama,proyek,dokumen,petugas}')
ON CONFLICT (code) DO NOTHING;

-- Draf balasan: satu baris per kasus (lead), petugas, dan kanal.
CREATE TABLE IF NOT EXISTS crm_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('wa','email')),
  recipient text NOT NULL DEFAULT '',
  subject text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  template_code text REFERENCES crm_templates(code),
  baseline_at timestamptz,
  revision integer NOT NULL DEFAULT 0,
  shared boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, staff_id, channel)
);

-- Pengingat dan draf terjadwal. Status draft = siap diperiksa petugas, tidak pernah dikirim otomatis.
CREATE TABLE IF NOT EXISTS crm_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  project_id uuid REFERENCES projects(id) ON DELETE CASCADE,
  quote_id uuid REFERENCES quotes(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES invoices(id) ON DELETE CASCADE,
  channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('wa','email')),
  kind text NOT NULL CHECK (kind IN ('quote_followup','evaluation','collection')),
  stage smallint NOT NULL DEFAULT 0,
  due_at timestamptz NOT NULL,
  since_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','draft','sent','cancelled','blocked','failed','done')),
  reason text,
  subject text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  recipient text,
  assignee uuid REFERENCES users(id),
  created_by uuid REFERENCES users(id),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_reminder_active ON crm_reminders(
  case_id, kind, stage,
  COALESCE(quote_id,'00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(invoice_id,'00000000-0000-0000-0000-000000000000'::uuid)
) WHERE status IN ('scheduled','draft');
CREATE INDEX IF NOT EXISTS crm_reminder_due ON crm_reminders(status, due_at);

CREATE TABLE IF NOT EXISTS crm_escalations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind text NOT NULL,
  detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, kind)
);

-- Bukti kirim: permintaan unik per tindakan dan percobaan per pemanggilan penyedia.
CREATE TABLE IF NOT EXISTS crm_send_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text UNIQUE NOT NULL,
  case_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  channel text NOT NULL CHECK (channel IN ('wa','email')),
  recipient text NOT NULL,
  subject text NOT NULL DEFAULT '',
  body_preview text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','skipped','uncertain')),
  provider_id text,
  error text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_send_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES crm_send_requests(id) ON DELETE CASCADE,
  attempt_no integer NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('sent','failed','skipped','uncertain')),
  provider_id text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, attempt_no)
);

-- Waktu balasan terakhir pelanggan untuk satu kasus (WhatsApp atau email).
CREATE OR REPLACE FUNCTION crm_case_last_inbound(lid uuid) RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT NULLIF(GREATEST(
   COALESCE((
     SELECT max(m.created_at) FROM wa_messages m
     JOIN wa_conversations c ON c.id=m.conversation_id
     JOIN wa_contacts w ON w.id=c.contact_id
     JOIN leads l ON l.id=lid
     WHERE m.direction='in' AND (
       w.customer_id=l.customer_id
       OR crm_phone(w.phone)=crm_phone(l.phone)
       OR w.customer_id=(SELECT p.customer_id FROM projects p WHERE p.lead_id=l.id LIMIT 1)
     )
   ), '-infinity'::timestamptz),
   COALESCE((
     SELECT max(m.received_at) FROM crm_mail m JOIN leads l ON l.id=lid
     WHERE m.kind='reply' AND (
       m.project_id IN (SELECT id FROM projects WHERE lead_id=l.id)
       OR m.address IN (SELECT f.contact_email FROM crm_followups f WHERE f.lead_id=l.id)
       OR m.address IN (SELECT lower(trim(cu.email)) FROM customers cu WHERE cu.id=l.customer_id)
     )
   ), '-infinity'::timestamptz)
 ), '-infinity'::timestamptz)
$$;

-- Pembatalan pengingat saat penawaran berubah status atau versi baru dibuat.
CREATE OR REPLACE FUNCTION crm_cancel_quote_reminders() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND (
    NEW.status IN ('accepted','rejected','expired','draft','pending_approval')
    OR (OLD.status='sent' AND NEW.status<>'sent')
  ) THEN
    UPDATE crm_reminders SET status='cancelled', reason='Status penawaran berubah', updated_at=now()
      WHERE quote_id=NEW.id AND status IN ('scheduled','draft');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_quote_reminder_status ON quotes;
CREATE TRIGGER crm_quote_reminder_status AFTER UPDATE OF status ON quotes
  FOR EACH ROW EXECUTE FUNCTION crm_cancel_quote_reminders();

CREATE OR REPLACE FUNCTION crm_new_quote_cancels_old() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE crm_reminders r SET status='cancelled', reason='Versi penawaran baru', updated_at=now()
    FROM quotes q WHERE r.quote_id=q.id AND q.project_id=NEW.project_id AND q.id<>NEW.id
      AND r.status IN ('scheduled','draft');
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_quote_new_version ON quotes;
CREATE TRIGGER crm_quote_new_version AFTER INSERT ON quotes
  FOR EACH ROW EXECUTE FUNCTION crm_new_quote_cancels_old();

-- Kontrak aktif atau lead ditutup menghentikan pengingat terkait.
CREATE OR REPLACE FUNCTION crm_cancel_project_reminders() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.contract_number IS NOT NULL AND NEW.contract_number IS DISTINCT FROM OLD.contract_number THEN
    UPDATE crm_reminders SET status='cancelled', reason='Kontrak sudah aktif', updated_at=now()
      WHERE status IN ('scheduled','draft') AND (project_id=NEW.id OR case_id=NEW.lead_id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_project_reminder_contract ON projects;
CREATE TRIGGER crm_project_reminder_contract AFTER UPDATE OF contract_number ON projects
  FOR EACH ROW EXECUTE FUNCTION crm_cancel_project_reminders();

CREATE OR REPLACE FUNCTION crm_cancel_lead_reminders() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('lost','converted') AND NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE crm_reminders SET status='cancelled', reason='Lead ditutup', updated_at=now()
      WHERE case_id=NEW.id AND status IN ('scheduled','draft');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_lead_reminder_close ON leads;
CREATE TRIGGER crm_lead_reminder_close AFTER UPDATE OF status ON leads
  FOR EACH ROW EXECUTE FUNCTION crm_cancel_lead_reminders();

-- Permintaan berhenti dihubungi atau izin kanal terbatas membatalkan pengingat terkait.
CREATE OR REPLACE FUNCTION crm_cancel_profile_reminders() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.consent='stopped' AND NEW.consent IS DISTINCT FROM OLD.consent THEN
    UPDATE crm_reminders r SET status='cancelled', reason='Kontak berhenti dihubungi', updated_at=now()
      FROM crm_followups f WHERE f.lead_id=r.case_id AND f.profile_id=NEW.id
        AND r.status IN ('scheduled','draft');
  ELSIF NEW.consent IN ('wa_only','email_only') AND NEW.consent IS DISTINCT FROM OLD.consent THEN
    UPDATE crm_reminders r SET status='cancelled', reason='Izin kanal terbatas', updated_at=now()
      FROM crm_followups f WHERE f.lead_id=r.case_id AND f.profile_id=NEW.id
        AND r.channel<>(CASE WHEN NEW.consent='wa_only' THEN 'wa' ELSE 'email' END)
        AND r.status IN ('scheduled','draft');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_profile_reminder_consent ON crm_profiles;
CREATE TRIGGER crm_profile_reminder_consent AFTER UPDATE OF consent ON crm_profiles
  FOR EACH ROW EXECUTE FUNCTION crm_cancel_profile_reminders();
