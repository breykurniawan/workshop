/**
 * Modul WhatsApp: gateway Evolution API, kotak masuk percakapan, draft data (persetujuan
 * manusia), pemetaan kontak, laporan terjadwal, serta status gateway & AI lokal.
 */
import { timingSafeEqual } from 'node:crypto';
import type { Route, Ctx } from '../ctx';
import { input, inputTrim } from '../ctx';
import { query } from '../../lib/db';
import { recordAudit, humanAudit } from '../../lib/audit';
import { appUrl, getSettings } from '../../lib/config';
import { log } from '../../lib/logger';
import { aiLocalConfigured, ollamaModel, ollamaUrl } from '../../lib/ai-local';
import {
  fetchWahaQr,
  gatewayApiKey,
  gatewayInstance,
  gatewayUrl,
  getWahaStatus,
  waProvider,
  waConfigured,
  waWebhookSecret,
} from '../../lib/wa-gateway';
import { normalizePhone } from '../../lib/wa';
import { can, PERMISSIONS } from '../auth';
import { badge, card, emptyState, field, infoList, page, pill, postButton, table } from '../ui';
import { esc, flashRedirect, formatDateTime, sendHtml, sendJson } from '../http';
import { enqueueWahaWebhook, ingestWahaMessage, parseWahaWebhook } from '../../services/wa-inbound';
import {
  DRAFT_TYPE_HINT,
  DRAFT_TYPE_LABEL,
  approveWaDraft,
  canApproveDraft,
  draftPermission,
  notifyDraftResult,
  rejectWaDraft,
  type WaDraftRow,
} from '../../services/wa-drafts';
import { INTENT_LABEL, type WaIntent } from '../../services/wa-ai';
import { draftPayloadRows, sendAndLog, sendToPhone, waPhoneDisplay } from '../../services/wa-store';
import {
  isScheduleDue,
  jakartaParts,
  normalizeTimeOfDay,
  parseRecipients,
  runScheduleById,
  type WaScheduleRow,
} from '../../services/wa-scheduler';
import { WA_REPORT_LABEL, WA_REPORT_TYPES, buildWaReportText, isWaReportType } from '../../services/wa-reports';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireUuid(id: string): string {
  if (!UUID_RE.test(id)) throw new Error('Data yang diminta tidak ditemukan.');
  return id;
}

function requireReplyAssignment(c: Ctx, assignedTo: string | null): void {
  if (assignedTo && assignedTo !== c.user.id && !can(c.user, 'wa:manage')) {
    throw new Error('Percakapan ditugaskan kepada staf lain. Hubungi pengelola WhatsApp untuk mengubah penugasan.');
  }
}

/* ============================== label & badge ============================== */

function msgStatusPill(status: string): string {
  const map: Record<string, { label: string; tone: string }> = {
    received: { label: 'Diterima', tone: 'muted' },
    handled: { label: 'Perintah staf diproses', tone: 'ok' },
    answered_ai: { label: 'Dijawab AI', tone: 'ok' },
    drafted: { label: 'Draft dibuat', tone: 'info' },
    needs_human: { label: 'Perlu manusia', tone: 'warn' },
    ignored: { label: 'Diabaikan', tone: 'muted' },
    sent: { label: 'Terkirim', tone: 'ok' },
    skipped: { label: 'Dilewati (gateway mati)', tone: 'warn' },
    failed: { label: 'Gagal', tone: 'err' },
  };
  const s = map[status] ?? { label: status, tone: 'muted' };
  return pill(s.label, s.tone);
}

function draftStatusPill(status: string): string {
  const map: Record<string, { label: string; tone: string }> = {
    pending: { label: 'Menunggu persetujuan', tone: 'warn' },
    applied: { label: 'Diterapkan', tone: 'ok' },
    rejected: { label: 'Ditolak', tone: 'err' },
    failed: { label: 'Gagal', tone: 'err' },
  };
  const s = map[status] ?? { label: status, tone: 'muted' };
  return pill(s.label, s.tone);
}

function contactTypePill(type: string): string {
  const map: Record<string, { label: string; tone: string }> = {
    internal: { label: 'Internal', tone: 'ok' },
    customer: { label: 'Pelanggan', tone: 'info' },
    supplier: { label: 'Supplier', tone: 'info' },
    unknown: { label: 'Belum dikenal', tone: 'warn' },
  };
  const s = map[type] ?? { label: type, tone: 'muted' };
  return pill(s.label, s.tone);
}

function intentText(intent: string | null | undefined): string {
  if (!intent) return '—';
  return INTENT_LABEL[intent as WaIntent] ?? intent;
}

function metaObject(v: unknown): Record<string, unknown> {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  return {};
}

function gatewayConfiguredLabel(): string {
  return waConfigured() ? pill(`${waProvider()} terkonfigurasi`, 'ok') : pill(`${waProvider()} belum dikonfigurasi`, 'warn');
}

/* ============================== kotak masuk ============================== */

const inboxLabels = {
  pending_human: 'Perlu dibalas', failed: 'Gagal kirim', waiting: 'Menunggu pelanggan',
  open: 'Terbuka', resolved: 'Selesai'
};

function inboxState(row: any): keyof typeof inboxLabels {
  if (['failed','skipped'].includes(row.delivery) && row.direction === 'out') return 'failed';
  if (row.status === 'resolved') return 'resolved';
  if (row.status === 'pending_human' || row.direction === 'in') return 'pending_human';
  return row.direction === 'out' ? 'waiting' : 'open';
}

async function inboxPage(c: Ctx, selected?: string): Promise<void> {
  const rows = (await query<any>(`
    SELECT c.*, ct.name AS contact_name, m.id AS last_id, left(m.body,100) AS snippet,
      m.direction, m.status AS delivery, project.id AS project_id, project.name AS project_name
    FROM wa_conversations c JOIN wa_contacts ct ON ct.id=c.contact_id
    LEFT JOIN LATERAL (
      SELECT id,body,direction,status FROM wa_messages WHERE conversation_id=c.id
      ORDER BY created_at DESC,id DESC LIMIT 1
    ) m ON true
    LEFT JOIN LATERAL (
      SELECT p.id,p.name FROM wa_messages w JOIN crm_project_messages link ON link.message_id=w.id
      JOIN projects p ON p.id=link.project_id WHERE w.conversation_id=c.id
      ORDER BY w.created_at DESC LIMIT 1
    ) project ON true
    ORDER BY (c.id=$1::uuid) DESC NULLS LAST, c.last_message_at DESC LIMIT 300`,[selected ?? null])).rows;
  rows.sort((a,b) => +new Date(b.last_message_at) - +new Date(a.last_message_at));
  const filter = c.query.get('status') || '';
  const current = selected ? rows.find(x=>x.id===selected) : rows.find(x=>inboxState(x)===filter) ?? rows[0];
  const id = current?.id;
  const tools = `<div class="wi-tools">
    <a href="/whatsapp/kontak">Kontak</a><a href="/whatsapp/drafts">Draf data</a>
    ${can(c.user,'wa:manage') ? '<a href="/whatsapp/laporan">Laporan</a><a href="/whatsapp/gateway">Koneksi &amp; AI</a>' : ''}
  </div>`;
  const list = `<div class="wi-list">
    <h2>Kotak masuk <small>${rows.length}</small></h2>
    <input type="search" aria-label="Cari percakapan" placeholder="Cari kontak, nomor, proyek…" id="wi-search">
    <select aria-label="Filter percakapan" id="wi-filter"><option value="">Semua percakapan</option>
    ${Object.entries(inboxLabels).map(([key,label])=>`<option value="${key}"${key===filter?' selected':''}>${label} (${rows.filter(r=>inboxState(r)===key).length})</option>`).join('')}</select>
    <div class="wi-cases">${rows.map(x=>`<a class="wi-case" data-id="${esc(x.id)}" data-last="${esc(x.last_id)}" data-phone="${esc(x.phone)}" data-state="${inboxState(x)}" href="/whatsapp/${esc(x.id)}"${x.id===id?' aria-current="page"':''}>
      <strong>${esc(x.contact_name || waPhoneDisplay(x.phone))}</strong>
      ${x.project_name?`<small>${esc(x.project_name)}</small>`:''}
      <span>${x.direction==='out'?'Anda: ':''}${esc(x.snippet || 'Belum ada teks')}</span>
      <b>${inboxLabels[inboxState(x)]}</b><small>${formatDateTime(x.last_message_at)}</small>
    </a>`).join('')}
    <p id="wi-empty" ${rows.length?'hidden':''}>${rows.length?'Tidak ada hasil.':'Belum ada percakapan.'}</p></div></div>`;
  if (!current) {
    if (selected) throw Error('Percakapan WhatsApp tidak ditemukan.');
    sendHtml(c.res,await page(c,{active:'wa-inbox',title:'WhatsApp',actions:tools,
      body:`<div class="wi">${list}<div class="wi-chat"><h2>Mulai percakapan</h2><p>Pesan masuk akan tampil di sini.</p><a href="/whatsapp/kontak">Lihat kontak</a></div></div>`}));
    return;
  }
  const conv = (
    await query<any>(
      `SELECT c.*, ct.name AS contact_name, ct.contact_type, ct.is_active AS contact_active, ct.user_id AS contact_user_id,
              ct.customer_id AS contact_customer_id, ct.supplier_id AS contact_supplier_id, ct.notes AS contact_notes,
              u.full_name AS assignee_name
       FROM wa_conversations c JOIN wa_contacts ct ON ct.id = c.contact_id
       LEFT JOIN users u ON u.id = c.assigned_to WHERE c.id = $1`,
      [id]
    )
  ).rows[0];
  if (!conv) throw new Error('Percakapan WhatsApp tidak ditemukan.');

  const [messagesRes, draftsRes] = await Promise.all([
    query<any>(
      `SELECT m.*, u.full_name AS sender_name FROM wa_messages m LEFT JOIN users u ON u.id = m.sent_by
       WHERE m.conversation_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT 300`,
      [id]
    ),
    query<any>(`SELECT * FROM wa_drafts WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 20`, [id]),
  ]);
  const messages = messagesRes.rows.reverse();
  const drafts = draftsRes.rows;
  const canManage = can(c.user, 'wa:manage');
  const canReply = can(c.user, 'wa:inbox') && (canManage || !conv.assigned_to || conv.assigned_to === c.user.id);
  const eligibleUsers = canManage
    ? (await query<{ id: string; full_name: string; has_wa: boolean }>(
      `SELECT DISTINCT u.id, u.full_name,
        EXISTS (SELECT 1 FROM wa_contacts wc WHERE wc.user_id=u.id AND wc.contact_type='internal' AND wc.is_active=true) AS has_wa
       FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
       WHERE u.is_active=true AND r.code = ANY($1::text[]) ORDER BY u.full_name`,
      [PERMISSIONS['wa:inbox']]
    )).rows
    : [];

  const thread = messages.length
    ? messages
        .map((m) => {
          const inbound = m.direction === 'in';
          const meta = metaObject(m.ai_meta);
          const tags: string[] = [];
          if (inbound) {
            tags.push(msgStatusPill(m.status));
            if (m.intent) {
              const conf = m.confidence !== null && m.confidence !== undefined ? ` (${Math.round(Number(m.confidence) * 100)}%)` : '';
              tags.push(`<span class="badge badge-muted">${esc(intentText(m.intent))}${esc(conf)}</span>`);
            }
          } else {
            tags.push(msgStatusPill(m.status));
            if (m.sender_name) tags.push(`<span class="badge badge-muted">Oleh: ${esc(m.sender_name)}</span>`);
            else if (meta.purpose === 'auto_reply') tags.push('<span class="badge badge-muted">AI otomatis</span>');
            else if (meta.purpose === 'draft_ack') tags.push('<span class="badge badge-muted">Konfirmasi draft</span>');
            else if (meta.purpose === 'draft_result') tags.push('<span class="badge badge-muted">Hasil draft</span>');
            else if (typeof meta.purpose === 'string' && meta.purpose.startsWith('report:')) {
              tags.push(`<span class="badge badge-muted">Laporan ${esc(meta.purpose.slice(7))}</span>`);
            }
          }
          const metaBits: string[] = [];
          if (inbound && meta.source) metaBits.push(`sumber: ${String(meta.source)}`);
          if (meta.delivery === 'skipped') metaBits.push(`pengiriman gateway dilewati (${waProvider()} belum aktif)`);
          if (inbound && Array.isArray(meta.missing) && meta.missing.length) metaBits.push(`data kurang: ${meta.missing.join(', ')}`);

          const suggestion =
            inbound && m.status === 'needs_human' && m.ai_reply && !meta.suggestion_sent
              ? `<div class="callout callout-info" style="margin:10px 0 0">
                  <strong>Saran balasan AI (belum dikirim):</strong>
                  <div class="quote-text">${esc(m.ai_reply)}</div>
                  ${
                    canReply
                      ? `<form method="post" action="/whatsapp/${esc(id)}/send-suggestion" class="inline" style="margin-top:8px" data-confirm="Kirim saran balasan AI ini ke pelanggan? Anda dapat menyuntingnya dengan membalas manual.">
                          <input type="hidden" name="message_id" value="${esc(m.id)}">
                          <button class="btn btn-sm btn-primary" type="submit">Kirim Saran AI</button>
                        </form>`
                      : ''
                  }
                </div>`
              : '';

          return `<div class="wi-bubble ${inbound ? '' : 'wi-mine'} ${['failed','skipped'].includes(m.status)?'wi-error':''}" data-msg="${esc(m.id)}">
            <div class="subcard-head">
              <div><strong>${inbound ? 'Masuk' : 'Keluar'}</strong> <span class="small muted">· ${formatDateTime(m.created_at)}</span></div>
              <div>${tags.join(' ')}</div>
            </div>
            <div class="wi-text" style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:0.9rem">${esc(m.body) || '<em class="muted">(tanpa teks)</em>'}</div>
            ${metaBits.length ? `<div class="small muted" style="margin-top:6px">${esc(metaBits.join(' · '))}</div>` : ''}
            ${m.error ? `<div class="callout callout-warn" style="margin:8px 0 0">${esc(m.error)}</div>` : ''}
            ${suggestion}
          </div>`;
        })
        .join('')
    : emptyState('Belum ada pesan', 'Pesan masuk dari WhatsApp akan tampil di sini.');

  const draftRows = drafts.map((d) => [
    `<a href="/whatsapp/drafts/${esc(d.id)}">${esc(d.draft_number)}</a>`,
    esc(DRAFT_TYPE_LABEL[d.draft_type] ?? d.draft_type),
    esc(d.summary),
    draftStatusPill(d.status),
    `<span class="small muted nowrap">${formatDateTime(d.created_at)}</span>`,
  ]);

  const aiOn = Boolean(conv.ai_enabled);
  const pausedForStaff = Boolean(conv.assigned_to) && ['customer','unknown'].includes(conv.contact_type);
  const assignedToMe = conv.assigned_to === c.user.id;
  const statusActions = [
    conv.status !== 'resolved'
      ? postButton(c, `/whatsapp/${id}/status`, 'Tandai Selesai', { cls: 'btn', fields: { status: 'resolved' }, confirm: 'Tandai percakapan ini selesai? Pesan baru berikutnya akan membuka kembali percakapan.' })
      : postButton(c, `/whatsapp/${id}/status`, 'Buka Kembali', { cls: 'btn', fields: { status: 'open' } }),
    conv.status !== 'pending_human'
      ? postButton(c, `/whatsapp/${id}/status`, 'Tandai Perlu Dijawab', { cls: 'btn btn-ghost', fields: { status: 'pending_human' } })
      : '',
  ].join('');
  const assignAction = !canReply ? '' : assignedToMe
    ? postButton(c, `/whatsapp/${id}/assign`, 'Lepas Penugasan', { cls: 'btn btn-ghost', fields: { assign: 'none' } })
    : postButton(c, `/whatsapp/${id}/assign`, 'Tugaskan ke Saya', { cls: 'btn', fields: { assign: 'me' } });
  const assignStaffForm = canManage
    ? `<form method="post" action="/whatsapp/${esc(id)}/assign" class="convert-form">
        <input type="hidden" name="assign" value="staff">
        <label class="field"><span>Tugaskan ke staf</span><select name="user_id" required>
          <option value="">Pilih staf</option>
          ${eligibleUsers.map((u) => `<option value="${esc(u.id)}"${conv.assigned_to === u.id ? ' selected' : ''}>${esc(u.full_name)}${u.has_wa ? ' (WA terhubung)' : ' (aplikasi saja)'}</option>`).join('')}
        </select></label><button class="btn btn-sm" type="submit">Tugaskan</button>
      </form>`
    : '';
  const aiToggle = canManage
    ? postButton(c, `/whatsapp/${id}/toggle-ai`, aiOn ? 'Matikan AI untuk Percakapan' : 'Aktifkan AI untuk Percakapan', {
        cls: 'btn btn-ghost',
        confirm: aiOn ? 'Matikan AI? Semua pesan baru di percakapan ini akan dieskalasi ke manusia.' : undefined,
      })
    : '';

  const failed = inboxState(current)==='failed';
  const body = `
    <div class="wi ${selected?'wi-detail':''}" data-user="${esc(c.user.id)}" data-conv="${esc(id)}">
      ${list}
      <div class="wi-chat">
        <a class="wi-back" href="/whatsapp">← Kotak masuk</a>
        <h2>${esc(conv.contact_name || waPhoneDisplay(conv.phone))}</h2>
        <div class="wi-line"><b>${inboxLabels[inboxState(current)]}</b> · ${esc(waPhoneDisplay(conv.phone))} ${contactTypePill(conv.contact_type)}</div>
        <div class="wi-feed" tabindex="0" aria-label="Riwayat pesan">${thread}</div>
        <div class="wi-line"><strong>WhatsApp</strong>
        ${can(c.user,'lead:manage')?'<a href="/crm/mail">Buka Email CRM ↗</a>':''}
        <span id="wi-live" role="status"></span></div>
        ${!waConfigured()?'<p>Gateway belum dikonfigurasi.</p>':!canReply?'<p>Percakapan ditugaskan kepada staf lain.</p>':`
        <form method="post" action="/whatsapp/${esc(id)}/reply" id="wi-form" data-sent="${c.flash?.type==='ok' && c.flash.msg==='Balasan terkirim via WhatsApp.'}">
          <div class="wi-line"><button type="button" id="wi-template">Gunakan templat</button>
          <button type="button" id="wi-copy" ${failed?'':'hidden'}>Salin pesan gagal</button>
          <button type="button" id="wi-clear">Kosongkan</button></div>
          <textarea aria-label="Isi balasan WhatsApp" name="body" rows="3" required maxlength="4000" placeholder="Tulis balasan WhatsApp…"></textarea>
          <div class="wi-line"><label><input type="checkbox" name="resolve" value="1"> Selesai setelah terkirim</label>
          <button class="btn btn-primary" type="submit">Kirim WhatsApp</button></div>
          <small id="wi-note" role="status"></small>
        </form>`}
      </div>
      <div class="wi-info">
        <small>PROYEK TERKAIT TERAKHIR</small>
        <h3>${current.project_id?`<a href="/projects/${esc(current.project_id)}">${esc(current.project_name)}</a>`:'Belum ditautkan'}</h3>
        ${canManage?`<a href="/whatsapp/kontak/${esc(conv.contact_id)}">Ubah kontak</a>`:''}
        ${conv.contact_active?'':'<p>Kontak diblokir</p>'}
        <hr><small>PENANGGUNG JAWAB</small><h3>${esc(conv.assignee_name || 'Belum ditugaskan')}</h3>
        ${assignAction}
        ${assignStaffForm?`<details><summary>Pilih staf lain</summary>${assignStaffForm}</details>`:''}
        <hr><h3>Tindak lanjut</h3>
        <div id="wi-due" role="status"></div><button type="button" id="wi-remind">Ingatkan besok · 09.00</button>
        <small>Pengingat di browser ini saat Inbox terbuka.</small>
        ${canReply ? statusActions : ''}
        <hr>${pausedForStaff ? '<p><strong>AI dijeda selama ditugaskan ke staf.</strong> Lepas penugasan untuk melanjutkan balasan otomatis. Pastikan AI aktif.</p>' : ''}
        <details><summary>AI otomatis · ${pausedForStaff?'Dijeda':aiOn?'Aktif':'Nonaktif'}</summary>${aiToggle}</details>
        <details><summary>Draf data (${draftRows.length})</summary>${table(['Draf','Tipe','Ringkasan','Status','Dibuat'],draftRows,'Belum ada draf')}</details>
      </div>
    </div>`;
  sendHtml(c.res,await page(c,{active:'wa-inbox',title:'WhatsApp',actions:tools,body}));
}

/* ============================== draft data ============================== */

async function draftsPage(c: Ctx): Promise<void> {
  const filter = (c.query.get('status') ?? 'pending').trim();
  const validFilter = ['pending', 'applied', 'rejected', 'all'].includes(filter) ? filter : 'pending';
  const rowsRes = await query<any>(
    `SELECT d.*, ct.name AS contact_name, ct.contact_type
     FROM wa_drafts d LEFT JOIN wa_contacts ct ON ct.id = d.contact_id
     ${validFilter === 'all' ? '' : 'WHERE d.status = $1'}
     ORDER BY CASE d.status WHEN 'pending' THEN 0 ELSE 1 END, d.created_at DESC LIMIT 300`,
    validFilter === 'all' ? [] : [validFilter]
  );
  const counts = (
    await query<{ status: string; n: string }>(`SELECT status, count(*) AS n FROM wa_drafts GROUP BY status`)
  ).rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = Number(r.n);
    return acc;
  }, {});
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  const filters: Array<[string, string, number]> = [
    ['pending', 'Menunggu', counts.pending ?? 0],
    ['applied', 'Diterapkan', counts.applied ?? 0],
    ['rejected', 'Ditolak', counts.rejected ?? 0],
    ['all', 'Semua', total],
  ];
  const chips = filters
    .map(
      ([key, label, n]) =>
        `<a class="btn btn-sm${validFilter === key ? ' btn-primary' : ' btn-ghost'}" href="/whatsapp/drafts${key === 'pending' ? '' : `?status=${key}`}">${esc(label)} (${n})</a>`
    )
    .join('');

  const rows = rowsRes.rows.map((d) => [
    `<a href="/whatsapp/drafts/${esc(d.id)}"><strong>${esc(d.draft_number)}</strong></a>`,
    `${esc(DRAFT_TYPE_LABEL[d.draft_type] ?? d.draft_type)}<br><span class="small muted">${esc(DRAFT_TYPE_HINT[d.draft_type] ?? '')}</span>`,
    esc(d.summary),
    `<span class="small">${esc(d.contact_name || waPhoneDisplay(d.phone))}</span>`,
    `<span class="small muted nowrap">${formatDateTime(d.created_at)}</span>`,
    draftStatusPill(d.status),
    `<a class="btn btn-sm" href="/whatsapp/drafts/${esc(d.id)}">Tinjau</a>`,
  ]);

  const body = `
    <div class="callout callout-info">Halaman ini memuat <strong>draf</strong> WhatsApp. Draf ini memerlukan persetujuan. Asisten pelanggan mencatat permintaan baru langsung di CRM tanpa membuat transaksi. Menolak draft wajib menyertakan alasan.</div>
    ${card('Draft Data WhatsApp', `<div class="chips">${chips}</div>${table(['Nomor', 'Tipe', 'Ringkasan', 'Pengirim', 'Dibuat', 'Status', ''], rows, 'Belum ada draft data WhatsApp')}`, {
      flush: true,
      actions: '<a class="btn btn-sm" href="/whatsapp">← Kotak Masuk</a>',
    })}`;
  sendHtml(
    c.res,
    await page(c, {
      active: 'wa-drafts',
      title: 'WhatsApp — Draft Data',
      subtitle: 'Data dari WhatsApp yang menunggu persetujuan manusia sebelum mengubah data atau jurnal.',
      body,
    })
  );
}

function appliedEntityLink(d: WaDraftRow): string {
  const p = d.payload ?? {};
  const projectId = typeof p.project_id === 'string' && UUID_RE.test(p.project_id) ? p.project_id : null;
  switch (d.applied_entity_type) {
    case 'stock_move':
      return '<a href="/inventory/moves">Lihat Mutasi Stok →</a>';
    case 'direct_cost':
      return projectId ? `<a href="/projects/${esc(projectId)}#biaya">Lihat proyek &amp; biaya →</a>` : '';
    case 'site_report':
      return projectId ? `<a href="/projects/${esc(projectId)}#lapangan">Lihat proyek &amp; laporan lapangan →</a>` : '';
    case 'survey':
      return '<a href="/leads">Lihat daftar Lead &amp; Survei →</a>';
    case 'lead':
      return d.applied_entity_id ? `<a href="/leads/${esc(d.applied_entity_id)}">Buka Lead →</a>` : '';
    default:
      return '';
  }
}

async function draftDetailPage(c: Ctx): Promise<void> {
  const id = requireUuid(c.params.id);
  const d = (
    await query<any>(
      `SELECT d.*, ct.name AS contact_name, ct.contact_type, ct.phone AS contact_phone, r.full_name AS reviewer_name
       FROM wa_drafts d LEFT JOIN wa_contacts ct ON ct.id = d.contact_id
       LEFT JOIN users r ON r.id = d.reviewed_by WHERE d.id = $1`,
      [id]
    )
  ).rows[0] as (WaDraftRow & {
    contact_name: string | null;
    contact_type: string | null;
    contact_phone: string | null;
    reviewer_name: string | null;
  }) | undefined;
  if (!d) throw new Error('Draft WhatsApp tidak ditemukan.');

  const payload = (d.payload ?? {}) as Record<string, unknown>;
  const rows = draftPayloadRows(d.draft_type, payload);
  const allowed = canApproveDraft(c.user, d.draft_type);
  const perm = draftPermission(d.draft_type);

  const actions =
    d.status === 'pending'
      ? allowed
        ? `<section class="card">
            <h2>Keputusan Persetujuan</h2>
            <div class="grid-2">
              <form method="post" action="/whatsapp/drafts/${esc(d.id)}/approve" class="stack" data-confirm="Setujui dan terapkan draft ini ke data &amp; jurnal?">
                ${field('Catatan persetujuan (opsional)', '<textarea name="note" rows="2" placeholder="mis. sesuai laporan gudang"></textarea>')}
                <div class="form-actions"><button class="btn btn-primary" type="submit">Setujui &amp; Terapkan</button></div>
              </form>
              <form method="post" action="/whatsapp/drafts/${esc(d.id)}/reject" class="stack" data-confirm="Tolak draft ini?">
                ${field('Alasan penolakan *', '<textarea name="note" rows="2" required placeholder="mis. jumlah tidak sesuai surat jalan"></textarea>')}
                <div class="form-actions"><button class="btn" type="submit">Tolak Draft</button></div>
              </form>
            </div>
            <p class="small muted" style="margin-bottom:0">Menyetujui draft akan menjalankan engine resmi (mutasi stok + jurnal persediaan / biaya langsung + jurnal / laporan lapangan / survei / lead) dalam satu transaksi atomik. Pengirim WhatsApp akan menerima balasan hasil keputusan.</p>
          </section>`
        : `<div class="callout callout-warn">Peran Anda belum berhak menyetujui draft tipe <strong>${esc(DRAFT_TYPE_LABEL[d.draft_type] ?? d.draft_type)}</strong>. Diperlukan izin <code>${esc(perm)}</code>. Minta pengguna dengan izin tersebut untuk meninjau draft ini.</div>`
      : '';

  const resultCallout =
    d.status === 'applied'
      ? `<div class="callout callout-ok">Draft <strong>${esc(d.draft_number)}</strong> telah diterapkan${d.reviewed_at ? ` pada ${formatDateTime(d.reviewed_at)}` : ''}${d.reviewer_name ? ` oleh ${esc(d.reviewer_name)}` : ''}. ${appliedEntityLink(d)}</div>`
      : d.status === 'rejected'
        ? `<div class="callout callout-danger">Draft ditolak${d.reviewed_at ? ` pada ${formatDateTime(d.reviewed_at)}` : ''}${d.reviewer_name ? ` oleh ${esc(d.reviewer_name)}` : ''}. Alasan: ${esc(d.review_note || '—')}</div>`
        : '';

  const body = `
    <p class="crumbs"><a href="/whatsapp/drafts">← Draft Data WhatsApp</a></p>
    ${resultCallout}
    <div class="grid-2">
      <section class="card">
        <h2>${esc(d.draft_number)} — ${esc(DRAFT_TYPE_LABEL[d.draft_type] ?? d.draft_type)} ${draftStatusPill(d.status)}</h2>
        <p class="small muted" style="margin-top:0">${esc(DRAFT_TYPE_HINT[d.draft_type] ?? '')}</p>
        <div class="quote-text" style="margin-bottom:12px">${esc(d.summary)}</div>
        ${infoList(rows.map(([k, v]) => [k, esc(v)]))}
        ${d.ai_notes ? `<div class="callout callout-info" style="margin-top:12px"><strong>Catatan AI / sumber:</strong> ${esc(d.ai_notes)}</div>` : ''}
        ${d.review_note ? `<div class="callout" style="margin-top:12px"><strong>Catatan tinjauan:</strong> ${esc(d.review_note)}</div>` : ''}
      </section>
      <section class="card">
        <h2>Sumber &amp; Riwayat</h2>
        ${infoList([
          ['Pengirim', `${esc(d.contact_name || waPhoneDisplay(d.contact_phone || d.phone))} ${d.contact_type ? contactTypePill(d.contact_type) : ''}`],
          ['Percakapan', d.conversation_id ? `<a href="/whatsapp/${esc(d.conversation_id)}">Buka percakapan →</a>` : '—'],
          ['Dibuat', formatDateTime(d.created_at)],
          ['Ditinjau oleh', esc(d.reviewer_name || '—')],
          ['Ditinjau pada', d.reviewed_at ? formatDateTime(d.reviewed_at) : '—'],
          ['Entitas diterapkan', d.applied_entity_type ? `${esc(d.applied_entity_type)} <span class="small muted">${esc(d.applied_entity_id || '')}</span>` : '—'],
        ])}
        <details style="margin-top:12px">
          <summary class="small muted" style="cursor:pointer">Lihat payload JSON (data mentah draft)</summary>
          <pre class="code-block" style="max-width:none;margin-top:8px">${esc(JSON.stringify(payload, null, 2))}</pre>
        </details>
      </section>
    </div>
    ${actions}`;
  sendHtml(
    c.res,
    await page(c, {
      active: 'wa-drafts',
      title: `Draft ${d.draft_number}`,
      subtitle: DRAFT_TYPE_LABEL[d.draft_type] ?? d.draft_type,
      body,
    })
  );
}

/* ============================== kontak ============================== */

async function contactsPage(c: Ctx): Promise<void> {
  const rowsRes = await query<any>(
    `SELECT ct.*, u.full_name AS user_name, cu.company_name AS customer_name, s.company_name AS supplier_name,
            (SELECT c.id FROM wa_conversations c WHERE c.contact_id=ct.id ORDER BY last_message_at DESC LIMIT 1) AS conv_id
     FROM wa_contacts ct
     LEFT JOIN users u ON u.id = ct.user_id
     LEFT JOIN customers cu ON cu.id = ct.customer_id
     LEFT JOIN suppliers s ON s.id = ct.supplier_id
     ORDER BY CASE ct.contact_type WHEN 'internal' THEN 0 WHEN 'customer' THEN 1 WHEN 'supplier' THEN 2 ELSE 3 END, ct.name NULLS LAST, ct.phone`
  );
  const canManage = can(c.user, 'wa:manage');
  const eligibleStaff = canManage
    ? (await query<{ id: string; full_name: string; username: string }>(
      `SELECT DISTINCT u.id, u.full_name, u.username FROM users u
       JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
       WHERE u.is_active=true AND r.code = ANY($1::text[]) ORDER BY u.full_name`,
      [PERMISSIONS['wa:inbox']]
    )).rows
    : [];
  const rows = rowsRes.rows.map((x) => {
    const linked = [
      x.user_name ? `Pengguna: ${esc(x.user_name)}` : '',
      x.customer_name ? `Pelanggan: ${esc(x.customer_name)}` : '',
      x.supplier_name ? `Supplier: ${esc(x.supplier_name)}` : '',
    ]
      .filter(Boolean)
      .join('<br>');
    return [
      `<strong>${esc(x.name || '—')}</strong><br><span class="small muted">${esc(waPhoneDisplay(x.phone))}</span>`,
      contactTypePill(x.contact_type),
      linked || '<span class="muted">—</span>',
      x.is_active ? pill('Aktif', 'ok') : pill('Diblokir', 'muted'),
      x.conv_id ? `<a class="btn btn-sm" href="/whatsapp/${esc(x.conv_id)}">Buka chat</a>` : 'Belum ada chat' ,
      canManage ? `<a class="btn btn-sm" href="/whatsapp/kontak/${esc(x.id)}">Ubah</a>` : '<span class="small muted">—</span>',
    ];
  });
  const body = `
    <div class="callout callout-info">
      <strong>Owner</strong> dapat meminta laporan dari nomor pribadi yang ditautkan. Nomor internal lain tidak menerima laporan otomatis.
      <strong>Pelanggan dan nomor baru</strong> dapat dibantu asisten saat mode pelanggan aktif. Permintaan produk masuk sebagai lead terbuka. Usulan survei menunggu konfirmasi admin. Penugasan ke staf menghentikan balasan pelanggan otomatis.
      <strong>Diblokir</strong> berarti pesan tidak dibalas.
    </div>
    ${canManage ? `<section class="card"><h2>Tambah Kontak Staf</h2>
      <p class="small muted">Nomor WhatsApp pribadi staf, bukan nomor bisnis pengirim. Pilih akun yang berizin Kotak Masuk; satu nomor hanya dapat didaftarkan sekali.</p>
      <form method="post" action="/whatsapp/kontak" class="stack">
        <div class="grid-3">
          ${field('Nomor WhatsApp staf *', '<input name="phone" type="tel" inputmode="tel" required maxlength="25" placeholder="081234567890">')}
          ${field('Nama staf', '<input name="name" maxlength="120" placeholder="Nama tampilan">')}
          ${field('Tautkan ke akun pengguna *', `<select name="user_id" required><option value="">— pilih staf aktif —</option>${eligibleStaff.map((u) => `<option value="${esc(u.id)}">${esc(u.full_name)} (${esc(u.username)})</option>`).join('')}</select>`)}
        </div>
        <button class="btn btn-primary" type="submit">Tambahkan Nomor Staf</button>
      </form>
    </section>` : ''}
    ${card('Kontak WhatsApp', table(['Kontak', 'Tipe', 'Terhubung ke', 'Status', 'Aktivitas', ''], rows, 'Belum ada kontak WhatsApp'), { flush: true, actions: '<a class="btn btn-sm" href="/whatsapp">← Kotak Masuk</a>' })}
    <section class="card"><h2>Tips</h2><p class="small muted" style="margin:0">Nomor yang tercantum di <code>WA_INTERNAL_NUMBERS</code> (.env) otomatis bertipe Internal saat pertama kali mengirim pesan, tetapi tetap harus ditautkan ke akun staf agar dapat membalas pelanggan. Kontak yang sudah ada dapat diubah lewat tombol Ubah.</p></section>`;
  sendHtml(
    c.res,
    await page(c, {
      active: 'wa-contacts',
      title: 'WhatsApp — Kontak',
      subtitle: 'Pemetaan nomor WhatsApp ke pengguna internal, pelanggan, atau supplier.',
      body,
    })
  );
}

async function contactEditPage(c: Ctx): Promise<void> {
  const id = requireUuid(c.params.id);
  const ct = (await query<any>(`SELECT * FROM wa_contacts WHERE id = $1`, [id])).rows[0];
  if (!ct) throw new Error('Kontak WhatsApp tidak ditemukan.');
  const [users, customers, suppliers] = await Promise.all([
    query<{ id: string; full_name: string; username: string }>(`SELECT id, full_name, username FROM users WHERE is_active = true ORDER BY full_name`),
    query<{ id: string; company_name: string }>(`SELECT id, company_name FROM customers ORDER BY company_name`),
    query<{ id: string; company_name: string }>(`SELECT id, company_name FROM suppliers ORDER BY company_name`),
  ]);
  const typeOpts = [
    ['unknown', 'Belum dikenal'],
    ['internal', 'Internal (staf — boleh tanya data otomatis)'],
    ['customer', 'Pelanggan'],
    ['supplier', 'Supplier'],
  ]
    .map(([v, l]) => `<option value="${esc(v)}" ${ct.contact_type === v ? 'selected' : ''}>${esc(l)}</option>`)
    .join('');
  const userOpts = `<option value="">— tidak ditautkan —</option>${users.rows
    .map((u) => `<option value="${esc(u.id)}" ${ct.user_id === u.id ? 'selected' : ''}>${esc(u.full_name)} (${esc(u.username)})</option>`)
    .join('')}`;
  const custOpts = `<option value="">— tidak ditautkan —</option>${customers.rows
    .map((x) => `<option value="${esc(x.id)}" ${ct.customer_id === x.id ? 'selected' : ''}>${esc(x.company_name)}</option>`)
    .join('')}`;
  const suppOpts = `<option value="">— tidak ditautkan —</option>${suppliers.rows
    .map((x) => `<option value="${esc(x.id)}" ${ct.supplier_id === x.id ? 'selected' : ''}>${esc(x.company_name)}</option>`)
    .join('')}`;

  const body = `
    <p class="crumbs"><a href="/whatsapp/kontak">← Kontak WhatsApp</a></p>
    <div class="grid-2">
      <section class="card">
        <h2>Ubah Kontak: ${esc(waPhoneDisplay(ct.phone))}</h2>
        <form method="post" action="/whatsapp/kontak/${esc(ct.id)}" class="stack">
          <div class="grid-2">
            ${field('Nama', `<input type="text" name="name" maxlength="120" value="${esc(ct.name || '')}">`)}
            ${field('Tipe kontak *', `<select name="contact_type" required>${typeOpts}</select>`)}
          </div>
          <div class="grid-3">
            ${field('Pengguna internal', `<select name="user_id">${userOpts}</select>`)}
            ${field('Pelanggan', `<select name="customer_id">${custOpts}</select>`)}
            ${field('Supplier', `<select name="supplier_id">${suppOpts}</select>`)}
          </div>
          ${field('Catatan', `<textarea name="notes" rows="2">${esc(ct.notes || '')}</textarea>`)}
          <label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" name="is_active" value="1" ${ct.is_active ? 'checked' : ''}> Kontak aktif (pesan diproses; hilangkan centang untuk memblokir)</label>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Kontak</button></div>
        </form>
      </section>
      <section class="card">
        <h2>Informasi</h2>
        ${infoList([
          ['Nomor', `<code>${esc(ct.phone)}</code> (${esc(waPhoneDisplay(ct.phone))})`],
          ['Tipe saat ini', contactTypePill(ct.contact_type)],
          ['Dibuat', formatDateTime(ct.created_at)],
          ['Diperbarui', formatDateTime(ct.updated_at)],
        ])}
        <p class="small muted">Perubahan tipe kontak berlaku untuk pesan berikutnya. Riwayat percakapan &amp; pesan tidak dihapus.</p>
      </section>
    </div>`;
  sendHtml(c.res, await page(c, { active: 'wa-contacts', title: 'WhatsApp — Ubah Kontak', subtitle: waPhoneDisplay(ct.phone), body }));
}

/* ============================== laporan terjadwal ============================== */

async function reportsPage(c: Ctx): Promise<void> {
  const [schedulesRes, runsRes] = await Promise.all([
    query<WaScheduleRow>(`SELECT * FROM wa_schedules ORDER BY time_of_day, code`),
    query<any>(
      `SELECT r.*, s.name AS schedule_name FROM wa_schedule_runs r LEFT JOIN wa_schedules s ON s.id = r.schedule_id
       ORDER BY r.created_at DESC LIMIT 25`
    ),
  ]);
  const now = new Date();
  const jkt = jakartaParts(now);

  const scheduleCards = schedulesRes.rows
    .map((s) => {
      const recipients = parseRecipients(s.recipients);
      const due = isScheduleDue(s, now);
      const daysOpts = [
        ['daily', 'Setiap hari'],
        ['weekdays', 'Senin–Jumat'],
      ]
        .map(([v, l]) => `<option value="${esc(v)}" ${s.days === v ? 'selected' : ''}>${esc(l)}</option>`)
        .join('');
      const lastInfo = s.last_run_at
        ? `Terakhir jalan: ${formatDateTime(s.last_run_at)} · status ${esc(s.last_status || '—')}${s.last_run_date ? ` · tanggal jalan ${esc(s.last_run_date)}` : ''}${s.last_error ? ` · ${esc(s.last_error)}` : ''}`
        : 'Belum pernah dijalankan.';
      return `<div class="subcard">
        <div class="subcard-head">
          <div><strong>${esc(s.name)}</strong> <span class="small muted">· ${esc(s.code)} · ${esc(WA_REPORT_LABEL[s.report_type as keyof typeof WA_REPORT_LABEL] ?? s.report_type)}</span></div>
          <div>${s.enabled ? pill('Aktif', 'ok') : pill('Nonaktif', 'muted')}${due ? ' ' + pill('Jatuh tempo', 'warn') : ''}</div>
        </div>
        <form method="post" action="/whatsapp/laporan/${esc(s.id)}" class="stack" style="margin-top:6px">
          <div class="grid-3">
            ${field('Jam kirim (Asia/Jakarta) *', `<input type="time" name="time_of_day" required value="${esc(s.time_of_day)}">`)}
            ${field('Hari *', `<select name="days">${daysOpts}</select>`)}
            <div class="field"><span>Aktifkan</span><label style="display:flex;gap:8px;align-items:center;font-weight:500;padding-top:6px"><input type="checkbox" name="enabled" value="1" ${s.enabled ? 'checked' : ''}> Kirim otomatis sesuai jadwal</label></div>
          </div>
          ${field('Nomor penerima *', `<textarea name="recipients" rows="2" placeholder="62812xxxxxxx, 62813xxxxxxx">${esc(recipients.join(', '))}</textarea>`, 'Satu nomor per baris atau pisahkan dengan koma. Format 08xx / +628xx / 628xx diterima.')}
          <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Jadwal</button></div>
        </form>
        ${postButton(c, `/whatsapp/laporan/${esc(s.id)}/run`, 'Kirim Sekarang', {
          cls: 'btn',
          confirm: `Kirim laporan "${s.name}" sekarang ke ${recipients.length} penerima?`,
          fields: {},
        })}
        <p class="small muted" style="margin:8px 0 0">${esc(lastInfo)}</p>
      </div>`;
    })
    .join('');

  const runRows = runsRes.rows.map((r) => [
    `<span class="small muted nowrap">${formatDateTime(r.created_at)}</span>`,
    `<span class="small">${esc(r.schedule_name || r.schedule_code || '—')}</span>`,
    `<span class="small">${r.trigger === 'manual' ? 'Manual' : 'Terjadwal'}</span>`,
    badge(r.status),
    `<span class="small">${Array.isArray(r.recipients) ? r.recipients.length : 0} nomor</span>`,
    `<span class="small">${esc(String(r.message || '').replace(/\s+/g, ' ').slice(0, 110))}${String(r.message || '').length > 110 ? '…' : ''}</span>`,
    r.error ? `<span class="small" style="color:var(--err)">${esc(String(r.error).slice(0, 160))}</span>` : '—',
  ]);

  const previewOpts = WA_REPORT_TYPES.map((t) => `<option value="${esc(t)}">${esc(WA_REPORT_LABEL[t])}</option>`).join('');

  const body = `
    ${
      waConfigured()
        ? ''
        : `<div class="callout callout-warn">Gateway ${esc(waProvider())} belum dikonfigurasi — jadwal tetap berjalan dan tercatat, tetapi pengiriman berstatus <em>Dilewati</em>. <a href="/whatsapp/gateway">Konfigurasi gateway →</a></div>`
    }
    <div class="callout callout-info">Penjadwal berjalan selama server hidup (cek tiap menit, zona Asia/Jakarta). Laporan otomatis terkirim paling lambat 1 menit setelah jam yang ditentukan, dan hanya sekali per hari. Waktu sekarang: <strong>${esc(jkt.date)} ${esc(jkt.time)} WIB</strong>.</div>
    ${card('Jadwal Laporan WhatsApp', scheduleCards || emptyState('Belum ada jadwal', 'Jadwal bawaan seharusnya sudah dibuat oleh migrasi.'))}
    ${card('Pratinjau Laporan', `<form method="get" action="/whatsapp/laporan/pratinjau" class="convert-form">${field('Jenis laporan', `<select name="type">${previewOpts}</select>`)}<button class="btn" type="submit">Lihat Pratinjau</button></form>`)}
    ${card('Riwayat Pengiriman', table(['Waktu', 'Jadwal', 'Pemicu', 'Status', 'Penerima', 'Pesan', 'Galat'], runRows, 'Belum ada riwayat pengiriman'), { flush: true })}`;
  sendHtml(
    c.res,
    await page(c, {
      active: 'wa-reports',
      title: 'WhatsApp — Laporan Terjadwal',
      subtitle: 'Digest manajemen, aging piutang/utang, dan peringatan stok menipis dikirim otomatis ke WhatsApp.',
      body,
    })
  );
}

/* ============================== gateway & AI ============================== */

async function gatewayPage(c: Ctx): Promise<void> {
  const st = await getWahaStatus();
  if (process.env.NODE_ENV === 'development' && process.env.WA_TEST_NUMBER && st.configured) {
    const ready = st.state === 'WORKING';
    sendHtml(c.res, await page(c, {
      active: 'wa-gateway', title: 'WhatsApp uji', subtitle: st.detail,
      body: `<section class="card"><h2>${pill(st.state, ready ? 'ok' : 'warn')}</h2>
        <p>Hanya pesan pribadi baru yang diproses. Balasan dibatasi ke pengirim yang menghubungi sesi ini.</p>
        ${ready ? '<a class="btn" href="/whatsapp">Kotak Masuk</a>' :
          '<p>Buka WhatsApp uji → Perangkat tertaut → Tautkan perangkat. Pindai QR lalu cek ulang koneksi.</p><a class="btn" target="_blank" rel="noopener" href="/whatsapp/gateway/qr">Tampilkan QR Login</a>'}
        <a class="btn btn-ghost" href="/whatsapp/gateway">Cek Ulang Koneksi</a></section>`
    }));
    return;
  }
  const secret = waWebhookSecret();
  const base = appUrl();
  const webhookUrl = `${base}/webhooks/evolution/${secret || '<WA_WEBHOOK_SECRET>'}`;
  const internalNumbers = (process.env.WA_INTERNAL_NUMBERS ?? '')
    .split(',')
    .map((x) => normalizePhone(x))
    .filter(Boolean);

  const stateTone = st.state === 'WORKING' ? 'ok' : st.state === 'unreachable' || st.state === 'error' || st.state === 'no_session' ? 'warn' : 'muted';
  const envRows: Array<[string, string]> = [
    ['Provider', `<code>${esc(waProvider())}</code>`],
    ['Gateway URL', waConfigured() ? `<code>${esc(gatewayUrl())}</code>` : '<span class="muted">(kosong — belum dikonfigurasi)</span>'],
    ['Instance', `<code>${esc(gatewayInstance())}</code>`],
    ['API key', gatewayApiKey() ? 'Terisi (disembunyikan)' : '<span class="muted">(kosong)</span>'],
    ['WA_WEBHOOK_SECRET', secret ? 'Terisi (disembunyikan)' : '<span style="color:var(--err)">Kosong — webhook dinonaktifkan</span>'],
    ['WA_INTERNAL_NUMBERS', internalNumbers.length ? internalNumbers.map((n) => `<code>${esc(waPhoneDisplay(n))}</code>`).join(', ') : '<span class="muted">(kosong — petakan kontak lewat menu Kontak)</span>'],
    ['AI Lokal', aiLocalConfigured() ? `Model <code>${esc(ollamaModel())}</code> di <code>${esc(ollamaUrl())}</code>` : '<span class="muted">OLLAMA_MODEL kosong — hanya aturan deterministik</span>'],
    ['Penjadwal laporan', process.env.WA_SCHEDULER_ENABLED === 'false' ? '<span class="muted">Nonaktif</span>' : 'Aktif'],
  ];

  const body = `
    <div class="callout ${waConfigured() ? 'callout-ok' : 'callout-warn'}">
      <strong>Status gateway:</strong> ${gatewayConfiguredLabel()} ${pill(st.state, stateTone)} — ${esc(st.detail)}
    </div>
    <div class="grid-2">
      <section class="card">
        <h2>Konfigurasi (.env)</h2>
        ${infoList(envRows)}
        <p class="small muted">Setelah mengubah <code>.env</code>, restart aplikasi (<code>npm start</code> atau layanan launchd/systemd).</p>
        <div class="form-actions">
          <a class="btn" href="/whatsapp/gateway">Cek Ulang Koneksi</a>
          ${
            waConfigured()
            ? `<a class="btn btn-ghost" href="${esc(gatewayUrl())}/manager" target="_blank" rel="noopener">Buka Dashboard Gateway ↗</a>`
              : ''
          }
          ${
            waConfigured() && st.reachable
              ? '<a class="btn btn-ghost" href="/whatsapp/gateway/qr" target="_blank" rel="noopener">Tampilkan QR Login ↗</a>'
              : ''
          }
        </div>
      </section>
       <section class="card">
         <h2>URL Webhook untuk ${esc(waProvider())}</h2>
        ${
          secret
            ? `<pre class="code-block" style="max-width:none;white-space:pre-wrap">${esc(webhookUrl)}</pre>
                <p class="small muted">Set URL ini sebagai webhook gateway dengan event <code>MESSAGES_UPSERT</code>. Rahasia ada di bagian URL — perlakukan seperti kata sandi.</p>
                <p class="small muted">Gateway dan aplikasi harus dapat saling menjangkau. Untuk instalasi lokal satu komputer, gunakan alamat <code>127.0.0.1</code> sesuai port aplikasi.</p>`
             : '<div class="callout callout-warn">Isi <code>WA_WEBHOOK_SECRET</code> dengan string acak panjang di <code>.env</code> lalu restart aplikasi agar endpoint webhook aktif.</div>'
        }
        <h2 style="margin-top:16px">Tes Kirim Pesan</h2>
        <form method="post" action="/whatsapp/gateway/test" class="stack">
          <div class="grid-2">
            ${field('Nomor tujuan *', '<input type="text" name="phone" required placeholder="62812xxxxxxx atau 0812xxxxxxx">')}
            ${field('Isi pesan *', '<input type="text" name="message" required value="Tes koneksi WhatsApp dari SIM Workshop Sakira.">')}
          </div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Kirim Tes</button></div>
        </form>
      </section>
    </div>
    <section class="card">
       <h2>Panduan Singkat Pemasangan Evolution API</h2>
      <ol class="small" style="line-height:1.7;margin:0;padding-left:20px">
         <li>Jalankan Evolution API secara lokal di port <code>8080</code> menggunakan Node.js atau Docker.</li>
         <li>Buat instance <code>${esc(gatewayInstance())}</code> dengan API key yang sama seperti <code>EVOLUTION_API_KEY</code>, lalu ambil QR dari dashboard atau endpoint connect.</li>
         <li>Scan QR dari WhatsApp nomor perusahaan melalui menu Perangkat Tertaut.</li>
         <li>Set webhook Evolution ke URL di atas dengan event <code>MESSAGES_UPSERT</code>. Status gateway di halaman ini harus <strong>WORKING</strong>.</li>
        <li><strong>AI lokal (llama.cpp / Ollama)</strong>: pastikan <code>llama-server</code> (endpoint OpenAI-compatible) atau <code>ollama serve</code> berjalan. Isi <code>OLLAMA_URL</code> di <code>.env</code> (mis. <code>http://127.0.0.1:8081</code> untuk llama-server, <code>http://127.0.0.1:11434</code> untuk Ollama) dan <code>OLLAMA_MODEL</code> (mis. <code>qwen3.5-4b</code>). Bila AI mati, sistem tetap memproses pesan dengan aturan deterministik.</li>
        <li><strong>Kontak internal</strong>: daftarkan nomor staf yang boleh bertanya data ke WhatsApp di menu <a href="/whatsapp/kontak">Kontak WA</a> (tipe <em>Internal</em>) atau isi <code>WA_INTERNAL_NUMBERS=62812…,62813…</code> di <code>.env</code>.</li>
        <li>Atur laporan otomatis di menu <a href="/whatsapp/laporan">Laporan Terjadwal</a>: aktifkan jadwal, jam, dan nomor penerima.</li>
      </ol>
       <div class="callout callout-warn" style="margin-top:12px">Evolution API terhubung ke WhatsApp melalui WhatsApp Web (tidak resmi). Risiko pembatasan nomor dari WhatsApp tetap ada — gunakan nomor khusus operasional, bukan nomor pribadi utama. Jangan buka gateway ke internet publik.</div>
    </section>`;
  sendHtml(
    c.res,
    await page(c, {
      active: 'wa-gateway',
      title: 'WhatsApp — Gateway & AI',
       subtitle: 'Status Evolution API, webhook, Ollama, dan tes pengiriman pesan.',
      body,
    })
  );
}

/* ============================== routes ============================== */

export const whatsappRoutes: Route[] = [
  // Webhook publik gateway WhatsApp — diverifikasi lewat rahasia di URL.
  {
    method: 'POST',
    path: '/webhooks/evolution/:secret',
    auth: false,
    handler: async (c) => {
      const expected = waWebhookSecret();
      if (!expected) {
        sendJson(c.res, { ok: false, error: 'Webhook WhatsApp belum dikonfigurasi (WA_WEBHOOK_SECRET kosong).' }, 503);
        return;
      }
      const given = c.params.secret ?? '';
      const a = Buffer.from(given);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        sendJson(c.res, { ok: false, error: 'Unauthorized' }, 401);
        return;
      }
      let raw: unknown = null;
      try {
        raw = JSON.parse(c.body.get('__json') ?? 'null');
      } catch {
        raw = null;
      }
      if (!raw || typeof raw !== 'object') {
        sendJson(c.res, { ok: false, error: 'Payload JSON tidak valid.' }, 400);
        return;
      }
      const parsed = parseWahaWebhook(raw);
      if (!parsed) {
        sendJson(c.res, { ok: true, ignored: true });
        return;
      }
      if (process.env.WA_WEBHOOK_SYNC === 'true') {
        const res = await ingestWahaMessage(parsed);
        sendJson(c.res, { ...res, ok: res.ok }, res.ok ? 200 : 500);
        return;
      }
      const q = enqueueWahaWebhook(raw);
      sendJson(c.res, { ok: true, queued: q.queued, ignored: q.ignored ?? false }, 202);
    },
  },
  // Alias lama agar konfigurasi webhook terdahulu tidak langsung rusak.
  {
    method: 'POST',
    path: '/webhooks/waha/:secret',
    auth: false,
    handler: async (c) => {
      const expected = waWebhookSecret();
      if (!expected) {
        sendJson(c.res, { ok: false, error: 'Webhook WhatsApp belum dikonfigurasi (WA_WEBHOOK_SECRET kosong).' }, 503);
        return;
      }
      const given = c.params.secret ?? '';
      const a = Buffer.from(given);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        sendJson(c.res, { ok: false, error: 'Unauthorized' }, 401);
        return;
      }
      let raw: unknown = null;
      try {
        raw = JSON.parse(c.body.get('__json') ?? 'null');
      } catch {
        raw = null;
      }
      if (!raw || typeof raw !== 'object') {
        sendJson(c.res, { ok: false, error: 'Payload JSON tidak valid.' }, 400);
        return;
      }
      const parsed = parseWahaWebhook(raw);
      if (!parsed) {
        sendJson(c.res, { ok: true, ignored: true });
        return;
      }
      if (process.env.WA_WEBHOOK_SYNC === 'true') {
        const res = await ingestWahaMessage(parsed);
        sendJson(c.res, { ...res, ok: res.ok }, res.ok ? 200 : 500);
        return;
      }
      const q = enqueueWahaWebhook(raw);
      sendJson(c.res, { ok: true, queued: q.queued, ignored: q.ignored ?? false }, 202);
    },
  },

  // Draft (statis lebih dulu sebelum /whatsapp/:id)
  { method: 'GET', path: '/whatsapp/drafts', perm: 'wa:inbox', handler: (c) => draftsPage(c) },
  {
    method: 'POST',
    path: '/whatsapp/drafts/:id/approve',
    perm: 'wa:inbox',
    handler: async (c) => {
      const note = inputTrim(c, 'note');
      const result = await approveWaDraft(requireUuid(c.params.id), c.user, note);
      await notifyDraftResult(result.draft, `Draft ${result.draft.draft_number} DISETUJUI dan diterapkan: ${result.message}`);
      flashRedirect(c.res, `/whatsapp/drafts/${result.draft.id}`, `${result.message} Draft ${result.draft.draft_number} diterapkan.`, 'ok');
    },
  },
  {
    method: 'POST',
    path: '/whatsapp/drafts/:id/reject',
    perm: 'wa:inbox',
    handler: async (c) => {
      const reason = inputTrim(c, 'note');
      const draft = await rejectWaDraft(requireUuid(c.params.id), c.user, reason);
      await notifyDraftResult(draft, `Draft ${draft.draft_number} DITOLAK: ${reason}`);
      flashRedirect(c.res, `/whatsapp/drafts/${draft.id}`, `Draft ${draft.draft_number} ditolak.`, 'ok');
    },
  },
  { method: 'GET', path: '/whatsapp/drafts/:id', perm: 'wa:inbox', handler: (c) => draftDetailPage(c) },

  // Kontak
  { method: 'GET', path: '/whatsapp/kontak', perm: 'wa:inbox', handler: (c) => contactsPage(c) },
  {
    method: 'POST',
    path: '/whatsapp/kontak',
    perm: 'wa:manage',
    handler: async (c) => {
      const phone = normalizePhone(inputTrim(c, 'phone'));
      if (!/^\d{8,16}$/.test(phone)) throw new Error('Nomor WhatsApp staf tidak valid. Gunakan format 08… atau 62…');
      const name = inputTrim(c, 'name').slice(0, 120) || null;
      const userId = inputTrim(c, 'user_id');
      if (!UUID_RE.test(userId)) throw new Error('Pilih akun staf yang aktif.');
      const staff = await query(
        `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id
         JOIN roles r ON r.id=ur.role_id
         WHERE u.id=$1 AND u.is_active=true AND r.code = ANY($2::text[])`,
        [userId, PERMISSIONS['wa:inbox']]
      );
      if (!staff.rows[0]) throw new Error('Akun staf tidak aktif atau tidak memiliki izin Kotak Masuk.');
      const existing = await query(`SELECT id FROM wa_contacts WHERE phone=$1`, [phone]);
      if (existing.rows[0]) throw new Error('Nomor ini sudah ada di Kontak. Gunakan tombol Ubah untuk menautkannya ke staf.');
      const added = await query<{ id: string }>(
        `INSERT INTO wa_contacts (phone, name, contact_type, user_id, is_active)
         VALUES ($1,$2,'internal',$3,true) ON CONFLICT (phone) DO NOTHING RETURNING id`,
        [phone, name, userId]
      );
      if (!added.rows[0]) throw new Error('Nomor ini sudah ada di Kontak. Gunakan tombol Ubah.');
      await recordAudit(humanAudit(c.user, 'create_wa_staff_contact', 'wa_contact', added.rows[0].id, {
        newValues: { phone, name, contact_type: 'internal', user_id: userId },
        ipAddress: c.ip, userAgent: c.ua, policyCheck: 'RED_LINE',
      }));
      flashRedirect(c.res, '/whatsapp/kontak', `Nomor staf ${waPhoneDisplay(phone)} ditambahkan dan ditautkan ke akun.`, 'ok');
    },
  },
  { method: 'GET', path: '/whatsapp/kontak/:id', perm: 'wa:manage', handler: (c) => contactEditPage(c) },
  {
    method: 'POST',
    path: '/whatsapp/kontak/:id',
    perm: 'wa:manage',
    handler: async (c) => {
      const id = requireUuid(c.params.id);
      const old = (await query<any>(`SELECT * FROM wa_contacts WHERE id = $1`, [id])).rows[0];
      if (!old) throw new Error('Kontak WhatsApp tidak ditemukan.');
      const name = inputTrim(c, 'name') || null;
      const contactType = inputTrim(c, 'contact_type', 'unknown');
      if (!['internal', 'customer', 'supplier', 'unknown'].includes(contactType)) throw new Error('Tipe kontak tidak valid.');
      const pick = async (fieldName: 'user_id' | 'customer_id' | 'supplier_id', table: string, label: string): Promise<string | null> => {
        const v = inputTrim(c, fieldName);
        if (!v) return null;
        if (!UUID_RE.test(v)) throw new Error(`${label} tidak valid.`);
        const found = await query(`SELECT id FROM ${table} WHERE id = $1`, [v]);
        if (!found.rows[0]) throw new Error(`${label} tidak ditemukan.`);
        return v;
      };
      const userId = await pick('user_id', 'users', 'Pengguna internal');
      const customerId = await pick('customer_id', 'customers', 'Pelanggan');
      const supplierId = await pick('supplier_id', 'suppliers', 'Supplier');
      const isActive = input(c, 'is_active') === '1';
      const notes = inputTrim(c, 'notes') || null;
      await query(
        `UPDATE wa_contacts SET name = $2, contact_type = $3, user_id = $4, customer_id = $5, supplier_id = $6, is_active = $7, notes = $8 WHERE id = $1`,
        [id, name, contactType, userId, customerId, supplierId, isActive, notes]
      );
      await recordAudit(
        humanAudit(c.user, 'update_wa_contact', 'wa_contact', id, {
          oldValues: {
            name: old.name,
            contact_type: old.contact_type,
            user_id: old.user_id,
            customer_id: old.customer_id,
            supplier_id: old.supplier_id,
            is_active: old.is_active,
          },
          newValues: { name, contact_type: contactType, user_id: userId, customer_id: customerId, supplier_id: supplierId, is_active: isActive },
          ipAddress: c.ip,
          userAgent: c.ua,
        })
      );
      flashRedirect(c.res, '/whatsapp/kontak', `Kontak ${waPhoneDisplay(old.phone)} diperbarui (${contactType}).`, 'ok');
    },
  },

  // Laporan terjadwal
  { method: 'GET', path: '/whatsapp/laporan', perm: 'wa:manage', handler: (c) => reportsPage(c) },
  {
    method: 'GET',
    path: '/whatsapp/laporan/pratinjau',
    perm: 'wa:manage',
    handler: async (c) => {
      const type = (c.query.get('type') ?? '').trim() || 'digest';
      if (!isWaReportType(type)) throw new Error('Jenis laporan tidak valid.');
      const text = await buildWaReportText(type);
      const body = `
        <p class="crumbs"><a href="/whatsapp/laporan">← Laporan Terjadwal</a></p>
        <section class="card">
          <h2>Pratinjau: ${esc(WA_REPORT_LABEL[type])}</h2>
          <div class="quote-text" style="font-size:0.86rem">${esc(text)}</div>
          <div class="form-actions"><a class="btn" href="/whatsapp/laporan">Kembali</a></div>
        </section>`;
      sendHtml(c.res, await page(c, { active: 'wa-reports', title: 'Pratinjau Laporan WhatsApp', subtitle: WA_REPORT_LABEL[type], body }));
    },
  },
  {
    method: 'POST',
    path: '/whatsapp/laporan/:id',
    perm: 'wa:manage',
    handler: async (c) => {
      const id = requireUuid(c.params.id);
      const old = (await query<WaScheduleRow>(`SELECT * FROM wa_schedules WHERE id = $1`, [id])).rows[0];
      if (!old) throw new Error('Jadwal laporan tidak ditemukan.');
      const timeRaw = inputTrim(c, 'time_of_day');
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(timeRaw)) throw new Error('Format jam tidak valid (gunakan HH:MM, mis. 17:00).');
      const time = normalizeTimeOfDay(timeRaw);
      const days = inputTrim(c, 'days') === 'daily' ? 'daily' : 'weekdays';
      const enabled = input(c, 'enabled') === '1';
      const recipients = parseRecipients(inputTrim(c, 'recipients'));
      if (enabled && !recipients.length) throw new Error('Isi minimal satu nomor penerima yang valid sebelum mengaktifkan jadwal.');
      await query(
        `UPDATE wa_schedules SET time_of_day = $2, days = $3, recipients = $4::jsonb, enabled = $5 WHERE id = $1`,
        [id, time, days, JSON.stringify(recipients), enabled]
      );
      const oldRecipients = parseRecipients(old.recipients);
      await recordAudit(
        humanAudit(c.user, 'update_wa_schedule', 'wa_schedule', id, {
          oldValues: { enabled: old.enabled, time_of_day: old.time_of_day, days: old.days, recipients: oldRecipients },
          newValues: { enabled, time_of_day: time, days, recipients },
          ipAddress: c.ip,
          userAgent: c.ua,
        })
      );
      flashRedirect(
        c.res,
        '/whatsapp/laporan',
        `Jadwal "${old.name}" disimpan (${enabled ? 'aktif' : 'nonaktif'}, ${time} WIB, ${days === 'daily' ? 'setiap hari' : 'Senin–Jumat'}, ${recipients.length} penerima).`,
        'ok'
      );
    },
  },
  {
    method: 'POST',
    path: '/whatsapp/laporan/:id/run',
    perm: 'wa:manage',
    handler: async (c) => {
      const id = requireUuid(c.params.id);
      const s = (await query<WaScheduleRow>(`SELECT * FROM wa_schedules WHERE id = $1`, [id])).rows[0];
      if (!s) throw new Error('Jadwal laporan tidak ditemukan.');
      const res = await runScheduleById(id, { trigger: 'manual', userId: c.user.id });
      await recordAudit(
        humanAudit(c.user, 'run_wa_report', 'wa_schedule', id, {
          newValues: { code: s.code, status: res.status, recipients: res.recipients.length, ok: res.ok, skipped: res.skipped, failed: res.failed, error: res.error },
          ipAddress: c.ip,
          userAgent: c.ua,
        })
      );
      if (res.status === 'sent') {
        flashRedirect(c.res, '/whatsapp/laporan', `Laporan "${s.name}" terkirim ke ${res.ok} penerima.`, 'ok');
      } else if (res.status === 'partial') {
        flashRedirect(c.res, '/whatsapp/laporan', `Laporan "${s.name}" terkirim ke ${res.ok} penerima; ${res.failed} gagal. ${res.error ?? ''}`, 'warn');
      } else if (res.status === 'skipped') {
        flashRedirect(c.res, '/whatsapp/laporan', `Laporan "${s.name}" dilewati: ${res.error ?? 'tidak ada penerima / gateway mati.'}`, 'warn');
      } else {
        flashRedirect(c.res, '/whatsapp/laporan', `Laporan "${s.name}" gagal dikirim: ${res.error ?? 'kesalahan tidak diketahui.'}`, 'err');
      }
    },
  },

  // Gateway & AI
  { method: 'GET', path: '/whatsapp/gateway', perm: 'wa:manage', handler: (c) => gatewayPage(c) },
  {
    method: 'GET',
    path: '/whatsapp/gateway/qr',
    perm: 'wa:manage',
    handler: async (c) => {
      const qr = await fetchWahaQr();
      if (!qr.ok || !qr.data) {
        flashRedirect(c.res, '/whatsapp/gateway', qr.error ?? 'QR tidak tersedia.', 'err');
        return;
      }
      c.res.writeHead(200, {
        'Content-Type': qr.contentType ?? 'image/png',
        'Cache-Control': 'no-store',
        'Content-Disposition': 'inline; filename="whatsapp-qr.png"',
      });
      c.res.end(qr.data);
    },
  },
  {
    method: 'POST',
    path: '/whatsapp/gateway/test',
    perm: 'wa:manage',
    handler: async (c) => {
      const phone = inputTrim(c, 'phone');
      const message = inputTrim(c, 'message');
      if (!normalizePhone(phone)) throw new Error('Nomor tujuan tidak valid.');
      if (!message) throw new Error('Isi pesan wajib diisi.');
      const res = await sendToPhone(phone, message, { sentBy: c.user.id, purpose: 'test' });
      await recordAudit(
        humanAudit(c.user, 'wa_gateway_test', 'wa_conversation', res.conversationId, {
          newValues: { phone: normalizePhone(phone), ok: res.ok, skipped: res.skipped ?? false, error: res.error ?? null },
          ipAddress: c.ip,
          userAgent: c.ua,
        })
      );
      if (res.ok) flashRedirect(c.res, '/whatsapp/gateway', `Pesan tes terkirim ke ${waPhoneDisplay(phone)}.`, 'ok');
      else if (res.skipped) flashRedirect(c.res, '/whatsapp/gateway', `Pesan tes dicatat, tetapi gateway ${waProvider()} belum dikonfigurasi (status: Dilewati).`, 'warn');
      else flashRedirect(c.res, '/whatsapp/gateway', `Pesan tes gagal dikirim: ${res.error ?? 'kesalahan tidak diketahui'}`, 'err');
    },
  },

  // Kotak masuk & detail percakapan (route dinamis paling akhir)
  { method: 'GET', path: '/whatsapp', perm: 'wa:inbox', handler: (c) => inboxPage(c) },
  { method: 'GET', path: '/whatsapp/:id', perm: 'wa:inbox', handler: (c) => inboxPage(c, requireUuid(c.params.id)) },
  {
    method: 'POST',
    path: '/whatsapp/:id/reply',
    perm: 'wa:inbox',
    handler: async (c) => {
      const id = requireUuid(c.params.id);
      const conv = (await query<any>(`SELECT id, phone, status, assigned_to FROM wa_conversations WHERE id = $1`, [id])).rows[0];
      if (!conv) throw new Error('Percakapan WhatsApp tidak ditemukan.');
      requireReplyAssignment(c, conv.assigned_to);
      const body = inputTrim(c, 'body');
      if (!body) throw new Error('Isi balasan wajib diisi.');
      if (body.length > 4000) throw new Error('Balasan maksimal 4000 karakter.');
      const resolve = input(c, 'resolve') === '1';
      const result = await sendAndLog(conv, body, { sentBy: c.user.id, purpose: 'human_reply' });
      await query(`UPDATE wa_conversations SET status = $2, assigned_to = COALESCE(assigned_to, $3) WHERE id = $1`, [
        id,
        result.ok ? (resolve ? 'resolved' : 'open') : 'pending_human',
        c.user.id,
      ]);
      await recordAudit(
        humanAudit(c.user, 'whatsapp_reply', 'wa_conversation', id, {
          newValues: {
            length: body.length,
            resolve,
            delivery: result.ok ? 'sent' : result.skipped ? 'skipped' : 'failed',
            error: result.error ?? null,
          },
          ipAddress: c.ip,
          userAgent: c.ua,
        })
      );
      if (result.ok) flashRedirect(c.res, `/whatsapp/${id}`, 'Balasan terkirim via WhatsApp.', 'ok');
      else if (result.skipped) {
        flashRedirect(c.res, `/whatsapp/${id}`, `Balasan tercatat di percakapan, tetapi gateway ${waProvider()} belum dikonfigurasi/aktif sehingga belum terkirim (status: Dilewati).`, 'warn');
      } else flashRedirect(c.res, `/whatsapp/${id}`, `Balasan gagal dikirim: ${result.error ?? 'kesalahan tidak diketahui'}`, 'err');
    },
  },
  {
    method: 'POST',
    path: '/whatsapp/:id/send-suggestion',
    perm: 'wa:inbox',
    handler: async (c) => {
      const id = requireUuid(c.params.id);
      const conv = (await query<any>(`SELECT id, phone, status, assigned_to FROM wa_conversations WHERE id = $1`, [id])).rows[0];
      if (!conv) throw new Error('Percakapan WhatsApp tidak ditemukan.');
      requireReplyAssignment(c, conv.assigned_to);
      const msgId = inputTrim(c, 'message_id');
      if (!UUID_RE.test(msgId)) throw new Error('Pesan tidak valid.');
      const msg = (
        await query<any>(`SELECT id, ai_reply, status FROM wa_messages WHERE id = $1 AND conversation_id = $2 AND direction = 'in'
          AND status='needs_human' AND NOT (ai_meta @> '{"suggestion_sent":true}'::jsonb)`, [msgId, id])
      ).rows[0];
      if (!msg) throw new Error('Pesan tidak ditemukan pada percakapan ini.');
      const text = String(msg.ai_reply ?? '').trim();
      if (!text) throw new Error('Pesan ini tidak memiliki saran balasan AI.');
      const result = await sendAndLog(conv, text, { sentBy: c.user.id, purpose: 'ai_suggestion' });
      // Mengirim saran tidak berarti mengambil alih percakapan.
      if (result.ok) {
        await query(`UPDATE wa_messages SET status='handled', ai_meta = ai_meta || '{"suggestion_sent":true}'::jsonb WHERE id = $1`, [msgId]);
        await query(`UPDATE wa_conversations SET status='open' WHERE id=$1 AND last_direction='out'`, [id]);
      }
      await recordAudit(
        humanAudit(c.user, 'whatsapp_send_ai_suggestion', 'wa_conversation', id, {
          newValues: {
            message_id: msgId,
            delivery: result.ok ? 'sent' : result.skipped ? 'skipped' : 'failed',
            error: result.error ?? null,
          },
          ipAddress: c.ip,
          userAgent: c.ua,
        })
      );
      if (result.ok) flashRedirect(c.res, `/whatsapp/${id}`, 'Saran balasan AI terkirim via WhatsApp.', 'ok');
      else if (result.skipped) flashRedirect(c.res, `/whatsapp/${id}`, `Saran balasan tercatat, tetapi gateway ${waProvider()} belum aktif (status: Dilewati).`, 'warn');
      else flashRedirect(c.res, `/whatsapp/${id}`, `Gagal mengirim saran AI: ${result.error ?? 'kesalahan tidak diketahui'}`, 'err');
    },
  },
  {
    method: 'POST',
    path: '/whatsapp/:id/status',
    perm: 'wa:inbox',
    handler: async (c) => {
      const id = requireUuid(c.params.id);
      const status = inputTrim(c, 'status');
      if (!['open', 'pending_human', 'resolved'].includes(status)) throw new Error('Status percakapan tidak valid.');
      const old = await query(`SELECT status FROM wa_conversations WHERE id = $1`, [id]);
      if (!old.rows[0]) throw new Error('Percakapan WhatsApp tidak ditemukan.');
      await query(`UPDATE wa_conversations SET status = $2 WHERE id = $1`, [id, status]);
      await recordAudit(
        humanAudit(c.user, 'whatsapp_set_status', 'wa_conversation', id, {
          oldValues: { status: old.rows[0].status },
          newValues: { status },
          ipAddress: c.ip,
          userAgent: c.ua,
        })
      );
      const label = status === 'resolved' ? 'ditandai selesai' : status === 'pending_human' ? 'ditandai perlu dijawab' : 'dibuka kembali';
      flashRedirect(c.res, `/whatsapp/${id}`, `Percakapan ${label}.`, 'ok');
    },
  },
  {
    method: 'POST',
    path: '/whatsapp/:id/assign',
    perm: 'wa:inbox',
    handler: async (c) => {
      const id = requireUuid(c.params.id);
      const assign = inputTrim(c, 'assign');
      if (!['none', 'me', 'staff'].includes(assign)) throw new Error('Penugasan tidak valid.');
      const old = await query(`SELECT assigned_to FROM wa_conversations WHERE id = $1`, [id]);
      if (!old.rows[0]) throw new Error('Percakapan WhatsApp tidak ditemukan.');
      if (old.rows[0].assigned_to && old.rows[0].assigned_to !== c.user.id && !can(c.user, 'wa:manage')) {
        throw new Error('Penugasan milik staf lain hanya dapat diubah oleh pengelola WhatsApp.');
      }
      let target: string | null = assign === 'none' ? null : c.user.id;
      if (assign === 'staff') {
        if (!can(c.user, 'wa:manage')) throw new Error('Anda tidak memiliki izin untuk menugaskan staf lain.');
        const userId = inputTrim(c, 'user_id');
        if (!UUID_RE.test(userId)) throw new Error('Staf tidak valid.');
        const found = await query<{ id: string }>(
          `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id
           JOIN roles r ON r.id=ur.role_id
           WHERE u.id=$1 AND u.is_active=true AND r.code = ANY($2::text[])`,
          [userId, PERMISSIONS['wa:inbox']]
        );
        if (!found.rows[0]) throw new Error('Staf tidak aktif atau tidak memiliki izin Kotak Masuk.');
        target = userId;
      }
      await query(
        target
          ? `UPDATE wa_conversations SET assigned_to = $2, ai_enabled = false,
             status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END WHERE id = $1`
          : `UPDATE wa_conversations SET assigned_to = $2 WHERE id = $1`,
        [id, target]
      );
      await recordAudit(
        humanAudit(c.user, 'whatsapp_assign', 'wa_conversation', id, {
          oldValues: { assigned_to: old.rows[0].assigned_to },
          newValues: { assigned_to: target },
          ipAddress: c.ip,
          userAgent: c.ua,
        })
      );
      if (target && target !== old.rows[0].assigned_to && (await getSettings()).waStaffRelayEnabled) {
        try {
          const staff = await query<{ phone: string }>(
            `SELECT phone FROM wa_contacts WHERE user_id=$1 AND contact_type='internal' AND is_active=true ORDER BY created_at LIMIT 1`,
            [target]
          );
          if (staff.rows[0]) {
            await sendToPhone(staff.rows[0].phone,
              `Anda mendapat tugas chat pelanggan (kode ${id.slice(0, 8)}). Kirim TUGAS SAYA untuk daftar, lalu BALAS ${id.slice(0, 8)} <pesan>. Pelanggan menerima dari nomor bisnis.`,
              { sentBy: c.user.id, purpose: 'staff_assignment' });
          }
        } catch (err) {
          log.warn('notifikasi penugasan WA gagal', { conversationId: id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      flashRedirect(c.res, `/whatsapp/${id}`, target ? 'Percakapan ditugaskan; balasan AI otomatis dimatikan agar tidak mendahului staf.' : 'Penugasan percakapan dilepas.', 'ok');
    },
  },
  {
    method: 'POST',
    path: '/whatsapp/:id/toggle-ai',
    perm: 'wa:manage',
    handler: async (c) => {
      const id = requireUuid(c.params.id);
      const r = await query<{ ai_enabled: boolean }>(`UPDATE wa_conversations SET ai_enabled = NOT ai_enabled WHERE id = $1 RETURNING ai_enabled`, [id]);
      if (!r.rows[0]) throw new Error('Percakapan WhatsApp tidak ditemukan.');
      const on = r.rows[0].ai_enabled;
      await recordAudit(
        humanAudit(c.user, 'whatsapp_toggle_ai', 'wa_conversation', id, {
          newValues: { ai_enabled: on },
          ipAddress: c.ip,
          userAgent: c.ua,
        })
      );
      flashRedirect(
        c.res,
        `/whatsapp/${id}`,
        on ? 'AI diaktifkan. Balasan pelanggan otomatis berjalan setelah penugasan staf dilepas.' : 'AI dinonaktifkan — pesan baru akan dieskalasi ke manusia.',
        'ok'
      );
    },
  },
];

/** Pastikan pengaturan perusahaan terpakai (menghindari impor tak terpakai di build tertentu). */
export async function waCompanyName(): Promise<string> {
  return (await getSettings()).companyName;
}
