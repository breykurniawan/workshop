/**
 * Penerapan draft data dari WhatsApp setelah DISETUJUI manusia.
 * Semua perubahan data & jurnal terjadi atomik di dalam transaksi, memakai engine
 * deterministik yang sama dengan input aplikasi (stok, biaya langsung, laporan lapangan,
 * survei, lead).
 */
import { query, withTx } from '../lib/db';
import { nextDoc } from '../lib/docnum';
import { postJournal } from '../lib/ledger';
import { directCostJournal } from '../engine/journal';
import { insertStockMove } from './stock';
import { recordAudit, humanAudit } from '../lib/audit';
import { runSurvey } from '../agents/survey';
import { can, type Permission } from '../server/auth';
import { todayIso } from '../server/http';
import { sendAndLog } from './wa-store';
import { log } from '../lib/logger';

export const DRAFT_TYPE_LABEL: Record<string, string> = {
  stock_adjustment: 'Penyesuaian Stok',
  direct_cost: 'Biaya Langsung Proyek',
  site_report: 'Laporan Lapangan',
  survey: 'Laporan Survei',
  lead: 'Lead Baru',
};

export const DRAFT_TYPE_HINT: Record<string, string> = {
  stock_adjustment: 'Menambah/mengurangi stok gudang melalui mutasi resmi + jurnal persediaan.',
  direct_cost: 'Mencatat biaya proyek + jurnal beban (bank/kas/utang).',
  site_report: 'Menyimpan laporan harian lapangan & memperbarui progres proyek.',
  survey: 'Membuat data survei (draft) pada lead — masih perlu disetujui di halaman Lead untuk lanjut BOM.',
  lead: 'Membuat lead baru berstatus terbuka di pipeline penjualan.',
};

export function draftPermission(draftType: string): Permission {
  switch (draftType) {
    case 'stock_adjustment':
      return 'stock:manage';
    case 'direct_cost':
      return 'cost:create';
    case 'site_report':
      return 'site:manage';
    case 'survey':
      return 'survey:create';
    case 'lead':
      return 'lead:create';
    default:
      return 'wa:inbox';
  }
}

export function canApproveDraft(user: { roles: string[] }, draftType: string): boolean {
  return can(user as never, draftPermission(draftType));
}

export interface WaDraftRow {
  id: string;
  draft_number: string;
  conversation_id: string | null;
  message_id: string | null;
  contact_id: string | null;
  phone: string | null;
  draft_type: string;
  status: string;
  summary: string;
  payload: Record<string, unknown>;
  ai_notes: string | null;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  applied_entity_type: string | null;
  applied_entity_id: string | null;
  created_at: string;
}

export interface ApproveResult {
  draft: WaDraftRow;
  entityType: string;
  entityId: string;
  label: string;
  message: string;
  leadId?: string;
}

function text(v: unknown, fallback = ''): string {
  return String(v ?? fallback).trim();
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function isoDateOrToday(v: unknown): string {
  const s = text(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : todayIso();
}

function validUuid(v: unknown): string | null {
  const s = text(v);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ? s : null;
}

/** Setujui & terapkan draft secara atomik. Melempar Error bila data tidak valid. */
export async function approveWaDraft(draftId: string, user: { id: string; roles: string[] }, note = ''): Promise<ApproveResult> {
  const draft = (await query<WaDraftRow>(`SELECT * FROM wa_drafts WHERE id = $1`, [draftId])).rows[0];
  if (!draft) throw new Error('Draft tidak ditemukan.');
  if (draft.status !== 'pending') throw new Error(`Draft ${draft.draft_number} sudah diproses (${draft.status}).`);
  if (!canApproveDraft(user, draft.draft_type)) {
    throw new Error(`Peran Anda tidak berhak menyetujui draft tipe ${DRAFT_TYPE_LABEL[draft.draft_type] ?? draft.draft_type}.`);
  }
  const p = draft.payload ?? {};
  const year = Number(todayIso().slice(0, 4));

  const out = await withTx(async (client) => {
    // Kunci baris draft agar tidak diproses ganda.
    const locked = (await client.query<WaDraftRow>(`SELECT * FROM wa_drafts WHERE id = $1 FOR UPDATE`, [draft.id])).rows[0];
    if (!locked || locked.status !== 'pending') throw new Error('Draft sudah diproses pengguna lain.');

    let entityType = '';
    let entityId = '';
    let label = '';
    let message = '';
    let leadId: string | undefined;

    if (locked.draft_type === 'stock_adjustment') {
      const itemId = validUuid(p.item_id);
      const item = (
        itemId
          ? await client.query(`SELECT id, code, name, unit FROM items WHERE id = $1`, [itemId])
          : await client.query(`SELECT id, code, name, unit FROM items WHERE upper(code) = upper($1)`, [text(p.item_code)])
      ).rows[0];
      if (!item) throw new Error('Item tidak ditemukan di master.');
      const direction = text(p.direction) === 'out' ? 'out' : 'in';
      const qty = num(p.quantity);
      if (qty <= 0) throw new Error('Kuantitas draft tidak valid.');
      const moveDate = isoDateOrToday(p.move_date);
      const unitCost = num(p.unit_cost);
      if (direction === 'in' && unitCost <= 0) throw new Error('Harga satuan masuk wajib diisi (> 0).');
      // Stok keluar boleh dibebankan ke proyek (jurnal menjadi beban material proyek).
      let outProject: { id: string; project_code: string } | null = null;
      if (direction === 'out') {
        const pid = validUuid(p.project_id);
        const prjRes = pid
          ? await client.query(`SELECT id, project_code FROM projects WHERE id = $1`, [pid])
          : text(p.project_code)
            ? await client.query(`SELECT id, project_code FROM projects WHERE upper(project_code) = upper($1)`, [text(p.project_code)])
            : { rows: [] as Array<{ id: string; project_code: string }> };
        outProject = prjRes.rows[0] ?? null;
      }
      const mv = await insertStockMove(client, {
        itemId: item.id,
        moveType: direction === 'in' ? 'in' : 'out',
        quantity: direction === 'in' ? qty : -qty,
        unitCost: direction === 'in' ? unitCost : undefined,
        projectId: outProject?.id ?? null,
        referenceType: 'wa_adjustment',
        referenceId: locked.id,
        moveDate,
        notes: `WhatsApp ${locked.draft_number}${text(p.notes) ? `: ${text(p.notes)}` : ''}`,
        userId: user.id,
      });
      entityType = 'stock_move';
      entityId = mv.id;
      label = `Mutasi stok ${mv.moveNumber}`;
      message = `Stok ${item.code} ${direction === 'in' ? 'masuk' : 'keluar'} ${qty} ${item.unit} dicatat (${mv.moveNumber}), nilai Rp ${mv.totalCost.toLocaleString('id-ID')}${outProject ? `, dibebankan ke proyek ${outProject.project_code}` : ''}.`;
    } else if (locked.draft_type === 'direct_cost') {
      const projectId = validUuid(p.project_id);
      const prj = (
        projectId
          ? await client.query(`SELECT id, project_code, name FROM projects WHERE id = $1`, [projectId])
          : await client.query(`SELECT id, project_code, name FROM projects WHERE upper(project_code) = upper($1)`, [text(p.project_code)])
      ).rows[0];
      if (!prj) throw new Error(`Proyek ${text(p.project_code) || '(tidak disebutkan)'} tidak ditemukan.`);
      const validCats = ['subkon', 'transport', 'sewa_alat', 'consumable', 'lainnya'];
      const category = validCats.includes(text(p.category)) ? text(p.category) : 'lainnya';
      const description = text(p.description);
      if (!description) throw new Error('Deskripsi biaya wajib diisi.');
      const amount = Math.round(num(p.amount));
      if (amount <= 0) throw new Error('Jumlah biaya harus lebih dari 0.');
      const paidFrom = ['bank', 'cash', 'utang'].includes(text(p.paid_from)) ? text(p.paid_from) : 'bank';
      const costDate = isoDateOrToday(p.cost_date);
      const ins = await client.query<{ id: string }>(
        `INSERT INTO direct_costs (project_id, cost_date, category, description, amount, paid_from, reference, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [prj.id, costDate, category, description, amount, paidFrom, text(p.reference) || `WhatsApp ${locked.draft_number}`, `Dari WhatsApp ${locked.draft_number}`, user.id]
      );
      await postJournal(client, {
        entryDate: costDate,
        description: `Biaya langsung ${category}: ${description}`,
        lines: directCostJournal({ amount, category, description, paid_from: paidFrom }),
        referenceType: 'direct_cost',
        referenceId: ins.rows[0].id,
        projectId: prj.id,
        userId: user.id,
      });
      entityType = 'direct_cost';
      entityId = ins.rows[0].id;
      label = `Biaya langsung ${prj.project_code}`;
      message = `Biaya Rp ${amount.toLocaleString('id-ID')} (${category}) dicatat pada ${prj.project_code} & dijurnal.`;
    } else if (locked.draft_type === 'site_report') {
      const projectId = validUuid(p.project_id);
      const prj = (
        projectId
          ? await client.query(`SELECT id, project_code, name FROM projects WHERE id = $1`, [projectId])
          : await client.query(`SELECT id, project_code, name FROM projects WHERE upper(project_code) = upper($1)`, [text(p.project_code)])
      ).rows[0];
      if (!prj) throw new Error(`Proyek ${text(p.project_code) || '(tidak disebutkan)'} tidak ditemukan.`);
      const workDone = text(p.work_done);
      if (!workDone) throw new Error('Uraian pekerjaan wajib diisi.');
      const reportDate = isoDateOrToday(p.report_date);
      const progress = Math.min(100, Math.max(0, Math.round(num(p.progress_percent))));
      const workers = Math.max(0, Math.round(num(p.workers_count)));
      const number = await nextDoc('SR', Number(reportDate.slice(0, 4)), client);
      const ins = await client.query<{ id: string }>(
        `INSERT INTO site_reports (report_number, project_id, report_date, weather, workers_count, work_done, issues, progress_percent, reported_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [number, prj.id, reportDate, text(p.weather) || null, workers, workDone, text(p.issues) || null, progress, user.id]
      );
      await client.query(`UPDATE projects SET progress_percent = GREATEST(progress_percent, $2) WHERE id = $1`, [prj.id, progress]);
      entityType = 'site_report';
      entityId = ins.rows[0].id;
      label = `Laporan lapangan ${number}`;
      message = `Laporan lapangan ${number} ${prj.project_code} disimpan (progres ${progress}%).`;
    } else if (locked.draft_type === 'survey') {
      let lead = null as { id: string; lead_number: string } | null;
      const leadIdIn = validUuid(p.lead_id);
      if (leadIdIn) {
        lead = (await client.query(`SELECT id, lead_number FROM leads WHERE id = $1`, [leadIdIn])).rows[0] ?? null;
      }
      if (!lead && text(p.lead_number)) {
        lead = (await client.query(`SELECT id, lead_number FROM leads WHERE upper(lead_number) = upper($1)`, [text(p.lead_number)])).rows[0] ?? null;
        if (!lead) throw new Error(`Lead ${text(p.lead_number)} tidak ditemukan.`);
      }
      if (!lead && text(p.project_code)) {
        const prj = (await client.query(`SELECT lead_id FROM projects WHERE upper(project_code) = upper($1)`, [text(p.project_code)])).rows[0];
        if (prj?.lead_id) lead = (await client.query(`SELECT id, lead_number FROM leads WHERE id = $1`, [prj.lead_id])).rows[0] ?? null;
      }
      if (!lead && locked.contact_id) {
        const c = (await client.query(`SELECT phone, customer_id, name FROM wa_contacts WHERE id = $1`, [locked.contact_id])).rows[0];
        if (c?.phone) {
          lead = (await client.query(`SELECT id, lead_number FROM leads WHERE phone = $1 ORDER BY created_at DESC LIMIT 1`, [c.phone])).rows[0] ?? null;
        }
        if (!lead) {
          const leadNumber = await nextDoc('LEAD', year, client);
          const insLead = await client.query<{ id: string; lead_number: string }>(
            `INSERT INTO leads (lead_number, source, customer_id, contact_person, phone, inquiry_text, status, created_by)
             VALUES ($1,'whatsapp',$2,$3,$4,$5,'qualified',$6) RETURNING id, lead_number`,
            [
              leadNumber,
              c?.customer_id ?? null,
              text(p.contact_name) || c?.name || (c?.phone ? `Kontak WA ${c.phone}` : 'Kontak WhatsApp'),
              c?.phone ?? text(p.phone) ?? null,
              text(p.inquiry_text) || `Survei lapangan via WhatsApp ${locked.draft_number}: ${text(p.location)}`,
              user.id,
            ]
          );
          lead = insLead.rows[0];
        }
      }
      if (!lead) {
        const leadNumber = await nextDoc('LEAD', year, client);
        const insLead = await client.query<{ id: string; lead_number: string }>(
          `INSERT INTO leads (lead_number, source, contact_person, phone, inquiry_text, status, created_by)
           VALUES ($1,'whatsapp',$2,$3,$4,'qualified',$5) RETURNING id, lead_number`,
          [leadNumber, text(p.contact_name) || 'Kontak WhatsApp', text(p.phone) || null, text(p.inquiry_text) || `Survei lapangan via WhatsApp ${locked.draft_number}: ${text(p.location)}`, user.id]
        );
        lead = insLead.rows[0];
      }
      const location = text(p.location);
      if (!location) throw new Error('Lokasi survei wajib diisi.');
      const structureType = ['kanopi', 'rak', 'baja_ringan', 'baja_berat', 'lainnya'].includes(text(p.structure_type)) ? text(p.structure_type) : 'lainnya';
      const widthM = num(p.width_m);
      const lengthM = num(p.length_m);
      const heightM = num(p.height_m);
      const surveyDate = isoDateOrToday(p.survey_date);
      let draftSurvey;
      try {
        draftSurvey = runSurvey(
          {
            leadId: lead.id,
            surveyDate: new Date(`${surveyDate}T09:00:00+07:00`).toISOString(),
            location,
            structureType,
            widthM,
            lengthM,
            heightM,
            notes: text(p.notes) || undefined,
          },
          { userId: user.id, userRoles: user.roles, ipAddress: 'whatsapp', userAgent: 'WhatsApp/Ollama' }
        ).surveyDraft;
      } catch (err) {
        throw new Error(`Data survei tidak valid: ${err instanceof Error ? err.message : String(err)}`);
      }
      const number = await nextDoc('SRV', year, client);
      const ins = await client.query<{ id: string }>(
        `INSERT INTO surveys (survey_number, lead_id, survey_date, location, structure_type, width_m, length_m, height_m, area_m2, requirements, risks, recommended_next, notes, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13,'draft',$14) RETURNING id`,
        [
          number,
          lead.id,
          surveyDate,
          draftSurvey.location,
          draftSurvey.structureType,
          draftSurvey.dimensions.widthM,
          draftSurvey.dimensions.lengthM,
          draftSurvey.dimensions.heightM,
          draftSurvey.dimensions.areaM2,
          JSON.stringify(draftSurvey.requirements),
          JSON.stringify(draftSurvey.risks),
          draftSurvey.recommendedNext,
          text(p.notes) || null,
          user.id,
        ]
      );
      entityType = 'survey';
      entityId = ins.rows[0].id;
      leadId = lead.id;
      label = `Survei ${number} (lead ${lead.lead_number})`;
      message = `Survei ${number} untuk lead ${lead.lead_number} disimpan sebagai draft (perlu disetujui di halaman Lead).`;
    } else if (locked.draft_type === 'lead') {
      let customerId: string | null = null;
      if (locked.contact_id) {
        const c = (await client.query(`SELECT customer_id FROM wa_contacts WHERE id = $1`, [locked.contact_id])).rows[0];
        customerId = c?.customer_id ?? null;
      }
      const inquiry = text(p.inquiry_text);
      if (inquiry.length < 5) throw new Error('Isi kebutuhan/pertanyaan lead minimal 5 karakter.');
      const number = await nextDoc('LEAD', year, client);
      const est = Math.round(num(p.estimated_value));
      const ins = await client.query<{ id: string }>(
        `INSERT INTO leads (lead_number, source, customer_id, contact_person, phone, inquiry_text, status, estimated_value, created_by)
         VALUES ($1,'whatsapp',$2,$3,$4,$5,'open',$6,$7) RETURNING id`,
        [number, customerId, text(p.contact_name) || null, text(p.phone) || locked.phone || null, inquiry, est > 0 ? est : null, user.id]
      );
      entityType = 'lead';
      entityId = ins.rows[0].id;
      leadId = ins.rows[0].id;
      label = `Lead ${number}`;
      message = `Lead ${number} dibuat dari WhatsApp (status terbuka).`;
    } else {
      throw new Error(`Tipe draft tidak dikenal: ${locked.draft_type}`);
    }

    await client.query(
      `UPDATE wa_drafts SET status = 'applied', reviewed_by = $2, reviewed_at = now(), review_note = $3,
              applied_entity_type = $4, applied_entity_id = $5 WHERE id = $1`,
      [locked.id, user.id, note || null, entityType, entityId]
    );
    await recordAudit(
      humanAudit(user, 'approve_wa_draft', 'wa_draft', locked.id, {
        oldValues: { status: 'pending' },
        newValues: {
          status: 'applied',
          draft_number: locked.draft_number,
          draft_type: locked.draft_type,
          applied_entity_type: entityType,
          applied_entity_id: entityId,
          review_note: note || null,
        },
        policyCheck: 'RED_LINE',
      }),
      client
    );
    return { entityType, entityId, label, message, leadId };
  });

  return { draft, ...out };
}

/** Tolak draft (wajib alasan). */
export async function rejectWaDraft(draftId: string, user: { id: string }, note: string): Promise<WaDraftRow> {
  const reason = note.trim();
  if (!reason) throw new Error('Alasan penolakan wajib diisi.');
  const draft = (await query<WaDraftRow>(`SELECT * FROM wa_drafts WHERE id = $1`, [draftId])).rows[0];
  if (!draft) throw new Error('Draft tidak ditemukan.');
  if (draft.status !== 'pending') throw new Error(`Draft ${draft.draft_number} sudah diproses (${draft.status}).`);
  await withTx(async (client) => {
    const res = await client.query(
      `UPDATE wa_drafts SET status = 'rejected', reviewed_by = $2, reviewed_at = now(), review_note = $3 WHERE id = $1 AND status = 'pending'`,
      [draft.id, user.id, reason]
    );
    if (!res.rowCount) throw new Error('Draft sudah diproses pengguna lain.');
    await recordAudit(
      humanAudit(user, 'reject_wa_draft', 'wa_draft', draft.id, {
        oldValues: { status: 'pending' },
        newValues: { status: 'rejected', draft_number: draft.draft_number, review_note: reason },
        policyCheck: 'RED_LINE',
      }),
      client
    );
  });
  return draft;
}

/** Kirim pesan hasil keputusan draft ke pengirim WhatsApp (tidak menggagalkan proses bila gateway mati). */
export async function notifyDraftResult(draft: WaDraftRow, text: string): Promise<void> {
  if (!draft.conversation_id || !draft.phone) return;
  try {
    const conv = (await query<{ id: string; phone: string }>(`SELECT id, phone FROM wa_conversations WHERE id = $1`, [draft.conversation_id])).rows[0];
    if (!conv) return;
    await sendAndLog(conv, text, { purpose: 'draft_result' });
  } catch (err) {
    log.warn('notifikasi hasil draft gagal', { error: err instanceof Error ? err.message : String(err) });
  }
}
