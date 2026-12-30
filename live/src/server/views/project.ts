import { canOpen } from '../menu-access';
/** Halaman ruang kerja proyek: seluruh alur dari survei sampai pelunasan. */
import { query } from '../../lib/db';
import { getSettings } from '../../lib/config';
import { waLink } from '../../lib/wa';
import { can } from '../auth';
import type { Ctx } from '../ctx';
import { badge, card, emptyState, field, infoList, page, pill, postButton, table } from '../ui';
import { esc, formatDate, formatDateTime, formatPercent, formatQty, isoDate, rupiah, todayIso } from '../http';
import { computeProjectSummary } from '../../services/projects';

const EST_STATUS: Record<string, string> = { draft: 'draft', converted: 'approved', rejected: 'rejected' };

type WorkMode = 'bengkel' | 'bengkel_lapangan' | 'lapangan';
const WORK_MODE_LABELS: Record<WorkMode, string> = {
  bengkel: 'Bengkel saja',
  bengkel_lapangan: 'Bengkel + pemasangan',
  lapangan: 'Full onsite',
};

function normalizeWorkMode(value: unknown): WorkMode {
  return value === 'bengkel' || value === 'bengkel_lapangan' || value === 'lapangan' ? value : 'bengkel_lapangan';
}

export async function renderProjectPage(c: Ctx, projectId: string): Promise<string> {
  const pr = await query(
    `SELECT p.*, c.company_name, c.contact_person AS customer_contact, c.phone AS customer_phone, c.email AS customer_email, c.address AS customer_address,
            l.contact_person AS lead_contact, l.phone AS lead_phone, l.inquiry_text
     FROM projects p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN leads l ON l.id = p.lead_id WHERE p.id = $1`,
    [projectId]
  );
  const p = pr.rows[0];
  if (!p) throw new Error('Proyek tidak ditemukan.');
  const settings = await getSettings();

  const [surveyQ, bomQ, estQ, quoteQ, terminQ, invQ, payQ, prQ, poQ, woQ, inspQ, ncrQ, siteQ, bastQ, costQ, punchQ, itemQ, whQ, summary] = await Promise.all([
    p.survey_id ? query(`SELECT * FROM surveys WHERE id = $1`, [p.survey_id]) : Promise.resolve({ rows: [] as any[] }),
    query(`SELECT b.*, i.code AS ref_code, i.name AS item_name, i.cost_price, i.unit AS item_unit FROM bom_items b LEFT JOIN items i ON i.id = b.item_id WHERE b.project_id = $1 ORDER BY b.created_at, b.id`, [projectId]),
    query(`SELECT * FROM estimates WHERE project_id = $1 ORDER BY created_at DESC`, [projectId]),
    query(`SELECT * FROM quotes WHERE project_id = $1 ORDER BY created_at DESC`, [projectId]),
    query(`SELECT t.*, (SELECT i.invoice_number FROM invoices i WHERE i.termin_id = t.id AND i.status <> 'cancelled' LIMIT 1) AS invoice_number,
                  (SELECT i.id FROM invoices i WHERE i.termin_id = t.id AND i.status <> 'cancelled' LIMIT 1) AS invoice_id
           FROM project_termins t WHERE t.project_id = $1 ORDER BY t.seq`, [projectId]),
    query(`SELECT * FROM invoices WHERE project_id = $1 ORDER BY created_at DESC`, [projectId]),
    query(`SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE project_id = $1`, [projectId]),
    query(`SELECT * FROM purchase_requests WHERE project_id = $1 ORDER BY created_at DESC`, [projectId]),
    query(`SELECT po.*, s.company_name AS supplier_name FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id WHERE po.project_id = $1 ORDER BY po.created_at DESC`, [projectId]),
    query(`SELECT * FROM work_orders WHERE project_id = $1 ORDER BY created_at DESC`, [projectId]),
    query(`SELECT * FROM inspections WHERE project_id = $1 ORDER BY created_at DESC`, [projectId]),
    query(`SELECT * FROM ncrs WHERE project_id = $1 ORDER BY created_at DESC`, [projectId]),
    query(`SELECT * FROM site_reports WHERE project_id = $1 ORDER BY report_date DESC, created_at DESC`, [projectId]),
    query(`SELECT * FROM basts WHERE project_id = $1 ORDER BY bast_date DESC, created_at DESC`, [projectId]),
    query(`SELECT * FROM direct_costs WHERE project_id = $1 ORDER BY cost_date DESC, created_at DESC`, [projectId]),
    query(`SELECT * FROM punch_items WHERE project_id = $1 ORDER BY status, created_at`, [projectId]),
    query(`SELECT id, code, name, unit, category, cost_price, standard_price FROM items WHERE is_active = true ORDER BY category, code`),
    query(`SELECT id, name, code, is_site, project_id FROM warehouses WHERE is_active = true ORDER BY code`),
    computeProjectSummary(projectId),
  ]);

  const survey = surveyQ.rows[0] ?? null;
  const boms = bomQ.rows;
  const estimates = estQ.rows;
  const quotes = quoteQ.rows;
  const termins = terminQ.rows;
  const invoices = invQ.rows;
  const paidTotal = Number(payQ.rows[0].total);
  const prs = prQ.rows;
  const pos = poQ.rows;
  const wos = woQ.rows;
  const inspections = inspQ.rows;
  const ncrs = ncrQ.rows;
  const siteReports = siteQ.rows;
  const basts = bastQ.rows;
  const costs = costQ.rows;
  const punchItems = punchQ.rows;
  const items = itemQ.rows;
  const warehouses = whQ.rows;
  const siteWarehouse = (warehouses as any[]).find((w: any) => w.is_site && w.project_id === projectId) ?? null;
  const currency = (n: unknown) => rupiah(n);

  const custName = p.company_name ?? p.lead_contact ?? '—';
  const acceptedQuote = quotes.find((q: any) => q.status === 'accepted') ?? quotes.find((q: any) => q.status === 'approved') ?? quotes[0] ?? null;
  const bomApproved = boms.some((b: any) => b.status === 'approved');
  const bomDraft = boms.some((b: any) => b.status === 'draft');
  const canManageProj = can(c.user, 'project:manage');
  const contractActive = Boolean(p.contract_number);

  /* ---------- Info ringkasan ---------- */
  const workflowSteps: Array<[string, boolean, string]> = [
    ['Survei', survey?.status === 'approved', survey ? `Status: ${survey.status}` : 'Belum ada survei'],
    ['BOM disetujui', bomApproved, `${boms.length} baris`],
    ['Estimasi HPP', estimates.length > 0, `${estimates.length} versi`],
    ['Penawaran diterima', quotes.some((q: any) => q.status === 'accepted'), quotes.length ? `Status: ${quotes[0].status}` : 'Belum ada'],
    ['Kontrak aktif', contractActive, p.contract_number ?? 'Belum ada kontrak'],
    ['Pengadaan', prs.length > 0 || pos.length > 0, `${prs.length} PR · ${pos.length} PO`],
    ['Produksi', wos.length > 0 && wos.every(w => w.status === 'completed'), wos.length ? `${wos.filter((w: any) => w.status === 'completed').length}/${wos.length} WO selesai` : 'Belum ada WO'],
    ['QC lulus', inspections[0]?.status === 'passed' && !ncrs.some(n => n.status !== 'closed'), `${inspections.length} inspeksi`],
    ['BAST ditandatangani', basts.some((b: any) => b.status === 'signed'), `${basts.length} BAST`],
    ['Invoice & pelunasan', invoices.some(i => i.status === 'paid') && invoices.every(i => ['paid','cancelled'].includes(i.status)) && paidTotal >= Number(p.contract_value_total), invoices.length ? `${invoices.filter((i: any) => i.status === 'paid').length}/${invoices.length} lunas` : 'Belum ada invoice'],
  ];
  const destinations = ['bom','bom','estimasi','penawaran','kontrak','pengadaan','produksi','lapangan','lapangan','keuangan'];
  const next = workflowSteps.findIndex(([,done]) => !done);
  const stepper = card('Alur proyek', `<div class="studio-flow">${workflowSteps.map(([label,done,note],i) =>
    `<a class="stage" href="#${destinations[i]}"><span class="stage-no">${String(i+1).padStart(2,'0')}</span>
    <span class="stage-label">${esc(label)}<small>${esc(note)}</small></span>
    <span class="stage-count">${done ? '✓ Selesai' : i===next ? 'Lanjutkan →' : 'Lihat'}</span></a>`).join('')}</div>`);
  const closed = ['cancelled','completed'].includes(p.status);
  const task = card(closed ? 'Status proyek' : 'Tugas berikutnya',
    `<div class="studio-row"><span class="eyebrow">${esc(custName)}</span>${badge(p.status)}</div>
    <h3>${esc(p.name)}</h3><progress max="100" value="${Number(p.progress_percent)}"></progress>
    ${!closed && next !== -1 ? `<p class="callout callout-info">${esc(workflowSteps[next][0])} · ${esc(workflowSteps[next][2])}</p>
      <a class="btn btn-primary" href="#${destinations[next]}">Buka tahap →</a>` : '<a class="btn" href="#keuangan">Lihat keuangan →</a>'}`);
  const receivable = invoices.filter(i => ['sent','partial'].includes(i.status))
    .reduce((total,i) => total + Math.max(0,Number(i.total)-Number(i.paid_amount)),0);
  const questions = [
    ['Apa tahap berikutnya?', closed ? 'Proyek sudah ditutup. Lihat status dokumen dan pembayaran di bawah.' :
      next < 0 ? 'Seluruh tahap tercatat. Tinjau kelengkapan dokumen sebelum menutup proyek.' : workflowSteps[next][0]+' · '+workflowSteps[next][2]],
    ['Berapa biaya material terpakai?', currency(summary?.actualMaterial)+' berdasarkan mutasi material keluar.'],
    ['Berapa sisa tagihan?', currency(receivable)+' dari invoice terbit yang belum lunas.'],
    ['Bagaimana margin proyek?', summary && contractActive ? 'Proyeksi margin '+formatPercent(summary.forecastMarginPercent,1)+' dengan estimasi biaya akhir '+currency(summary.eac)+'.' : 'Belum ada kontrak aktif.'],
  ];
  const questionsPanel = card('✦ Tanya proyek', `<select id="project-question" aria-label="Pertanyaan proyek">
    ${questions.map(([label,answer])=>`<option value="${esc(answer)}">${esc(label)}</option>`).join('')}</select>
    <div class="callout callout-info" id="project-answer" aria-live="polite">${esc(questions[0][1])}</div>
    <small>Berdasarkan catatan proyek ini.</small>`);
  const stats = `<div class="stats overview">${[
    ['Nilai kontrak',currency(p.contract_value_total)],['Biaya aktual',currency(summary?.actualCost)],
    ['Piutang',currency(receivable)],['Pembayaran masuk',currency(paidTotal)]
  ].map(([label,value])=>`<div class="stat"><div class="stat-label">${label}</div><div class="stat-value">${value}</div></div>`).join('')}</div>`;

  const reports = can(c.user, 'report:view');
  const financialFields: [string,string][] = reports ? [
      ['Kontrak', p.contract_number ? `<strong>${esc(p.contract_number)}</strong> · ${formatDate(p.contract_date)}` : 'Belum ada'],
      ['Nilai kontrak (DPP)', p.contract_value_dpp != null ? `<strong>${currency(p.contract_value_dpp)}</strong>` : '—'],
      ['PPN / PPh', `${formatPercent(p.ppn_rate)} / ${formatPercent(p.pph_rate)} · retensi ${formatPercent(p.retention_percent)}`],
      ['Nilai kontrak total', p.contract_value_total != null ? `<strong>${currency(p.contract_value_total)}</strong>` : '—'],
      ['Margin rencana', p.margin_planned_percent != null ? `${formatPercent(p.margin_planned_percent, 1)} <span class="small muted">(HPP rencana ${currency(p.hpp_planned)})</span>` : '—'],
  ] : [];
  const info = card(
    'Informasi Proyek',
    `${infoList([
      ['Kode proyek', `<code>${esc(p.project_code)}</code>`],
      ['Nama proyek', `<strong>${esc(p.name)}</strong>`],
      ['Pelanggan', p.customer_id ? `<a href="/customers/${esc(p.customer_id)}">${esc(custName)}</a>${p.customer_contact ? ` · ${esc(p.customer_contact)}` : ''}` : `${esc(custName)} <span class="small muted">(belum jadi pelanggan)</span>`],
      ['Telepon / WA', p.customer_phone || p.lead_phone ? `<a target="_blank" rel="noopener" href="${esc(waLink(p.customer_phone ?? p.lead_phone, `Halo Bapak/Ibu, kami dari CV. Satria Kirana (Workshop Sakira) mengenai proyek ${p.name}.`))}">${esc(p.customer_phone ?? p.lead_phone)}</a>` : '—'],
      ['Lokasi', esc(p.location ?? '—')],
      ['Tipe pekerjaan', `<strong>${esc(WORK_MODE_LABELS[normalizeWorkMode(p.work_mode)] ?? '—')}</strong> <span class="small muted">(template langkah WO)</span>`],
      ['Status', `${badge(p.status)} ${pill(`${Number(p.progress_percent)}% selesai`, 'info')}`],
      ['Survei', survey ? `${esc(survey.structure_type)} · ${formatQty(survey.width_m)}×${formatQty(survey.length_m)}×${formatQty(survey.height_m)} m · ${formatQty(survey.area_m2)} m²` : 'Belum ada'],
      ...financialFields,
    ])}
    ${canManageProj && p.status !== 'completed' && p.status !== 'cancelled'
      ? `<div style="margin-top:12px">
           <form method="post" action="/projects/${p.id}/work-mode" class="inline-stack" style="gap:8px;align-items:center">
             <label style="font-weight:500">Ubah tipe pekerjaan:</label>
             <select name="work_mode">${(Object.keys(WORK_MODE_LABELS) as WorkMode[]).map((m) => `<option value="${m}"${normalizeWorkMode(p.work_mode) === m ? ' selected' : ''}>${esc(WORK_MODE_LABELS[m])}</option>`).join('')}</select>
             <button class="btn btn-sm" type="submit">Simpan</button>
           </form>
         </div>`
      : ''}`,
    {
      actions: [canManageProj && p.status !== 'completed' && p.status !== 'cancelled' ? postButton(c, `/projects/${p.id}/complete`, 'Tandai Selesai', { cls: 'btn-primary', confirm: 'Tandai proyek ini selesai? Pastikan BAST sudah ditandatangani.' }) : '', `<a class="btn btn-sm" href="/projects">← Semua Proyek</a>`].join(''),
    }
  );

  const visible = new Set<string>();
  if (can(c.user,'bom:generate') || can(c.user,'estimate:create') || can(c.user,'pr:create') || can(c.user,'survey:create')) visible.add('#bom');
  if (canOpen(c.user,'/estimates')) visible.add('#estimasi');
  if (canOpen(c.user,'/quotes')) visible.add('#penawaran');
  if (reports) { visible.add('#kontrak'); visible.add('#keuangan'); }
  if (canOpen(c.user,'/procurement/pr')) visible.add('#pengadaan');
  if (canOpen(c.user,'/work-orders')) visible.add('#produksi');
  if (canOpen(c.user,'/qc')) visible.add('#lapangan');
  if (reports || can(c.user,'cost:create') || can(c.user,'stock:manage')) visible.add('#biaya');
  const anchors = card(
    '',
    `<div class="chips">${[
      ['#bom', 'Survei & BOM'],
      ['#estimasi', 'Estimasi'],
      ['#penawaran', 'Penawaran'],
      ['#kontrak', 'Kontrak & Termin'],
      ['#pengadaan', 'Pengadaan'],
      ['#produksi', 'Produksi'],
      ['#lapangan', 'QC & Lapangan'],
      ['#keuangan', 'Keuangan'],
      ['#biaya', 'Biaya & Material'],
    ]
      .filter(([href]) => visible.has(href))
      .map(([href, label]) => `<a class="btn btn-sm" href="${href}">${esc(label)}</a>`)
      .join('')}</div>`
  );

  /* ---------- BOM ---------- */
  const bomRows = boms.map((b: any) => [
    `<code>${esc(b.ref_code ?? b.item_code ?? '—')}</code>`,
    `<strong>${esc(b.item_name ?? b.description ?? '—')}</strong>${b.spec ? `<br><span class="small muted">${esc(b.spec)}</span>` : ''}<br><span class="small muted">${esc(b.basis ?? '')}</span>`,
    `<span class="num">${formatQty(b.quantity)}</span> ${esc(b.unit ?? b.item_unit ?? '')}`,
    b.unit_price != null ? `<span class="num">${rupiah(b.unit_price)}</span>` : '—',
    badge(b.status),
    b.status === 'draft' && can(c.user, 'bom:generate') ? postButton(c, `/bom-lines/${b.id}/delete`, 'Hapus', { confirm: 'Hapus baris BOM draft ini?' }) : '',
  ]);
  const itemOptions = (selected?: string | null) =>
    `<option value="">— pilih dari master (opsional) —</option>` +
    items.map((i: any) => `<option value="${esc(i.id)}"${selected === i.id ? ' selected' : ''}>${esc(i.code)} — ${esc(i.name)} (${esc(i.unit)})</option>`).join('');

  const surveyBlock = survey
    ? `<div class="subcard"><div class="subcard-head"><strong>Hasil Survei ${esc(survey.survey_number)}</strong>${badge(survey.status)}</div>
        ${infoList([
          ['Tanggal', formatDate(survey.survey_date)],
          ['Jenis struktur', esc(survey.structure_type)],
          ['Dimensi', `${formatQty(survey.width_m)} × ${formatQty(survey.length_m)} × ${formatQty(survey.height_m)} m`],
          ['Luas', `${formatQty(survey.area_m2)} m²`],
          ['Rekomendasi', esc(survey.recommended_next)],
          ['Lokasi', esc(survey.location)],
        ])}
        ${(survey.requirements as string[])?.length ? `<div class="small"><strong>Kebutuhan:</strong> ${(survey.requirements as string[]).map(esc).join('; ')}</div>` : ''}
        ${(survey.risks as string[])?.length ? `<div class="small"><strong>Risiko:</strong> ${(survey.risks as string[]).map(esc).join('; ')}</div>` : ''}
        ${survey.notes ? `<div class="small muted">Catatan: ${esc(survey.notes)}</div>` : ''}
        ${survey.status === 'draft' && can(c.user, 'survey:approve') ? `<div class="form-actions">${postButton(c, `/surveys/${survey.id}/approve`, 'Setujui Survei', { cls: 'btn-primary' })}</div>` : ''}
      </div>`
    : `<div class="callout callout-warn">Belum ada data survei untuk proyek ini. Buat survei dari <a href="/leads/${esc(p.lead_id ?? '')}">halaman lead</a> lalu hubungkan, atau isi BOM manual di bawah.</div>`;

  const genBomForm =
    can(c.user, 'bom:generate') && survey && survey.status === 'approved' && !bomApproved
      ? `<form method="post" action="/projects/${p.id}/bom/generate" class="stack" style="margin-top:10px">
          <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="include_foundation" value="1" checked> Sertakan fondasi (angkur &amp; pelat tapak) — wajib diverifikasi engineer</label>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Generate Draft BOM dengan AG-03</button></div>
        </form>`
      : !survey
        ? `<p class="small muted">AG-03 membutuhkan data survei yang disetujui.</p>`
        : !bomApproved && survey.status !== 'approved'
          ? `<p class="small muted">Setujui survei terlebih dahulu agar AG-03 dapat membuat draft BOM.</p>`
          : '';

  const addBomForm =
    can(c.user, 'bom:generate') && !bomApproved
      ? `<details style="margin-top:12px"><summary><strong>+ Tambah baris BOM manual</strong></summary>
          <form method="post" action="/projects/${p.id}/bom/lines" class="stack" style="margin-top:10px">
            ${field('Item dari master (opsional)', `<select name="item_id">${itemOptions()}</select>`, 'Bila dipilih, kode/nama/satuan diambil dari master.')}
            ${field('Deskripsi *', '<input type="text" name="description" required placeholder="mis. Baja WF 200x150x6x9">', 'Wajib diisi bila tidak memilih item dari master.')}
            <div class="grid-3">${field('Spesifikasi', '<input type="text" name="spec">')}${field('Kuantitas *', '<input type="number" name="quantity" step="0.001" min="0.001" required>')}${field('Satuan *', '<input type="text" name="unit" required placeholder="kg / btg / m2">')}</div>
            <div class="grid-2">${field('Harga satuan estimasi (Rp, opsional)', '<input type="number" name="unit_price" min="0" step="1">')}${field('Dasar perhitungan', '<input type="text" name="basis" placeholder="mis. 35 kg/m² × luas">')}</div>
            <div class="form-actions"><button class="btn" type="submit">Tambah Baris BOM</button></div>
          </form>
        </details>`
      : '';

  const bomSection = card(
    'Survei & Bill of Materials (BOM)',
    `${surveyBlock}
     ${boms.length ? table(['Kode', 'Uraian', '#Qty', '#Harga Est.', 'Status', ''], bomRows) : emptyState('BOM belum dibuat', 'Generate draft BOM dari data survei dengan AG-03, atau tambah baris manual.')}
     ${bomDraft && can(c.user, 'bom:approve') ? `<div class="form-actions">${postButton(c, `/projects/${p.id}/bom/approve`, 'Setujui BOM (Red Line Teknis)', { cls: 'btn-primary', confirm: 'Setujui seluruh baris BOM? BOM yang disetujui menjadi dasar estimasi, PR, dan work order.' })}</div>` : ''}
     ${genBomForm}
     ${addBomForm}`,
    { id: 'bom' }
  );

  /* ---------- Estimasi ---------- */
  const estRows = estimates.map((e: any) => [
    `<a href="/estimates/${esc(e.id)}"><strong>${esc(e.estimate_number)}</strong></a>`,
    `<span class="small muted">${formatDateTime(e.created_at)}</span>`,
    `<span class="num">${rupiah(e.hpp)}</span>`,
    `<span class="num">${formatPercent(e.margin_percent, 1)}</span>`,
    `<span class="num">${rupiah(e.price)}</span>`,
    `<span class="num">${rupiah(e.total)}</span>`,
    badge(EST_STATUS[e.status] ?? e.status),
  ]);
  const estActions = can(c.user, 'estimate:create')
    ? bomApproved
      ? `<a class="btn btn-primary btn-sm" href="/projects/${p.id}/estimates/new">+ Buat Estimasi (AG-04)</a>`
      : `<span class="small muted">Setujui BOM dulu untuk membuat estimasi.</span>`
    : '';
  const estSection = card(
    'Estimasi HPP (Cost Build-Up)',
    estimates.length
      ? table(['Nomor', 'Tanggal', 'HPP', 'Margin', 'Harga DPP', 'Total', 'Status'], estRows)
      : emptyState('Belum ada estimasi', 'Estimasi menyusun material (BOM) + upah + consumable + overhead, lalu menghitung harga jual dari margin. Semua angka dihitung engine deterministik.'),
    { id: 'estimasi', flush: true, actions: estActions }
  );

  /* ---------- Penawaran ---------- */
  const quoteRows = quotes.map((q: any) => [
    `<a href="/quotes/${esc(q.id)}"><strong>${esc(q.quote_number)}</strong></a><br><span class="small muted">${formatDate(q.created_at)} · berlaku s.d. ${q.valid_until ? formatDate(isoDate(q.valid_until)) : '—'}</span>`,
    `<span class="num">${rupiah(q.subtotal)}</span>`,
    q.discount_amount > 0 ? `<span class="num">− ${rupiah(q.discount_amount)}</span>` : '—',
    `<span class="num"><strong>${rupiah(q.total)}</strong></span><br><span class="small muted">PPN ${rupiah(q.ppn)} · PPh ${rupiah(q.pph)}</span>`,
    q.margin_percent != null ? `<span class="num">${formatPercent(q.margin_percent, 1)}</span>` : '—',
    badge(q.status),
    `<span class="btn-row"><a class="btn btn-sm" href="/quotes/${esc(q.id)}">Detail</a><a class="btn btn-sm" target="_blank" href="/quotes/${esc(q.id)}/print">Cetak</a>${q.status === 'pending_approval' && can(c.user, 'quote:approve') ? postButton(c, `/quotes/${q.id}/approve`, 'Setujui', { cls: 'btn-primary', confirm: 'Setujui harga & diskon penawaran ini? Harga adalah red line Owner.' }) : ''}</span>`,
  ]);
  const quoteSection = card('Penawaran (Quotation)', quotes.length ? table(['Nomor', '#Subtotal', '#Diskon', '#Total', '#Margin', 'Status', 'Aksi'], quoteRows) : emptyState('Belum ada penawaran', 'Penawaran dibuat dari estimasi yang sudah disetujui.'), { id: 'penawaran', flush: true });

  /* ---------- Kontrak & Termin ---------- */
  const contractForm = can(c.user, 'contract:activate') && !contractActive
    ? `<details${acceptedQuote ? ' open' : ''}><summary><strong>Aktifkan Kontrak / SPK (AG-05)</strong></summary>
        <div class="callout callout-info">Aktivasi kontrak adalah red line Finance/Owner. Nilai diambil dari penawaran yang diterima; dapat disesuaikan sesuai kontrak final. Total persentase termin wajib 100%.</div>
        <form method="post" action="/projects/${p.id}/contract" class="stack">
          <div class="grid-3">
            ${field('Nomor kontrak / SPK *', `<input type="text" name="contract_number" required value="${esc(acceptedQuote ? `SPK/${acceptedQuote.quote_number}` : `SPK/${p.project_code}`)}">`)}
            ${field('Tanggal kontrak *', `<input type="date" name="contract_date" required value="${todayIso()}">`)}
            ${field('Masa pemeliharaan (bulan)', `<input type="number" name="warranty_months" min="0" max="120" value="${esc(p.warranty_months ?? 12)}">`)}
          </div>
          <div class="grid-3">
            ${field('Nilai DPP sebelum diskon (Rp) *', `<input type="number" name="value_dpp" required min="0" step="1" value="${esc(acceptedQuote?.subtotal ?? p.contract_value_dpp ?? 0)}">`)}
            ${field('Diskon (Rp)', `<input type="number" name="discount" min="0" step="1" value="${esc(acceptedQuote?.discount_amount ?? 0)}">`)}
            ${field('Retensi (%)', `<input type="number" name="retention_percent" min="0" max="100" step="0.01" value="${esc(p.retention_percent ?? settings.retentionPercent)}">`, 'Dipakai untuk prefill persentase termin retensi.')}
          </div>
          <div class="grid-3">
            ${field('PPN (%)', `<input type="number" name="ppn_rate" min="0" max="100" step="0.01" value="${esc(acceptedQuote?.ppn_rate ?? p.ppn_rate ?? settings.ppnRate)}">`)}
            ${field('PPh 23 dipotong (%)', `<input type="number" name="pph_rate" min="0" max="100" step="0.01" value="${esc(acceptedQuote?.pph_rate ?? p.pph_rate ?? settings.pphRate)}">`)}
            ${field('Denda keterlambatan (‰/hari)', `<input type="number" name="penalty_per_mille" min="0" max="100" step="0.01" value="${esc(p.penalty_per_mille ?? 1)}">`)}
          </div>
          <div class="grid-4" style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px">
            ${field('Termin I / DP (%)', `<input type="number" name="percent_dp" min="0" max="100" step="0.01" value="40">`)}
            ${field('Termin II (%)', `<input type="number" name="percent_termin_ii" min="0" max="100" step="0.01" value="40">`)}
            ${field('Termin III (%)', `<input type="number" name="percent_termin_iii" min="0" max="100" step="0.01" value="15">`)}
            ${field('Retensi (%)', `<input type="number" name="percent_retensi" min="0" max="100" step="0.01" value="${esc(p.retention_percent ?? settings.retentionPercent)}">`)}
          </div>
          ${field('Syarat pembayaran *', `<textarea name="payment_terms" rows="2" required>${esc(settings.defaultTerms)}</textarea>`)}
          ${field('Catatan kontrak', '<input type="text" name="notes" placeholder="mis. addendum, lingkup pekerjaan">')}
          <div class="form-actions"><button class="btn btn-primary" type="submit" data-confirm="Aktifkan kontrak dan buat jadwal termin?">Aktifkan Kontrak</button></div>
        </form>
      </details>`
    : !contractActive
      ? `<p class="small muted">Kontrak belum diaktifkan. Hanya Finance/Owner yang dapat mengaktifkan kontrak.</p>`
      : '';

  const terminRows = termins.map((t: any) => [
    `<strong>${esc(t.label)}</strong>`,
    `<span class="num">${formatPercent(t.percent)}</span>`,
    `<span class="num">${rupiah(Math.round(Number(p.contract_value_dpp ?? 0) * Number(t.percent) / 100))}</span>`,
    `<span class="small muted">${esc(t.trigger_note ?? '—')}</span>`,
    t.invoice_number ? `<a href="/invoices/${esc(t.invoice_id)}">${esc(t.invoice_number)}</a>` : badge('pending'),
    !t.invoice_number && contractActive && can(c.user, 'invoice:create') ? postButton(c, `/projects/${p.id}/invoices`, `Terbitkan draft invoice`, { fields: { termin_id: t.id } }) : '',
  ]);
  const invoiceRows = invoices.map((i: any) => [
    `<a href="/invoices/${esc(i.id)}"><strong>${esc(i.invoice_number)}</strong></a>`,
    `<span class="small">${esc(i.type)}${i.percent != null ? ` ${formatPercent(i.percent, 0)}` : ''}</span>`,
    `<span class="num">${rupiah(i.total)}</span>`,
    `<span class="num">${rupiah(i.paid_amount)}</span>`,
    `<span class="small nowrap">${formatDate(isoDate(i.due_date))}</span>`,
    badge(i.status === 'sent' && i.due_date && isoDate(i.due_date) < todayIso() && i.paid_amount < i.total ? 'overdue' : i.status),
    `<a class="btn btn-sm" href="/invoices/${esc(i.id)}">Detail</a>`,
  ]);
  const contractSection = card(
    'Kontrak & Jadwal Termin',
    `${contractForm}
     ${contractActive
        ? `<div style="margin-top:10px">${infoList([
            ['Nomor kontrak', `<strong>${esc(p.contract_number)}</strong>`],
            ['Tanggal', formatDate(p.contract_date)],
            ['DPP', `<strong>${currency(p.contract_value_dpp)}</strong>`],
            ['PPN', currency(p.contract_value_ppn)],
            ['PPh 23 dipotong', currency(p.contract_value_pph)],
            ['Total kontrak', `<strong>${currency(p.contract_value_total)}</strong>`],
            ['Denda', `${esc(p.penalty_per_mille)}‰/hari (maks ${formatPercent(p.penalty_cap_percent)})`],
            ['Pemeliharaan', `${esc(p.warranty_months)} bulan`],
          ])}</div>
          ${p.contract_notes ? `<p class="small muted">Catatan: ${esc(p.contract_notes)}</p>` : ''}`
        : ''}
     ${termins.length ? `<h3 class="sub-title">Jadwal Termin</h3>${table(['Termin', '#Persen', '#Nilai DPP', 'Pemicu', 'Invoice', ''], terminRows)}` : ''}
     ${invoices.length ? `<h3 class="sub-title">Invoice Proyek</h3>${table(['Invoice', 'Jenis', '#Total', '#Dibayar', 'Jatuh tempo', 'Status', ''], invoiceRows)}` : ''}
     ${contractActive && can(c.user, 'invoice:create')
        ? `<details style="margin-top:12px"><summary><strong>+ Invoice lainnya (bukan dari jadwal termin)</strong></summary>
            <form method="post" action="/projects/${p.id}/invoices" class="stack" style="margin-top:10px">
              <div class="grid-3">${field('Jenis', '<select name="type"><option value="lainnya">Tagihan lainnya</option><option value="dp">DP</option><option value="termin_ii">Termin II</option><option value="termin_iii">Termin III</option><option value="retensi">Retensi</option></select>')}${field('Persen DPP (%) *', '<input type="number" name="percent" min="0.01" max="100" step="0.01" required placeholder="mis. 10">')}${field('Catatan', '<input type="text" name="notes" placeholder="mis. pekerjaan tambah">')}</div>
              <div class="form-actions"><button class="btn" type="submit">Buat Draft Invoice (AG-11)</button></div>
            </form>
          </details>`
        : ''}`,
    { id: 'kontrak' }
  );

  /* ---------- Pengadaan ---------- */
  const prRows = prs.map((r: any) => [
    `<a href="/procurement/pr/${esc(r.id)}"><strong>${esc(r.pr_number)}</strong></a>`,
    `<span class="small muted">${formatDateTime(r.created_at)}</span>`,
    badge(r.status),
    `<a class="btn btn-sm" href="/procurement/pr/${esc(r.id)}">Detail</a>`,
  ]);
  const poRows = pos.map((r: any) => [
    `<a href="/procurement/po/${esc(r.id)}"><strong>${esc(r.po_number)}</strong></a>`,
    esc(r.supplier_name),
    `<span class="num">${rupiah(r.total)}</span>`,
    badge(r.status),
    `<a class="btn btn-sm" href="/procurement/po/${esc(r.id)}">Detail</a>`,
  ]);
  const procurementSection = card(
    'Pengadaan (PR / PO / Penerimaan / Faktur Supplier)',
    `${can(c.user, 'pr:create') && bomApproved && !prs.length ? `<form method="post" action="/projects/${p.id}/pr" style="margin-bottom:10px"><input type="hidden" name="source" value="bom"><button class="btn btn-primary" type="submit">Buat Purchase Request dari BOM (AG-06)</button></form>` : ''}
     ${!bomApproved ? `<p class="small muted">PR dari BOM membutuhkan BOM yang sudah disetujui.</p>` : ''}
     ${prRows.length ? `<h3 class="sub-title">Purchase Request</h3>${table(['Nomor', 'Dibuat', 'Status', ''], prRows)}` : ''}
     ${poRows.length ? `<h3 class="sub-title">Purchase Order</h3>${table(['Nomor', 'Supplier', '#Total', 'Status', ''], poRows)}` : ''}
     ${!prs.length && !pos.length ? `<p class="small muted">Belum ada dokumen pengadaan untuk proyek ini.</p>` : ''}
     ${siteWarehouse ? `<p class="small" style="margin-bottom:8px">Penerimaan barang dapat diarahkan langsung ke lokasi proyek (gudang <strong>${esc(siteWarehouse.name)}</strong>, <code>${esc(siteWarehouse.code)}</code>). <a href="/inventory?warehouse=${esc(siteWarehouse.id)}">Lihat saldo stok lokasi proyek →</a></p>` : ''}
     <div class="form-actions"><a class="btn btn-sm" href="/procurement/pr">Semua PR →</a><a class="btn btn-sm" href="/procurement/po">Semua PO →</a><a class="btn btn-sm" href="/procurement/gr">Penerimaan Barang →</a><a class="btn btn-sm" href="/procurement/supplier-invoices">Faktur Supplier →</a></div>`,
    { id: 'pengadaan' }
  );

  /* ---------- Produksi ---------- */
  const woRows = wos.map((w: any) => [
    `<a href="/work-orders/${esc(w.id)}"><strong>${esc(w.wo_number)}</strong></a>`,
    esc(w.title),
    `<span class="small muted">${formatDate(w.planned_start)} – ${formatDate(w.planned_end)}</span>`,
    `<div class="small">${Number(w.progress_percent)}%</div>`,
    badge(w.status),
    `<a class="btn btn-sm" href="/work-orders/${esc(w.id)}">Detail</a>`,
  ]);
  const productionSection = card(
    'Produksi (Work Order)',
    `${can(c.user, 'wo:manage') ? `<form method="post" action="/projects/${p.id}/work-orders" class="convert-form" style="margin-bottom:10px">
        <input type="text" name="title" placeholder="Judul work order (mis. Fabrikasi & erection rangka)" value="${normalizeWorkMode(p.work_mode) === 'bengkel' ? 'Fabrikasi' : normalizeWorkMode(p.work_mode) === 'lapangan' ? 'Pemasangan lapangan' : 'Fabrikasi & pemasangan'} ${esc(p.name)}">
        <button class="btn btn-primary" type="submit">Buat Work Order${bomApproved ? ' dari BOM' : ''}</button>
      </form>` : ''}
     ${wos.length ? table(['Nomor', 'Judul', 'Rencana', 'Progres', 'Status', ''], woRows) : emptyState('Belum ada work order', 'Work order merilis pekerjaan ke workshop/lapangan, mencatat langkah, pemakaian material, laporan produksi, dan upah.')}`,
    { id: 'produksi', flush: true }
  );

  /* ---------- QC, Lapangan & BAST ---------- */
  const inspRows = inspections.map((i: any) => [
    `<a href="/qc/${esc(i.id)}"><strong>${esc(i.inspection_number)}</strong></a>`,
    `<span class="small nowrap">${formatDate(i.inspection_date)}</span>`,
    `${(i.checklist as any[])?.filter((x) => x.ok).length ?? 0}/${(i.checklist as any[])?.length ?? 0} item lulus`,
    badge(i.status),
    `<a class="btn btn-sm" href="/qc/${esc(i.id)}">Detail</a>`,
  ]);
  const ncrRows = ncrs.map((n: any) => [
    `<a href="/qc/ncr"><strong>${esc(n.ncr_number)}</strong></a>`,
    esc(String(n.description).slice(0, 80)),
    badge(n.severity),
    badge(n.status),
    `<span class="num">${rupiah(n.cost)}</span>`,
  ]);
  const siteRows = siteReports.map((s: any) => [
    `<span class="nowrap">${formatDate(s.report_date)}</span>`,
    esc(s.weather ?? '—'),
    String(s.workers_count ?? 0),
    esc(String(s.work_done).slice(0, 120)),
    `${Number(s.progress_percent)}%`,
  ]);
  const bastRows = basts.map((b: any) => [
    `<a href="/bast/${esc(b.id)}"><strong>${esc(b.bast_number)}</strong></a>`,
    formatDate(b.bast_date),
    b.handover_type === 'final' ? 'Akhir' : 'Sebagian',
    badge(b.status),
    `<span class="btn-row"><a class="btn btn-sm" href="/bast/${esc(b.id)}">Detail</a><a class="btn btn-sm" target="_blank" href="/bast/${esc(b.id)}/print">Cetak</a></span>`,
  ]);
  const punchRows = punchItems.map((x: any) => [
    esc(x.description),
    badge(x.priority),
    x.due_date ? formatDate(x.due_date) : '—',
    badge(x.status),
    x.status === 'open' && can(c.user, 'bast:manage') ? postButton(c, `/punch/${x.id}/close`, 'Tutup') : '',
  ]);

  const qcForms =
    can(c.user, 'qc:manage') && p.status === 'active'
      ? `<details style="margin-bottom:10px"><summary><strong>+ Buat Inspeksi QC</strong></summary>
          <form method="post" action="/projects/${p.id}/inspections" class="stack" style="margin-top:10px">
            <div class="grid-2">${field('Tanggal inspeksi', `<input type="date" name="inspection_date" value="${todayIso()}">`)}${field('Tahap', '<select name="stage"><option value="in_process">Dalam proses (workshop)</option><option value="final">Final sebelum kirim</option><option value="site">Pemasangan di lokasi</option></select>')}</div>
            <fieldset style="border:1px solid var(--line);border-radius:8px;padding:10px 12px"><legend class="small"><strong>Checklist</strong></legend>
              <label style="display:block"><input type="checkbox" name="check_dimensions" value="1" checked> Dimensi, kelurusan &amp; level</label>
              <label style="display:block"><input type="checkbox" name="check_welding" value="1" checked> Mutu las (visual) &amp; sambungan</label>
              <label style="display:block"><input type="checkbox" name="check_finishing" value="1" checked> Finishing / pengecatan anti karat</label>
              <label style="display:block"><input type="checkbox" name="check_installation" value="1" checked> Pemasangan angkur, pelat tapak &amp; kekencangan baut</label>
            </fieldset>
            <div class="form-actions"><button class="btn" type="submit">Buat Inspeksi (draft)</button></div>
          </form>
        </details>`
      : '';
  const siteForm =
    can(c.user, 'site:manage') && p.status === 'active'
      ? `<details style="margin-bottom:10px"><summary><strong>+ Laporan Harian Lapangan</strong></summary>
          <form method="post" action="/projects/${p.id}/site-reports" class="stack" style="margin-top:10px">
            <div class="grid-3">${field('Tanggal', `<input type="date" name="report_date" value="${todayIso()}">`)}${field('Cuaca', '<input type="text" name="weather" placeholder="Cerah / Hujan">')}${field('Jumlah pekerja', '<input type="number" name="workers_count" min="0" value="4">')}</div>
            ${field('Pekerjaan yang dilakukan *', '<textarea name="work_done" rows="2" required></textarea>')}
            ${field('Kendala / catatan', '<textarea name="issues" rows="2"></textarea>')}
            <div class="grid-2">${field('Progres kumulatif (%)', `<input type="number" name="progress_percent" min="0" max="100" value="${esc(p.progress_percent ?? 0)}">`)}<div></div></div>
            <div class="form-actions"><button class="btn" type="submit">Simpan Laporan Harian</button></div>
          </form>
        </details>`
      : '';
  const bastForm =
    can(c.user, 'bast:manage') && p.status === 'active'
      ? `<details style="margin-bottom:10px"><summary><strong>+ Buat BAST (Berita Acara Serah Terima)</strong></summary>
          <form method="post" action="/projects/${p.id}/bast" class="stack" style="margin-top:10px">
            <div class="grid-3">${field('Tanggal BAST', `<input type="date" name="bast_date" value="${todayIso()}">`)}${field('Jenis', '<select name="handover_type"><option value="final">Serah terima akhir</option><option value="partial">Serah terima sebagian</option></select>')}${field('Progres (%)', `<input type="number" name="progress_percent" min="0" max="100" value="${esc(p.progress_percent ?? 100)}">`)}</div>
            ${field('Uraian pekerjaan', `<textarea name="work_description" rows="2">${esc(p.name)} — sesuai kontrak ${esc(p.contract_number ?? '-')}</textarea>`)}
            ${field('Catatan', '<textarea name="notes" rows="2"></textarea>')}
            <div class="form-actions"><button class="btn" type="submit">Buat Draft BAST</button></div>
          </form>
        </details>`
      : '';
  const punchForm =
    can(c.user, 'bast:manage')
      ? `<details style="margin-bottom:10px"><summary><strong>+ Tambah item punch list</strong></summary>
          <form method="post" action="/projects/${p.id}/punch" class="convert-form" style="margin-top:10px">
            <input type="text" name="description" required placeholder="mis. Cat ulang area las yang belang">
            <select name="priority"><option value="medium">Sedang</option><option value="low">Rendah</option><option value="high">Tinggi</option></select>
            <input type="date" name="due_date">
            <button class="btn" type="submit">Tambah</button>
          </form>
        </details>`
      : '';

  const fieldSection = card(
    'QC, Lapangan & Serah Terima (BAST)',
    `<h3 class="sub-title">Inspeksi QC</h3>
     ${qcForms}
     ${inspections.length ? table(['Nomor', 'Tanggal', 'Checklist', 'Hasil', ''], inspRows) : `<p class="small muted">Belum ada inspeksi.</p>`}
     ${ncrs.length ? `<h3 class="sub-title">NCR (Non-Conformance Report)</h3>${table(['Nomor', 'Masalah', 'Tingkat', 'Status', '#Biaya'], ncrRows)}` : ''}
     <h3 class="sub-title">Laporan Harian Lapangan</h3>
     ${siteForm}
     ${siteReports.length ? table(['Tanggal', 'Cuaca', '#Pekerja', 'Pekerjaan', 'Progres'], siteRows) : `<p class="small muted">Belum ada laporan harian.</p>`}
     <h3 class="sub-title">BAST</h3>
     ${bastForm}
     ${basts.length ? table(['Nomor', 'Tanggal', 'Jenis', 'Status', ''], bastRows) : `<p class="small muted">Belum ada BAST.</p>`}
     <h3 class="sub-title">Punch List</h3>
     ${punchForm}
     ${punchItems.length ? table(['Uraian', 'Prioritas', 'Tenggat', 'Status', ''], punchRows) : `<p class="small muted">Tidak ada item punch list.</p>`}`,
    { id: 'lapangan' }
  );

  /* ---------- Keuangan proyek ---------- */
  const s = summary;
  const keuRows = s
    ? [
        ['Nilai kontrak (DPP)', `<span class="num">${rupiah(s.contractDpp)}</span>`],
        ['Sudah ditagihkan (DPP)', `<span class="num">${rupiah(s.billedDpp)}</span>`],
        ['Sudah diterima (kas)', `<span class="num">${rupiah(s.collected)}</span>`],
        ['Sisa piutang proyek', `<span class="num">${rupiah(receivable)}</span>`],
        ['Biaya material terpakai', `<span class="num">${rupiah(s.actualMaterial)}</span>`],
        ['Biaya upah langsung', `<span class="num">${rupiah(s.actualLabor)}</span>`],
        ['Biaya langsung lain', `<span class="num">${rupiah(s.actualDirect)}</span>`],
        ['Biaya rework (NCR)', `<span class="num">${rupiah(s.actualNcr)}</span>`],
        ['Total biaya aktual', `<span class="num"><strong>${rupiah(s.actualCost)}</strong></span>`],
        ['Estimasi biaya akhir (EAC)', `<span class="num">${rupiah(s.eac)}</span>`],
        ['Proyeksi laba', `<span class="num"><strong>${rupiah(s.forecastProfit)}</strong> (${formatPercent(s.forecastMarginPercent, 1)})</span>`],
        ['Margin rencana', s.plannedMarginPercent != null ? `${formatPercent(s.plannedMarginPercent, 1)}` : '—'],
        ['Status kesehatan', s.flag === 'ok' ? '<span class="badge badge-ok">Aman</span>' : s.flag === 'watch' ? '<span class="badge badge-warn">Pantau</span>' : '<span class="badge badge-err">Risiko</span>'],
      ]
        .map(([k, v]) => [`<td>${esc(k)}</td>`, `<td class="num">${v}</td>`])
    : [];
  const invRowsAll = invoices.map((i: any) => [
    `<a href="/invoices/${esc(i.id)}"><strong>${esc(i.invoice_number)}</strong></a> <span class="small muted">${esc(i.type)}</span>`,
    `<span class="num">${rupiah(i.total)}</span>`,
    `<span class="num">${rupiah(i.paid_amount)}</span>`,
    `<span class="num">${rupiah(Number(i.total) - Number(i.paid_amount))}</span>`,
    `<span class="small nowrap">${formatDate(isoDate(i.due_date))}</span>`,
    badge(i.status),
  ]);
  const financeSection = card(
    'Keuangan Proyek',
    `<div class="grid-2">
       <div>${table(['Pos', 'Nilai'], keuRows as string[][])}</div>
       <div>
         ${infoList([
           ['Total diterima (semua pembayaran)', `<strong>${rupiah(paidTotal)}</strong>`],
           ['Invoice terbit', `${invoices.length} dokumen`],
         ])}
         ${invRowsAll.length ? table(['Invoice', '#Total', '#Dibayar', '#Sisa', 'Jatuh tempo', 'Status'], invRowsAll) : `<p class="small muted">Belum ada invoice untuk proyek ini.</p>`}
       </div>
     </div>`,
    { id: 'keuangan' }
  );

  /* ---------- Biaya langsung & material ---------- */
  const costRows = costs.map((x: any) => [
    `<span class="nowrap">${formatDate(x.cost_date)}</span>`,
    pill(x.category, 'muted'),
    `${esc(x.description)}${x.reference ? `<br><span class="small muted">Ref: ${esc(x.reference)}</span>` : ''}`,
    `<span class="small">${esc(x.paid_from)}</span>`,
    `<span class="num">${rupiah(x.amount)}</span>`,
  ]);
  const costForm = can(c.user, 'cost:create')
    ? `<details style="margin-bottom:10px"><summary><strong>+ Catat biaya langsung proyek</strong></summary>
        <form method="post" action="/projects/${p.id}/costs" class="stack" style="margin-top:10px">
          <div class="grid-3">${field('Tanggal *', `<input type="date" name="cost_date" value="${todayIso()}" required>`)}${field('Kategori *', '<select name="category"><option value="subkon">Subkontrak</option><option value="transport">Transport &amp; mobilisasi</option><option value="sewa_alat">Sewa alat</option><option value="consumable">Consumable proyek</option><option value="lainnya">Lain-lain proyek</option></select>')}${field('Dibayar dari *', '<select name="paid_from"><option value="bank">Bank</option><option value="cash">Kas</option><option value="utang">Utang usaha</option></select>')}</div>
          ${field('Deskripsi *', '<input type="text" name="description" required placeholder="mis. Sewa crane 1 hari">')}
          <div class="grid-2">${field('Jumlah (Rp) *', '<input type="number" name="amount" min="1" step="1" required>')}${field('Referensi', '<input type="text" name="reference" placeholder="No. nota / kwitansi">')}</div>
          <div class="form-actions"><button class="btn" type="submit">Simpan &amp; Jurnal</button></div>
        </form>
      </details>`
    : '';

  const stockItems = items.filter((i: any) => i.category === 'material' || i.category === 'consumable');
  const issueForm =
    can(c.user, 'stock:manage') || can(c.user, 'production:report')
      ? `<details style="margin-bottom:10px"><summary><strong>+ Keluarkan material untuk proyek ini</strong></summary>
          <form method="post" action="/projects/${p.id}/material-issue" class="stack" style="margin-top:10px">
            <div class="grid-3">
              ${field('Material *', `<select name="item_id" required><option value="">— pilih material —</option>${stockItems.map((i: any) => `<option value="${esc(i.id)}">${esc(i.code)} — ${esc(i.name)} (${esc(i.unit)})</option>`).join('')}</select>`)}
              ${field('Gudang *', `<select name="warehouse_id" required>${warehouses.map((w: any) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select>`)}
              ${field('Tanggal', `<input type="date" name="move_date" value="${todayIso()}">`)}
            </div>
            <div class="grid-2">${field('Kuantitas *', '<input type="number" name="quantity" min="0.001" step="0.001" required>')}${field('Catatan', '<input type="text" name="notes" placeholder="mis. untuk rangka kanopi">')}</div>
            <div class="form-actions"><button class="btn" type="submit">Keluarkan &amp; Bebankan ke Proyek</button></div>
          </form>
        </details>`
      : '';

  const costSection = card(
    'Biaya Langsung & Pemakaian Material',
    `${costForm}
     ${(reports || can(c.user,'cost:create')) && costs.length ? table(['Tanggal', 'Kategori', 'Deskripsi', 'Sumber', '#Jumlah'], costRows) : `<p class="small muted">Belum ada biaya langsung tercatat.</p>`}
     <h3 class="sub-title">Pemakaian Material</h3>
     ${issueForm}
     <p class="small muted">Pemakaian material diambil dari persediaan (rata-rata bergerak) dan otomatis dicatat sebagai beban material proyek. Material juga dapat dikeluarkan dari halaman Work Order.</p>`,
    { id: 'biaya' }
  );

  const sections: Record<string,string> = {
    '#bom':bomSection, '#estimasi':estSection, '#penawaran':quoteSection,
    '#kontrak':contractSection, '#pengadaan':procurementSection, '#produksi':productionSection,
    '#lapangan':fieldSection, '#keuangan':financeSection, '#biaya':costSection,
  };
  const overview = c.user.roles.includes('owner')
    ? `${stats}<div class="studio-cols"><div>${task}${stepper}</div><div class="studio-side">${questionsPanel}${info}</div></div>`
    : (reports ? stats : '') + info;
  const body = overview + anchors + [...visible].map(key => sections[key]).join('');
  return page(c, { active: 'projects', title: `Proyek ${p.project_code}`, subtitle: p.name, body });
}

/* ============================== FORM ESTIMASI ============================== */

export async function renderEstimateFormPage(c: Ctx, projectId: string): Promise<string> {
  const pr = await query(`SELECT id, project_code, name FROM projects WHERE id = $1`, [projectId]);
  const p = pr.rows[0];
  if (!p) throw new Error('Proyek tidak ditemukan.');
  const settings = await getSettings();
  const [bomQ, laborQ, consQ, estQ] = await Promise.all([
    query(
      `SELECT b.*, i.code AS ref_code, i.name AS item_name, i.unit AS item_unit, i.cost_price
       FROM bom_items b LEFT JOIN items i ON i.id = b.item_id WHERE b.project_id = $1 AND b.status = 'approved' ORDER BY b.created_at, b.id`,
      [projectId]
    ),
    query(`SELECT * FROM labor_rates WHERE is_active = true ORDER BY role_name`),
    query(`SELECT * FROM items WHERE is_active = true AND category = 'consumable' ORDER BY code`),
    query(`SELECT hpp, margin_percent FROM estimates WHERE project_id = $1 AND status <> 'rejected' ORDER BY created_at DESC LIMIT 1`, [projectId]),
  ]);
  const boms = bomQ.rows;
  if (!boms.length) throw new Error('Belum ada BOM yang disetujui untuk proyek ini.');
  const lastMargin = estQ.rows[0] ? Number(estQ.rows[0].margin_percent) : settings.defaultMarginPercent;

  const bomRows = boms
    .map((b: any) => {
      const desc = b.item_name ? `${b.item_name}${b.spec ? ` — ${b.spec}` : ''}` : b.description ?? b.item_code ?? 'Item';
      const defCost = b.cost_price ?? b.unit_price ?? '';
      return `<tr>
        <td><code>${esc(b.ref_code ?? b.item_code ?? '—')}</code><br><strong>${esc(desc)}</strong>${b.basis ? `<br><span class="small muted">${esc(b.basis)}</span>` : ''}<input type="hidden" name="bom_id" value="${esc(b.id)}"></td>
        <td><input class="inp" type="number" name="bom_qty_${esc(b.id)}" value="${esc(b.quantity)}" step="0.001" min="0" required style="width:90px"></td>
        <td>${esc(b.item_unit ?? b.unit ?? '')}</td>
        <td><input class="inp" type="number" name="bom_cost_${esc(b.id)}" value="${esc(defCost)}" step="1" min="0" required style="width:130px"></td>
        <td>${b.cost_price == null ? '<span class="small" style="color:var(--warn)">Harga pokok standar belum diisi di master item — isi manual.</span>' : ''}</td>
      </tr>`;
    })
    .join('');

  const laborRows = laborQ.rows
    .map(
      (l: any) => `<tr data-labor-row data-rate="${Number(l.rate_per_day) || 0}">
        <td><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="labor_id" value="${esc(l.id)}"> <strong>${esc(l.role_name)}</strong></label>${l.notes ? `<span class="small muted">${esc(l.notes)}</span>` : ''}</td>
        <td><input type="number" name="labor_people_${esc(l.id)}" value="1" step="1" min="1" style="width:70px"> orang</td>
        <td><input type="number" name="labor_days_${esc(l.id)}" value="1" step="0.5" min="0" style="width:80px"> hari</td>
        <td class="num">${rupiah(l.rate_per_day)}</td>
        <td class="num" data-labor-subtotal>${rupiah(0)}</td>
      </tr>`
    )
    .join('');

  const consRows = consQ.rows
    .map(
      (i: any) => `<tr data-cons-row data-cost="${Number(i.cost_price ?? i.standard_price ?? 0) || 0}">
        <td><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="cons_id" value="${esc(i.id)}"> <strong>${esc(i.code)}</strong> — ${esc(i.name)}</label></td>
        <td><input type="number" name="cons_qty_${esc(i.id)}" value="1" step="0.001" min="0" style="width:80px"> ${esc(i.unit)}</td>
        <td><input type="number" name="cons_cost_${esc(i.id)}" value="${esc(i.cost_price ?? i.standard_price ?? '')}" step="1" min="0" style="width:120px"></td>
        <td class="num" data-cons-subtotal>${rupiah(0)}</td>
      </tr>`
    )
    .join('');

  const body = `
    <p class="crumbs"><a href="/projects/${esc(projectId)}#estimasi">← Kembali ke proyek ${esc(p.project_code)}</a></p>
    <div class="callout callout-info">AG-04 menyusun HPP = material (dari BOM) + upah (tarif harian × hari) + consumable + overhead, lalu menghitung harga jual dari margin memakai engine deterministik. Margin &amp; diskon di atas ambang adalah red line Owner saat persetujuan penawaran.</div>
    <form method="post" action="/projects/${esc(projectId)}/estimates" class="stack-lg">
      <section class="card"><h2>1. Material (dari BOM yang disetujui)</h2>
        <div class="table-wrap"><table class="table"><thead><tr><th>Uraian</th><th>Qty</th><th>Satuan</th><th>Harga pokok satuan (Rp)</th><th></th></tr></thead><tbody>${bomRows}</tbody></table></div>
        <p class="small muted">Harga pokok satuan diisi manual atau diambil dari master item. Kosongkan qty = 0 bila baris tidak diikutkan.</p>
      </section>
      <section class="card"><h2>2. Upah Tenaga Kerja Langsung</h2>
        <div class="table-wrap"><table class="table"><thead><tr><th>Peran</th><th>Jumlah orang</th><th>Jumlah hari</th><th class="num">Tarif/hari</th><th class="num">Subtotal</th></tr></thead><tbody>${laborRows || '<tr><td colspan="5" class="muted">Belum ada tarif upah di master.</td></tr>'}</tbody></table></div>
        <p class="small muted">Centang peran yang dipakai, isi jumlah orang dan jumlah hari. Subtotal = orang × hari × tarif/hari (OH = orang-hari) dan diperbarui otomatis.</p>
      </section>
      <section class="card"><h2>3. Consumable</h2>
        <div class="table-wrap"><table class="table"><thead><tr><th>Item</th><th>Qty</th><th>Harga satuan (Rp)</th><th class="num">Subtotal</th></tr></thead><tbody>${consRows || '<tr><td colspan="4" class="muted">Belum ada item consumable di master.</td></tr>'}</tbody></table></div>
        <p class="small muted">Centang item yang dipakai, isi qty dan harga satuan. Subtotal = qty × harga satuan dan diperbarui otomatis.</p>
      </section>
      <section class="card" id="estimate-summary"><h2>Ringkasan Biaya Langsung (Preview HPP Tanpa Overhead)</h2>
        <div class="grid-4" style="align-items:center">
          <div class="num" style="font-size:1.1rem">Material: <span id="total-material">Rp 0</span></div>
          <div class="num" style="font-size:1.1rem">Upah: <span id="total-labor">Rp 0</span></div>
          <div class="num" style="font-size:1.1rem">Consumable: <span id="total-consumable">Rp 0</span></div>
          <div class="num" style="font-size:1.2rem;font-weight:700;color:var(--primary)">Total Biaya Langsung: <span id="total-direct-cost">Rp 0</span></div>
        </div>
        <p class="small muted" style="margin-top:8px">* Overhead akan dihitung otomatis dari total di atas saat tombol "Hitung HPP &amp; Harga (AG-04)" diklik.</p>
      </section>
      <section class="card"><h2>4. Overhead, Margin &amp; Ketentuan Penawaran</h2>
        <div class="grid-3">
          ${field('Overhead (%)', `<input type="number" name="overhead_percent" min="0" max="100" step="0.1" value="${esc(settings.overheadPercent)}" required>`)}
          ${field('Margin target (%) *', `<input type="number" name="margin_percent" min="0" max="99" step="0.1" value="${esc(lastMargin)}" required>`)}
          ${field('Diskon penawaran (%)', '<input type="number" name="discount_percent" min="0" max="100" step="0.01" value="0">')}
          ${field('Masa berlaku (hari)', `<input type="number" name="validity_days" min="1" max="365" value="${esc(settings.quoteValidityDays)}">`)}
        </div>
        <div class="stack" style="margin-top:12px">
          ${field('Pengecualian', `<textarea name="exclusions" rows="2">${esc(settings.quoteExclusions)}</textarea>`)}
          ${field('Catatan', '<textarea name="notes" rows="2" placeholder="Catatan internal / asumsi estimasi"></textarea>')}
        </div>
      </section>
      <section class="card" id="estimate-preview-5"><h2>5. Ringkasan Total (dengan PPN &amp; PPh 23)</h2>
        <div class="grid-4" style="align-items:center; border-top: 1px solid var(--border); padding-top: 12px;">
          <div class="num" style="font-size:1.1rem">Material: <span id="preview-material">Rp 0</span></div>
          <div class="num" style="font-size:1.1rem">Upah: <span id="preview-labor">Rp 0</span></div>
          <div class="num" style="font-size:1.1rem">Consumable: <span id="preview-consumable">Rp 0</span></div>
          <div class="num" style="font-size:1.1rem">Overhead (<span id="preview-overhead-pct">5</span>%): <span id="preview-overhead">Rp 0</span></div>
          <div class="num" style="font-size:1.2rem;font-weight:700;color:var(--primary)">HPP Subtotal: <span id="preview-hpp">Rp 0</span></div>
        </div>
        <div class="grid-4" style="align-items:center; border-top: 1px solid var(--border); padding-top: 12px; margin-top: 12px;">
          <label class="switch">
            <input type="checkbox" id="ppn-pph-toggle" checked="" style="margin-right:4px">
            <span class="slider round"></span>
            Tampilkan PPN &amp; PPh 23
          </label>
          <div class="small muted" style="margin-top:8px">(Rate default PPN 11% &amp; PPh 23%)</div>
        </div>
        <div id="ppn-pph-fields" style="margin-top:12px; display: block;">
          <div class="grid-2" style="gap:12px;margin-top:8px">
            <div>
              <span style="font-size:0.85rem; display:block">PPN (<span id="ppn-rate-value">11</span>%):</span>
              <span id="preview-ppn" style="font-weight:700;color:var(--primary)">Rp 0</span>
            </div>
            <div>
              <span style="font-size:0.85rem; display:block">PPh 23 (<span id="pph-rate-value">2</span>%):</span>
              <span id="preview-pph" style="font-weight:700;color:var(--primary)">Rp 0</span>
            </div>
          </div>
          <div class="grid-2" style="gap:12px;margin-top:8px;">
            <div>
              <span style="font-size:1.1rem;font-weight:700;color:var(--primary)">Total: <span id="preview-total">Rp 0</span></span>
            </div>
            <div>
              <span style="font-size:0.85rem; color:var(--muted)">DPP: <span id="preview-dpp">Rp 0</span></span>
            </div>
          </div>
        </div>
      </section>
    </form>`;
  return page(c, { active: 'projects', title: `Estimasi Baru — ${p.name}`, body });
}

export async function renderEstimateDetailPage(c: Ctx, estimateId: string): Promise<string> {
  const er = await query(
    `SELECT e.*, p.project_code, p.name AS project_name, p.id AS project_id FROM estimates e JOIN projects p ON p.id = e.project_id WHERE e.id = $1`,
    [estimateId]
  );
  const e = er.rows[0];
  if (!e) throw new Error('Estimasi tidak ditemukan.');
  const lines = (await query(`SELECT * FROM estimate_lines WHERE estimate_id = $1 ORDER BY line_type, sort_order, id`, [estimateId])).rows;
  const typeLabel: Record<string, string> = { material: 'Material', upah: 'Upah', consumable: 'Consumable' };
  const lineRows = lines.map((l: any) => [
    pill(typeLabel[l.line_type] ?? l.line_type, 'muted'),
    `<strong>${esc(l.description)}</strong>${l.spec ? `<br><span class="small muted">${esc(l.spec)}</span>` : ''}`,
    `<span class="num">${formatQty(l.quantity)}</span> ${esc(l.unit)}`,
    `<span class="num">${rupiah(l.unit_cost)}</span>`,
    `<span class="num">${rupiah(l.total_cost)}</span>`,
  ]);
  const dpp = Number(e.price) - Math.round(Number(e.price) * Number(e.discount_percent) / 100);
  const statusLabel = EST_STATUS[e.status] ?? e.status;
  const actions: string[] = [];
  if (e.status === 'draft' && can(c.user, 'quote:create')) actions.push(postButton(c, `/estimates/${e.id}/quote`, 'Jadikan Draft Penawaran', { cls: 'btn-primary' }));
  if (e.status === 'draft' && can(c.user, 'estimate:create')) actions.push(postButton(c, `/estimates/${e.id}/reject`, 'Tolak Estimasi', { confirm: 'Tolak estimasi ini?' }));

  const body = `
    <p class="crumbs"><a href="/projects/${esc(e.project_id)}#estimasi">← Kembali ke proyek ${esc(e.project_code)}</a></p>
    ${card(
      `Estimasi ${e.estimate_number}`,
      `${infoList([
        ['Proyek', `<a href="/projects/${esc(e.project_id)}">${esc(e.project_code)} — ${esc(e.project_name)}</a>`],
        ['Status', badge(statusLabel)],
        ['Dibuat', formatDateTime(e.created_at)],
        ['Material', `<span class="num">${rupiah(e.material_cost)}</span>`],
        ['Upah', `<span class="num">${rupiah(e.labor_cost)}</span>`],
        ['Consumable', `<span class="num">${rupiah(e.consumable_cost)}</span>`],
        ['Overhead', `${formatPercent(e.overhead_percent, 1)} → <span class="num">${rupiah(e.overhead_cost)}</span>`],
        ['HPP total', `<strong>${rupiah(e.hpp)}</strong>`],
        ['Margin target', `${formatPercent(e.margin_percent, 1)} → harga jual ${rupiah(e.price)}`],
        ['Diskon', e.discount_percent > 0 ? `${formatPercent(e.discount_percent)} (${rupiah(e.price - dpp)})` : '—'],
        ['DPP', `<strong>${rupiah(dpp)}</strong>`],
        ['PPN', `${formatPercent(e.ppn_rate)} → ${rupiah(e.ppn)}`],
        ['PPh 23 dipotong', `${formatPercent(e.pph_rate)} → ${rupiah(e.pph)}`],
        ['Total penawaran', `<strong>${rupiah(e.total)}</strong>`],
        ['Berlaku', `${e.validity_days} hari`],
        ['Pengecualian', esc(e.exclusions ?? '—')],
        ['Catatan', esc(e.notes ?? '—')],
      ])}`,
      { actions: actions.join('') }
    )}
    ${card('Rincian Biaya (Cost Build-Up)', table(['Jenis', 'Uraian', '#Qty', '#Harga Satuan', '#Total'], lineRows), { flush: true })}
    <p class="small muted">Semua angka dihitung engine deterministik (estimate@v1.0, pricing@v1.0). Harga jual total dialokasikan proporsional ke baris RAB saat draft penawaran dibuat.</p>`;
  return page(c, { active: 'projects', title: `Estimasi ${e.estimate_number}`, body });
}
