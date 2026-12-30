/** Modul komersial: lead, survei, proyek, BOM, estimasi, penawaran, kontrak. */
import type { Route, Ctx } from '../ctx';
import { agentCtx, input, inputDate, inputInt, inputMoney, inputNum, inputTrim } from '../ctx';
import { query, withTx } from '../../lib/db';
import { nextDoc } from '../../lib/docnum';
import { recordAudit, humanAudit } from '../../lib/audit';
import { getSettings } from '../../lib/config';
import { sendMail } from '../../lib/mailer';
import { normalizePhone, waLink } from '../../lib/wa';
import { addDays, toIsoDate } from '../../engine/billing';
import { buildQuotePdf } from '../../services/crm-documents';
import { scheduleQuoteReminders } from '../../services/crm-reminders';
import { claimSendRequest, finishSendRequest } from '../../services/crm-send';
import { allocateSellPrices } from '../../engine/estimate';
import { runIntake } from '../../agents/intake';
import { runSurvey } from '../../agents/survey';
import { runEngineering } from '../../agents/engineering';
import { runEstimating } from '../../agents/estimating';
import { runContract } from '../../agents/contract';
import { runBilling } from '../../agents/billing';
import { can } from '../auth';
import { badge, card, emptyState, field, infoList, page, postButton, table } from '../ui';
import { esc, flashRedirect, formatDate, formatDateTime, formatPercent, formatQty, isoDate, rupiah, sendHtml, todayIso } from '../http';
import { renderEstimateDetailPage, renderEstimateFormPage, renderProjectPage } from '../views/project';
import { renderQuotePrint } from '../print';

const SOURCES: Array<[string, string]> = [
  ['whatsapp', 'WhatsApp'],
  ['email', 'Email'],
  ['telepon', 'Telepon'],
  ['walk_in', 'Walk-in'],
];
const STRUCTURES: Array<[string, string]> = [
  ['kanopi', 'Kanopi'],
  ['rak', 'Rak heavy duty'],
  ['baja_ringan', 'Baja ringan / konstruksi ringan'],
  ['baja_berat', 'Baja berat'],
  ['lainnya', 'Lainnya'],
];

export type WorkMode = 'bengkel' | 'bengkel_lapangan' | 'lapangan';

export const WORK_MODE_LABELS: Record<WorkMode, string> = {
  bengkel: 'Bengkel saja',
  bengkel_lapangan: 'Bengkel + pemasangan',
  lapangan: 'Full onsite',
};

/** Template langkah Work Order per tipe pekerjaan proyek. */
export const WO_STEPS: Record<WorkMode, string[]> = {
  bengkel: [
    'Potong baja sesuai BOM (workshop)',
    'Bor & pasang pelat tapak / stiffener',
    'Las rangka utama',
    'Pengecekan dimensi & kelurusan',
    'Pengecatan / finishing anti karat',
  ],
  bengkel_lapangan: [
    'Potong baja sesuai BOM (workshop)',
    'Bor & pasang pelat tapak / stiffener',
    'Las rangka utama',
    'Pengecekan dimensi & kelurusan',
    'Pengecatan / finishing anti karat',
    'Mobilisasi ke site',
    'Pasang angkur & pelat tapak',
    'Pasang rangka & penutup atap',
    'QC akhir & penyerahan',
  ],
  lapangan: [
    'Mobilisasi ke site',
    'Pemeriksaan kesiapan lokasi & patokan',
    'Terima komponen & material di lokasi',
    'Pemasangan rangka & struktur',
    'Alignment & bolting / las site',
    'QC inspeksi lokasi',
    'Punch list & koreksi',
  ],
};

export function normalizeWorkMode(value: unknown): WorkMode {
  return value === 'bengkel' || value === 'bengkel_lapangan' || value === 'lapangan' ? value : 'bengkel_lapangan';
}

export function woStepsFor(mode?: string | null): string[] {
  return WO_STEPS[normalizeWorkMode(mode)];
}

/** @deprecated gunakan woStepsFor(work_mode) */
export const DEFAULT_WO_STEPS = WO_STEPS.bengkel_lapangan;

/* ============================== LEAD PAGES ============================== */

function leadStatusBadge(s: string): string {
  return badge(s);
}

async function leadsPage(c: Ctx): Promise<void> {
  const status = c.query.get('status') ?? '';
  const q = (c.query.get('q') ?? '').trim();
  const params: unknown[] = [];
  const conds: string[] = [];
  if (status) {
    params.push(status);
    conds.push(`l.status = $${params.length}`);
  }
  if (q) {
    params.push(`%${q}%`);
    conds.push(`(l.lead_number ILIKE $${params.length} OR l.contact_person ILIKE $${params.length} OR l.phone ILIKE $${params.length} OR l.inquiry_text ILIKE $${params.length})`);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const list = await query(
    `SELECT l.*, crm_blocked(l.id,'wa') AS stopped, c.company_name, (SELECT count(*) FROM surveys s WHERE s.lead_id = l.id) AS survey_count,
            (SELECT p.id FROM projects p WHERE p.lead_id = l.id LIMIT 1) AS project_id,
            (SELECT p.project_code FROM projects p WHERE p.lead_id = l.id LIMIT 1) AS project_code
     FROM leads l LEFT JOIN customers c ON c.id = l.customer_id ${where} ORDER BY l.created_at DESC LIMIT 200`,
    params
  );
  const customers = await query(`SELECT id, company_name, contact_person, phone FROM customers WHERE is_active = true ORDER BY company_name`);

  const rows = list.rows.map((l: any) => [
    `<a href="/leads/${esc(l.id)}"><strong>${esc(l.lead_number)}</strong></a><br><span class="small muted">${formatDate(l.created_at)}</span>`,
    `<strong>${esc(l.contact_person ?? '—')}</strong><br><span class="small muted">${esc(l.company_name ?? '')}</span><br><span class="small">${esc(l.phone ?? '')}</span>`,
    esc(SOURCES.find(([k]) => k === l.source)?.[1] ?? l.source),
    `<span class="num">${l.estimated_value ? rupiah(l.estimated_value) : '—'}</span>`,
    l.project_id ? `<a href="/projects/${esc(l.project_id)}">${esc(l.project_code)}</a>` : `${Number(l.survey_count)} survei`,
    leadStatusBadge(l.status),
    `<span class="btn-row"><a class="btn btn-sm" href="/leads/${esc(l.id)}">Detail</a>${l.phone && !l.stopped ? `<a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(waLink(l.phone, `Halo ${l.contact_person ?? ''}, terima kasih telah menghubungi CV. Satria Kirana (Workshop Sakira).`))}">WA</a>` : ''}</span>`,
  ]);

  const addForm = can(c.user, 'lead:create')
    ? `<section class="card" id="prospek-baru"><h2>+ Catat Inquiry Baru (AG-01)</h2>
        <form method="post" action="/leads" class="stack">
          <div class="grid-3">
            ${field('Sumber inquiry *', `<select name="source" required>${SOURCES.map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>`)}
            ${field('Pelanggan (master, opsional)', `<select name="customer_id"><option value="">— pelanggan baru / belum terdaftar —</option>${customers.rows.map((cu: any) => `<option value="${esc(cu.id)}" data-contact="${esc(cu.contact_person ?? '')}" data-phone="${esc(cu.phone ?? '')}">${esc(cu.company_name)}</option>`).join('')}</select>`)}
            ${field('Estimasi nilai (Rp, opsional)', '<input type="number" name="estimated_value" min="0" step="1" placeholder="mis. 50000000">')}
          </div>
          <div class="grid-2">
            ${field('Nama kontak', '<input type="text" name="contact_person" maxlength="200" placeholder="Bpk. Hendra">')}
            ${field('Nomor telepon / WhatsApp', '<input type="text" name="phone" maxlength="30" placeholder="0812xxxxxxxx">', 'Kosongkan agar sistem mengekstrak nomor dari teks inquiry.')}
          </div>
          ${field('Teks inquiry *', '<textarea name="inquiry_text" rows="4" required minlength="5" placeholder="Tempel pesan WhatsApp / email pelanggan di sini…"></textarea>', 'AG-01 mem-parsi kontak, nomor telepon, dan membuat draft lead. Tidak menetapkan harga.')}
          <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Lead</button></div>
        </form>
      </section>`
    : '';

  const body = `
    ${addForm}
    <div class="card-head">
      <form method="get" action="/leads" class="convert-form">
        <input type="search" name="q" value="${esc(q)}" placeholder="Cari nomor, kontak, telepon, teks…">
        <select name="status">${[['', 'Semua status'], ['open', 'Baru'], ['qualified', 'Terkualifikasi'], ['converted', 'Jadi Proyek'], ['lost', 'Batal']].map(([k, v]) => `<option value="${k}"${k === status ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
    </div>
    ${card('Daftar Lead & Inquiry', table(['Nomor', 'Kontak', 'Sumber', '#Estimasi', 'Progres', 'Status', 'Aksi'], rows, 'Belum ada lead'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'leads', title: 'Lead & Inquiry', subtitle: 'Tangkap inquiry dari WhatsApp, email, telepon, atau walk-in. AG-01 hanya membuat draft; kualifikasi & konversi adalah keputusan manusia.', body }));
}

async function leadDetailPage(c: Ctx, leadId: string): Promise<void> {
  const lr = await query(
    `SELECT l.*, crm_blocked(l.id,'wa') AS stopped, c.company_name, c.phone AS customer_phone, (SELECT p.id FROM projects p WHERE p.lead_id = l.id LIMIT 1) AS project_id,
            (SELECT p.project_code FROM projects p WHERE p.lead_id = l.id LIMIT 1) AS project_code
     FROM leads l LEFT JOIN customers c ON c.id = l.customer_id WHERE l.id = $1`,
    [leadId]
  );
  const lead = lr.rows[0];
  if (!lead) throw new Error('Lead tidak ditemukan.');
  const surveys = (await query(`SELECT * FROM surveys WHERE lead_id = $1 ORDER BY created_at DESC`, [leadId])).rows;
  const settings = await getSettings();

  const actions: string[] = [];
  if (lead.status === 'open' && can(c.user, 'lead:manage')) actions.push(postButton(c, `/leads/${lead.id}/qualify`, 'Kualifikasi Lead', { cls: 'btn-primary' }));
  if (['open', 'qualified'].includes(lead.status) && can(c.user, 'lead:manage')) {
    actions.push(`<details style="display:inline-block"><summary class="btn btn-sm">Tandai Batal</summary><form method="post" action="/leads/${lead.id}/lost" class="convert-form" style="margin-top:6px"><input type="text" name="lost_reason" required placeholder="Alasan batal (mis. harga)"><button class="btn btn-sm" type="submit">Simpan</button></form></details>`);
  }
  if (lead.project_id) actions.push(`<a class="btn btn-sm btn-primary" href="/projects/${esc(lead.project_id)}">Buka Proyek ${esc(lead.project_code)} →</a>`);

  const surveyRows = surveys.map((s: any) => [
    `<a href="#s-${esc(s.id)}"><strong>${esc(s.survey_number)}</strong></a>`,
    `<span class="nowrap">${formatDate(s.survey_date)}</span>`,
    esc(s.structure_type),
    `${formatQty(s.width_m)}×${formatQty(s.length_m)}×${formatQty(s.height_m)} m<br><span class="small muted">${formatQty(s.area_m2)} m²</span>`,
    `<span class="small">${esc(s.recommended_next)}</span>`,
    badge(s.status),
  ]);

  const surveyDetails = surveys
    .map(
      (s: any) => `<div class="subcard" id="s-${esc(s.id)}">
        <div class="subcard-head"><strong>${esc(s.survey_number)} · ${esc(s.structure_type)} · ${formatQty(s.area_m2)} m²</strong>${badge(s.status)}</div>
        ${infoList([
          ['Lokasi', esc(s.location)],
          ['Dimensi (P×L×T)', `${formatQty(s.width_m)} × ${formatQty(s.length_m)} × ${formatQty(s.height_m)} m`],
          ['Kebutuhan', (s.requirements as string[])?.map(esc).join('; ') || '—'],
          ['Risiko', (s.risks as string[])?.map(esc).join('; ') || '—'],
          ['Rekomendasi', esc(s.recommended_next)],
          ['Catatan', esc(s.notes ?? '—')],
        ])}
        ${s.status === 'draft' && can(c.user, 'survey:approve') ? `<div class="form-actions">${postButton(c, `/surveys/${s.id}/approve`, 'Setujui Survei', { cls: 'btn-primary' })}</div>` : ''}
      </div>`
    )
    .join('');

  const surveyForm =
    ['open', 'qualified'].includes(lead.status) && can(c.user, 'survey:create')
      ? `<details${surveys.length ? '' : ' open'} style="margin-top:12px"><summary><strong>+ Catat Hasil Survei Lapangan (AG-02)</strong></summary>
          <form method="post" action="/leads/${lead.id}/survey" class="stack" style="margin-top:10px">
            <div class="grid-3">
              ${field('Tanggal survei *', `<input type="date" name="survey_date" required value="${todayIso()}">`)}
              ${field('Jenis struktur *', `<select name="structure_type" required>${STRUCTURES.map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>`)}
              ${field('Lokasi *', `<input type="text" name="location" required value="${esc(lead.customer_id ? '' : '')}" placeholder="Alamat lokasi pekerjaan">`)}
            </div>
            <div class="grid-3">
              ${field('Lebar (m) *', '<input type="number" name="width_m" required min="0.1" step="0.01" placeholder="6">')}
              ${field('Panjang (m) *', '<input type="number" name="length_m" required min="0.1" step="0.01" placeholder="12">')}
              ${field('Tinggi (m) *', '<input type="number" name="height_m" required min="0.1" step="0.01" placeholder="3.5">')}
            </div>
            ${field('Catatan survei', '<textarea name="notes" rows="2" placeholder="Kondisi lahan, akses, kebutuhan khusus…"></textarea>')}
            <div class="form-actions"><button class="btn btn-primary" type="submit">Buat Draft Laporan Survei</button></div>
          </form>
        </details>`
      : '';

  const convertForm =
    lead.status === 'qualified' && !lead.project_id && can(c.user, 'lead:manage')
      ? `<section class="card"><h2>Jadikan Proyek</h2>
          <form method="post" action="/leads/${lead.id}/convert" class="stack">
            <div class="grid-2">
              ${field('Nama proyek *', `<input type="text" name="project_name" required value="${esc(lead.company_name ? `Pekerjaan ${lead.contact_person ?? ''}`.trim() : `Proyek ${lead.contact_person ?? lead.lead_number}`)}" placeholder="mis. Kanopi Alderon Gudang Cibinong">`)}
              ${field('Lokasi', `<input type="text" name="location" placeholder="Alamat lokasi pekerjaan">`)}
            </div>
            <div class="grid-2">
              ${field('Pelanggan', lead.customer_id ? `<input type="text" value="${esc(lead.company_name)}" disabled><span class="small muted">Terhubung ke master pelanggan.</span>` : `<input type="text" name="customer_name" value="${esc(lead.contact_person ?? '')}" placeholder="Nama perusahaan / pelanggan">`, 'Bila pelanggan belum ada di master, sistem membuat data pelanggan baru.')}
              ${field('Survei yang disetujui', `<select name="survey_id"><option value="">— tanpa survei —</option>${surveys.filter((s: any) => s.status === 'approved').map((s: any) => `<option value="${esc(s.id)}">${esc(s.survey_number)} · ${esc(s.structure_type)} · ${formatQty(s.area_m2)} m²</option>`).join('')}</select>`, 'Disarankan memilih survei yang sudah disetujui agar BOM dapat digenerate AG-03.')}
            </div>
            ${field('Tipe pekerjaan', `<select name="work_mode">${(Object.keys(WORK_MODE_LABELS) as WorkMode[]).map((m) => `<option value="${m}"${m === 'bengkel_lapangan' ? ' selected' : ''}>${esc(WORK_MODE_LABELS[m])}</option>`).join('')}</select>`, 'Menentukan template langkah work order: bengkel saja, bengkel + pemasangan, atau full onsite.')}
            <div class="form-actions"><button class="btn btn-primary" type="submit">Buat Proyek</button></div>
          </form>
        </section>`
      : '';

  const info = card(
    `Lead ${lead.lead_number}`,
    `${infoList([
      ['Status', leadStatusBadge(lead.status)],
      ['Sumber', esc(SOURCES.find(([k]) => k === lead.source)?.[1] ?? lead.source)],
      ['Kontak', `<strong>${esc(lead.contact_person ?? '—')}</strong>`],
      ['Pelanggan', lead.customer_id ? `<a href="/customers/${esc(lead.customer_id)}">${esc(lead.company_name ?? '—')}</a>` : '<span class="muted">Belum terdaftar di master</span>'],
      ['Telepon / WA', lead.stopped ? 'Kontak diblokir' : lead.phone ? `<a target="_blank" rel="noopener" href="${esc(waLink(lead.phone, `Halo ${lead.contact_person ?? ''}, kami dari CV. Satria Kirana (Workshop Sakira) menindaklanjuti inquiry Anda.`))}">${esc(lead.phone)}</a>` : '—'],
      ['Estimasi nilai', lead.estimated_value ? rupiah(lead.estimated_value) : '—'],
      ['Dibuat', formatDateTime(lead.created_at)],
      ['Alasan batal', esc(lead.lost_reason ?? '—')],
    ])}
    <h3 class="sub-title">Teks Inquiry</h3>
    <div class="quote-text">${esc(lead.inquiry_text)}</div>`,
    { actions: actions.join('') }
  );

  const surveySection = card(
    'Survei Lapangan',
    `${surveyDetails || emptyState('Belum ada survei', 'Catat hasil survei lapangan agar AG-02 memvalidasi dimensi, kebutuhan teknis, dan risiko.')}
     ${surveys.length ? `<h3 class="sub-title">Daftar Survei</h3>${table(['Nomor', 'Tanggal', 'Struktur', 'Dimensi', 'Rekomendasi', 'Status'], surveyRows)}` : ''}
     ${surveyForm}`,
    { id: 'survei' }
  );

  const body = `${info}${surveySection}${convertForm}`;
  sendHtml(c.res, await page(c, { active: 'leads', title: `Lead ${lead.lead_number}`, subtitle: lead.contact_person ?? '', body }));
  void settings;
}

/* ============================== PROJECTS LIST ============================== */

async function projectsPage(c: Ctx): Promise<void> {
  const status = c.query.get('status') ?? '';
  const q = (c.query.get('q') ?? '').trim();
  const params: unknown[] = [];
  const conds: string[] = [];
  if (status) {
    params.push(status);
    conds.push(`p.status = $${params.length}`);
  }
  if (q) {
    params.push(`%${q}%`);
    conds.push(`(p.project_code ILIKE $${params.length} OR p.name ILIKE $${params.length} OR c.company_name ILIKE $${params.length} OR l.contact_person ILIKE $${params.length})`);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const list = await query(
    `SELECT p.*, COALESCE(c.company_name, l.contact_person, '—') AS customer_name,
            (SELECT COALESCE(SUM(i.total - i.paid_amount), 0) FROM invoices i WHERE i.project_id = p.id AND i.status IN ('sent','partial')) AS ar_open,
            (SELECT count(*) FROM work_orders w WHERE w.project_id = p.id AND w.status IN ('released','in_progress')) AS wo_open
     FROM projects p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN leads l ON l.id = p.lead_id
     ${where} ORDER BY p.created_at DESC LIMIT 200`,
    params
  );
  const rows = list.rows.map((p: any) => [
    `<a href="/projects/${esc(p.id)}"><strong>${esc(p.project_code)}</strong></a><br><span class="small muted">${formatDate(p.created_at)}</span>`,
    `<a href="/projects/${esc(p.id)}"><strong>${esc(p.name)}</strong></a><br><span class="small muted">${esc(p.location ?? '—')}</span>`,
    esc(p.customer_name),
    badge(p.status),
    `<div class="small">${Number(p.progress_percent)}%</div><div style="height:5px;background:#ece7dd;border-radius:3px;overflow:hidden"><div style="height:5px;width:${Math.max(0, Math.min(100, Number(p.progress_percent)))}%;background:var(--accent)"></div></div>`,
    ...(can(c.user,'report:view') ? [
    `<span class="num">${rupiah(p.contract_value_total)}</span>`,
    `<span class="num">${rupiah(p.ar_open)}</span><br><span class="small muted">${Number(p.wo_open)} WO aktif</span>`,
    ] : [String(p.wo_open)]),
    `<a class="btn btn-sm" href="/projects/${esc(p.id)}">Buka</a>`,
  ]);
  const body = `
    <div class="card-head">
      <form method="get" action="/projects" class="convert-form">
        <input type="search" name="q" value="${esc(q)}" placeholder="Cari kode, nama proyek, pelanggan…">
        <select name="status">${[['', 'Semua status'], ['draft', 'Draft'], ['active', 'Aktif'], ['on_hold', 'Ditahan'], ['completed', 'Selesai'], ['cancelled', 'Dibatalkan']].map(([k, v]) => `<option value="${k}"${k === status ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="small muted">Proyek dibuat dari lead yang telah dikualifikasi dan dikonversi.</span>
    </div>
    ${card('Daftar Proyek', table(['Kode', 'Proyek', 'Pelanggan', 'Status', 'Progres', ...(can(c.user,'report:view') ? ['#Nilai Kontrak','#Piutang'] : ['WO aktif']), ''], rows, 'Belum ada proyek'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'projects', title: 'Proyek', subtitle: 'Semua proyek konstruksi & fabrikasi — dari survei hingga pelunasan.', body }));
}

/* ============================== QUOTES ============================== */

async function quotesPage(c: Ctx): Promise<void> {
  const status = c.query.get('status') ?? '';
  const params: unknown[] = [];
  let where = '';
  if (status) {
    params.push(status);
    where = `WHERE q.status = $1`;
  }
  const list = await query(
    `SELECT q.*, p.project_code, p.name AS project_name, COALESCE(cu.company_name, l.contact_person, '—') AS customer_name
     FROM quotes q JOIN projects p ON p.id = q.project_id
     LEFT JOIN customers cu ON cu.id = p.customer_id LEFT JOIN leads l ON l.id = p.lead_id
     ${where} ORDER BY q.created_at DESC LIMIT 200`,
    params
  );
  const rows = list.rows.map((q: any) => [
    `<a href="/quotes/${esc(q.id)}"><strong>${esc(q.quote_number)}</strong></a><br><span class="small muted">${formatDate(q.created_at)}</span>`,
    `<a href="/projects/${esc(q.project_id)}"><strong>${esc(q.project_code)}</strong></a> — ${esc(q.project_name)}<br><span class="small muted">${esc(q.customer_name)}</span>`,
    `<span class="num">${rupiah(q.subtotal)}</span>`,
    `<span class="num"><strong>${rupiah(q.total)}</strong></span>`,
    q.margin_percent != null ? `<span class="num">${formatPercent(q.margin_percent, 1)}</span>` : '—',
    q.valid_until ? `<span class="small nowrap">${formatDate(isoDate(q.valid_until))}</span>` : '—',
    badge(q.status),
    `<span class="btn-row"><a class="btn btn-sm" href="/quotes/${esc(q.id)}">Detail</a><a class="btn btn-sm" target="_blank" href="/quotes/${esc(q.id)}/print">Cetak</a></span>`,
  ]);
  const body = `
    <div class="card-head">
      <form method="get" action="/quotes" class="convert-form">
        <select name="status">${[['', 'Semua status'], ['pending_approval', 'Menunggu persetujuan'], ['approved', 'Disetujui'], ['sent', 'Terkirim'], ['accepted', 'Diterima'], ['rejected', 'Ditolak'], ['expired', 'Kedaluwarsa']].map(([k, v]) => `<option value="${k}"${k === status ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="small muted">Harga &amp; diskon adalah red line — hanya Owner yang menyetujui.</span>
    </div>
    ${card('Daftar Penawaran', table(['Nomor', 'Proyek / Pelanggan', '#Subtotal', '#Total', '#Margin', 'Berlaku s.d.', 'Status', 'Aksi'], rows, 'Belum ada penawaran'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'quotes', title: 'Penawaran (Quotation)', subtitle: 'Semua versi penawaran beserta status persetujuan, pengiriman, dan penerimaan.', body }));
}

async function quoteDetailPage(c: Ctx, quoteId: string): Promise<void> {
  const qr = await query(
    `SELECT q.*, crm_blocked(p.lead_id,'wa') AS wa_blocked, crm_blocked(p.lead_id,'email') AS stopped, p.project_code, p.name AS project_name, p.location, p.id AS project_id, p.customer_id, p.lead_id,
            cu.company_name, cu.contact_person AS customer_contact, cu.phone AS customer_phone, cu.email AS customer_email, cu.address AS customer_address,
            l.contact_person AS lead_contact, l.phone AS lead_phone, e.estimate_number
     FROM quotes q JOIN projects p ON p.id = q.project_id
     LEFT JOIN estimates e ON e.id = q.estimate_id
     LEFT JOIN customers cu ON cu.id = p.customer_id LEFT JOIN leads l ON l.id = p.lead_id WHERE q.id = $1`,
    [quoteId]
  );
  const q = qr.rows[0];
  if (!q) throw new Error('Penawaran tidak ditemukan.');
  const items = (await query(`SELECT * FROM quote_items WHERE quote_id = $1 ORDER BY sort_order, id`, [quoteId])).rows;
  const contact = q.customer_contact ?? q.lead_contact ?? 'Bapak/Ibu';
  const phone = q.customer_phone ?? q.lead_phone ?? '';
  const waMsg = `Halo ${contact}, berikut Penawaran Harga No. ${q.quote_number} dari CV. Satria Kirana (Workshop Sakira) untuk ${q.project_name}${q.location ? ` di ${q.location}` : ''}. Total penawaran ${rupiah(q.total)} (termasuk PPN, setelah PPh 23), berlaku sampai ${q.valid_until ? formatDate(isoDate(q.valid_until)) : '-'}. Rincian penawaran terlampir. Terima kasih.`;
  const waHref = waLink(phone, waMsg);
  const canSend = ['approved', 'sent'].includes(q.status);
  const dpp = Number(q.subtotal) - Number(q.discount_amount);

  const actions: string[] = [`<a class="btn btn-sm" target="_blank" href="/quotes/${quoteId}/print">Cetak / PDF</a>`];
  if (q.status === 'pending_approval' && can(c.user, 'quote:approve')) {
    actions.push(postButton(c, `/quotes/${quoteId}/approve`, 'Setujui Harga (Owner)', { cls: 'btn-primary', confirm: 'Setujui harga & diskon penawaran ini? Keputusan ini tercatat di jejak audit.' }));
    actions.push(postButton(c, `/quotes/${quoteId}/reject`, 'Tolak', { confirm: 'Tolak penawaran ini?' }));
  }
  if (q.email_started_at && q.status==='approved') actions.push('<span>Pengiriman sedang diproses atau perlu diperiksa.</span>');
  if (!q.email_started_at && !q.stopped && q.status === 'approved' && can(c.user, 'quote:send')) {
    actions.push(postButton(c, `/quotes/${quoteId}/send`, 'Kirim email', { cls: 'btn-primary', confirm: 'Kirim penawaran ke email pelanggan terverifikasi?' }));
  }
  if (canSend && !q.wa_blocked && phone) actions.push(`<a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(waHref)}">WhatsApp Pelanggan</a>`);
  if (canSend && can(c.user, 'quote:send')) actions.push(postButton(c, `/quotes/${quoteId}/accept`, 'Pelanggan Menerima', { confirm: 'Catat bahwa pelanggan menerima penawaran ini?' }));
  if (canSend && can(c.user, 'quote:approve')) actions.push(postButton(c, `/quotes/${quoteId}/reject`, 'Batalkan / Tolak', { confirm: 'Tandai penawaran ini ditolak?' }));

  const itemRows = items.map((it: any, i: number) => [
    String(i + 1),
    `<strong>${esc(it.description)}</strong>${it.spec ? `<br><span class="small muted">${esc(it.spec)}</span>` : ''}`,
    `<span class="num">${formatQty(it.quantity)}</span> ${esc(it.unit)}`,
    `<span class="num">${rupiah(it.unit_price)}</span>`,
    `<span class="num">${rupiah(it.total_price)}</span>`,
  ]);

  const body = `
    <p class="crumbs"><a href="/projects/${esc(q.project_id)}#penawaran">← Kembali ke proyek ${esc(q.project_code)}</a></p>
    ${card(
      `Penawaran ${q.quote_number}`,
      `${infoList([
        ['Status', badge(q.status)],
        ['Proyek', `<a href="/projects/${esc(q.project_id)}">${esc(q.project_code)} — ${esc(q.project_name)}</a>`],
        ['Pelanggan', `${esc(q.company_name ?? q.lead_contact ?? '—')}${contact !== 'Bapak/Ibu' ? ` · ${esc(contact)}` : ''}${phone ? ` · ${esc(phone)}` : ''}`],
        ['Email', esc(q.customer_email ?? '—')],
        ['Tanggal', formatDateTime(q.created_at)],
        ['Berlaku sampai', q.valid_until ? formatDate(isoDate(q.valid_until)) : '—'],
        ['Estimasi asal', q.estimate_id ? `<a href="/estimates/${esc(q.estimate_id)}">${esc(q.estimate_number ?? 'Lihat estimasi')}</a>` : '—'],
        ['HPP', q.hpp != null ? rupiah(q.hpp) : '—'],
        ['Margin', q.margin_percent != null ? formatPercent(q.margin_percent, 1) : '—'],
        ['Subtotal', rupiah(q.subtotal)],
        ['Diskon', q.discount_amount > 0 ? `${formatPercent(q.discount_percent)} → − ${rupiah(q.discount_amount)}` : '—'],
        ['DPP', `<strong>${rupiah(dpp)}</strong>`],
        ['PPN', `${formatPercent(q.ppn_rate)} → ${rupiah(q.ppn)}`],
        ['PPh 23 dipotong', `${formatPercent(q.pph_rate)} → − ${rupiah(q.pph)}`],
        ['Total penawaran', `<strong>${rupiah(q.total)}</strong>`],
        ['Disetujui oleh', q.approved_at ? formatDateTime(q.approved_at) : '—'],
        ['Terkirim', q.sent_at ? formatDateTime(q.sent_at) : '—'],
        ['Diterima', q.accepted_at ? formatDateTime(q.accepted_at) : '—'],
      ])}
      ${q.exclusions ? `<p class="small"><strong>Pengecualian:</strong> ${esc(q.exclusions)}</p>` : ''}
      ${q.notes ? `<p class="small"><strong>Catatan:</strong> ${esc(q.notes)}</p>` : ''}`,
      { actions: actions.join('') }
    )}
    ${card('Item Penawaran', table(['#', 'Uraian', '#Qty', '#Harga Satuan', '#Jumlah'], itemRows), { flush: true })}
    ${canSend && !q.stopped && !q.customer_email ? `<div class="callout callout-warn">Pelanggan belum memiliki alamat email di master. Lengkapi email pelanggan atau gunakan tautan WhatsApp.</div>` : ''}
    <p class="small muted">Setelah pelanggan menerima, aktifkan kontrak di <a href="/projects/${esc(q.project_id)}#kontrak">halaman proyek</a> untuk membuat jadwal termin dan nilai kontrak.</p>`;
  sendHtml(c.res, await page(c, { active: 'quotes', title: `Penawaran ${q.quote_number}`, subtitle: `${q.project_code} — ${q.project_name}`, body }));
}

async function quotePrintRoute(c: Ctx): Promise<void> {
  const qr = await query(
    `SELECT q.*, p.project_code, p.name AS project_name, p.location, p.description,
            cu.company_name, cu.contact_person, cu.address, cu.phone, cu.email,
            l.contact_person AS lead_contact, l.phone AS lead_phone
     FROM quotes q JOIN projects p ON p.id = q.project_id
     LEFT JOIN customers cu ON cu.id = p.customer_id LEFT JOIN leads l ON l.id = p.lead_id WHERE q.id = $1`,
    [c.params.id]
  );
  const q: any = qr.rows[0];
  if (!q) throw new Error('Penawaran tidak ditemukan.');
  const items: any[] = (await query(`SELECT * FROM quote_items WHERE quote_id = $1 ORDER BY sort_order, id`, [c.params.id])).rows;
  const settings = await getSettings();
  const terms = settings.defaultTerms
    .split('·')
    .map((t) => t.trim())
    .filter(Boolean);
  const html = renderQuotePrint({
    settings,
    quote: q,
    project: { project_code: q.project_code, name: q.project_name, location: q.location, description: q.description },
    customer: q.company_name ? { company_name: q.company_name, contact_person: q.contact_person, address: q.address, phone: q.phone, email: q.email } : null,
    contactPerson: q.contact_person ?? q.lead_contact ?? null,
    items,
    terms,
  });
  sendHtml(c.res, html);
}

/* ============================== ROUTES ============================== */

export const salesRoutes: Route[] = [
  // ================= LEADS =================
  { method: 'GET', path: '/leads', handler: (c) => leadsPage(c) },
  { method: 'POST', path: '/leads', perm: 'lead:create', handler: async (c) => {
      const customerId = inputTrim(c, 'customer_id') || undefined;
      let contactPerson = inputTrim(c, 'contact_person') || undefined;
      let phone = inputTrim(c, 'phone') || undefined;
      // Bila pelanggan master dipilih tetapi kontak/telepon belum diisi,
      // ambil dari data master pelanggan sebagai fallback.
      if (customerId && (!contactPerson || !phone)) {
        const cu = (await query(`SELECT contact_person, phone FROM customers WHERE id = $1`, [customerId])).rows[0];
        if (cu) {
          if (!contactPerson && cu.contact_person) contactPerson = cu.contact_person;
          if (!phone && cu.phone) phone = cu.phone;
        }
      }
      const out = runIntake(
        {
          source: inputTrim(c, 'source', 'whatsapp'),
          customerId,
          contactPerson,
          phone,
          inquiryText: inputTrim(c, 'inquiry_text'),
          estimatedValue: inputNum(c, 'estimated_value') > 0 ? inputMoney(c, 'estimated_value') : undefined,
        },
        agentCtx(c)
      );
      const draft = out.leadDraft;
      const leadNumber = await nextDoc('LEAD');
      const ins = await query(
        `INSERT INTO leads (lead_number, source, customer_id, contact_person, phone, inquiry_text, status, estimated_value, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,'open',$7,$8) RETURNING id`,
        [leadNumber, draft.source, draft.customerId ?? null, draft.contactPerson ?? null, draft.phone ?? null, draft.inquiryText, draft.estimatedValue ?? null, c.user.id]
      );
      const leadId = ins.rows[0].id;
      await recordAudit({ ...out.audit, entityType: 'lead', entityId: leadId, newValues: { ...out.audit.newValues, lead_number: leadNumber } });
      flashRedirect(c.res, `/leads/${leadId}`, `Lead ${leadNumber} dibuat.${out.warnings.length ? ` Catatan: ${out.warnings.join(' ')}` : ''}`, out.warnings.length ? 'warn' : 'ok');
    } },
  { method: 'GET', path: '/leads/:id', handler: (c) => leadDetailPage(c, c.params.id) },
  { method: 'POST', path: '/leads/:id/qualify', perm: 'lead:manage', handler: async (c) => {
      const r = await query(`SELECT id, status FROM leads WHERE id = $1`, [c.params.id]);
      if (!r.rows[0]) throw new Error('Lead tidak ditemukan.');
      if (!['open', 'qualified'].includes(r.rows[0].status)) throw new Error('Lead tidak dapat dikualifikasi pada status saat ini.');
      await query(`UPDATE leads SET status = 'qualified' WHERE id = $1`, [c.params.id]);
      await recordAudit(humanAudit(c.user, 'qualify_lead', 'lead', c.params.id, { oldValues: { status: r.rows[0].status }, newValues: { status: 'qualified' }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/leads/${c.params.id}`, 'Lead terkualifikasi. Lanjutkan dengan survei (opsional) lalu jadikan proyek.', 'ok');
    } },
  { method: 'POST', path: '/leads/:id/lost', perm: 'lead:manage', handler: async (c) => {
      const reason = inputTrim(c, 'lost_reason');
      if (!reason) throw new Error('Alasan batal wajib diisi.');
      const updated = await query(`UPDATE leads SET status = 'lost', lost_reason = $2 WHERE id = $1 AND status IN ('open','qualified')`, [c.params.id, reason]);
      if (!updated.rowCount) throw new Error('Lead tidak aktif.');
      await recordAudit(humanAudit(c.user, 'lose_lead', 'lead', c.params.id, { newValues: { lost_reason: reason }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/leads/${c.params.id}`, 'Lead ditandai batal.', 'ok');
    } },
  { method: 'POST', path: '/leads/:id/survey', perm: 'survey:create', handler: async (c) => {
      const lead = (await query(`SELECT id, status FROM leads WHERE id = $1`, [c.params.id])).rows[0];
      if (!lead) throw new Error('Lead tidak ditemukan.');
      if (!['open', 'qualified'].includes(lead.status)) throw new Error('Survei hanya dapat dibuat untuk lead berstatus baru/terkualifikasi.');
      const surveyDate = inputDate(c, 'survey_date', todayIso())!;
      const out = runSurvey(
        {
          leadId: lead.id,
          surveyDate: new Date(`${surveyDate}T09:00:00+07:00`).toISOString(),
          location: inputTrim(c, 'location'),
          structureType: inputTrim(c, 'structure_type', 'kanopi'),
          widthM: inputNum(c, 'width_m'),
          lengthM: inputNum(c, 'length_m'),
          heightM: inputNum(c, 'height_m'),
          notes: inputTrim(c, 'notes') || undefined,
        },
        agentCtx(c)
      );
      const d = out.surveyDraft;
      const number = await nextDoc('SRV');
      const ins = await query(
        `INSERT INTO surveys (survey_number, lead_id, survey_date, location, structure_type, width_m, length_m, height_m, area_m2, requirements, risks, recommended_next, notes, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13,'draft',$14) RETURNING id`,
        [number, lead.id, surveyDate, d.location, d.structureType, d.dimensions.widthM, d.dimensions.lengthM, d.dimensions.heightM, d.dimensions.areaM2, JSON.stringify(d.requirements), JSON.stringify(d.risks), d.recommendedNext, inputTrim(c, 'notes') || null, c.user.id]
      );
      await recordAudit({ ...out.audit, entityType: 'lead', entityId: lead.id, newValues: { ...out.audit.newValues, survey_number: number, survey_id: ins.rows[0].id } });
      flashRedirect(c.res, `/leads/${lead.id}`, `Survei ${number} dibuat (draft).${out.warnings.length ? ` Perhatian: ${out.warnings.join(' ')}` : ''}`, out.warnings.length ? 'warn' : 'ok');
    } },
  { method: 'POST', path: '/surveys/:id/approve', perm: 'survey:approve', handler: async (c) => {
      const r = await query(`SELECT id, lead_id, status FROM surveys WHERE id = $1`, [c.params.id]);
      if (!r.rows[0]) throw new Error('Survei tidak ditemukan.');
      if (r.rows[0].status !== 'draft') throw new Error('Survei sudah diproses.');
      await query(`UPDATE surveys SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [c.params.id, c.user.id]);
      await recordAudit(humanAudit(c.user, 'approve_survey', 'survey', c.params.id, { oldValues: { status: 'draft' }, newValues: { status: 'approved' }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/leads/${r.rows[0].lead_id}`, 'Survei disetujui.', 'ok');
    } },
  { method: 'POST', path: '/leads/:id/convert', perm: 'lead:manage', handler: async (c) => {
      const name = inputTrim(c, 'project_name');
      const surveyId = inputTrim(c, 'survey_id') || null;
      const settings = await getSettings();
      const projectId = await withTx(async (client) => {
        const lead = (await client.query('SELECT * FROM leads WHERE id=$1 FOR UPDATE', [c.params.id])).rows[0];
        if (!lead) throw new Error('Lead tidak ditemukan.');
        const existing = await client.query('SELECT id FROM projects WHERE lead_id=$1', [lead.id]);
        if (existing.rows[0]) return existing.rows[0].id;
        if (lead.status !== 'qualified') throw new Error('Hanya lead terkualifikasi yang dapat dijadikan proyek.');
        if (!name) throw new Error('Nama proyek wajib diisi.');
        if (surveyId) {
          const survey = await client.query('SELECT lead_id, status FROM surveys WHERE id=$1 FOR SHARE', [surveyId]);
          if (survey.rows[0]?.lead_id !== lead.id) throw new Error('Survei tidak sesuai dengan lead ini.');
          if (survey.rows[0].status !== 'approved') throw new Error('Survei yang dipilih belum disetujui.');
        }
        let customerId: string | null = lead.customer_id;
        if (!customerId) {
          const contact = (await client.query(
            'SELECT reviewed,contact_email,crm_phone($2) AS phone FROM crm_followups WHERE lead_id=$1 FOR UPDATE',
            [lead.id,lead.phone]
          )).rows[0];
          for (const key of [contact.phone,contact.contact_email].filter(Boolean)) {
            await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);
          }
          if ((await client.query('SELECT crm_stopped($1) AS blocked',[lead.id])).rows[0].blocked) {
            throw Error('Kontak diblokir. Periksa identitas di CRM.');
          }
          if (!contact.reviewed && (await client.query('SELECT crm_candidates($1) LIMIT 1',[lead.id])).rowCount) {
            throw Error('Ada kontak serupa. Minta owner memeriksa Identitas & izin di CRM sebelum konversi.');
          }
          const cname = inputTrim(c, 'customer_name') || lead.contact_person || `Pelanggan ${lead.lead_number}`;
          const cr = await client.query<{ id: string }>(`INSERT INTO customers (company_name, contact_person, phone,email) VALUES ($1,$2,$3,$4) RETURNING id`, [cname, lead.contact_person, lead.phone,contact.contact_email]);
          customerId = cr.rows[0].id;
        }
        const code = await nextDoc('PRJ', undefined, client);
        const ins = await client.query<{ id: string }>(
          `INSERT INTO projects (project_code, lead_id, customer_id, name, location, description, survey_id, work_mode, ppn_rate, pph_rate, retention_percent, status, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'draft',$12) RETURNING id`,
          [code, lead.id, customerId, name, inputTrim(c, 'location') || null, lead.inquiry_text, surveyId, normalizeWorkMode(inputTrim(c, 'work_mode')), settings.ppnRate, settings.pphRate, settings.retentionPercent, c.user.id]
        );
        const promise = (await client.query(
          'SELECT promise_note, waiting_until FROM crm_followups WHERE lead_id=$1 FOR SHARE',
          [lead.id]
        )).rows[0];
        await client.query(`UPDATE projects SET promise_note=$2, promise_at=$3 WHERE id=$1`, [
          ins.rows[0].id,
          promise?.promise_note ?? '',
          promise?.waiting_until ?? null,
        ]);
        await client.query(`UPDATE leads SET status = 'converted', customer_id = $2 WHERE id = $1`, [lead.id, customerId]);
        await recordAudit(humanAudit(c.user, 'convert_lead', 'project', ins.rows[0].id, {
          newValues: { lead_id: lead.id, name, survey_id: surveyId, work_mode: inputTrim(c, 'work_mode'), promise_note: promise?.promise_note ?? '', promise_at: promise?.waiting_until ?? null },
          ipAddress: c.ip, userAgent: c.ua,
        }), client);
        return ins.rows[0].id;
      });
      flashRedirect(c.res, `/projects/${projectId}`, 'Proyek dibuat dari lead. Lanjutkan dengan BOM, estimasi, dan penawaran.', 'ok');
    } },

  // ================= PROJECTS =================
  { method: 'GET', path: '/projects', handler: (c) => projectsPage(c) },
  { method: 'GET', path: '/projects/:id', handler: async (c) => {
      sendHtml(c.res, await renderProjectPage(c, c.params.id));
    } },
  { method: 'POST', path: '/projects/:id/complete', perm: 'project:manage', handler: async (c) => {
      const r = await query(`SELECT id, status FROM projects WHERE id = $1`, [c.params.id]);
      if (!r.rows[0]) throw new Error('Proyek tidak ditemukan.');
      await query(`UPDATE projects SET status = 'completed', completed_at = now(), progress_percent = 100 WHERE id = $1`, [c.params.id]);
      await recordAudit(humanAudit(c.user, 'complete_project', 'project', c.params.id, { newValues: { status: 'completed' }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/projects/${c.params.id}`, 'Proyek ditandai selesai.', 'ok');
    } },
  { method: 'POST', path: '/projects/:id/work-mode', perm: 'project:manage', handler: async (c) => {
      const r = (await query(`SELECT id, work_mode FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!r) throw new Error('Proyek tidak ditemukan.');
      if (inputTrim(c, 'work_mode') && !['bengkel', 'bengkel_lapangan', 'lapangan'].includes(inputTrim(c, 'work_mode'))) {
        throw new Error('Tipe pekerjaan tidak valid.');
      }
      const workMode = normalizeWorkMode(inputTrim(c, 'work_mode'));
      await query(`UPDATE projects SET work_mode = $2 WHERE id = $1`, [r.id, workMode]);
      await recordAudit(humanAudit(c.user, 'update_work_mode', 'project', r.id, { oldValues: { work_mode: r.work_mode }, newValues: { work_mode: workMode }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/projects/${r.id}`, `Tipe pekerjaan diubah menjadi "${WORK_MODE_LABELS[workMode]}". Template langkah WO baru berlaku untuk work order yang dibuat berikutnya.`, 'ok');
    } },
  { method: 'POST', path: '/projects/:id/bom/generate', perm: 'bom:generate', handler: async (c) => {
      const p = (await query(`SELECT p.id, p.survey_id, s.structure_type, s.width_m, s.length_m, s.height_m, s.status AS survey_status FROM projects p LEFT JOIN surveys s ON s.id = p.survey_id WHERE p.id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      if (!p.survey_id) throw new Error('Proyek belum memiliki data survei. Buat survei dari lead terlebih dahulu.');
      if (p.survey_status !== 'approved') throw new Error('Survei belum disetujui. Setujui survei terlebih dahulu.');
      const approved = await query(`SELECT count(*) AS n FROM bom_items WHERE project_id = $1 AND status = 'approved'`, [p.id]);
      if (Number(approved.rows[0].n) > 0) throw new Error('BOM sudah disetujui dan tidak dapat digenerate ulang.');
      const includeFoundation = input(c, 'include_foundation') === '1';
      const out = runEngineering(
        { projectId: p.id, structureType: p.structure_type, widthM: Number(p.width_m), lengthM: Number(p.length_m), heightM: Number(p.height_m), includeFoundation },
        agentCtx(c)
      );
      let inserted = 0;
      await withTx(async (client) => {
        await client.query(`DELETE FROM bom_items WHERE project_id = $1 AND status = 'draft'`, [p.id]);
        for (const line of out.engineeringDraft.bom) {
          if (Number(line.quantity) <= 0) continue;
          const it = await client.query(`SELECT id, name, unit, cost_price FROM items WHERE upper(code) = upper($1) LIMIT 1`, [line.itemCode]);
          const item = it.rows[0];
          await client.query(
            `INSERT INTO bom_items (project_id, item_id, item_code, description, spec, quantity, unit, unit_price, total_price, basis, status, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11)`,
            [p.id, item?.id ?? null, line.itemCode, item?.name ?? line.description, line.spec ?? null, line.quantity, item?.unit ?? line.unit, item?.cost_price ?? null, null, line.basis, c.user.id]
          );
          inserted += 1;
        }
      });
      await recordAudit({ ...out.audit, entityId: p.id, newValues: { ...out.audit.newValues, bomLinesInserted: inserted } });
      flashRedirect(c.res, `/projects/${p.id}#bom`, `Draft BOM dibuat (${inserted} baris).${out.warnings.length ? ` Perhatian: ${out.warnings.join(' ')}` : ''}`, out.warnings.length ? 'warn' : 'ok');
    } },
  { method: 'POST', path: '/projects/:id/bom/lines', perm: 'bom:generate', handler: async (c) => {
      const p = (await query(`SELECT id FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      const approved = await query(`SELECT count(*) AS n FROM bom_items WHERE project_id = $1 AND status = 'approved'`, [p.id]);
      if (Number(approved.rows[0].n) > 0) throw new Error('BOM sudah disetujui; tambahkan perubahan melalui persetujuan ulang (belum tersedia).');
      const qty = inputNum(c, 'quantity');
      if (qty <= 0) throw new Error('Kuantitas harus lebih dari 0.');
      let item: any = null;
      const itemId = inputTrim(c, 'item_id') || null;
      if (itemId) {
        item = (await query(`SELECT id, code, name, unit, cost_price FROM items WHERE id = $1`, [itemId])).rows[0];
        if (!item) throw new Error('Item tidak ditemukan.');
      }
      const description = inputTrim(c, 'description') || item?.name || '';
      if (!description) throw new Error('Deskripsi atau item master wajib diisi.');
      const unit = inputTrim(c, 'unit') || item?.unit || '';
      if (!unit) throw new Error('Satuan wajib diisi.');
      await query(
        `INSERT INTO bom_items (project_id, item_id, item_code, description, spec, quantity, unit, unit_price, basis, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'draft',$10)`,
        [p.id, item?.id ?? null, item?.code ?? null, description, inputTrim(c, 'spec') || null, qty, unit, inputMoney(c, 'unit_price') || item?.cost_price || null, inputTrim(c, 'basis') || 'Input manual', c.user.id]
      );
      flashRedirect(c.res, `/projects/${p.id}#bom`, 'Baris BOM ditambahkan.', 'ok');
    } },
  { method: 'POST', path: '/bom-lines/:id/delete', perm: 'bom:generate', handler: async (c) => {
      const r = (await query(`SELECT id, project_id, status FROM bom_items WHERE id = $1`, [c.params.id])).rows[0];
      if (!r) throw new Error('Baris BOM tidak ditemukan.');
      if (r.status !== 'draft') throw new Error('Baris BOM yang sudah disetujui tidak dapat dihapus.');
      const deleted = await query("DELETE FROM bom_items WHERE id = $1 AND status = 'draft'", [c.params.id]);
      if (!deleted.rowCount) throw new Error('Baris BOM telah berubah. Muat ulang proyek.');
      flashRedirect(c.res, `/projects/${r.project_id}#bom`, 'Baris BOM dihapus.', 'ok');
    } },
  { method: 'POST', path: '/projects/:id/bom/approve', perm: 'bom:approve', handler: async (c) => {
      const p = (await query(`SELECT id FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      const drafts = await query(`SELECT count(*) AS n FROM bom_items WHERE project_id = $1 AND status = 'draft'`, [p.id]);
      if (Number(drafts.rows[0].n) === 0) throw new Error('Tidak ada baris BOM draft untuk disetujui.');
      await query(`UPDATE bom_items SET status = 'approved' WHERE project_id = $1 AND status = 'draft'`, [p.id]);
      await recordAudit(humanAudit(c.user, 'approve_bom', 'project', p.id, { newValues: { approvedLines: Number(drafts.rows[0].n) }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/projects/${p.id}#bom`, `BOM disetujui (${drafts.rows[0].n} baris). Lanjutkan ke estimasi.`, 'ok');
    } },

  // ================= ESTIMASI =================
  { method: 'GET', path: '/projects/:id/estimates/new', perm: 'estimate:create', handler: async (c) => {
      sendHtml(c.res, await renderEstimateFormPage(c, c.params.id));
    } },
  { method: 'POST', path: '/projects/:id/estimates', perm: 'estimate:create', handler: async (c) => {
      const p = (await query(`SELECT id FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      const boms = (
        await query(
          `SELECT b.*, i.code AS ref_code, i.name AS item_name, i.unit AS item_unit FROM bom_items b LEFT JOIN items i ON i.id = b.item_id WHERE b.project_id = $1 AND b.status = 'approved' ORDER BY b.created_at, b.id`,
          [p.id]
        )
      ).rows;
      if (!boms.length) throw new Error('Belum ada BOM yang disetujui.');

      const lines: Array<{ lineType: 'material' | 'upah' | 'consumable'; itemId?: string | null; itemCode?: string | null; description: string; spec?: string | null; quantity: number; unit: string; unitCost: number }> = [];
      for (const b of boms) {
        const qty = inputNum(c, `bom_qty_${b.id}`, 0);
        if (qty <= 0) continue;
        const cost = inputNum(c, `bom_cost_${b.id}`, 0);
        const desc = b.item_name ? `${b.item_name}${b.spec ? ` — ${b.spec}` : ''}` : b.description ?? b.item_code ?? 'Material';
        lines.push({ lineType: 'material', itemId: b.item_id ?? null, itemCode: b.ref_code ?? b.item_code ?? null, description: desc, spec: b.spec ?? null, quantity: qty, unit: b.item_unit ?? b.unit ?? 'unit', unitCost: cost });
      }
      for (const laborId of c.body.getAll('labor_id')) {
        const lr = (await query(`SELECT role_name, rate_per_day FROM labor_rates WHERE id = $1 AND is_active = true`, [laborId])).rows[0];
        if (!lr) continue;
        const people = inputNum(c, `labor_people_${laborId}`, 1);
        const days = inputNum(c, `labor_days_${laborId}`, 0);
        if (people <= 0 || days <= 0) continue;
        const oh = people * days;
        lines.push({
          lineType: 'upah',
          itemId: null,
          itemCode: null,
          description: `Upah ${lr.role_name}`,
          spec: `${formatQty(people)} orang × ${formatQty(days)} hari`,
          quantity: oh,
          unit: 'OH',
          unitCost: Number(lr.rate_per_day),
        });
      }
      for (const consId of c.body.getAll('cons_id')) {
        const it = (await query(`SELECT id, code, name, unit, cost_price FROM items WHERE id = $1 AND category = 'consumable'`, [consId])).rows[0];
        if (!it) continue;
        const qty = inputNum(c, `cons_qty_${consId}`, 0);
        if (qty <= 0) continue;
        const cost = inputNum(c, `cons_cost_${consId}`, Number(it.cost_price ?? 0));
        lines.push({ lineType: 'consumable', itemId: it.id, itemCode: it.code, description: it.name, spec: null, quantity: qty, unit: it.unit, unitCost: cost });
      }
      if (!lines.length) throw new Error('Tidak ada baris biaya yang diisi. Periksa kuantitas material/upah/consumable.');
      const settings = await getSettings();
      const out = runEstimating(
        {
          projectId: p.id,
          lines,
          overheadPercent: inputNum(c, 'overhead_percent', settings.overheadPercent),
          marginPercent: inputNum(c, 'margin_percent', settings.defaultMarginPercent),
          discountPercent: inputNum(c, 'discount_percent', 0),
          validityDays: Math.min(365, Math.max(1, inputInt(c, 'validity_days', settings.quoteValidityDays))),
          exclusions: inputTrim(c, 'exclusions') || undefined,
          notes: inputTrim(c, 'notes') || undefined,
        },
        agentCtx(c)
      );
      const d = out.estimateDraft;
      const estimateId = await withTx(async (client) => {
        const num = await nextDoc('EST', undefined, client);
        const ins = await client.query<{ id: string }>(
          `INSERT INTO estimates (estimate_number, project_id, material_cost, labor_cost, consumable_cost, overhead_percent, overhead_cost, hpp, margin_percent, discount_percent, price, ppn_rate, ppn, pph_rate, pph, total, validity_days, exclusions, notes, status, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,11,$12,2,$13,$14,$15,$16,$17,'draft',$18) RETURNING id`,
          [num, p.id, d.materialCost, d.laborCost, d.consumableCost, d.overheadPercent, d.overheadCost, d.hpp, d.marginPercent, d.discountPercent, d.price, d.ppn, d.pph, d.total, d.validityDays, d.exclusions ?? null, d.notes ?? null, c.user.id]
        );
        let order = 0;
        for (const l of d.lines) {
          await client.query(
            `INSERT INTO estimate_lines (estimate_id, line_type, item_id, description, spec, quantity, unit, unit_cost, total_cost, sort_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [ins.rows[0].id, l.lineType, l.itemId ?? null, l.description, l.spec ?? null, l.quantity, l.unit, l.unitCost, l.totalCost, order++]
          );
        }
        return ins.rows[0].id;
      });
      await recordAudit({ ...out.audit, entityType: 'project', entityId: p.id, newValues: { ...out.audit.newValues, estimate_id: estimateId } });
      flashRedirect(c.res, `/estimates/${estimateId}`, `Estimasi dibuat: HPP ${rupiah(d.hpp)}, harga ${rupiah(d.price)} (margin ${formatPercent(d.marginPercent, 1)}).${out.warnings.length ? ` Perhatian: ${out.warnings.join(' ')}` : ''}`, out.warnings.length ? 'warn' : 'ok');
    } },
  { method: 'GET', path: '/estimates/:id', handler: async (c) => {
      sendHtml(c.res, await renderEstimateDetailPage(c, c.params.id));
    } },
  { method: 'POST', path: '/estimates/:id/quote', perm: 'quote:create', handler: async (c) => {
      const e = (await query(`SELECT * FROM estimates WHERE id = $1`, [c.params.id])).rows[0];
      if (!e) throw new Error('Estimasi tidak ditemukan.');
      if (e.status !== 'draft') throw new Error('Estimasi ini sudah dikonversi atau ditolak.');
      const lines = (await query(`SELECT * FROM estimate_lines WHERE estimate_id = $1 ORDER BY sort_order, id`, [e.id])).rows;
      const sellLines = allocateSellPrices(
        lines.map((l: any) => ({
          lineType: l.line_type,
          itemId: l.item_id,
          itemCode: null,
          description: l.description,
          spec: l.spec,
          quantity: Number(l.quantity),
          unit: l.unit,
          unitCost: Number(l.unit_cost),
          totalCost: Number(l.total_cost),
        })),
        Number(e.price)
      );
      const validUntil = addDays(new Date(), Number(e.validity_days));
      const discountAmount = Math.round(Number(e.price) * Number(e.discount_percent) / 100);
      const quoteId = await withTx(async (client) => {
        const claim = await client.query(
          "UPDATE estimates SET status = 'converted' WHERE id = $1 AND status = 'draft'", [e.id]
        );
        if (claim.rowCount !== 1) throw new Error('Estimasi ini sudah dikonversi atau ditolak.');
        const num = await nextDoc('QUO', undefined, client);
        const ins = await client.query<{ id: string }>(
          `INSERT INTO quotes (quote_number, project_id, estimate_id, validity_days, subtotal, discount_percent, discount_amount, ppn_rate, ppn, pph_rate, pph, total, margin_percent, hpp, exclusions, notes, status, valid_until, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'pending_approval',$17,$18) RETURNING id`,
          [num, e.project_id, e.id, e.validity_days, e.price, e.discount_percent, discountAmount, e.ppn_rate, e.ppn, e.pph_rate, e.pph, e.total, e.margin_percent, e.hpp, e.exclusions, e.notes, validUntil, c.user.id]
        );
        let order = 0;
        for (const sl of sellLines) {
          await client.query(
            `INSERT INTO quote_items (quote_id, item_id, description, spec, quantity, unit, unit_price, total_price, sort_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [ins.rows[0].id, sl.itemId ?? null, sl.description, sl.spec ?? null, sl.quantity, sl.unit, sl.unitPrice, sl.totalPrice, order++]
          );
        }
        await recordAudit(humanAudit(c.user, 'create_quote_from_estimate', 'quote', ins.rows[0].id, { newValues: { estimate_id: e.id, subtotal: Number(e.price), total: Number(e.total) }, ipAddress: c.ip, userAgent: c.ua }), client);
        return ins.rows[0].id;
      });
      flashRedirect(c.res, `/quotes/${quoteId}`, 'Draft penawaran dibuat. Harga & diskon menunggu persetujuan Owner (red line).', 'ok');
    } },
  { method: 'POST', path: '/estimates/:id/reject', perm: 'estimate:create', handler: async (c) => {
      const r = await query(`UPDATE estimates SET status = 'rejected' WHERE id = $1 AND status = 'draft' RETURNING project_id`, [c.params.id]);
      if (!r.rows[0]) throw new Error('Estimasi tidak ditemukan atau sudah diproses.');
      flashRedirect(c.res, `/projects/${r.rows[0].project_id}#estimasi`, 'Estimasi ditolak.', 'ok');
    } },

  // ================= QUOTES =================
  { method: 'GET', path: '/quotes', handler: (c) => quotesPage(c) },
  { method: 'GET', path: '/quotes/:id', handler: (c) => quoteDetailPage(c, c.params.id) },
  { method: 'GET', path: '/quotes/:id/print', handler: (c) => quotePrintRoute(c) },
  { method: 'POST', path: '/quotes/:id/approve', perm: 'quote:approve', handler: async (c) => {
      const q = (await query(`SELECT id, status, project_id, subtotal, total FROM quotes WHERE id = $1`, [c.params.id])).rows[0];
      if (!q) throw new Error('Penawaran tidak ditemukan.');
      if (q.status !== 'pending_approval') throw new Error('Penawaran tidak dalam status menunggu persetujuan.');
      await query(`UPDATE quotes SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [q.id, c.user.id]);
      await recordAudit(humanAudit(c.user, 'approve_quote', 'quote', q.id, { oldValues: { status: 'pending_approval' }, newValues: { status: 'approved', subtotal: Number(q.subtotal), total: Number(q.total) }, policyCheck: 'RED_LINE', ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/quotes/${q.id}`, 'Penawaran disetujui Owner. Lanjutkan kirim ke pelanggan.', 'ok');
    } },
  { method: 'POST', path: '/quotes/:id/reject', perm: 'quote:approve', handler: async (c) => {
      const q = (await query(`SELECT id, status, project_id FROM quotes WHERE id = $1`, [c.params.id])).rows[0];
      if (!q) throw new Error('Penawaran tidak ditemukan.');
      if (!['pending_approval', 'approved', 'sent'].includes(q.status)) throw new Error('Penawaran tidak dapat ditolak pada status ini.');
      await query(`UPDATE quotes SET status = 'rejected' WHERE id = $1`, [q.id]);
      await recordAudit(humanAudit(c.user, 'reject_quote', 'quote', q.id, { oldValues: { status: q.status }, newValues: { status: 'rejected' }, policyCheck: 'RED_LINE', ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/quotes/${q.id}`, 'Penawaran ditandai ditolak.', 'ok');
    } },
  { method: 'POST', path: '/quotes/:id/send', perm: 'quote:send', handler: async (c) => {
      const claim = await withTx(async (db) => {
        const q = (
          await db.query(
            `SELECT q.*, q.xmin::text AS row_version, crm_blocked(p.lead_id,'email') AS stopped,
                    p.name AS project_name, p.lead_id, cu.company_name, cu.contact_person, cu.email,
                    l.contact_person AS lead_contact
             FROM quotes q JOIN projects p ON p.id = q.project_id
             LEFT JOIN customers cu ON cu.id = p.customer_id LEFT JOIN leads l ON l.id = p.lead_id
             WHERE q.id = $1 FOR UPDATE OF q`,
            [c.params.id]
          )
        ).rows[0];
        if (!q) throw new Error('Penawaran tidak ditemukan.');
        if (q.status !== 'approved') throw new Error('Hanya penawaran disetujui yang belum dikirim dapat diproses.');
        if (q.email_started_at) throw new Error('Pengiriman penawaran ini masih berjalan atau perlu diperiksa.');
        if (q.stopped) throw new Error('Kontak penjualan diblokir.');
        if (!q.email) throw new Error('Lengkapi dan verifikasi email pelanggan.');
        if (q.valid_until && isoDate(q.valid_until) < todayIso()) {
          throw new Error('Masa berlaku penawaran sudah berakhir. Buat revisi harga sebelum mengirim.');
        }
        const newer = await db.query(
          'SELECT 1 FROM quotes q2 WHERE q2.project_id=$1 AND q2.id<>$2 AND q2.created_at>$3 LIMIT 1',
          [q.project_id, q.id, q.created_at]
        );
        if (newer.rowCount) throw new Error('Ada versi penawaran lebih baru. Kirim versi terbaru.');
        const claimed = await db.query(
          `UPDATE quotes q SET email_started_at=now() FROM projects p
             JOIN crm_master_addresses a ON a.customer_id=p.customer_id AND a.channel='email'
             JOIN customers cu ON cu.id=p.customer_id AND cu.is_active
            WHERE q.id=$1 AND q.project_id=p.id AND q.status='approved' AND q.email_started_at IS NULL
              AND NOT crm_blocked(p.lead_id,'email') AND a.verified_at IS NOT NULL
              AND a.address=lower(trim($2)) AND q.xmin::text=$3`,
          [q.id, q.email, q.row_version]
        );
        if (!claimed.rowCount) throw new Error('Periksa verifikasi email, status penawaran dan pengiriman yang masih berjalan.');
        const settings = await getSettings();
        const subject = `Penawaran Harga ${q.quote_number} — ${q.project_name}`;
        const text = [
          `Yth. ${q.contact_person ?? q.lead_contact ?? q.company_name ?? 'Bapak/Ibu'},`,
          `Bersama ini kami sampaikan Penawaran Harga No. ${q.quote_number} untuk pekerjaan ${q.project_name}.`,
          `Total penawaran: ${rupiah(q.total)} (termasuk PPN ${q.ppn_rate}%, setelah dipotong PPh 23 ${q.pph_rate}%).`,
          `Penawaran berlaku sampai ${q.valid_until ? formatDate(isoDate(q.valid_until)) : '-'}.`,
          `Syarat pembayaran: ${settings.defaultTerms}`,
          settings.quoteExclusions ? `Pengecualian: ${settings.quoteExclusions}` : '',
          'Dokumen penawaran resmi dalam format PDF terlampir pada email ini.',
          '',
          'Hormat kami,',
          settings.companyName,
          settings.address,
          `WA ${settings.phone} · ${settings.email}`,
        ]
          .filter((l) => l !== '')
          .join('\n');
        const request = await claimSendRequest(db, {
          dedupeKey: `quote:${q.id}:${q.row_version}`,
          caseId: q.lead_id,
          channel: 'email',
          recipient: q.email,
          subject,
          bodyPreview: text,
          userId: c.user.id,
        });
        return { q, text, subject, requestId: request.id };
      });
      const q = claim.q;
      let pdf: Awaited<ReturnType<typeof buildQuotePdf>>;
      try {
        pdf = await buildQuotePdf(q.id);
      } catch (err) {
        await finishSendRequest(claim.requestId, { ok: false, error: err instanceof Error ? err.message : String(err) });
        await query('UPDATE quotes SET email_started_at=NULL WHERE id=$1', [q.id]);
        throw err;
      }
      const mail = await sendMail({
        to: q.email,
        subject: claim.subject,
        text: claim.text,
        referenceType: 'quote',
        referenceId: q.id,
        sentBy: c.user.id,
        attachments: [{ filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' }],
      });
      await finishSendRequest(claim.requestId, {
        ok: mail.ok,
        skipped: mail.skipped,
        uncertain: mail.uncertain,
        error: mail.error,
      });
      if (!mail.ok) {
        if (!mail.uncertain) await query('UPDATE quotes SET email_started_at=NULL WHERE id=$1', [q.id]);
        flashRedirect(c.res, `/quotes/${q.id}`, mail.uncertain
          ? 'Periksa folder terkirim. Bukti SMTP belum tersimpan.'
          : mail.skipped
            ? 'Email dilewati. Konfigurasikan SMTP.'
            : 'Pengiriman gagal. Periksa log email.', 'warn');
        return;
      }
      const sentAt = await withTx(async (db) => {
        const sent = await db.query(
          `UPDATE quotes SET status='sent', sent_at=now(), email_started_at=NULL WHERE id=$1 AND status='approved' RETURNING sent_at`,
          [q.id]
        );
        if (!sent.rowCount) throw new Error('SMTP menerima email tetapi status penawaran berubah. Periksa log email.');
        await recordAudit(humanAudit(c.user, 'send_quote', 'quote', q.id, {
          newValues: { status: 'sent', email: q.email, attachment: pdf.filename, request_id: claim.requestId },
          ipAddress: c.ip, userAgent: c.ua,
        }), db);
        return new Date(sent.rows[0].sent_at);
      });
      await scheduleQuoteReminders(q.id, sentAt);
      flashRedirect(c.res, `/quotes/${q.id}`, 'SMTP menerima email penawaran. PDF terlampir dan pengingat H+2/H+5/H+10 dijadwalkan.', 'ok');
    } },
  { method: 'POST', path: '/quotes/:id/accept', perm: 'quote:send', handler: async (c) => {
      const q = (await query(`SELECT id, status, project_id FROM quotes WHERE id = $1`, [c.params.id])).rows[0];
      if (!q) throw new Error('Penawaran tidak ditemukan.');
      if (!['approved', 'sent'].includes(q.status)) throw new Error('Penawaran harus berstatus disetujui/terkirim untuk dicatat diterima.');
      await query(`UPDATE quotes SET status = 'accepted', accepted_at = now() WHERE id = $1`, [q.id]);
      await recordAudit(humanAudit(c.user, 'accept_quote', 'quote', q.id, { oldValues: { status: q.status }, newValues: { status: 'accepted' }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/projects/${q.project_id}#kontrak`, 'Penawaran diterima pelanggan. Lanjutkan aktivasi kontrak.', 'ok');
    } },

  // ================= KONTRAK =================
  { method: 'POST', path: '/projects/:id/contract', perm: 'contract:activate', handler: async (c) => {
      const p = (await query(`SELECT * FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      if (p.contract_number) throw new Error('Kontrak proyek ini sudah diaktifkan.');
      const pct = (k: string) => inputNum(c, k, 0);
      const termins: Array<{ label: string; percent: number; invoiceType: 'dp' | 'termin_ii' | 'termin_iii' | 'retensi'; triggerNote: string }> = [];
      if (pct('percent_dp') > 0) termins.push({ label: 'DP / Termin I', percent: pct('percent_dp'), invoiceType: 'dp', triggerNote: 'Saat kontrak/SPK diterima' });
      if (pct('percent_termin_ii') > 0) termins.push({ label: 'Termin II', percent: pct('percent_termin_ii'), invoiceType: 'termin_ii', triggerNote: 'Setelah material sebagian besar terpasang' });
      if (pct('percent_termin_iii') > 0) termins.push({ label: 'Termin III', percent: pct('percent_termin_iii'), invoiceType: 'termin_iii', triggerNote: 'Setelah pekerjaan selesai (BAST)' });
      if (pct('percent_retensi') > 0) termins.push({ label: 'Retensi', percent: pct('percent_retensi'), invoiceType: 'retensi', triggerNote: 'Setelah masa pemeliharaan' });
      const contractDate = inputDate(c, 'contract_date', todayIso())!;
      const valueDppInput = inputMoney(c, 'value_dpp');
      if (valueDppInput <= 0) throw new Error('Nilai kontrak DPP wajib lebih dari 0.');
      const out = runContract(
        {
          projectId: p.id,
          contractNumber: inputTrim(c, 'contract_number'),
          contractDate,
          valueDpp: valueDppInput,
          discount: inputMoney(c, 'discount'),
          ppnRate: inputNum(c, 'ppn_rate', 11),
          pphRate: inputNum(c, 'pph_rate', 2),
          paymentTerms: inputTrim(c, 'payment_terms'),
          termins,
          penaltyPerMille: inputNum(c, 'penalty_per_mille', 1),
          penaltyCapPercent: inputNum(c, 'penalty_cap_percent', 5),
          warrantyMonths: inputInt(c, 'warranty_months', 12),
          notes: inputTrim(c, 'notes') || undefined,
        },
        agentCtx(c)
      );
      const cd = out.contractDraft;
      // HPP rencana dari penawaran diterima / estimasi terakhir
      const basis = (
        await query(
          `SELECT hpp, margin_percent FROM quotes WHERE project_id = $1 AND status IN ('accepted','approved','sent') ORDER BY created_at DESC LIMIT 1`,
          [p.id]
        )
      ).rows[0] ?? (await query(`SELECT hpp, NULL AS margin_percent FROM estimates WHERE project_id = $1 AND status <> 'rejected' ORDER BY created_at DESC LIMIT 1`, [p.id])).rows[0];
      const hppPlanned = basis?.hpp != null ? Number(basis.hpp) : null;
      const marginPlanned = hppPlanned != null && cd.valueDpp > 0 ? Math.round(((cd.valueDpp - hppPlanned) / cd.valueDpp) * 10000) / 100 : null;

      await withTx(async (client) => {
        const activation = await client.query(
          `UPDATE projects SET contract_number=$2, contract_date=$3, contract_notes=$4, contract_value_dpp=$5, contract_value_ppn=$6, contract_value_pph=$7,
                  contract_value_total=$8, ppn_rate=$9, pph_rate=$10, retention_percent=$11, penalty_per_mille=$12, penalty_cap_percent=$13,
                  warranty_months=$14, hpp_planned=$15, margin_planned_percent=$16,
                  status = CASE WHEN status = 'draft' THEN 'active' ELSE status END, started_at = COALESCE(started_at, $3) WHERE id = $1 AND contract_number IS NULL`,
          [p.id, cd.contractNumber, cd.contractDate, inputTrim(c, 'notes') || null, cd.valueDpp, cd.valuePpn, cd.valuePph, cd.valueTotal, cd.ppnRate, cd.pphRate, pct('percent_retensi'), cd.penaltyPerMille, cd.penaltyCapPercent, cd.warrantyMonths, hppPlanned, marginPlanned]
        );
        if (activation.rowCount !== 1) throw new Error('Kontrak proyek ini sudah diaktifkan.');
        await client.query(`DELETE FROM project_termins WHERE project_id = $1`, [p.id]);
        let seq = 1;
        for (const t of termins) {
          await client.query(`INSERT INTO project_termins (project_id, seq, label, percent, invoice_type, trigger_note) VALUES ($1,$2,$3,$4,$5,$6)`, [p.id, seq++, t.label, t.percent, t.invoiceType, t.triggerNote]);
        }
        await recordAudit({ ...out.audit, entityType: 'project', entityId: p.id, newValues: { ...out.audit.newValues, contract_value_total: cd.valueTotal } }, client);
        await recordAudit(humanAudit(c.user, 'activate_contract', 'project', p.id, { newValues: { contract_number: cd.contractNumber, value_dpp: cd.valueDpp }, policyCheck: 'RED_LINE', ipAddress: c.ip, userAgent: c.ua }), client);
      });
      flashRedirect(c.res, `/projects/${p.id}#kontrak`, `Kontrak ${cd.contractNumber} aktif. Nilai DPP ${rupiah(cd.valueDpp)}, total ${rupiah(cd.valueTotal)}. Jadwal termin dibuat.${out.warnings.length ? ` Catatan: ${out.warnings.join(' ')}` : ''}`, out.warnings.length ? 'warn' : 'ok');
    } },

  // ================= INVOICE DRAFT DARI PROYEK =================
  { method: 'POST', path: '/projects/:id/invoices', perm: 'invoice:create', handler: async (c) => {
      const p = (await query(`SELECT * FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      if (!p.contract_number || !(Number(p.contract_value_dpp) > 0)) throw new Error('Kontrak belum diaktifkan / nilai kontrak belum ada. Aktifkan kontrak terlebih dahulu.');
      const settings = await getSettings();
      let terminId: string | null = inputTrim(c, 'termin_id') || null;
      let type = inputTrim(c, 'type', 'lainnya');
      let percent = inputNum(c, 'percent', 0);
      let label = 'Tagihan';
      if (terminId) {
        const t = (await query(`SELECT * FROM project_termins WHERE id = $1 AND project_id = $2`, [terminId, p.id])).rows[0];
        if (!t) throw new Error('Termin tidak ditemukan pada proyek ini.');
        const dup = await query(`SELECT invoice_number FROM invoices WHERE termin_id = $1 AND status <> 'cancelled'`, [terminId]);
        if (dup.rows[0]) throw new Error(`Termin ini sudah ditagihkan melalui invoice ${dup.rows[0].invoice_number}.`);
        type = t.invoice_type;
        percent = Number(t.percent);
        label = t.label;
      } else {
        terminId = null;
        if (!['dp', 'termin_ii', 'termin_iii', 'retensi', 'lainnya'].includes(type)) throw new Error('Jenis invoice tidak valid.');
        if (!(percent > 0 && percent <= 100)) throw new Error('Persen DPP harus antara 0 dan 100.');
      }
      const totalPercent = (
        await query<{ s: string }>(`SELECT COALESCE(SUM(subtotal - discount), 0) AS s, COALESCE(SUM(percent), 0) AS p FROM invoices WHERE project_id = $1 AND status <> 'cancelled'`, [p.id])
      ).rows[0];
      void totalPercent;
      const out = runBilling(
        {
          projectId: p.id,
          invoiceType: type as 'dp' | 'termin_ii' | 'termin_iii' | 'retensi' | 'lainnya',
          percent,
          dpp: Number(p.contract_value_dpp),
          ppnRate: Number(p.ppn_rate),
          pphRate: Number(p.pph_rate),
          discount: 0,
          dueDays: settings.invoiceDueDays,
          notes: inputTrim(c, 'notes') || undefined,
        },
        agentCtx(c)
      );
      const d = out.billingDraft;
      if (!(d.subtotal > 0) || !(d.total > 0)) throw new Error('Total invoice tidak valid (nilai kontrak/DPP nol). Periksa nilai kontrak proyek.');
      const num = await nextDoc('INV');
      const ins = await query<{ id: string }>(
        `INSERT INTO invoices (invoice_number, project_id, termin_id, type, percent, subtotal, discount, ppn_rate, ppn, pph_rate, pph, total, due_date, due_days, status, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8,$9,$10,$11,$12,$13,'draft',$14,$15) RETURNING id`,
        [num, p.id, terminId, d.invoiceType, d.percent, d.subtotal, d.ppnRate, d.ppn, d.pphRate, d.pph, d.total, d.dueDate, settings.invoiceDueDays, d.notes ?? null, c.user.id]
      );
      const invoiceId = ins.rows[0].id;
      await recordAudit({ ...out.audit, entityType: 'invoice', entityId: invoiceId, newValues: { ...out.audit.newValues, invoice_number: num, label } });
      flashRedirect(c.res, `/invoices/${invoiceId}`, `Draft invoice ${num} dibuat untuk ${label} (${percent}% DPP). Tinjau lalu terbitkan.`, 'ok');
    } },
];

export { normalizePhone, toIsoDate };
