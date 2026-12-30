/**
 * Pipeline pesan masuk WhatsApp:
 *   1. Parse payload webhook WAHA (abaikan fromMe, grup, status, channel).
 *   2. Simpan kontak/percakapan/pesan (idempoten per wa_message_id).
 *   3. Klasifikasi intent (aturan deterministik + AI lokal opsional).
 *   4. Jawab otomatis pertanyaan data (khusus Owner terverifikasi), ATAU buat draft
 *      yang menunggu persetujuan manusia, ATAU eskalasi ke manusia.
 *
 * Prinsip keamanan: data internal (stok, piutang, utang, biaya, laporan) hanya
 * dijawab otomatis untuk Owner terverifikasi. Perubahan data selalu lewat draft.
 */
import { query } from '../lib/db';
import { appUrl, getSettings } from '../lib/config';
import { log } from '../lib/logger';
import { aiChatText, aiLocalConfigured } from '../lib/ai-local';
import { getStockBalances } from './stock';
import { computeProjectSummary } from './projects';
import { getArAging, getApAging, buildDigest, digestToText, type AgingReport } from './reports';
import {
  classifyWaMessage,
  parseMoneyId,
  parseNumberId,
  extractAmountFromText,
  extractUnitCostFromText,
  extractQuantityFromText,
  normalizeCategory,
  normalizePaidFrom,
  normalizeStructureType,
  type ParsedMessage,
  type WaIntent,
} from './wa-ai';
import { projectStatusLabel, resolveItemFromText, resolveProjectFromText } from './wa-resolve';
import {
  createDraftRecord,
  getOrCreateContact,
  getOrCreateConversation,
  normalizeWaPhone,
  notifyHuman,
  sendAndLog,
  waPhoneDisplay,
  type WaContact,
  type WaConversation,
} from './wa-store';
import { DRAFT_TYPE_LABEL } from './wa-drafts';
import { ownerQuestion, ownerAnswer, verifiedOwner } from './wa-owner';
import { customerReply } from './wa-customer';
import { processStaffCommand } from './wa-staff';
import { applyInboundReply } from './crm-inbox';
import { todayIso } from '../server/http';

/* ============================== tipe & util ============================== */

export interface WahaInbound {
  waMessageId: string;
  phone: string;
  fromJid: string;
  body: string;
  msgType: string;
  pushName: string | null;
  timestamp: Date;
  raw: Record<string, unknown>;
}

interface InboundMessage extends WahaInbound {
  messageDbId: string;
}

export interface IngestResult {
  ok: boolean;
  duplicate?: boolean;
  ignored?: boolean;
  reason?: string;
  conversationId?: string;
  messageId?: string;
  status?: string;
  intent?: string;
  error?: string;
}

interface Outcome {
  status: 'answered_ai' | 'drafted' | 'needs_human';
  intent: WaIntent;
  confidence: number;
  /** Untuk answered_ai/drafted: teks yang dikirim. Untuk needs_human: saran balasan (tidak dikirim). */
  reply?: string;
  draftId?: string;
  draftNumber?: string;
  draftType?: string;
  handoffReason?: string;
  aiMeta?: Record<string, unknown>;
}

const READONLY_INTENTS = new Set<WaIntent>([
  'stock_check',
  'project_status',
  'ar_check',
  'ap_check',
  'cost_report',
  'report_request',
]);

const CATEGORY_LABEL: Record<string, string> = {
  subkon: 'Subkon',
  transport: 'Transport',
  sewa_alat: 'Sewa alat',
  consumable: 'Consumable',
  lainnya: 'Lainnya',
};

const PAID_LABEL: Record<string, string> = {
  bank: 'transfer/bank',
  cash: 'kas/tunai',
  utang: 'utang',
};

const STRUCT_LABEL: Record<string, string> = {
  kanopi: 'Kanopi',
  rak: 'Rak',
  baja_ringan: 'Baja ringan',
  baja_berat: 'Baja berat',
  lainnya: 'Lainnya',
};

function str(v: unknown): string {
  return String(v ?? '').trim();
}

function rp(n: unknown): string {
  return `Rp ${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;
}

function qtyText(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toLocaleString('id-ID', { maximumFractionDigits: 3 });
}

function validDateOrToday(v: unknown): string {
  const s = str(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : todayIso();
}

/* ============================== parse webhook WhatsApp ============================== */

/** Uraikan payload Evolution API atau WAHA. Mengembalikan null untuk event yang diabaikan. */
export function parseWahaWebhook(rawInput: unknown): WahaInbound | null {
  if (!rawInput || typeof rawInput !== 'object') return null;
  const raw = rawInput as Record<string, unknown>;
  const event = typeof raw.event === 'string' ? raw.event : null;
  const evolutionEvent = event?.toUpperCase().replace('.', '_') === 'MESSAGES_UPSERT';
  if (
    event &&
    !['message', 'message.any', 'message.received'].includes(event) &&
    !evolutionEvent
  ) return null;
  const p = (
    evolutionEvent && raw.data && typeof raw.data === 'object'
      ? raw.data
      : raw.payload && typeof raw.payload === 'object'
        ? raw.payload
        : raw
  ) as Record<string, any>;

  if (p.fromMe === true || p.key?.fromMe === true) return null;
  let jid = String((evolutionEvent ? p.key?.remoteJid : p.from) ?? p.key?.remoteJid ?? p.from ?? '');
  if (!jid) return null;
  if (
    jid === 'status@broadcast' ||
    jid.endsWith('@g.us') ||
    jid.endsWith('@broadcast') ||
    jid.endsWith('@newsletter')
  ) {
    return null;
  }
  if (jid.endsWith('@lid')) {
    const alt = [p.key?.remoteJidAlt, p.key?.senderPn, p._data?.key?.remoteJidAlt,
      p._data?.participantAlt, p._data?.senderPn, p.participantAlt, p.senderPn]
      .find(value => typeof value === 'string' && /^\d{6,16}(:\d+)?@(c\.us|s\.whatsapp\.net)$/.test(value));
    if (alt) jid = alt;
    else {
      log.warn('WAHA @lid tanpa nomor alternatif', { waId: typeof p.id === 'string' ? p.id : p.id?._serialized });
      return null;
    }
  }
  const phone = jid.split('@')[0].split(':')[0];
  if (!phone || !/^\d{6,16}$/.test(phone)) return null;

  const idObj = evolutionEvent ? p.key?.id ?? p.id : p.id ?? p.key?.id;
  const waMessageId =
    typeof idObj === 'string' ? idObj : String(idObj?._serialized ?? p.key?.id ?? '');
  let message = p.message && typeof p.message === 'object' ? p.message : {};
  for (let depth = 0; depth < 5; depth++) {
    const inner = (message.ephemeralMessage ?? message.viewOnceMessage ??
      message.viewOnceMessageV2 ?? message.documentWithCaptionMessage)?.message;
    if (!inner || typeof inner !== 'object') break;
    message = inner;
  }
  const body = String(
    p.body ??
      p.text ??
      p.caption ??
      message.conversation ??
      message.extendedTextMessage?.text ??
      message.imageMessage?.caption ??
      message.videoMessage?.caption ??
      message.documentMessage?.caption ??
      ''
  ).trim();
  const msgType = String(p.type ?? p.messageType ?? p._data?.type ?? 'chat').toLowerCase();
  const pushNameRaw = p._data?.notifyName ?? p._data?.pushName ?? p.pushName ?? p.notifyName ?? null;
  const pushName = typeof pushNameRaw === 'string' && pushNameRaw.trim() ? pushNameRaw.trim().slice(0, 120) : null;

  let timestamp = new Date();
  const timestampValue = Number(p.timestamp ?? p.messageTimestamp);
  if (Number.isFinite(timestampValue) && timestampValue > 0) {
    timestamp = new Date(timestampValue < 1e12 ? timestampValue * 1000 : timestampValue);
  }

  return {
    waMessageId: waMessageId || `waha-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    phone,
    fromJid: jid,
    body,
    msgType,
    pushName,
    timestamp,
    raw: p,
  };
}

/* ============================== teks bantuan & jawaban ============================== */

function helpText(isInternal: boolean, name: string): string {
  const sapaan = name ? `Halo ${name.split(/\s+/)[0]}` : 'Halo';
  if (!isInternal) {
    return [
      `${sapaan}, terima kasih telah menghubungi Workshop Sakira (CV. Satria Kirana).`,
      'Untuk permintaan penawaran, tuliskan kebutuhan Anda (jenis pekerjaan, lokasi, ukuran bila ada). Tim kami akan menindaklanjuti.',
      'Pesan Anda tercatat dan dibalas oleh petugas kami pada jam kerja.',
    ].join('\n');
  }
  return [
    `${sapaan}, saya asisten WhatsApp Workshop Sakira. Perintah yang bisa Anda kirim:`,
    '• Cek stok: "cek stok KAWAT-LAS-LB52"',
    '• Stok masuk: "stok masuk KAWAT-LAS-LB52 10 @ 25000"',
    '• Stok keluar: "stok keluar KAWAT-LAS-LB52 2 untuk PRJ-2026-001"',
    '• Biaya proyek: "biaya transport Rp 150.000 proyek PRJ-2026-001"',
    '• Laporan lapangan: "laporan lapangan PRJ-2026-001 progres 60%, pekerjaan: pemasangan rangka, 4 pekerja, cuaca cerah"',
    '• Survei: "survei lokasi Cibinong, kanopi 6x8x3 m"',
    '• Cek piutang: "cek piutang" · cek utang: "cek utang supplier"',
    '• Status/biaya proyek: "status proyek PRJ-2026-001" · "biaya proyek PRJ-2026-001"',
    '• Laporan manajemen: "laporan hari ini"',
    '',
    'Data stok, biaya, lapangan, survei, dan lead dari WhatsApp dicatat sebagai DRAFT dan baru mengubah data setelah disetujui petugas di aplikasi.',
  ].join('\n');
}

async function stockCheckAnswer(text: string, data: Record<string, unknown>): Promise<{ reply: string; aiMeta?: Record<string, unknown> }> {
  const res = await resolveItemFromText(text, str(data.item_query) || null);
  if (!res.item && res.ambiguous) {
    return {
      reply: [
        'Item yang dimaksud belum jelas. Mohon sebutkan kode item, misalnya:',
        ...res.candidates.map((c) => `• ${c.code} — ${c.name}`),
      ].join('\n'),
      aiMeta: { ambiguous: true, candidates: res.candidates.map((c) => c.code) },
    };
  }
  if (!res.item) {
    return { reply: 'Item tidak ditemukan di master barang. Mohon sebutkan kode item yang benar (contoh: KAWAT-LAS-LB52).' };
  }
  const item = res.item;
  const balances = (await getStockBalances({ itemId: item.id })).filter((b) => b.quantity !== 0 || b.low || b.minStock > 0);
  const lines: string[] = [`📦 Stok ${item.code} — ${item.name}`];
  let totalValue = 0;
  if (!balances.length) {
    lines.push(`• Gudang: 0 ${item.unit} (min ${Number(item.min_stock ?? 0)}) — KOSONG`);
  } else {
    for (const b of balances) {
      const status = b.quantity <= 0 ? 'KOSONG' : b.low ? 'MENIPIS' : 'AMAN';
      lines.push(`• ${b.warehouseName || 'Gudang'}: ${qtyText(b.quantity)} ${item.unit} (min ${qtyText(b.minStock)}) — ${status}`);
      totalValue += b.value;
    }
  }
  if (totalValue > 0) lines.push('', `Nilai persediaan: ${rp(totalValue)}`);
  return { reply: lines.join('\n'), aiMeta: { item_id: item.id, item_code: item.code } };
}

async function projectListHint(): Promise<string> {
  const rows = (
    await query<{ project_code: string; name: string }>(
      `SELECT project_code, name FROM projects WHERE status IN ('active','on_hold') ORDER BY created_at DESC LIMIT 8`
    )
  ).rows;
  if (!rows.length) return 'Belum ada proyek aktif. Sebutkan kode proyek yang benar.';
  return `Sebutkan kode proyek, misalnya:\n${rows.map((r) => `• ${r.project_code} — ${r.name}`).join('\n')}`;
}

async function projectStatusAnswer(text: string, data: Record<string, unknown>): Promise<{ reply: string; aiMeta?: Record<string, unknown> }> {
  const res = await resolveProjectFromText(text, str(data.project_code) || null);
  if (!res.item) {
    if (res.ambiguous) {
      return {
        reply: `Proyek yang dimaksud belum jelas. Mohon sebutkan kode proyek:\n${res.candidates.map((p) => `• ${p.project_code} — ${p.name}`).join('\n')}`,
      };
    }
    return { reply: `Proyek tidak ditemukan. ${await projectListHint()}` };
  }
  const p = res.item;
  const s = await computeProjectSummary(p.id);
  if (!s) return { reply: 'Data proyek tidak ditemukan.' };
  const flag = s.flag === 'risk' ? 'RISIKO RUGI' : s.flag === 'watch' ? 'PANTAU' : 'AMAN';
  const reply = [
    `🏗️ Proyek ${s.projectCode} — ${s.projectName}`,
    `Status: ${projectStatusLabel(p.status)} | Progres: ${s.progressPercent}%`,
    `Nilai kontrak (DPP): ${rp(s.contractDpp)}`,
    `Sudah ditagih: ${rp(s.billedDpp)} | Diterima: ${rp(s.collected)} | Sisa tagihan: ${rp(s.outstanding)}`,
    `Biaya aktual: ${rp(s.actualCost)} | EAC: ${rp(s.eac)}`,
    `Proyeksi margin: ${s.forecastMarginPercent}% (${flag})`,
  ].join('\n');
  return { reply, aiMeta: { project_id: p.id, project_code: p.project_code } };
}

function agingText(report: AgingReport, title: string, partyLabel: string): string {
  const b = report.buckets;
  if (b.total <= 0) return `${title} per ${report.today}: tidak ada saldo terbuka.`;
  const lines = [
    `${title} per ${report.today}`,
    `Total outstanding: ${rp(b.total)}`,
    `• Belum jatuh tempo: ${rp(b.current)}`,
    `• 1–30 hari: ${rp(b.d1_30)} | 31–60 hari: ${rp(b.d31_60)}`,
    `• 61–90 hari: ${rp(b.d61_90)} | >90 hari: ${rp(b.gt90)}`,
  ];
  const overdue = report.rows.filter((r) => r.outstanding > 0 && r.daysOverdue > 0);
  if (overdue.length) {
    lines.push('', `Lewat jatuh tempo (${partyLabel}):`);
    for (const r of overdue.slice(0, 8)) {
      lines.push(`• ${r.number} — ${r.party}: ${rp(r.outstanding)} (lewat ${r.daysOverdue} hari)`);
    }
    if (overdue.length > 8) lines.push(`… dan ${overdue.length - 8} dokumen lain.`);
  }
  return lines.join('\n');
}

async function costReportAnswer(text: string, data: Record<string, unknown>): Promise<{ reply: string; aiMeta?: Record<string, unknown> }> {
  const res = await resolveProjectFromText(text, str(data.project_code) || null);
  if (!res.item) {
    if (res.ambiguous) {
      return {
        reply: `Proyek yang dimaksud belum jelas. Mohon sebutkan kode proyek:\n${res.candidates.map((p) => `• ${p.project_code} — ${p.name}`).join('\n')}`,
      };
    }
    return { reply: `Proyek tidak ditemukan. ${await projectListHint()}` };
  }
  const p = res.item;
  const s = await computeProjectSummary(p.id);
  if (!s) return { reply: 'Data proyek tidak ditemukan.' };
  const flag = s.flag === 'risk' ? 'RISIKO RUGI' : s.flag === 'watch' ? 'PANTAU' : 'AMAN';
  const reply = [
    `💼 Biaya & margin ${s.projectCode} — ${s.projectName}`,
    `Status: ${projectStatusLabel(p.status)} | Progres: ${s.progressPercent}%`,
    `Nilai kontrak (DPP): ${rp(s.contractDpp)}`,
    `Biaya aktual: ${rp(s.actualCost)}`,
    `• Material: ${rp(s.actualMaterial)} | Upah: ${rp(s.actualLabor)}`,
    `• Biaya langsung: ${rp(s.actualDirect)} | Rework NCR: ${rp(s.actualNcr)}`,
    `EAC (proyeksi biaya akhir): ${rp(s.eac)}`,
    `Proyeksi laba: ${rp(s.forecastProfit)} (margin ${s.forecastMarginPercent}%)`,
    `Penanda: ${flag}`,
  ].join('\n');
  return { reply, aiMeta: { project_id: p.id, project_code: p.project_code } };
}

async function reportAnswer(): Promise<{ reply: string; aiMeta?: Record<string, unknown> }> {
  const [settings, digest] = await Promise.all([getSettings(), buildDigest()]);
  return { reply: digestToText(digest, settings.companyName) };
}

export async function readonlyAnswer(intent: WaIntent, text: string, data: Record<string, unknown>): Promise<{ reply: string; aiMeta?: Record<string, unknown> }> {
  switch (intent) {
    case 'stock_check':
      return stockCheckAnswer(text, data);
    case 'project_status':
      return projectStatusAnswer(text, data);
    case 'ar_check':
      return { reply: agingText(await getArAging(todayIso()), 'Ringkasan piutang (AR)', 'pelanggan') };
    case 'ap_check':
      return { reply: agingText(await getApAging(todayIso()), 'Ringkasan utang (AP)', 'supplier') };
    case 'cost_report':
      return costReportAnswer(text, data);
    case 'report_request':
      return reportAnswer();
    default:
      return { reply: helpText(true, '') };
  }
}

/* ============================== saran AI untuk manusia ============================== */

async function aiSuggestion(text: string, contact: WaContact): Promise<string | undefined> {
  if (!aiLocalConfigured()) return undefined;
  try {
    const out = await aiChatText(
      'Kamu customer service CV. Satria Kirana / Workshop Sakira (bengkel las & konstruksi baja di Cibinong, Bogor). Tulis DRAFT saran balasan WhatsApp berbahasa Indonesia yang sopan dan singkat (maks 3 kalimat). Jangan mengarang harga, stok, jadwal, atau data internal; sampaikan bahwa petugas akan mengecek/menindaklanjuti. Balas hanya teks pesan tanpa tanda kutip.',
      `Nama pengirim: ${contact.name ?? 'tidak diketahui'} (tipe kontak: ${contact.contact_type}).\nPesan: ${text.slice(0, 1500)}`,
      220
    );
    return out ?? undefined;
  } catch {
    return undefined;
  }
}

/* ============================== dispatcher intent ============================== */

function handoff(base: { intent: WaIntent; confidence: number }, reason: string, suggestion?: string): Outcome {
  return { ...base, status: 'needs_human', handoffReason: reason, reply: suggestion };
}

function extractDims(text: string): [number | null, number | null, number | null] {
  const m = text.match(
    /(\d+(?:[.,]\d+)?)\s*(?:m|meter)?\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(?:m|meter)?(?:\s*[x×*]\s*(\d+(?:[.,]\d+)?))?/i
  );
  if (!m) return [null, null, null];
  return [parseNumberId(m[1]), parseNumberId(m[2]), m[3] ? parseNumberId(m[3]) : null];
}

function extractLocation(text: string): string {
  const loc = text.match(/\blokasi\s*[:=]?\s*([^,\n]+)/i);
  if (loc && loc[1].trim()) return loc[1].trim().slice(0, 200);
  const di = text.match(/\bdi\s+([^,\n]+?)(?=\s*,|\s+(?:kanopi|rak|baja|ukuran|dengan|untuk)\b|\s+\d+(?:[.,]\d+)?\s*(?:m|meter)?\s*[x×*]|$)/i);
  if (di && di[1].trim()) return di[1].trim().slice(0, 200);
  return '';
}

async function draftAndReply(
  base: { intent: WaIntent; confidence: number },
  msg: InboundMessage,
  contact: WaContact,
  conv: WaConversation,
  opts: { draftType: string; summary: string; payload: Record<string, unknown>; aiNotes?: string; reply: string }
): Promise<Outcome> {
  const d = await createDraftRecord({
    draftType: opts.draftType,
    summary: opts.summary,
    payload: opts.payload,
    aiNotes: opts.aiNotes ?? null,
    conversationId: conv.id,
    messageId: msg.messageDbId,
    contactId: contact.id,
    phone: contact.phone,
  });
  const reply = opts.reply.replace('{nomor}', d.draft_number);
  return {
    ...base,
    status: 'drafted',
    draftId: d.id,
    draftNumber: d.draft_number,
    draftType: opts.draftType,
    reply,
    aiMeta: { draft_id: d.id, draft_number: d.draft_number, draft_type: opts.draftType },
  };
}

async function dispatchMessage(msg: InboundMessage, contact: WaContact, conv: WaConversation, parsed: ParsedMessage): Promise<Outcome> {
  const { intent, confidence } = parsed;
  const data = parsed.data ?? {};
  const text = msg.body;
  const base = { intent, confidence };
  const isInternal = contact.contact_type === 'internal';
  const isKnown = contact.contact_type !== 'unknown';
  const displayName = contact.name ?? msg.pushName ?? '';
  const today = todayIso();

  if (intent === 'help') {
    return { ...base, status: 'answered_ai', reply: helpText(isInternal, displayName) };
  }
  if (intent === 'smalltalk') {
    return { ...base, status: 'answered_ai', reply: 'Sama-sama 🙏 Ada lagi yang bisa dibantu?' };
  }

  // Laporan hanya boleh keluar melalui jalur Owner yang terverifikasi.
  if (READONLY_INTENTS.has(intent)) {
    return handoff(base, 'Pertanyaan data ERP memerlukan akses Owner.');
  }

  // ---------- Intent data (draft) ----------
  if (!isKnown && intent !== 'lead') {
    return handoff(
      base,
      'Nomor belum dikenal. Petakan kontak di menu WhatsApp → Kontak, atau balas manual.',
      await aiSuggestion(text, contact)
    );
  }

  const srcNote = `Sumber: WhatsApp (${parsed.source}). Draft wajib disetujui manusia di aplikasi.`;

  if (intent === 'stock_adjustment') {
    let direction: 'in' | 'out' | null =
      data.direction === 'in' || data.direction === 'out' ? (data.direction as 'in' | 'out') : null;
    if (!direction) {
      if (/\b(masuk|terima|datang|diterima|beli|membeli)\b/i.test(text)) direction = 'in';
      else if (/\b(keluar|pakai|dipakai|pemakaian|rusak|hilang|waste)\b/i.test(text)) direction = 'out';
    }
    const qtyParsed = data.quantity !== undefined && data.quantity !== null && data.quantity !== '' ? parseNumberId(data.quantity) : null;
    const qty = qtyParsed && qtyParsed > 0 ? qtyParsed : extractQuantityFromText(text) ?? 0;
    const itemRes = await resolveItemFromText(text, str(data.item_query) || null);
    const unitCost = direction === 'in' ? parseMoneyId(data.unit_cost) ?? extractUnitCostFromText(text) : null;
    const missing: string[] = [];
    if (!direction) missing.push('arah (masuk/keluar)');
    if (!qty) missing.push('jumlah');
    if (!itemRes.item) {
      missing.push(
        itemRes.ambiguous ? `item (mungkin: ${itemRes.candidates.map((c) => c.code).join(', ')})` : 'nama/kode item'
      );
    }
    if (direction === 'in' && (!unitCost || unitCost <= 0)) missing.push('harga satuan (mis. @ 25000)');
    if (missing.length) {
      const contoh = direction === 'out' ? 'stok keluar KAWAT-LAS-LB52 2 untuk PRJ-2026-001' : 'stok masuk KAWAT-LAS-LB52 10 @ 25000';
      return {
        ...base,
        status: 'answered_ai',
        reply: `Laporan stok belum lengkap: ${missing.join(', ')}.\nContoh format: "${contoh}".`,
        aiMeta: { missing, item_ambiguous: itemRes.ambiguous, source: parsed.source },
      };
    }
    const item = itemRes.item!;
    let project: { id: string; project_code: string; name: string } | null = null;
    if (direction === 'out') {
      const prjRes = await resolveProjectFromText(text, str(data.project_code) || null);
      if (prjRes.item) project = { id: prjRes.item.id, project_code: prjRes.item.project_code, name: prjRes.item.name };
    }
    const cost = direction === 'in' ? unitCost ?? 0 : null;
    const payload = {
      item_id: item.id,
      item_code: item.code,
      item_name: item.name,
      unit: item.unit,
      direction,
      quantity: qty,
      unit_cost: cost,
      move_date: today,
      notes: str(data.notes) || text.slice(0, 300),
      project_id: project?.id ?? null,
      project_code: project?.project_code ?? null,
      project_name: project?.name ?? null,
    };
    const summary = `Stok ${direction === 'in' ? 'masuk' : 'keluar'} ${item.code} ${qtyText(qty)} ${item.unit}${direction === 'in' ? ` @ ${rp(cost)}` : ''}${project ? ` → ${project.project_code}` : ''}`;
    return draftAndReply(base, msg, contact, conv, {
      draftType: 'stock_adjustment',
      summary,
      payload,
      aiNotes: `${srcNote} ${direction === 'out' ? 'Harga pokok keluar memakai rata-rata bergerak.' : `Total nilai ${rp(qty * (cost ?? 0))}.`}`,
      reply: 'Draft {nomor} dibuat: ' + summary + '. Menunggu persetujuan petugas di aplikasi.',
    });
  }

  if (intent === 'direct_cost') {
    const amount = parseMoneyId(data.amount) ?? extractAmountFromText(text) ?? 0;
    const prjRes = await resolveProjectFromText(text, str(data.project_code) || null);
    const category = normalizeCategory(data.category, text);
    const paidFrom = normalizePaidFrom(data.paid_from, text);
    const missing: string[] = [];
    if (!prjRes.item) {
      missing.push(
        prjRes.ambiguous ? `proyek (mungkin: ${prjRes.candidates.map((p) => p.project_code).join(', ')})` : 'kode proyek'
      );
    }
    if (amount <= 0) missing.push('jumlah rupiah');
    if (missing.length) {
      return {
        ...base,
        status: 'answered_ai',
        reply: `Laporan biaya belum lengkap: ${missing.join(', ')}.\nContoh format: "biaya transport Rp 150.000 proyek ${prjRes.candidates[0]?.project_code ?? 'PRJ-2026-001'}".`,
        aiMeta: { missing, project_ambiguous: prjRes.ambiguous, source: parsed.source },
      };
    }
    const project = prjRes.item!;
    const description = str(data.description) || text.slice(0, 250);
    const payload = {
      project_id: project.id,
      project_code: project.project_code,
      project_name: project.name,
      category,
      description,
      amount,
      paid_from: paidFrom,
      cost_date: validDateOrToday(data.cost_date),
      reference: str(data.reference) || null,
      notes: text.slice(0, 300),
    };
    const summary = `Biaya ${CATEGORY_LABEL[category] ?? category} ${rp(amount)} — ${project.project_code} (${PAID_LABEL[paidFrom] ?? paidFrom})`;
    return draftAndReply(base, msg, contact, conv, {
      draftType: 'direct_cost',
      summary,
      payload,
      aiNotes: srcNote,
      reply: 'Draft {nomor} dibuat: ' + summary + '. Menunggu persetujuan petugas di aplikasi.',
    });
  }

  if (intent === 'site_report') {
    const prjRes = await resolveProjectFromText(text, str(data.project_code) || null);
    const workDone = str(data.work_done) || text.slice(0, 500);
    let progress = data.progress_percent !== undefined && data.progress_percent !== null ? parseNumberId(data.progress_percent) : null;
    if (progress === null) {
      const m = text.match(/\b(?:progres|progress)\s*(?:pekerjaan|lapangan|harian)?\s*[:=]?\s*(\d{1,3})\s*%/i);
      if (m) progress = Number(m[1]);
    }
    if (progress === null && prjRes.item) progress = Number(prjRes.item.progress_percent ?? 0);
    progress = Math.min(100, Math.max(0, Math.round(progress ?? 0)));
    const workersMatch = text.match(/\b(\d{1,3})\s*(?:orang|pekerja|tukang)\b/i);
    const workers = Math.max(0, Math.round(parseNumberId(data.workers_count) ?? (workersMatch ? Number(workersMatch[1]) : 0)));
    const weather = str(data.weather) || text.match(/\bcuaca\s*[:=]?\s*(cerah|mendung|hujan(?:\s+ringan|\s+lebat)?|berawan|panas)\b/i)?.[1] || null;
    const issues = str(data.issues) || text.match(/\bkendala\s*[:=]?\s*([^.\n]+)/i)?.[1]?.trim() || null;
    const missing: string[] = [];
    if (!prjRes.item) {
      missing.push(
        prjRes.ambiguous ? `proyek (mungkin: ${prjRes.candidates.map((p) => p.project_code).join(', ')})` : 'kode proyek'
      );
    }
    if (!workDone) missing.push('uraian pekerjaan');
    if (missing.length) {
      return {
        ...base,
        status: 'answered_ai',
        reply: `Laporan lapangan belum lengkap: ${missing.join(', ')}.\nContoh format: "laporan lapangan ${prjRes.candidates[0]?.project_code ?? 'PRJ-2026-001'} progres 60%, pekerjaan: pemasangan rangka, 4 pekerja, cuaca cerah".`,
        aiMeta: { missing, project_ambiguous: prjRes.ambiguous, source: parsed.source },
      };
    }
    const project = prjRes.item!;
    const payload = {
      project_id: project.id,
      project_code: project.project_code,
      project_name: project.name,
      report_date: validDateOrToday(data.report_date),
      work_done: workDone,
      progress_percent: progress,
      workers_count: workers,
      weather,
      issues,
      notes: text.slice(0, 300),
    };
    const summary = `Laporan lapangan ${project.project_code} — progres ${progress}%`;
    return draftAndReply(base, msg, contact, conv, {
      draftType: 'site_report',
      summary,
      payload,
      aiNotes: srcNote,
      reply: 'Draft {nomor} dibuat: ' + summary + '. Menunggu persetujuan petugas di aplikasi.',
    });
  }

  if (intent === 'survey') {
    const [dW, dL, dH] = extractDims(text);
    const width = parseNumberId(data.width_m) ?? dW;
    const length = parseNumberId(data.length_m) ?? dL;
    const height = parseNumberId(data.height_m) ?? dH;
    const location = str(data.location) || extractLocation(text);
    const missing: string[] = [];
    if (!location) missing.push('lokasi');
    if (!width || !length || !height) missing.push('ukuran panjang × lebar × tinggi (mis. 6x8x3 m)');
    if (missing.length) {
      return {
        ...base,
        status: 'answered_ai',
        reply: `Laporan survei belum lengkap: ${missing.join(', ')}.\nContoh format: "survei lokasi Cibinong, kanopi 6x8x3 m".`,
        aiMeta: { missing, source: parsed.source },
      };
    }
    const structure = normalizeStructureType(data.structure_type, text);
    const payload = {
      location,
      structure_type: structure,
      width_m: width,
      length_m: length,
      height_m: height,
      survey_date: validDateOrToday(data.survey_date),
      notes: str(data.notes) || text.slice(0, 500),
      contact_name: str(data.contact_name) || contact.name || null,
      phone: contact.phone,
      inquiry_text: str(data.inquiry_text) || text.slice(0, 400),
      lead_id: null,
    };
    const summary = `Survei ${location} — ${STRUCT_LABEL[structure] ?? structure} ${width}×${length}×${height} m`;
    return draftAndReply(base, msg, contact, conv, {
      draftType: 'survey',
      summary,
      payload,
      aiNotes: srcNote,
      reply: 'Draft {nomor} dibuat: ' + summary + '. Menunggu persetujuan petugas di aplikasi.',
    });
  }

  if (intent === 'lead') {
    const inquiry = str(data.inquiry_text) || text;
    if (inquiry.trim().length < 5) {
      return {
        ...base,
        status: 'answered_ai',
        reply: 'Mohon tuliskan kebutuhan proyek Anda (jenis pekerjaan, lokasi, dan ukuran bila ada) agar tim kami dapat menindaklanjuti.',
        aiMeta: { missing: ['kebutuhan'], source: parsed.source },
      };
    }
    const contactName = str(data.contact_name) || contact.name || msg.pushName || null;
    const payload = {
      contact_name: contactName,
      phone: contact.phone,
      inquiry_text: inquiry.slice(0, 1000),
      estimated_value: parseMoneyId(data.estimated_value),
    };
    const summary = `Lead baru dari ${contactName ?? waPhoneDisplay(contact.phone)}: ${inquiry.slice(0, 90)}`;
    const reply = isKnown
      ? `Draft {nomor} dibuat: ${summary.slice(0, 140)}. Menunggu persetujuan petugas di aplikasi.`
      : 'Terima kasih, permintaan Anda sudah kami catat ({nomor}) dan akan ditindaklanjuti tim Workshop Sakira.';
    return draftAndReply(base, msg, contact, conv, {
      draftType: 'lead',
      summary,
      payload,
      aiNotes: `${srcNote}${parsed.source === 'ai' ? ' Klasifikasi oleh AI lokal.' : ''}`,
      reply,
    });
  }

  // ---------- Belum dikenali → eskalasi ke manusia ----------
  if (intent === 'other') {
    const alasan = isKnown
      ? 'Pesan belum dapat diproses otomatis — perlu dijawab manusia.'
      : 'Pesan dari nomor belum dikenal — petakan kontak atau balas manual.';
    return handoff(base, alasan, await aiSuggestion(text, contact));
  }

  return handoff(base, `Intent ${intent} belum ditangani otomatis.`, await aiSuggestion(text, contact));
}

/* ============================== ingestion ============================== */

export async function ingestWahaMessage(msg: WahaInbound): Promise<IngestResult> {
  const phone = normalizeWaPhone(msg.phone);
  if (!phone) return { ok: false, ignored: true, reason: 'Nomor WhatsApp tidak valid.' };

  const existing = await query<{ id: string }>(`SELECT id FROM wa_messages WHERE wa_message_id = $1`, [msg.waMessageId]);
  if (existing.rows[0]) return { ok: true, duplicate: true, messageId: existing.rows[0].id };

  const contact = await getOrCreateContact(phone, msg.pushName);
  const conv = await getOrCreateConversation(contact);

  const ins = await query<{ id: string }>(
    `INSERT INTO wa_messages (conversation_id, direction, wa_message_id, from_phone, body, msg_type, status, ai_meta)
     VALUES ($1,'in',$2,$3,$4,$5,'received',$6::jsonb)
     ON CONFLICT (wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING
     RETURNING id`,
    [conv.id, msg.waMessageId, phone, msg.body, msg.msgType, JSON.stringify({ wa_timestamp: msg.timestamp.toISOString() })]
  );
  if (!ins.rows[0]) return { ok: true, duplicate: true };
  const messageId = ins.rows[0].id;

  await query(
    `UPDATE wa_conversations SET last_message_at = now(), last_direction = 'in',
            status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END
     WHERE id = $1`,
    [conv.id]
  );

  // Kontak diblokir → abaikan pesan.
  if (!contact.is_active) {
    await query(
      `UPDATE wa_messages SET status='ignored', processed_at=now(), ai_meta = ai_meta || '{"reason":"Kontak diblokir"}'::jsonb WHERE id=$1`,
      [messageId]
    );
    return { ok: true, ignored: true, reason: 'Kontak diblokir.', conversationId: conv.id, messageId };
  }

  const question = ownerQuestion(msg.body);
  const ownerNumber = process.env.WA_OWNER_PHONE === phone;
  if (process.env.WA_RECEIVE_ONLY !== 'true' && ownerNumber && question) {
    try {
      if (await verifiedOwner(contact, conv, msg)) {
        const reply = await ownerAnswer(question, msg.body, readonlyAnswer);
        if (await verifiedOwner(contact, conv, msg)) {
          const delivery = await sendAndLog(conv, reply, { purpose: 'owner_report' });
          if (delivery.ok) {
            await query(`UPDATE wa_messages SET status='handled',intent=$2,processed_at=now()
              WHERE id=$1`, [messageId, 'owner_' + question]);
            await query(`UPDATE wa_conversations SET status='open' WHERE id=$1 AND last_direction='out'`, [conv.id]);
            return { ok:true, conversationId:conv.id, messageId, status:'handled', intent:question };
          }
        }
      }
    } catch {
      log.error('Laporan Owner gagal', { messageId, question });
    }
  }
  const customerMode = process.env.WA_CUSTOMER_AUTO === 'true';
  const manualOnly = process.env.WA_RECEIVE_ONLY === 'true' || process.env.WA_OWNER_ONLY === 'true';
  if (customerMode && !manualOnly && !ownerNumber && !question) {
    try {
      if (await customerReply(msg, contact, conv, messageId)) {
        return { ok:true, conversationId:conv.id, messageId, status:'answered_ai', intent:'customer_auto' };
      }
    } catch (err) {
      log.error('Asisten pelanggan gagal', { messageId, code: (err as {code?:string})?.code });
    }
  }
  // Jangan teruskan pertanyaan pribadi atau kegagalan bot ke jalur balasan lama.
  if (manualOnly || customerMode || ownerNumber || question) {
    await query(`WITH marked AS (
      UPDATE wa_messages SET status='needs_human', processed_at=now()
      WHERE id=$1 RETURNING conversation_id
    ) UPDATE wa_conversations SET status='pending_human'
      WHERE id IN (SELECT conversation_id FROM marked)`, [messageId]);
    return { ok: true, conversationId: conv.id, messageId, status: 'needs_human' };
  }

  // Perintah staf ditangani sebelum klasifikasi AI dan tidak pernah menjadi draft pelanggan.
  try {
    if (await processStaffCommand(contact, conv, msg.body)) {
      await query(
        `UPDATE wa_messages SET status='handled', intent='staff_command', processed_at=now(),
         ai_meta = ai_meta || '{"source":"staff_relay"}'::jsonb WHERE id=$1`,
        [messageId]
      );
      return { ok: true, conversationId: conv.id, messageId, status: 'handled', intent: 'other' };
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    log.error('perintah staf WhatsApp gagal', { error: reason, messageId });
    await query(`UPDATE wa_messages SET status='failed', error=$2, processed_at=now() WHERE id=$1`, [messageId, reason]);
    return { ok: false, conversationId: conv.id, messageId, status: 'failed', error: reason };
  }

  // Balasan pelanggan: aktifkan kembali tugas yang menunggu dan batalkan pengingat.
  // Permintaan berhenti dihubungi diproses untuk semua kanal.
  try {
    await applyInboundReply({ channel: 'wa', address: phone, text: msg.body, at: new Date() });
  } catch (err) {
    log.warn('pemrosesan balasan kasus WA gagal', { error: err instanceof Error ? err.message : String(err), messageId });
  }

  // Pesan non-teks tanpa isi teks → perlu manusia.
  if (msg.msgType !== 'chat' && msg.msgType !== 'text' && !msg.body) {
    const reason = `Pesan bertipe "${msg.msgType}" belum dapat diproses otomatis. Mohon balas manual atau minta pengirim mengetik teks.`;
    await query(`UPDATE wa_messages SET status='needs_human', error=$2, processed_at=now() WHERE id=$1`, [messageId, reason]);
    await query(`UPDATE wa_conversations SET status='pending_human' WHERE id=$1`, [conv.id]);
    await notifyHuman(conv.id, conv.phone, contact.name, `(${msg.msgType})`, reason);
    return { ok: true, conversationId: conv.id, messageId, status: 'needs_human' };
  }

  // AI dimatikan untuk percakapan ini → perlu manusia (tetap beri saran AI bila tersedia).
  if (!conv.ai_enabled) {
    const reason = 'AI dinonaktifkan untuk percakapan ini — pesan perlu dijawab manual.';
    const suggestion = await aiSuggestion(msg.body, contact);
    await query(
      `UPDATE wa_messages SET status='needs_human', error=$2, ai_reply=$3, processed_at=now() WHERE id=$1`,
      [messageId, reason, suggestion ?? null]
    );
    await query(`UPDATE wa_conversations SET status='pending_human' WHERE id=$1`, [conv.id]);
    await notifyHuman(conv.id, conv.phone, contact.name, msg.body, reason);
    return { ok: true, conversationId: conv.id, messageId, status: 'needs_human' };
  }

  const inbound: InboundMessage = { ...msg, phone, messageDbId: messageId };

  try {
    const projectCodes = (
      await query<{ project_code: string }>(
        `SELECT project_code FROM projects WHERE status IN ('active','on_hold') ORDER BY created_at DESC LIMIT 20`
      )
    ).rows.map((r) => r.project_code);

    const parsed = await classifyWaMessage(msg.body, {
      aiEnabled: aiLocalConfigured(),
      contactType: contact.contact_type,
      contactName: contact.name ?? msg.pushName ?? contact.phone,
      today: todayIso(),
      projectCodes,
    });

    const outcome = await dispatchMessage(inbound, contact, conv, parsed);

    if (outcome.status === 'answered_ai' || outcome.status === 'drafted') {
      const reply = outcome.reply ?? '';
      const delivery = reply
        ? await sendAndLog(conv, reply, { purpose: outcome.status === 'drafted' ? 'draft_ack' : 'auto_reply' })
        : { ok: false, skipped: true, error: 'Tidak ada balasan.' };
      const aiMeta = {
        ...(outcome.aiMeta ?? {}),
        source: parsed.source,
        delivery: delivery.skipped ? 'skipped' : delivery.ok ? 'sent' : 'failed',
      };
      await query(
        `UPDATE wa_messages SET status=$2, intent=$3, confidence=$4, ai_reply=$5, ai_meta = ai_meta || $6::jsonb, error=$7, processed_at=now() WHERE id=$1`,
        [
          messageId,
          outcome.status,
          outcome.intent,
          outcome.confidence,
          reply,
          JSON.stringify(aiMeta),
          delivery.ok || delivery.skipped ? null : delivery.error ?? null,
        ]
      );
      await query(`UPDATE wa_conversations SET status='open' WHERE id=$1`, [conv.id]);
      if (outcome.status === 'drafted' && outcome.draftId) {
        const label = DRAFT_TYPE_LABEL[outcome.draftType ?? ''] ?? outcome.draftType ?? 'Draft';
        const reason = `Draft ${outcome.draftNumber} (${label}) menunggu persetujuan Anda di aplikasi: ${appUrl()}/whatsapp/drafts/${outcome.draftId}`;
        await notifyHuman(conv.id, conv.phone, contact.name, msg.body, reason);
      }
      return { ok: true, conversationId: conv.id, messageId, status: outcome.status, intent: outcome.intent };
    }

    // needs_human
    const aiMeta = {
      ...(outcome.aiMeta ?? {}),
      source: parsed.source,
      handoff: outcome.handoffReason ?? 'Perlu dijawab manusia.',
    };
    await query(
      `UPDATE wa_messages SET status='needs_human', intent=$2, confidence=$3, ai_reply=$4, ai_meta = ai_meta || $5::jsonb, processed_at=now() WHERE id=$1`,
      [messageId, outcome.intent, outcome.confidence, outcome.reply ?? null, JSON.stringify(aiMeta)]
    );
    await query(`UPDATE wa_conversations SET status='pending_human' WHERE id=$1`, [conv.id]);
    await notifyHuman(conv.id, conv.phone, contact.name, msg.body, outcome.handoffReason ?? 'Pesan perlu dijawab manusia.');
    return { ok: true, conversationId: conv.id, messageId, status: 'needs_human', intent: outcome.intent };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error('pemrosesan pesan WA gagal', { error: message, messageId });
    await query(
      `UPDATE wa_messages SET status='needs_human', error=$2, ai_meta = ai_meta || $3::jsonb, processed_at=now() WHERE id=$1`,
      [messageId, `Gagal diproses otomatis: ${message}`, JSON.stringify({ processing_error: message })]
    ).catch(() => undefined);
    await query(`UPDATE wa_conversations SET status='pending_human' WHERE id=$1`, [conv.id]).catch(() => undefined);
    await notifyHuman(conv.id, conv.phone, contact.name, msg.body, `Pemrosesan otomatis gagal: ${message}`);
    return { ok: false, conversationId: conv.id, messageId, status: 'needs_human', error: message };
  }
}

/** Antrekan pemrosesan webhook tanpa memblokir respons HTTP ke WAHA. */
export function enqueueWahaWebhook(raw: unknown): { queued: boolean; ignored?: boolean; waMessageId?: string } {
  const msg = parseWahaWebhook(raw);
  if (!msg) return { queued: false, ignored: true };
  setImmediate(() => {
    void ingestWahaMessage(msg).catch((err) => {
      log.error('antrean webhook WA gagal', { error: err instanceof Error ? err.message : String(err) });
    });
  });
  return { queued: true, waMessageId: msg.waMessageId };
}
