-- Satu pesan WA hanya dapat ditautkan ke satu proyek oleh owner.
CREATE TABLE IF NOT EXISTS crm_project_messages (
  message_id uuid PRIMARY KEY REFERENCES wa_messages(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id),
  linked_by uuid NOT NULL REFERENCES users(id),
  linked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_message_project ON crm_project_messages(project_id);
CREATE INDEX IF NOT EXISTS email_reference ON email_log(reference_type,reference_id);

CREATE OR REPLACE VIEW crm_project_wa AS
SELECT p.id AS project_id,m.id AS message_id,m.created_at,m.direction,m.status,m.body
FROM projects p JOIN crm_master_addresses a ON a.customer_id=p.customer_id
JOIN wa_contacts w ON w.customer_id=p.customer_id AND crm_phone(w.phone)=a.address
JOIN wa_conversations c ON c.contact_id=w.id AND crm_phone(c.phone)=a.address
JOIN wa_messages m ON m.conversation_id=c.id
WHERE a.channel='wa' AND a.verified_at IS NOT NULL AND w.is_active AND w.contact_type='customer'
  AND w.user_id IS NULL AND w.supplier_id IS NULL AND m.msg_type='chat'
  AND crm_phone(CASE WHEN m.direction='in' THEN m.from_phone ELSE m.to_phone END)=a.address;
