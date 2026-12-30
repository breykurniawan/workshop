/**
 * Draf balasan per petugas, kasus (lead) dan kanal, templat pesan, serta
 * pengiriman yang selalu diperiksa ulang di server sebelum keluar.
 */
import { query, withTx } from '../lib/db';
import { humanAudit, recordAudit } from '../lib/audit';
import { sendMail } from '../lib/mailer';
import { log } from '../lib/logger';
import { sendToPhone } from './wa-store';
import { lastInboundAt, recordInboundReply, type Queryable } from './crm-reminders';

export type DraftChannel = 'wa' | 'email';

export interface TemplateRow {
  code: string;
  name: string;
  channel: DraftChannel;
  subject: string;
  body: string;
  required_vars: string[];
  active: boolean;
}

export interface DraftRow {
  id: string;
  case_id: string;
  staff_id: string;
  channel: DraftChannel;
  recipient: string;
  subject: string;
  body: string;
  template_code: string | null;
  baseline_at: string | Date;
  revision: number;
  shared: boolean;
  updated_at: string | Date;
}

const CHANNEL_RE = /^(wa|email)$/;

export function parseTemplateVars(raw: unknown): string[] {
  const list = String(raw ?? '')
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s));
  return [...new Set(list)];
}

/** Isi templat dan tolak kolom wajib yang kosong. */
export function renderTemplate(
  tpl: Pick<TemplateRow, 'subject' | 'body' | 'required_vars'>,
  values: Record<string, unknown>
): { subject: string; body: string } {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    clean[key] = String(value ?? '').trim();
  }
  const missing = (tpl.required_vars ?? []).filter((name) => !clean[name]);
  if (missing.length) throw new Error(`Kolom wajib templat belum diisi: ${missing.join(', ')}.`);
  const fill = (text: string) =>
    String(text ?? '').replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g, (_, name: string) => clean[name] ?? '');
  return { subject: fill(tpl.subject), body: fill(tpl.body) };
}

async function q(db: Queryable | undefined, sql: string, args: unknown[] = []) {
  return db ? db.query(sql, args) : query(sql, args);
}

export async function listTemplates(db?: Queryable): Promise<TemplateRow[]> {
  const r = await q(db, 'SELECT * FROM crm_templates ORDER BY channel, code');
  return r.rows as TemplateRow[];
}

export async function updateTemplate(
  code: string,
  input: { name: string; subject: string; body: string; required_vars: string; active: boolean },
  userId: string,
  db?: Queryable
): Promise<void> {
  const name = input.name.trim();
  const body = input.body.trim();
  const subject = input.subject.trim();
  if (!name || !body) throw new Error('Nama dan isi templat wajib diisi.');
  if (body.length > 6000 || subject.length > 300) throw new Error('Isi templat terlalu panjang.');
  const vars = parseTemplateVars(input.required_vars);
  for (const v of vars) {
    if (!new RegExp(`\\{\\{\\s*${v}\\s*\\}\\}`).test(body) && !new RegExp(`\\{\\{\\s*${v}\\s*\\}\\}`).test(subject)) {
      throw new Error(`Placeholder {{${v}}} tidak ditemukan pada isi atau subjek templat.`);
    }
  }
  const res = await q(
    db,
    `UPDATE crm_templates SET name=$2, subject=$3, body=$4, required_vars=$5::text[], active=$6,
            updated_by=$7, updated_at=now() WHERE code=$1 RETURNING code`,
    [code, name, subject, body, vars, input.active, userId]
  );
  if (!res.rowCount) throw new Error('Templat tidak ditemukan.');
}

function caseScopeSql(alias = 'l') {
  return `SELECT ${alias}.id,${alias}.lead_number,${alias}.contact_person,${alias}.phone,${alias}.status,
    f.profile_id,f.assigned_to,f.contact_email,p.consent,
    COALESCE(${alias}.customer_id,(SELECT pr.customer_id FROM projects pr WHERE pr.lead_id=${alias}.id LIMIT 1)) AS customer_id,
    c.company_name,c.contact_person AS customer_contact,c.phone AS customer_phone,c.email AS customer_email,
    (SELECT pr.id FROM projects pr WHERE pr.lead_id=${alias}.id LIMIT 1) AS project_id
    FROM leads ${alias} JOIN crm_followups f ON f.lead_id=${alias}.id
    JOIN crm_profiles p ON p.id=f.profile_id LEFT JOIN customers c ON c.id=COALESCE(${alias}.customer_id,(SELECT pr.customer_id FROM projects pr WHERE pr.lead_id=${alias}.id LIMIT 1))`;
}

export interface CaseScope {
  id: string;
  lead_number: string;
  contact_person: string | null;
  phone: string | null;
  status: string;
  profile_id: string;
  assigned_to: string | null;
  contact_email: string | null;
  consent: string;
  customer_id: string | null;
  company_name: string | null;
  customer_contact: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  project_id: string | null;
}

export async function loadCaseScope(caseId: string, db?: Queryable): Promise<CaseScope> {
  const r = await q(db, caseScopeSql() + ' WHERE l.id=$1', [caseId]);
  if (!r.rows[0]) throw new Error('Kasus CRM tidak ditemukan.');
  return r.rows[0] as CaseScope;
}

export function assertCaseStaff(scope: Pick<CaseScope, 'assigned_to'>, userId: string, owner: boolean): void {
  if (!owner && scope.assigned_to !== userId) throw new Error('Hanya petugas terkait atau owner.');
}

function isOwnerRoles(roles: string[]): boolean {
  return roles.includes('owner');
}

/** Daftar alamat master terverifikasi untuk kanal tertentu. */
export async function verifiedRecipients(
  scope: Pick<CaseScope, 'customer_id'>,
  channel: DraftChannel,
  db?: Queryable
): Promise<string[]> {
  if (!scope.customer_id) return [];
  const r = await q(
    db,
    `SELECT address FROM crm_master_addresses
      WHERE customer_id=$1 AND channel=$2 AND verified_at IS NOT NULL ORDER BY address`,
    [scope.customer_id, channel]
  );
  return r.rows.map((x) => String(x.address));
}

/**
 * Buat/ambil draf milik petugas untuk kasus+kanal. `baseline_at` mencatat saat
 * draf mulai dibuat sehingga pesan masuk yang lebih baru dapat diperingatkan.
 */
export async function findDraft(
  caseId: string,
  staffId: string,
  channel: string,
  db?: Queryable
): Promise<DraftRow | null> {
  if (!CHANNEL_RE.test(channel)) throw new Error('Kanal draf tidak valid.');
  const r = await q(
    db,
    'SELECT * FROM crm_drafts WHERE case_id=$1 AND staff_id=$2 AND channel=$3',
    [caseId, staffId, channel]
  );
  return (r.rows[0] as DraftRow | undefined) ?? null;
}

export async function ensureDraft(
  caseId: string,
  staffId: string,
  channel: string,
  db?: Queryable
): Promise<DraftRow> {
  if (!CHANNEL_RE.test(channel)) throw new Error('Kanal draf tidak valid.');
  await q(
    db,
    `INSERT INTO crm_drafts(case_id,staff_id,channel,baseline_at)
     VALUES ($1,$2,$3,now()) ON CONFLICT (case_id,staff_id,channel) DO NOTHING`,
    [caseId, staffId, channel]
  );
  const draft = await findDraft(caseId, staffId, channel, db);
  if (!draft) throw new Error('Draf tidak ditemukan.');
  return draft;
}

export async function listSharedDrafts(
  caseId: string,
  channel: string,
  staffId: string,
  db?: Queryable
): Promise<Array<DraftRow & { staff_name: string | null }>> {
  const r = await q(
    db,
    `SELECT d.*,u.full_name AS staff_name FROM crm_drafts d LEFT JOIN users u ON u.id=d.staff_id
      WHERE d.case_id=$1 AND d.channel=$2 AND d.staff_id<>$3 AND d.shared
      ORDER BY d.updated_at DESC LIMIT 10`,
    [caseId, channel, staffId]
  );
  return r.rows as Array<DraftRow & { staff_name: string | null }>;
}

export async function saveDraft(input: {
  caseId: string;
  staffId: string;
  channel: string;
  recipient: string;
  subject: string;
  body: string;
  templateCode?: string | null;
}): Promise<DraftRow> {
  if (!CHANNEL_RE.test(input.channel)) throw new Error('Kanal draf tidak valid.');
  const recipient = input.recipient.trim().slice(0, 320);
  const subject = input.channel === 'email' ? input.subject.trim().slice(0, 300) : '';
  const body = input.body.trim().slice(0, 8000);
  if (!body) throw new Error('Isi draf wajib diisi.');
  const tpl = input.templateCode?.trim() || null;
  if (tpl) {
    const found = await query('SELECT code FROM crm_templates WHERE code=$1', [tpl]);
    if (!found.rowCount) throw new Error('Templat tidak ditemukan.');
  }
  await ensureDraft(input.caseId, input.staffId, input.channel);
  const r = await query(
    `UPDATE crm_drafts SET recipient=$4, subject=$5, body=$6, template_code=$7,
            revision=revision+1, updated_at=now()
      WHERE case_id=$1 AND staff_id=$2 AND channel=$3
      RETURNING *`,
    [input.caseId, input.staffId, input.channel, recipient, subject, body, tpl]
  );
  return r.rows[0] as DraftRow;
}

export async function applyTemplateToDraft(input: {
  caseId: string;
  staffId: string;
  channel: string;
  templateCode: string;
  values: Record<string, unknown>;
}): Promise<DraftRow> {
  if (!CHANNEL_RE.test(input.channel)) throw new Error('Kanal draf tidak valid.');
  const tpl = (await query('SELECT * FROM crm_templates WHERE code=$1 AND active', [input.templateCode])).rows[0] as
    | TemplateRow
    | undefined;
  if (!tpl) throw new Error('Templat tidak ditemukan atau nonaktif.');
  if (tpl.channel !== input.channel) throw new Error('Kanal templat tidak sesuai dengan kanal draf.');
  const rendered = renderTemplate(tpl, input.values);
  await ensureDraft(input.caseId, input.staffId, input.channel);
  const r = await query(
    `UPDATE crm_drafts SET subject=CASE WHEN channel='email' THEN $4 ELSE '' END,
            body=$5, template_code=$6, revision=revision+1, updated_at=now()
      WHERE case_id=$1 AND staff_id=$2 AND channel=$3 RETURNING *`,
    [input.caseId, input.staffId, input.channel, rendered.subject, rendered.body, tpl.code]
  );
  return r.rows[0] as DraftRow;
}

/** Salin draf tim yang dibagikan ke draf milik petugas secara eksplisit (kanal sama). */
export async function adoptSharedDraft(sharedDraftId: string, staffId: string): Promise<DraftRow> {
  return withTx(async (db) => {
    const src = (await db.query('SELECT * FROM crm_drafts WHERE id=$1 AND shared FOR SHARE', [sharedDraftId])).rows[0] as
      | DraftRow
      | undefined;
    if (!src) throw new Error('Draf bersama tidak ditemukan atau belum dibagikan.');
    if (src.staff_id === staffId) throw new Error('Draf ini sudah milik Anda.');
    const existing = await db.query('SELECT id FROM crm_drafts WHERE case_id=$1 AND staff_id=$2 AND channel=$3', [
      src.case_id,
      staffId,
      src.channel,
    ]);
    if (existing.rowCount) throw new Error('Anda sudah memiliki draf untuk kanal ini. Sunting draf Anda sendiri.');
    const ins = await db.query(
      `INSERT INTO crm_drafts(case_id,staff_id,channel,recipient,subject,body,template_code,baseline_at,shared)
       VALUES ($1,$2,$3,$4,$5,$6,$7,now(),false) RETURNING *`,
      [src.case_id, staffId, src.channel, src.recipient, src.subject, src.body, src.template_code]
    );
    return ins.rows[0] as DraftRow;
  });
}

export async function setDraftShared(
  caseId: string,
  staffId: string,
  shared: boolean,
  channel?: DraftChannel
): Promise<number> {
  const r = channel
    ? await query(
        'UPDATE crm_drafts SET shared=$3, updated_at=now() WHERE case_id=$1 AND staff_id=$2 AND channel=$4',
        [caseId, staffId, shared, channel]
      )
    : await query('UPDATE crm_drafts SET shared=$3, updated_at=now() WHERE case_id=$1 AND staff_id=$2', [
        caseId,
        staffId,
        shared,
      ]);
  return r.rowCount ?? 0;
}

export function isStopRequest(text: string): boolean {
  const t = String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return /^(stop|unsubscribe|remove me|berhenti(?:\s+(?:dihubungi|menghubungi|mengirim|kirim))?|jangan\s+(?:hubungi|menghubungi|kirim|kontak)(?:\s+saya)?|tidak\s+ingin\s+dihubungi)\b/.test(
    t
  );
}

async function findCasesForAddress(channel: DraftChannel, address: string, db: Queryable): Promise<string[]> {
  const sql =
    channel === 'wa'
      ? `SELECT DISTINCT l.id FROM leads l
          LEFT JOIN projects p ON p.lead_id=l.id
          LEFT JOIN customers c ON c.id=COALESCE(l.customer_id,p.customer_id)
          LEFT JOIN crm_followups f ON f.lead_id=l.id
          WHERE crm_phone(l.phone)=crm_phone($1) OR crm_phone(c.phone)=crm_phone($1)
             OR EXISTS (SELECT 1 FROM wa_contacts w WHERE crm_phone(w.phone)=crm_phone($1) AND w.customer_id=c.id)`
      : `SELECT DISTINCT l.id FROM leads l
          LEFT JOIN projects p ON p.lead_id=l.id
          LEFT JOIN customers c ON c.id=COALESCE(l.customer_id,p.customer_id)
          LEFT JOIN crm_followups f ON f.lead_id=l.id
          WHERE lower(trim(c.email))=lower(trim($1)) OR lower(trim(f.contact_email))=lower(trim($1))`;
  const r = await db.query(sql, [address]);
  return r.rows.map((row) => String(row.id));
}

/**
 * Terapkan balasan pelanggan dari WA atau IMAP: permintaan berhenti diblokir
 * semua kanal; balasan biasa mengaktifkan tugas menunggu dan membatalkan pengingat.
 */
export async function applyInboundReply(input: {
  channel: DraftChannel;
  address?: string;
  text: string;
  at?: Date;
  projectId?: string;
  caseId?: string;
  db?: Queryable;
}): Promise<{ stop: boolean; cases: string[] }> {
  const db: Queryable = input.db ?? { query: (sql: string, args?: unknown[]) => query(sql, args) };
  if (!isStopRequest(input.text)) {
    const cases = await recordInboundReply({
      channel: input.channel,
      address: input.address,
      at: input.at,
      projectId: input.projectId,
      caseId: input.caseId,
      db,
    });
    return { stop: false, cases };
  }
  const cases = new Set<string>();
  if (input.caseId) cases.add(input.caseId);
  if (input.projectId) {
    const r = await db.query('SELECT lead_id FROM projects WHERE id=$1 AND lead_id IS NOT NULL', [input.projectId]);
    for (const row of r.rows) cases.add(String(row.lead_id));
  }
  if (input.address) {
    for (const id of await findCasesForAddress(input.channel, input.address, db)) cases.add(id);
  }
  const ids = [...cases];
  if (!ids.length) return { stop: true, cases: [] };
  await db.query(
    `UPDATE crm_profiles SET consent='stopped'
      WHERE id IN (SELECT profile_id FROM crm_followups WHERE lead_id = ANY($1::uuid[]))`,
    [ids]
  );
  await db.query(
    `UPDATE crm_followups SET task_state='open', waiting_until=NULL, revision=revision+1
      WHERE lead_id = ANY($1::uuid[])`,
    [ids]
  );
  await db.query(
    `UPDATE crm_reminders SET status='cancelled', reason='Kontak berhenti dihubungi', updated_at=now()
      WHERE case_id = ANY($1::uuid[]) AND status IN ('scheduled','draft')`,
    [ids]
  );
  for (const id of ids) {
    await db.query(
      `INSERT INTO audit_log(actor_type,action,entity_type,entity_id,new_values,policy_check)
       VALUES ('system','crm_stop_request','lead',$1,$2::jsonb,'PASS')`,
      [id, JSON.stringify({ channel: input.channel, scope: 'all_sales_channels', excerpt: input.text.slice(0, 200) })]
    );
  }
  return { stop: true, cases: ids };
}

export interface DraftSendResult {
  ok: boolean;
  skipped?: boolean;
  uncertain?: boolean;
  error?: string;
  requestId: string;
  status: string;
}

function validEmail(v: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) && v.length <= 254;
}

export async function sendCaseDraft(input: {
  draftId: string;
  userId: string;
  roles: string[];
  ackNew?: boolean;
  /** Waktu pesan masuk terakhir yang sudah dilihat petugas saat halaman dirender. */
  ackLastInbound?: string;
}): Promise<DraftSendResult> {
  const owner = isOwnerRoles(input.roles);
  const claim = await withTx(async (db) => {
    const d = (await db.query('SELECT * FROM crm_drafts WHERE id=$1 FOR UPDATE', [input.draftId])).rows[0] as
      | DraftRow
      | undefined;
    if (!d) throw new Error('Draf tidak ditemukan.');
    if (d.staff_id !== input.userId) throw new Error('Draf milik petugas lain hanya dapat dibaca atau disalin.');
    const scope = await loadCaseScope(d.case_id, db);
    assertCaseStaff(scope, input.userId, owner);
    if (scope.status === 'lost') throw new Error('Prospek sudah dibatalkan.');
    if (scope.consent === 'stopped') throw new Error('Pelanggan meminta berhenti dihubungi.');
    const blocked = await db.query('SELECT crm_blocked($1,$2) AS blocked', [d.case_id, d.channel]);
    if (blocked.rows[0]?.blocked) throw new Error('Kanal ini diblokir untuk kontak tersebut.');
    const channel = d.channel;
    if (!CHANNEL_RE.test(channel)) throw new Error('Kanal draf tidak valid.');
    const body = String(d.body ?? '').trim();
    if (!body) throw new Error('Isi draf wajib diisi.');
    if (/\{\{\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\}\}/.test(body) || /\{\{\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\}\}/.test(d.subject))
      throw new Error('Masih ada kolom templat yang belum diisi.');
    const recipient = String(d.recipient ?? '').trim();
    if (!recipient) throw new Error('Pilih penerima terverifikasi terlebih dahulu.');
    if (channel === 'email') {
      if (!validEmail(recipient)) throw new Error('Alamat email penerima tidak valid.');
      if (!d.subject.trim()) throw new Error('Subjek email wajib diisi.');
    }
    const verified = await db.query(
      `SELECT 1 FROM crm_master_addresses WHERE customer_id=$1 AND channel=$2
        AND address=$3 AND verified_at IS NOT NULL`,
      [scope.customer_id, channel, recipient]
    );
    if (!verified.rowCount)
      throw new Error('Penerima belum terverifikasi di master pelanggan untuk kanal ini.');
    const last = await lastInboundAt(d.case_id, db);
    const baseline = new Date(d.baseline_at).getTime();
    if (last && last.getTime() > baseline) {
      if (!input.ackNew) {
        throw new Error('Ada pesan baru masuk sejak draf dibuat. Baca pesan terbaru lalu centang konfirmasi sebelum mengirim.');
      }
      if (input.ackLastInbound !== undefined) {
        const seen = input.ackLastInbound ? new Date(input.ackLastInbound).getTime() : NaN;
        if (!Number.isFinite(seen) || seen < last.getTime()) {
          throw new Error('Ada pesan baru masuk setelah halaman dimuat. Muat ulang, baca pesan terbaru, lalu konfirmasi kembali.');
        }
      }
    }
    const dedupe = `draft:${d.id}:${d.revision}`;
    const req = await db.query(
      `INSERT INTO crm_send_requests(dedupe_key,case_id,channel,recipient,subject,body_preview,status,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,'pending',$7)
       ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
      [dedupe, d.case_id, channel, recipient, d.subject, body.replace(/\s+/g, ' ').slice(0, 500), input.userId]
    );
    if (!req.rows[0]) {
      const prev = (await db.query('SELECT status FROM crm_send_requests WHERE dedupe_key=$1', [dedupe])).rows[0];
      if (prev?.status === 'sent') throw new Error('Draf ini sudah terkirim.');
      if (prev?.status === 'uncertain') {
        throw new Error('Hasil pengiriman sebelumnya belum pasti. Periksa bukti penyedia sebelum mengirim ulang.');
      }
      throw new Error('Pengiriman draf ini masih diproses atau percobaan sebelumnya belum selesai. Muat ulang.');
    }
    await db.query('UPDATE crm_send_requests SET status=\'sending\', updated_at=now() WHERE id=$1', [req.rows[0].id]);
    return { draft: d, scope, requestId: String(req.rows[0].id), body, recipient };
  });

  let outcome: { ok: boolean; skipped?: boolean; uncertain?: boolean; error?: string; providerId?: string | null };
  try {
    if (claim.draft.channel === 'wa') {
      const res = await sendToPhone(claim.recipient, claim.body, { sentBy: input.userId, purpose: 'case_reply' });
      outcome = { ok: res.ok, skipped: res.skipped, error: res.error, providerId: res.messageId ?? null };
    } else {
      const res = await sendMail({
        to: claim.recipient,
        subject: claim.draft.subject,
        text: claim.body,
        referenceType: claim.scope.project_id ? 'project' : 'lead',
        referenceId: claim.scope.project_id ?? claim.scope.id,
        sentBy: input.userId,
      });
      outcome = { ok: res.ok, skipped: res.skipped, uncertain: res.uncertain, error: res.error };
    }
  } catch (err) {
    outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const status = outcome.ok ? 'sent' : outcome.skipped ? 'skipped' : outcome.uncertain ? 'uncertain' : 'failed';

  await withTx(async (db) => {
    await db.query(
      `UPDATE crm_send_requests SET status=$2, provider_id=$3, error=$4, updated_at=now() WHERE id=$1`,
      [claim.requestId, status, outcome.providerId ?? null, outcome.error ?? null]
    );
    await db.query(
      `INSERT INTO crm_send_attempts(request_id,attempt_no,outcome,provider_id,error)
       SELECT $1,COALESCE(max(attempt_no),0)+1,$2,$3,$4 FROM crm_send_attempts WHERE request_id=$1`,
      [claim.requestId, outcome.ok ? 'sent' : outcome.skipped ? 'skipped' : outcome.uncertain ? 'uncertain' : 'failed',
        outcome.providerId ?? null, outcome.error ?? null]
    );
    if (outcome.ok) {
      // Draf dipertahankan sebagai riwayat petugas; revisi naik agar pengiriman
      // berikutnya dianggap tindakan baru dan tidak memakai kunci dedupe lama.
      await db.query(
        'UPDATE crm_drafts SET baseline_at=now(), revision=revision+1, updated_at=now() WHERE id=$1',
        [claim.draft.id]
      );
      await recordAudit(
        humanAudit(
          { id: input.userId, roles: input.roles, username: '', fullName: '' } as never,
          'send_case_draft',
          'lead',
          claim.scope.id,
          {
            newValues: {
              channel: claim.draft.channel,
              recipient: claim.recipient,
              subject: claim.draft.subject,
              request_id: claim.requestId,
            },
            ipAddress: '',
            userAgent: '',
            policyCheck: 'RED_LINE',
          }
        ),
        db
      );
    } else if (!outcome.uncertain) {
      // Hasil belum pasti mempertahankan revisi yang sama agar pengiriman ulang tertahan
      // sampai bukti penyedia diperiksa.
      await db.query('UPDATE crm_drafts SET revision=revision+1, updated_at=now() WHERE id=$1', [claim.draft.id]);
    }
  });
  if (!outcome.ok) log.warn('pengiriman draf kasus gagal', { status, requestId: claim.requestId });
  return {
    ok: outcome.ok,
    skipped: outcome.skipped,
    uncertain: outcome.uncertain,
    error: outcome.error,
    requestId: claim.requestId,
    status,
  };
}

export { query };
