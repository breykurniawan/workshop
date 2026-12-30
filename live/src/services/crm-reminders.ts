import { query, withTx } from '../lib/db';
import { log } from '../lib/logger';

export type Queryable = {
  query(sql: string, args?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
};

const poolClient: Queryable = { query: (sql, args) => query(sql, args) };
const DAY_MS = 86400000;

/** Bagian tanggal/jam WIB (UTC+7) tanpa bergantung zona waktu server. */
export function wibParts(d: Date) {
  const t = new Date(d.getTime() + 7 * 3600000);
  return {
    y: t.getUTCFullYear(),
    m: t.getUTCMonth(),
    d: t.getUTCDate(),
    dow: t.getUTCDay(),
    hh: t.getUTCHours(),
    mm: t.getUTCMinutes(),
  };
}

function wibDate(y: number, m: number, d: number, hh: number, mm: number): Date {
  return new Date(Date.UTC(y, m, d, hh - 7, mm));
}

export function jakartaDate(d: Date): string {
  const p = wibParts(d);
  return `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** Geser waktu di luar jam kerja ke jam kerja berikutnya (Sen–Jum 08–17, Sab 08–15 WIB). */
export function normalizeWorkingTime(d: Date): Date {
  let cur = new Date(d.getTime());
  for (let i = 0; i < 14; i++) {
    const p = wibParts(cur);
    if (p.dow === 0) {
      cur = wibDate(p.y, p.m, p.d + 1, 8, 0);
      continue;
    }
    const open = 8 * 60;
    const close = (p.dow === 6 ? 15 : 17) * 60;
    const mins = p.hh * 60 + p.mm;
    if (mins < open) return wibDate(p.y, p.m, p.d, 8, 0);
    if (mins >= close) {
      cur = wibDate(p.y, p.m, p.d + 1, 8, 0);
      continue;
    }
    return cur;
  }
  return cur;
}

/** Tambah N hari kerja (Senin–Sabtu), lalu geser ke jam kerja berikutnya bila perlu. */
export function addWorkingDays(d: Date, days: number): Date {
  let cur = new Date(d.getTime());
  let remaining = Math.max(0, Math.trunc(days));
  while (remaining > 0) {
    const p = wibParts(cur);
    cur = wibDate(p.y, p.m, p.d + 1, p.hh, p.mm);
    if (wibParts(cur).dow !== 0) remaining--;
  }
  return normalizeWorkingTime(cur);
}

export function formatWibDateTime(value: Date | string | null | undefined): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
}

function formatWibDateOnly(value: string | null | undefined): string {
  if (!value) return '';
  const iso = String(value).slice(0, 10);
  const d = new Date(`${iso}T12:00:00+07:00`);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'long' });
}

/**
 * Catat balasan pelanggan: hentikan seluruh pengingat kasus dan aktifkan kembali tugas
 * yang sedang menunggu. Dipakai oleh ingestion WhatsApp dan sinkronisasi email.
 */
export async function recordInboundReply(opts: {
  channel: 'wa' | 'email';
  address?: string;
  at?: Date;
  projectId?: string;
  caseId?: string;
  db?: Queryable;
}): Promise<string[]> {
  const db = opts.db ?? poolClient;
  const at = opts.at ?? new Date();
  const cases = new Set<string>();
  if (opts.caseId) cases.add(opts.caseId);
  if (opts.projectId) {
    const r = await db.query('SELECT lead_id FROM projects WHERE id=$1 AND lead_id IS NOT NULL', [opts.projectId]);
    for (const row of r.rows) cases.add(row.lead_id);
  }
  if (opts.address) {
    const sql =
      opts.channel === 'wa'
        ? `SELECT l.id FROM leads l LEFT JOIN crm_followups f ON f.lead_id=l.id
           LEFT JOIN customers c ON c.id=COALESCE(l.customer_id,(SELECT p.customer_id FROM projects p WHERE p.lead_id=l.id LIMIT 1))
           WHERE crm_phone(l.phone)=crm_phone($1) OR crm_phone(c.phone)=crm_phone($1)
              OR EXISTS (SELECT 1 FROM wa_contacts w WHERE crm_phone(w.phone)=crm_phone($1) AND w.customer_id=c.id)`
        : `SELECT l.id FROM leads l LEFT JOIN crm_followups f ON f.lead_id=l.id
           LEFT JOIN customers c ON c.id=COALESCE(l.customer_id,(SELECT p.customer_id FROM projects p WHERE p.lead_id=l.id LIMIT 1))
           WHERE lower(trim(c.email))=lower(trim($1)) OR lower(trim(f.contact_email))=lower(trim($1))`;
    const r = await db.query(sql, [opts.address]);
    for (const row of r.rows) cases.add(row.id);
  }
  for (const id of cases) {
    await db.query(
      `UPDATE crm_reminders SET status='cancelled', reason='Pelanggan membalas', updated_at=now()
       WHERE case_id=$1 AND status IN ('scheduled','draft') AND since_at <= $2`,
      [id, at]
    );
    const woke = await db.query(
      `UPDATE crm_followups f SET task_state='open', waiting_until=NULL,
              due_at=least(f.due_at,$2), revision=f.revision+1
        WHERE f.lead_id=$1
          AND EXISTS (SELECT 1 FROM leads l WHERE l.id=$1 AND l.status IN ('open','qualified'))
          AND NOT crm_stopped($1)
          AND (f.task_state='waiting' OR f.waiting_until IS NOT NULL OR f.due_at > $2)`,
      [id, at]
    );
    if (woke.rowCount) {
      await db.query(
        `INSERT INTO audit_log(actor_type,action,entity_type,entity_id,new_values,policy_check)
         VALUES ('system','crm_inbound_reply','lead',$1,$2::jsonb,'PASS')`,
        [id, JSON.stringify({ channel: opts.channel, at: at.toISOString(), task: 'open' })]
      );
    }
  }
  return [...cases];
}

function quoteReminderBody(input: {
  stage: number;
  contactName: string;
  projectName: string;
  quoteNumber: string;
  validUntil: string | null | undefined;
  priceExpired: boolean;
}): string {
  const asks = [
    'Kami ingin memastikan penawaran sudah diterima. Apakah ada bagian spesifikasi atau jadwal yang ingin dibahas?',
    'Apakah Bapak/Ibu sudah sempat meninjau penawaran kami? Kami siap membantu klarifikasi teknis atau jadwal.',
    'Kami menunggu keputusan atas penawaran ini. Apakah dapat kami bantu dengan penyesuaian atau jadwal pengerjaan?',
  ];
  const validity = input.priceExpired
    ? ' Masa berlaku penawaran sudah berakhir; tinjau harga sebelum melanjutkan.'
    : input.validUntil
      ? ` Penawaran berlaku sampai ${formatWibDateOnly(input.validUntil)}.`
      : '';
  return `Halo ${input.contactName || 'Bapak/Ibu'}, ${asks[Math.min(Math.max(input.stage, 0), 2)]}${validity}\n\nDokumen: ${input.quoteNumber} — ${input.projectName}`;
}

async function chosenVerifiedRecipient(
  db: Queryable,
  customerId: string,
  leadId: string
): Promise<{ channel: 'wa' | 'email'; address: string } | null> {
  const r = await db.query(
    `SELECT a.channel,a.address FROM crm_master_addresses a
      WHERE a.customer_id=$1 AND a.verified_at IS NOT NULL AND a.channel IN ('email','wa')
        AND NOT crm_blocked($2,a.channel)
      ORDER BY CASE a.channel WHEN 'email' THEN 0 ELSE 1 END
      LIMIT 1`,
    [customerId, leadId]
  );
  return (r.rows[0] as { channel: 'wa' | 'email'; address: string } | undefined) ?? null;
}

/**
 * Dipanggil hanya setelah pengiriman penawaran berhasil (bukti SMTP diterima).
 * Versi lama dibatalkan; tahap pertama dijadwalkan H+2 hari kerja.
 */
export async function scheduleQuoteReminders(quoteId: string, sentAt: Date = new Date()): Promise<string | null> {
  return withTx(async (db) => {
    const q = (
      await db.query(
        `SELECT q.id,q.quote_number,q.project_id,to_char(q.valid_until,'YYYY-MM-DD') AS valid_until,q.status,p.lead_id,p.customer_id,p.contract_number,
                f.assigned_to,l.contact_person,l.contact_person AS lead_contact,cu.contact_person AS customer_contact,cu.company_name
           FROM quotes q JOIN projects p ON p.id=q.project_id
           LEFT JOIN crm_followups f ON f.lead_id=p.lead_id
           LEFT JOIN leads l ON l.id=p.lead_id
           LEFT JOIN customers cu ON cu.id=p.customer_id
          WHERE q.id=$1`,
        [quoteId]
      )
    ).rows[0];
    if (!q || q.status !== 'sent' || !q.lead_id) return null;
    await db.query(
      `UPDATE crm_reminders SET status='cancelled', reason='Jadwal pengingat diperbarui', updated_at=now()
       WHERE quote_id=$1 AND status IN ('scheduled','draft')`,
      [quoteId]
    );
    const target = await chosenVerifiedRecipient(db, q.customer_id, q.lead_id);
    if (!target) return null;
    let due = addWorkingDays(sentAt, 2);
    if (q.valid_until) {
      const end = new Date(`${String(q.valid_until).slice(0, 10)}T23:59:59+07:00`);
      if (Number.isFinite(end.getTime()) && due.getTime() > end.getTime()) {
        const clamped = new Date(`${String(q.valid_until).slice(0, 10)}T08:00:00+07:00`);
        due = clamped.getTime() > sentAt.getTime() ? normalizeWorkingTime(clamped) : addWorkingDays(sentAt, 1);
      }
    }
    const ins = await db.query(
      `INSERT INTO crm_reminders(case_id,project_id,quote_id,channel,kind,stage,due_at,since_at,status,recipient,assignee)
       VALUES ($1,$2,$3,$4,'quote_followup',0,$5,$6,'scheduled',$7,$8)
       ON CONFLICT DO NOTHING RETURNING id`,
      [q.lead_id, q.project_id, q.id, target.channel, due, sentAt, target.address, q.assigned_to ?? null]
    );
    return ins.rows[0]?.id ?? null;
  });
}

async function createEvaluation(db: Queryable, r: any, now: Date): Promise<string | null> {
  const ins = await db.query(
    `INSERT INTO crm_reminders(case_id,project_id,quote_id,channel,kind,stage,due_at,since_at,status,assignee,created_by)
     VALUES ($1,$2,$3,$4,'evaluation',0,$5,$6,'scheduled',$7,$8)
     ON CONFLICT DO NOTHING RETURNING id`,
    [r.case_id, r.project_id, r.quote_id, r.channel, addWorkingDays(now, 1), now, r.assignee ?? null, r.created_by ?? null]
  );
  return ins.rows[0]?.id ?? null;
}

async function scheduleNextStage(
  db: Queryable,
  r: any,
  now: Date,
  quoteSentAt?: Date | null
): Promise<string | null> {
  if (r.kind === 'quote_followup' && Number(r.stage) < 2) {
    const nextStage = Number(r.stage) + 1;
    // H+2, H+5, H+10 dihitung dari pengiriman pertama penawaran versi aktif.
    const base = quoteSentAt ?? new Date(r.since_at ?? r.created_at ?? now);
    const due = addWorkingDays(base, nextStage === 1 ? 5 : 10);
    // Bila beberapa tenggat sudah terlewat, jangan mengejar semua pesan; buat satu evaluasi.
    if (due.getTime() <= now.getTime()) return createEvaluation(db, r, now);
    const ins = await db.query(
      `INSERT INTO crm_reminders(case_id,project_id,quote_id,channel,kind,stage,due_at,since_at,status,recipient,assignee,created_by)
       VALUES ($1,$2,$3,$4,'quote_followup',$5,$6,$7,'scheduled',$8,$9,$10)
       ON CONFLICT DO NOTHING RETURNING id`,
      [r.case_id, r.project_id, r.quote_id, r.channel, nextStage, due, now, r.recipient ?? null, r.assignee ?? null, r.created_by ?? null]
    );
    return ins.rows[0]?.id ?? null;
  }
  if (r.kind === 'quote_followup' && Number(r.stage) >= 2) return createEvaluation(db, r, now);
  return null;
}

/**
 * Catat hasil upaya kirim draf pengingat. Upaya gagal/dilewati/belum pasti tidak menaikkan tahap.
 */
export async function recordReminderResult(
  reminderId: string,
  outcome: 'sent' | 'failed' | 'skipped' | 'uncertain',
  opts: { now?: Date; error?: string | null } = {}
): Promise<{ advanced: boolean; nextId: string | null; status: string }> {
  const now = opts.now ?? new Date();
  return withTx(async (db) => {
    const r = (await db.query('SELECT * FROM crm_reminders WHERE id=$1 FOR UPDATE', [reminderId])).rows[0];
    if (!r) throw new Error('Pengingat tidak ditemukan.');
    if (r.status !== 'draft') return { advanced: false, nextId: null, status: r.status };
    if (outcome !== 'sent') {
      await db.query(
        `UPDATE crm_reminders SET reason=$2, updated_at=now() WHERE id=$1`,
        [reminderId, opts.error ? `Pengiriman ${outcome}: ${opts.error}` : `Pengiriman ${outcome}`]
      );
      return { advanced: false, nextId: null, status: r.status };
    }
    await db.query(
      `UPDATE crm_reminders SET status='sent', sent_at=$2, reason=NULL, updated_at=now() WHERE id=$1`,
      [reminderId, now]
    );
    let quoteSentAt: Date | null = null;
    if (r.quote_id) {
      const sent = (await db.query('SELECT sent_at FROM quotes WHERE id=$1', [r.quote_id])).rows[0]?.sent_at;
      if (sent) quoteSentAt = new Date(sent);
    }
    const nextId = await scheduleNextStage(db, r, now, quoteSentAt);
    return { advanced: true, nextId, status: 'sent' };
  });
}

export async function runDueReminders(now: Date = new Date()): Promise<{
  woken: number;
  escalated: number;
  drafted: number;
  cancelled: number;
}> {
  const summary = { woken: 0, escalated: 0, drafted: 0, cancelled: 0 };
  await withTx(async (db) => {
    const woke = await db.query(
      `UPDATE crm_followups SET task_state='open', waiting_until=NULL, revision=revision+1
        WHERE task_state='waiting' AND waiting_until IS NOT NULL AND waiting_until <= $1`,
      [now]
    );
    summary.woken += woke.rowCount ?? 0;

    const overdue = await db.query(
      `SELECT f.lead_id,l.lead_number,l.contact_person,f.due_at
         FROM crm_followups f JOIN leads l ON l.id=f.lead_id JOIN crm_profiles p ON p.id=f.profile_id
        WHERE l.status IN ('open','qualified') AND f.due_at < $1
          AND f.task_state='open'
          AND p.consent NOT IN ('stopped')
          AND NOT crm_stopped(f.lead_id)
          AND NOT EXISTS (SELECT 1 FROM crm_escalations e WHERE e.case_id=f.lead_id AND e.kind='first_response')
          AND NOT EXISTS (SELECT 1 FROM crm_send_requests s WHERE s.case_id=f.lead_id AND s.status='sent')
          AND NOT EXISTS (
            SELECT 1 FROM wa_messages m JOIN wa_conversations c ON c.id=m.conversation_id
            JOIN wa_contacts w ON w.id=c.contact_id JOIN leads l2 ON l2.id=f.lead_id
            WHERE m.direction='out' AND m.status='sent'
              AND (w.customer_id=l2.customer_id OR crm_phone(w.phone)=crm_phone(l2.phone))
          )
          AND NOT EXISTS (
            SELECT 1 FROM email_log e WHERE e.status='sent' AND (
              e.reference_id=f.lead_id
              OR e.reference_id IN (SELECT id FROM projects WHERE lead_id=f.lead_id)
              OR e.reference_id IN (SELECT q.id FROM quotes q JOIN projects p2 ON p2.id=q.project_id WHERE p2.lead_id=f.lead_id)
            )
          )
        LIMIT 100`,
      [now]
    );
    for (const row of overdue.rows) {
      const ins = await db.query(
        `INSERT INTO crm_escalations(case_id,kind,detail) VALUES ($1,'first_response',$2)
         ON CONFLICT (case_id,kind) DO NOTHING RETURNING id`,
        [row.lead_id, `Belum ada respons manusia untuk ${row.lead_number} (${row.contact_person ?? 'tanpa nama'}).`]
      );
      if (ins.rowCount) {
        summary.escalated += 1;
        await db.query(
          `INSERT INTO audit_log(actor_type,action,entity_type,entity_id,new_values,policy_check)
           VALUES ('system','crm_escalation','lead',$1,$2::jsonb,'PASS')`,
          [row.lead_id, JSON.stringify({ kind: 'first_response', due_at: row.due_at })]
        );
      }
    }

    const due = await db.query(
      `SELECT r.* FROM crm_reminders r WHERE r.status='scheduled' AND r.due_at <= $1
        AND NOT EXISTS (
          SELECT 1 FROM crm_followups f WHERE f.lead_id=r.case_id
            AND f.task_state='waiting' AND f.waiting_until IS NOT NULL AND f.waiting_until > $1
        )
        ORDER BY r.due_at,r.id LIMIT 100 FOR UPDATE OF r SKIP LOCKED`,
      [now]
    );
    for (const r of due.rows) {
      const cancel = async (reason: string) => {
        await db.query(
          `UPDATE crm_reminders SET status='cancelled', reason=$2, updated_at=now() WHERE id=$1`,
          [r.id, reason]
        );
        summary.cancelled += 1;
      };
      if (r.kind === 'collection') {
        if (!r.invoice_id) {
          await cancel('Invoice tidak ditemukan');
          continue;
        }
        const inv = (
          await db.query(
            `SELECT i.id,i.invoice_number,i.status,i.total,i.paid_amount,to_char(i.due_date,'YYYY-MM-DD') AS due_date,p.name AS project_name,
                    COALESCE(p.customer_id,l.customer_id) AS customer_id,
                    crm_blocked(p.lead_id,$2) AS blocked,crm_case_last_inbound(p.lead_id) AS last_inbound,
                    COALESCE(cu.contact_person,l.contact_person,cu.company_name,'Bapak/Ibu') AS contact_name
               FROM invoices i JOIN projects p ON p.id=i.project_id LEFT JOIN leads l ON l.id=p.lead_id
               LEFT JOIN customers cu ON cu.id=COALESCE(p.customer_id,l.customer_id) WHERE i.id=$1`,
            [r.invoice_id, r.channel]
          )
        ).rows[0];
        if (!inv) {
          await cancel('Invoice tidak ditemukan');
          continue;
        }
        const outstanding = Number(inv.total) - Number(inv.paid_amount);
        if (!['sent', 'partial'].includes(inv.status) || outstanding <= 0) {
          await cancel('Invoice sudah tidak tertagih');
          continue;
        }
        if (inv.blocked) {
          await cancel('Kontak diblokir untuk kanal ini');
          continue;
        }
        if (!r.recipient) {
          await cancel('Alamat terverifikasi belum tersedia');
          continue;
        }
        const verified = await db.query(
          `SELECT 1 FROM crm_master_addresses a
            WHERE a.customer_id=$1 AND a.channel=$2 AND a.address=$3 AND a.verified_at IS NOT NULL`,
          [inv.customer_id, r.channel, r.recipient]
        );
        if (!verified.rowCount) {
          await cancel('Alamat belum terverifikasi');
          continue;
        }
        const sinceInv = r.since_at ? new Date(r.since_at) : new Date(r.created_at);
        if (inv.last_inbound && new Date(inv.last_inbound).getTime() > sinceInv.getTime()) {
          await cancel('Pelanggan membalas');
          continue;
        }
        const body = `Yth. ${inv.contact_name}, bersama ini kami mengingatkan Invoice ${inv.invoice_number} untuk ${inv.project_name} dengan sisa tagihan Rp ${outstanding.toLocaleString('id-ID')} dan jatuh tempo ${formatWibDateOnly(inv.due_date)}. Mohon abaikan pesan ini bila pembayaran sudah dilakukan.`;
        await db.query(
          `UPDATE crm_reminders SET status='draft', subject=$2, body=$3, updated_at=now() WHERE id=$1`,
          [r.id, `Pengingat tagihan ${inv.invoice_number} — ${inv.project_name}`, body]
        );
        summary.drafted += 1;
        continue;
      }
      const q = r.quote_id
        ? (
            await db.query(
              `SELECT q.id,q.status,q.quote_number,q.sent_at,to_char(q.valid_until,'YYYY-MM-DD') AS valid_until,q.created_at,p.contract_number,p.name AS project_name,
                      p.customer_id,p.lead_id,l.status AS lead_status,l.contact_person,
                      cu.contact_person AS customer_contact,cu.company_name,
                      crm_blocked(p.lead_id,$2) AS blocked,
                      crm_case_last_inbound(p.lead_id) AS last_inbound,
                      (SELECT count(*)::int FROM quotes q2 WHERE q2.project_id=q.project_id AND q2.created_at > q.created_at) AS newer
                 FROM quotes q JOIN projects p ON p.id=q.project_id
                 LEFT JOIN leads l ON l.id=p.lead_id
                 LEFT JOIN customers cu ON cu.id=p.customer_id
                WHERE q.id=$1`,
              [r.quote_id, r.channel]
            )
          ).rows[0]
        : null;
      if (!q) {
        await cancel('Data kasus atau penawaran tidak ditemukan');
        continue;
      }
      if (q.contract_number) {
        await cancel('Kontrak sudah aktif');
        continue;
      }
      if (q.lead_status === 'lost') {
        await cancel('Lead sudah dibatalkan');
        continue;
      }
      if (q.newer > 0) {
        await cancel('Ada versi penawaran lebih baru');
        continue;
      }
      if (q.status !== 'sent') {
        await cancel('Status penawaran berubah');
        continue;
      }
      if (q.blocked) {
        await cancel('Kontak diblokir untuk kanal ini');
        continue;
      }
      if (r.kind === 'quote_followup') {
        if (!r.recipient) {
          await cancel('Alamat terverifikasi belum tersedia');
          continue;
        }
        const verified = await db.query(
          `SELECT 1 FROM crm_master_addresses a
            WHERE a.customer_id=$1 AND a.channel=$2 AND a.address=$3 AND a.verified_at IS NOT NULL`,
          [q.customer_id, r.channel, r.recipient]
        );
        if (!verified.rowCount) {
          await cancel('Alamat belum terverifikasi');
          continue;
        }
      }
      const since = r.since_at ? new Date(r.since_at) : new Date(r.created_at);
      if (q.last_inbound && new Date(q.last_inbound).getTime() > since.getTime()) {
        await cancel('Pelanggan membalas');
        continue;
      }
      const contactName = q.customer_contact || q.contact_person || q.company_name || 'Bapak/Ibu';
      if (r.kind === 'evaluation') {
        const body = `Evaluasi penawaran ${q.quote_number} untuk ${q.project_name}: jadwal pengingat terakhir telah lewat tanpa respons pelanggan. Tentukan lanjut, tunda, atau batalkan penawaran.`;
        await db.query(
          `UPDATE crm_reminders SET status='draft', subject=$2, body=$3, updated_at=now() WHERE id=$1`,
          [r.id, `Evaluasi penawaran ${q.quote_number}`, body]
        );
      } else {
        const expired =
          Boolean(q.valid_until) && new Date(`${String(q.valid_until).slice(0, 10)}T23:59:59+07:00`).getTime() < now.getTime();
        const body = quoteReminderBody({
          stage: Number(r.stage),
          contactName,
          projectName: q.project_name,
          quoteNumber: q.quote_number,
          validUntil: q.valid_until,
          priceExpired: expired,
        });
        await db.query(
          `UPDATE crm_reminders SET status='draft', subject=$2, body=$3, updated_at=now() WHERE id=$1`,
          [r.id, `Tindak lanjut penawaran ${q.quote_number} — ${q.project_name}`, body]
        );
        if (Number(r.stage) === 2) await createEvaluation(db, r, now);
      }
      summary.drafted += 1;
    }
  });
  return summary;
}

export function startCrmReminders(intervalMs = 60000): () => void {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await runDueReminders();
    } catch (err) {
      log.warn('penjadwal pengingat CRM gagal', { error: err instanceof Error ? err.message : String(err) });
    } finally {
      busy = false;
    }
  };
  void run();
  const timer = setInterval(run, intervalMs);
  return () => clearInterval(timer);
}

/** Cek kasus terbaru untuk dipakai halaman draf/UI. */
export async function lastInboundAt(caseId: string, db: Queryable = poolClient): Promise<Date | null> {
  const r = await db.query('SELECT crm_case_last_inbound($1) AS at', [caseId]);
  const value = r.rows[0]?.at;
  return value ? new Date(value) : null;
}

export { DAY_MS };
