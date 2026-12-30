-- ============================================================
-- 002_whatsapp.sql — Integrasi WhatsApp (WAHA) + AI lokal (Ollama)
-- Idempoten: aman dijalankan berulang kali (IF NOT EXISTS / ON CONFLICT).
-- ============================================================

-- Kontak WhatsApp: pemetaan nomor ke pengguna internal / pelanggan / supplier.
CREATE TABLE IF NOT EXISTS wa_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT UNIQUE NOT NULL, -- format internasional tanpa + (mis. 6285944000054)
  name TEXT,
  contact_type TEXT NOT NULL DEFAULT 'unknown', -- internal | customer | supplier | unknown
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  supplier_id UUID REFERENCES suppliers(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_wa_contacts_touch ON wa_contacts;
CREATE TRIGGER trg_wa_contacts_touch BEFORE UPDATE ON wa_contacts FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Percakapan WhatsApp (satu percakapan per nomor; dipakai ulang setelah selesai).
CREATE TABLE IF NOT EXISTS wa_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id UUID NOT NULL REFERENCES wa_contacts(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | pending_human | resolved
  ai_enabled BOOLEAN NOT NULL DEFAULT true,
  assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_direction TEXT, -- in | out
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_wa_conversations_touch ON wa_conversations;
CREATE TRIGGER trg_wa_conversations_touch BEFORE UPDATE ON wa_conversations FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX IF NOT EXISTS idx_wa_conversations_phone ON wa_conversations(phone);
CREATE INDEX IF NOT EXISTS idx_wa_conversations_status ON wa_conversations(status);

-- Pesan masuk & keluar.
CREATE TABLE IF NOT EXISTS wa_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES wa_conversations(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  wa_message_id TEXT,
  from_phone TEXT,
  to_phone TEXT,
  body TEXT NOT NULL DEFAULT '',
  msg_type TEXT NOT NULL DEFAULT 'chat', -- chat | media | system | ...
  status TEXT NOT NULL DEFAULT 'received', -- in: received|answered_ai|drafted|needs_human|ignored ; out: sent|failed|skipped
  intent TEXT,
  confidence NUMERIC(5, 4),
  ai_reply TEXT, -- saran balasan AI untuk manusia / balasan yang dikirim
  ai_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  error TEXT,
  sent_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_messages_wa_id ON wa_messages(wa_message_id) WHERE wa_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_messages_conversation ON wa_messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_wa_messages_status ON wa_messages(status);

-- Draft data dari WhatsApp yang WAJIB disetujui manusia sebelum mengubah data/jurnal.
CREATE TABLE IF NOT EXISTS wa_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_number TEXT UNIQUE NOT NULL,
  conversation_id UUID REFERENCES wa_conversations(id) ON DELETE SET NULL,
  message_id UUID REFERENCES wa_messages(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES wa_contacts(id) ON DELETE SET NULL,
  phone TEXT,
  draft_type TEXT NOT NULL, -- stock_adjustment | direct_cost | site_report | survey | lead
  status TEXT NOT NULL DEFAULT 'pending', -- pending | applied | rejected | failed
  summary TEXT NOT NULL,
  payload JSONB NOT NULL,
  ai_notes TEXT,
  review_note TEXT,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  applied_entity_type TEXT,
  applied_entity_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wa_drafts_status ON wa_drafts(status);
CREATE INDEX IF NOT EXISTS idx_wa_drafts_conversation ON wa_drafts(conversation_id);

-- Laporan terjadwal via WhatsApp (digest, aging piutang/utang, stok menipis).
CREATE TABLE IF NOT EXISTS wa_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  report_type TEXT NOT NULL, -- digest | ar_aging | ap_aging | low_stock
  time_of_day TEXT NOT NULL DEFAULT '17:00', -- HH:MM waktu Asia/Jakarta
  days TEXT NOT NULL DEFAULT 'daily', -- daily | weekdays
  recipients JSONB NOT NULL DEFAULT '[]'::jsonb, -- array nomor WhatsApp (628...)
  enabled BOOLEAN NOT NULL DEFAULT false,
  last_run_date TEXT, -- YYYY-MM-DD (Asia/Jakarta)
  last_run_at TIMESTAMPTZ,
  last_status TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS trg_wa_schedules_touch ON wa_schedules;
CREATE TRIGGER trg_wa_schedules_touch BEFORE UPDATE ON wa_schedules FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS wa_schedule_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID REFERENCES wa_schedules(id) ON DELETE CASCADE,
  schedule_code TEXT,
  run_date TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'scheduler', -- scheduler | manual
  status TEXT NOT NULL, -- sent | partial | failed | skipped
  recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
  message TEXT NOT NULL DEFAULT '',
  error TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_wa_schedule_runs_created ON wa_schedule_runs(created_at DESC);

-- Laporan terjadwal bawaan (nonaktif sampai owner mengisi penerima & mengaktifkan).
INSERT INTO wa_schedules (code, name, report_type, time_of_day, days, enabled) VALUES
  ('daily_digest', 'Digest Manajemen Harian', 'digest', '17:00', 'weekdays', false),
  ('ar_aging', 'Ringkasan Piutang (AR) & Jatuh Tempo', 'ar_aging', '08:00', 'weekdays', false),
  ('ap_aging', 'Ringkasan Utang (AP) & Jatuh Tempo', 'ap_aging', '08:05', 'weekdays', false),
  ('low_stock', 'Peringatan Stok Menipis', 'low_stock', '07:30', 'daily', false)
ON CONFLICT (code) DO NOTHING;
