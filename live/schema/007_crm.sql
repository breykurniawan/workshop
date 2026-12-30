-- Profil tanpa customer_id tetap terpisah sampai ada identitas yang terverifikasi.
CREATE TABLE IF NOT EXISTS crm_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID UNIQUE REFERENCES customers(id),
  contact_name TEXT,
  phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Satu baris per kebutuhan. Status aktif mengikuti leads, tanpa salinan status kedua.
CREATE TABLE IF NOT EXISTS crm_followups (
  lead_id UUID PRIMARY KEY REFERENCES leads(id),
  profile_id UUID NOT NULL REFERENCES crm_profiles(id),
  assigned_to UUID REFERENCES users(id),
  due_at TIMESTAMPTZ NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS crm_queue_due ON crm_followups(due_at, lead_id);
CREATE INDEX IF NOT EXISTS crm_queue_profile ON crm_followups(profile_id);

-- Jam kerja awal mengikuti jam workshop, Senin–Jumat 08–17 dan Sabtu 08–15 WIB.
CREATE OR REPLACE FUNCTION crm_initial_due(received timestamptz)
RETURNS timestamptz LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  t timestamp := received AT TIME ZONE 'Asia/Jakarta';
  remaining interval := interval '15 minutes';
  closes timestamp;
BEGIN
  LOOP
    IF extract(isodow FROM t) <> 7 THEN
      t := greatest(t, t::date + time '08:00');
      closes := t::date + CASE WHEN extract(isodow FROM t) = 6 THEN time '15:00' ELSE time '17:00' END;
      IF t + remaining <= closes THEN
        RETURN (t + remaining) AT TIME ZONE 'Asia/Jakarta';
      END IF;
      remaining := remaining - greatest(closes - t, interval '0');
    END IF;
    t := t::date + 1;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION crm_register_lead(l leads)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  pid uuid;
BEGIN
  SELECT profile_id INTO pid FROM crm_followups WHERE lead_id=l.id;
  IF FOUND THEN
    UPDATE crm_profiles SET customer_id=l.customer_id WHERE id=pid AND customer_id IS NULL;
    RETURN;
  END IF;
  INSERT INTO crm_profiles(customer_id,contact_name,phone,created_at)
  VALUES(l.customer_id,l.contact_person,l.phone,l.created_at)
  ON CONFLICT(customer_id) DO UPDATE SET created_at=least(crm_profiles.created_at,excluded.created_at)
  RETURNING id INTO pid;

  INSERT INTO crm_followups(lead_id,profile_id,due_at)
  VALUES(l.id,pid,crm_initial_due(l.created_at));
END $$;

CREATE OR REPLACE FUNCTION crm_on_lead()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM crm_register_lead(NEW);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_link_lead ON leads;
CREATE TRIGGER crm_link_lead AFTER INSERT OR UPDATE OF customer_id ON leads
FOR EACH ROW EXECUTE FUNCTION crm_on_lead();

-- Tidak mengubah waktu edit lead lama atau mengirim pesan.
SELECT crm_register_lead(l) FROM leads l
WHERE NOT EXISTS (SELECT 1 FROM crm_followups f WHERE f.lead_id=l.id)
ORDER BY l.created_at,l.id;

-- Jika data lama sudah ganda, hentikan migrasi agar rekonsiliasi dilakukan tanpa menghapus data.
CREATE UNIQUE INDEX IF NOT EXISTS projects_one_per_lead ON projects(lead_id) WHERE lead_id IS NOT NULL;
