/**
 * Penyimpanan & pengiriman pesan WhatsApp: kontak, percakapan, pesan, draft, notifikasi.
 */
import { query } from '../lib/db';
import { nextDoc } from '../lib/docnum';
import { sendWhatsAppText, waConfigured } from '../lib/wa-gateway';
import { sendMail } from '../lib/mailer';
import { getSettings, appUrl } from '../lib/config';
import { normalizePhone } from '../lib/wa';
import { todayIso } from '../server/http';
import { log } from '../lib/logger';

export interface WaContact {
  id: string;
  phone: string;
  name: string | null;
  contact_type: 'internal' | 'customer' | 'supplier' | 'unknown';
  user_id: string | null;
  customer_id: string | null;
  supplier_id: string | null;
  is_active: boolean;
  notes: string | null;
}

export interface WaConversation {
  id: string;
  contact_id: string;
  phone: string;
  status: 'open' | 'pending_human' | 'resolved';
  ai_enabled: boolean;
  assigned_to: string | null;
  last_message_at: string;
  last_direction: string | null;
}

/** Normalisasi nomor dari berbagai format WAHA/JID menjadi 628xxx. */
export function normalizeWaPhone(raw: string | null | undefined): string {
  const s = String(raw ?? '').trim();
  const bare = s.includes('@') ? s.split('@')[0] : s;
  const noDevice = bare.includes(':') ? bare.split(':')[0] : bare;
  return normalizePhone(noDevice);
}

/** Tampilan nomor: +62 812-3456-7890 */
export function waPhoneDisplay(phone: string | null | undefined): string {
  const n = normalizeWaPhone(phone);
  if (!n) return '—';
  if (n.startsWith('62')) {
    const rest = n.slice(2);
    const groups = rest.replace(/(\d{3})(\d{4})(\d+)/, '$1-$2-$3');
    return `+62 ${groups}`;
  }
  return `+${n}`;
}

function internalNumbers(): string[] {
  return (process.env.WA_INTERNAL_NUMBERS ?? '')
    .split(',')
    .map((x) => normalizeWaPhone(x))
    .filter(Boolean);
}

/** Cari atau buat kontak berdasarkan nomor. Nomor di WA_INTERNAL_NUMBERS otomatis internal. */
export async function getOrCreateContact(phoneRaw: string, name?: string | null): Promise<WaContact> {
  const phone = normalizeWaPhone(phoneRaw);
  if (!phone) throw new Error('Nomor WhatsApp tidak valid.');
  const existing = (await query<WaContact>(`SELECT * FROM wa_contacts WHERE phone = $1`, [phone])).rows[0];
  const cleanName = (name ?? '').trim().slice(0, 120) || null;
  if (existing) {
    if (cleanName && !existing.name) {
      await query(`UPDATE wa_contacts SET name = $2 WHERE id = $1`, [existing.id, cleanName]);
      existing.name = cleanName;
    }
    return existing;
  }
  const isInternal = internalNumbers().includes(phone);
  const ins = await query<WaContact>(
    `INSERT INTO wa_contacts (phone, name, contact_type, is_active, notes)
     VALUES ($1,$2,$3,true,$4) RETURNING *`,
    [phone, cleanName, isInternal ? 'internal' : 'unknown', isInternal ? 'Terdaftar di WA_INTERNAL_NUMBERS' : null]
  );
  return ins.rows[0];
}

/** Satu percakapan per nomor (dipakai ulang; status di-reset oleh pemanggil bila perlu). */
export async function getOrCreateConversation(contact: WaContact): Promise<WaConversation> {
  const existing = (
    await query<WaConversation>(
      `SELECT * FROM wa_conversations WHERE contact_id = $1 ORDER BY last_message_at DESC, created_at DESC LIMIT 1`,
      [contact.id]
    )
  ).rows[0];
  if (existing) return existing;
  const ins = await query<WaConversation>(
    `INSERT INTO wa_conversations (contact_id, phone, status) VALUES ($1,$2,'open') RETURNING *`,
    [contact.id, contact.phone]
  );
  return ins.rows[0];
}

export interface DraftInput {
  draftType: string;
  summary: string;
  payload: Record<string, unknown>;
  aiNotes?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
  contactId?: string | null;
  phone?: string | null;
}

/** Buat draft data dari WhatsApp (nomor WAD-YYYY-NNNN). Wajib disetujui manusia. */
export async function createDraftRecord(input: DraftInput): Promise<{ id: string; draft_number: string }> {
  const draftNumber = await nextDoc('WAD');
  const ins = await query<{ id: string; draft_number: string }>(
    `INSERT INTO wa_drafts (draft_number, conversation_id, message_id, contact_id, phone, draft_type, status, summary, payload, ai_notes)
     VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8::jsonb,$9) RETURNING id, draft_number`,
    [
      draftNumber,
      input.conversationId ?? null,
      input.messageId ?? null,
      input.contactId ?? null,
      input.phone ?? null,
      input.draftType,
      input.summary,
      JSON.stringify(input.payload),
      input.aiNotes ?? null,
    ]
  );
  return ins.rows[0];
}

export interface SendLogResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
  messageId?: string;
}

/** Kirim pesan keluar via gateway lalu catat di wa_messages. */
export async function sendAndLog(
  conversation: { id: string; phone: string },
  body: string,
  opts: { sentBy?: string | null; purpose?: string } = {}
): Promise<SendLogResult> {
  const settings = await getSettings();
  const result = await sendWhatsAppText(conversation.phone, body);
  const status = result.ok ? 'sent' : result.skipped ? 'skipped' : 'failed';
  const ins = await query<{ id: string }>(
    `INSERT INTO wa_messages (conversation_id, direction, wa_message_id, from_phone, to_phone, body, msg_type, status, error, sent_by, ai_meta, processed_at)
     VALUES ($1,'out',$2,$3,$4,$5,'chat',$6,$7,$8,$9::jsonb,now()) RETURNING id`,
    [
      conversation.id,
      result.waMessageId ?? null,
      settings.waNumber || null,
      normalizeWaPhone(conversation.phone),
      opts.purpose === 'owner_report' ? '[Laporan pribadi Owner]' : body,
      status,
      opts.purpose === 'owner_report' ? (result.ok ? null : 'Pengiriman laporan gagal') : result.error ?? null,
      opts.sentBy ?? null,
      JSON.stringify({ purpose: opts.purpose ?? 'reply' }),
    ]
  );
  await query(
    `UPDATE wa_conversations SET last_message_at = now(), last_direction = 'out' WHERE id = $1`,
    [conversation.id]
  );
  return { ok: result.ok, skipped: result.skipped, error: result.error, messageId: ins.rows[0].id };
}

/** Kirim laporan/pesan ke nomor yang belum tentu punya percakapan. */
export async function sendToPhone(
  phoneRaw: string,
  body: string,
  opts: { sentBy?: string | null; purpose?: string; createInternalContact?: boolean } = {}
): Promise<SendLogResult & { conversationId: string }> {
  const phone = normalizeWaPhone(phoneRaw);
  const contact = await getOrCreateContact(phone, null);
  if (opts.createInternalContact && contact.contact_type === 'unknown') {
    await query(`UPDATE wa_contacts SET contact_type = 'internal', notes = COALESCE(notes, 'Penerima laporan terjadwal WhatsApp') WHERE id = $1`, [contact.id]);
  }
  const conversation = await getOrCreateConversation(contact);
  const res = await sendAndLog(conversation, body, { sentBy: opts.sentBy, purpose: opts.purpose ?? 'report' });
  return { ...res, conversationId: conversation.id };
}

/** Beri tahu manusia (via email) bahwa ada pesan WhatsApp yang perlu dijawab. */
export async function notifyHuman(
  conversationId: string,
  phone: string,
  contactName: string | null,
  body: string,
  reason = 'Pesan perlu dijawab manusia.'
): Promise<void> {
  try {
    const settings = await getSettings();
    const to = settings.email || process.env.ADMIN_EMAIL || 'admin@workshopsakira.com';
    const who = contactName ? `${contactName} (${waPhoneDisplay(phone)})` : waPhoneDisplay(phone);
    const text = [
      reason,
      '',
      `Dari : ${who}`,
      `Pesan: ${body.slice(0, 1000)}`,
      '',
      `Balas dari aplikasi: ${appUrl()}/whatsapp/${conversationId}`,
    ].join('\n');
    await sendMail({
      to,
      subject: `[WhatsApp] Perlu dijawab: ${who}`,
      text,
      referenceType: 'wa_conversation',
      referenceId: conversationId,
    });
  } catch (err) {
    log.warn('notifikasi WA ke email gagal', { error: err instanceof Error ? err.message : String(err) });
  }
}

/** Ringkas payload draft menjadi baris-baris "Label: nilai" untuk ditampilkan. */
export function draftPayloadRows(draftType: string, payload: Record<string, unknown>): Array<[string, string]> {
  const rp = (v: unknown) => `Rp ${Math.round(Number(v) || 0).toLocaleString('id-ID')}`;
  const s = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
  switch (draftType) {
    case 'stock_adjustment':
      return [
        ['Item', `${s(payload.item_code)} — ${s(payload.item_name)}`],
        ['Arah', payload.direction === 'in' ? 'Masuk (+)' : 'Keluar (−)'],
        ['Kuantitas', `${s(payload.quantity)} ${s(payload.unit)}`],
        ...(payload.direction === 'in'
          ? ([['Harga satuan', rp(payload.unit_cost)], ['Total nilai', rp(Number(payload.quantity) * Number(payload.unit_cost))]] as Array<[string, string]>)
          : []),
        ['Tanggal', s(payload.move_date)],
        ['Catatan', s(payload.notes)],
      ];
    case 'direct_cost':
      return [
        ['Proyek', `${s(payload.project_code)} — ${s(payload.project_name)}`],
        ['Kategori', s(payload.category)],
        ['Deskripsi', s(payload.description)],
        ['Jumlah', rp(payload.amount)],
        ['Sumber dana', s(payload.paid_from)],
        ['Tanggal', s(payload.cost_date)],
        ['Referensi', s(payload.reference)],
      ];
    case 'site_report':
      return [
        ['Proyek', `${s(payload.project_code)} — ${s(payload.project_name)}`],
        ['Tanggal laporan', s(payload.report_date)],
        ['Pekerjaan', s(payload.work_done)],
        ['Progres', `${s(payload.progress_percent)}%`],
        ['Jumlah pekerja', s(payload.workers_count)],
        ['Cuaca', s(payload.weather)],
        ['Kendala', s(payload.issues)],
      ];
    case 'survey':
      return [
        ['Lead / Proyek', s(payload.lead_number ?? payload.project_code)],
        ['Lokasi', s(payload.location)],
        ['Jenis struktur', s(payload.structure_type)],
        ['Dimensi', `${s(payload.width_m)} × ${s(payload.length_m)} × ${s(payload.height_m)} m`],
        ['Luas', `${Number(payload.width_m || 0) * Number(payload.length_m || 0)} m²`],
        ['Kontak', s(payload.contact_name)],
        ['Tanggal survei', s(payload.survey_date)],
        ['Catatan', s(payload.notes)],
      ];
    case 'lead':
      return [
        ['Kontak', s(payload.contact_name)],
        ['Telepon', s(payload.phone)],
        ['Kebutuhan', s(payload.inquiry_text)],
        ['Estimasi nilai', payload.estimated_value ? rp(payload.estimated_value) : '—'],
      ];
    default:
      return Object.entries(payload).map(([k, v]) => [k, s(v)]);
  }
}

export function todayJakarta(): string {
  return todayIso();
}

export { waConfigured };
