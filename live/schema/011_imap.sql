ALTER TABLE email_log ADD COLUMN IF NOT EXISTS message_id text;
CREATE INDEX IF NOT EXISTS email_log_message ON email_log(message_id);
CREATE TABLE IF NOT EXISTS crm_mail_sync (
  mailbox text NOT NULL, folder text NOT NULL,
  validity bigint NOT NULL DEFAULT 0, last_uid bigint NOT NULL DEFAULT 0,
  last_success timestamptz, failed_at timestamptz, more boolean NOT NULL DEFAULT false,
  PRIMARY KEY(mailbox,folder)
);
CREATE TABLE IF NOT EXISTS crm_mail (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mailbox text NOT NULL, folder text NOT NULL, validity bigint NOT NULL, uid bigint NOT NULL,
  message_id text, parent_id text, refs text[] NOT NULL,
  address text NOT NULL, subject text NOT NULL, body text NOT NULL, partial boolean NOT NULL,
  kind text NOT NULL CHECK(kind IN ('reply','auto','bounce','sent')),
  project_id uuid REFERENCES projects(id),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(mailbox,folder,validity,uid)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_mail_message ON crm_mail(mailbox,message_id)
  WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_mail_project ON crm_mail(project_id,received_at);
CREATE INDEX IF NOT EXISTS crm_mail_parent ON crm_mail(mailbox,address,parent_id);
CREATE INDEX IF NOT EXISTS crm_mail_address ON crm_mail(mailbox,address);
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS email_started_at timestamptz;
