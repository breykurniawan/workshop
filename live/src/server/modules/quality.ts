/** Modul QC, NCR, laporan lapangan, punch list, BAST, biaya langsung & pemakaian material proyek. */
import type { Route, Ctx } from '../ctx';
import { inputInt, inputMoney, inputNum, inputTrim } from '../ctx';
import { query, withTx } from '../../lib/db';
import { nextDoc } from '../../lib/docnum';
import { humanAudit, recordAudit } from '../../lib/audit';
import { getSettings } from '../../lib/config';
import { postJournal } from '../../lib/ledger';
import { directCostJournal } from '../../engine/journal';
import { insertStockMove } from '../../services/stock';
import { badge, card, field, infoList, page, postButton, table } from '../ui';
import { esc, flashRedirect, formatDate, formatDateTime, formatQty, isoDate, rupiah, sendHtml, todayIso } from '../http';
import { renderBastPrint } from '../print';

const STAGE_LABEL: Record<string, string> = {
  in_process: 'Dalam proses (workshop)',
  final: 'Final sebelum kirim',
  site: 'Pemasangan di lokasi',
};

const CHECK_LABELS: Array<[string, string]> = [
  ['check_dimensions', 'Dimensi, kelurusan & level'],
  ['check_welding', 'Mutu las (visual) & sambungan'],
  ['check_finishing', 'Finishing / pengecatan anti karat'],
  ['check_installation', 'Pemasangan angkur, pelat tapak & kekencangan baut'],
];

interface ChecklistItem {
  key: string;
  label: string;
  ok: boolean;
}

function parseChecklist(raw: unknown): ChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x: any) => ({ key: String(x.key ?? ''), label: String(x.label ?? ''), ok: Boolean(x.ok) }));
}

/* ============================== QC ============================== */

async function qcListPage(c: Ctx): Promise<void> {
  const status = c.query.get('status') ?? '';
  const params: unknown[] = [];
  let where = '';
  if (status) {
    params.push(status);
    where = `WHERE i.status = $1`;
  }
  const list = await query(
    `SELECT i.*, p.project_code, p.name AS project_name FROM inspections i JOIN projects p ON p.id = i.project_id
     ${where} ORDER BY i.created_at DESC LIMIT 200`,
    params
  );
  const rows = list.rows.map((r: any) => {
    const cl = parseChecklist(r.checklist);
    return [
      `<a href="/qc/${esc(r.id)}"><strong>${esc(r.inspection_number)}</strong></a>`,
      `<a href="/projects/${esc(r.project_id)}">${esc(r.project_code)}</a> — ${esc(r.project_name)}`,
      esc(STAGE_LABEL[r.stage] ?? r.stage),
      formatDate(isoDate(r.inspection_date)),
      `${cl.filter((x) => x.ok).length}/${cl.length} lulus`,
      badge(r.status),
      `<a class="btn btn-sm" href="/qc/${esc(r.id)}">Detail</a>`,
    ];
  });
  const body = `
    <div class="card-head">
      <form method="get" action="/qc" class="convert-form">
        <select name="status">${[['', 'Semua status'], ['draft', 'Draft'], ['passed', 'Lulus'], ['failed', 'Gagal']].map(([k, v]) => `<option value="${k}"${k === status ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="btn-row"><a class="btn btn-sm" href="/qc/ncr">NCR (Non-Conformance) →</a></span>
    </div>
    ${card('Inspeksi QC', table(['Nomor', 'Proyek', 'Tahap', 'Tanggal', 'Checklist', 'Hasil', ''], rows, 'Belum ada inspeksi. Buat inspeksi dari halaman proyek (bagian QC, Lapangan & Serah Terima).'), { flush: true })}
    <p class="small muted">Inspeksi dibuat sebagai draft dari halaman proyek; hasil (lulus/gagal) diisi di halaman detail inspeksi. Inspeksi gagal dapat ditindaklanjuti dengan NCR.</p>`;
  sendHtml(c.res, await page(c, { active: 'qc', title: 'Inspeksi QC', subtitle: 'Pemeriksaan mutu fabrikasi dan pemasangan sebelum serah terima.', body }));
}

async function qcDetailPage(c: Ctx, inspId: string): Promise<void> {
  const insp = (
    await query(
      `SELECT i.*, p.project_code, p.name AS project_name, p.status AS project_status FROM inspections i JOIN projects p ON p.id = i.project_id WHERE i.id = $1`,
      [inspId]
    )
  ).rows[0];
  if (!insp) throw new Error('Inspeksi tidak ditemukan.');
  const checklist = parseChecklist(insp.checklist);
  const ncrs = (await query(`SELECT * FROM ncrs WHERE inspection_id = $1 ORDER BY created_at DESC`, [inspId])).rows;

  const actions: string[] = [`<a class="btn btn-sm" href="/projects/${esc(insp.project_id)}#lapangan">Proyek ${esc(insp.project_code)} →</a>`];

  const checkRows = checklist.map((it, idx) => [
    String(idx + 1),
    esc(it.label),
    insp.status === 'draft'
      ? `<input type="checkbox" name="ok_${idx}" value="1"${it.ok ? ' checked' : ''}> lulus`
      : it.ok
        ? badge('passed')
        : badge('failed'),
  ]);

  const resultForm =
    insp.status === 'draft'
      ? `<section class="card"><h2>Isi Hasil Inspeksi</h2>
          <form method="post" action="/qc/${esc(inspId)}/result" class="stack">
            <div class="callout callout-info">Centang item yang <strong>lulus</strong>. Bila ada item tidak lulus, hasil inspeksi menjadi <strong>gagal</strong> dan dapat dibuat NCR.</div>
            <div class="table-wrap"><table class="table"><thead><tr><th>#</th><th>Item Pemeriksaan</th><th>Hasil</th></tr></thead><tbody>${checkRows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('') || '<tr><td colspan="3">Tidak ada checklist</td></tr>'}</tbody></table></div>
            <div class="grid-2">
              ${field('Hasil akhir *', '<select name="result"><option value="passed">Lulus — seluruh item sesuai</option><option value="failed">Gagal — ada ketidaksesuaian</option></select>')}
              ${field('Catatan hasil', '<textarea name="result_notes" rows="2" placeholder="mis. las pada sambungan B perlu dirapikan"></textarea>')}
            </div>
            <div class="form-actions"><button class="btn btn-primary" type="submit" data-confirm="Simpan hasil inspeksi?">Simpan Hasil Inspeksi</button></div>
          </form>
        </section>`
      : '';

  const ncrForm =
    insp.status === 'failed' && ncrs.length === 0
      ? `<section class="card"><h2>Tindak Lanjuti dengan NCR</h2>
          <form method="post" action="/qc/${esc(inspId)}/ncr" class="stack">
            <div class="grid-2">
              ${field('Deskripsi ketidaksesuaian *', `<textarea name="description" rows="2" required placeholder="mis. ukuran bentang tidak sesuai toleransi 5 mm">${esc(insp.result_notes ?? '')}</textarea>`)}
              ${field('Tingkat keparahan *', '<select name="severity"><option value="medium">Sedang</option><option value="low">Rendah</option><option value="high">Berat</option></select>')}
            </div>
            <div class="form-actions"><button class="btn btn-primary" type="submit">Buat NCR</button></div>
          </form>
        </section>`
      : '';

  const ncrRows = ncrs.map((n: any) => [
    `<a href="/qc/ncr?highlight=${esc(n.id)}"><strong>${esc(n.ncr_number)}</strong></a>`,
    esc(n.description),
    badge(n.severity),
    badge(n.status),
    `<span class="num">${rupiah(n.cost)}</span>`,
  ]);

  const body = `
    <p class="crumbs"><a href="/qc">← Semua Inspeksi QC</a></p>
    ${card(
      `Inspeksi ${insp.inspection_number}`,
      infoList([
        ['Status', badge(insp.status)],
        ['Proyek', `<a href="/projects/${esc(insp.project_id)}">${esc(insp.project_code)} — ${esc(insp.project_name)}</a>`],
        ['Tahap', esc(STAGE_LABEL[insp.stage] ?? insp.stage)],
        ['Tanggal inspeksi', formatDate(isoDate(insp.inspection_date))],
        ['Diperiksa', insp.inspected_by ? formatDateTime(insp.created_at) : 'Belum'],
        ['Catatan hasil', esc(insp.result_notes ?? '—')],
      ]),
      { actions: actions.join('') }
    )}
    ${insp.status !== 'draft' ? card('Checklist Pemeriksaan', table(['#', 'Item Pemeriksaan', 'Hasil'], checkRows), { flush: true }) : ''}
    ${resultForm}
    ${ncrForm}
    ${ncrs.length ? card('NCR Terkait', table(['Nomor', 'Deskripsi', 'Tingkat', 'Status', '#Biaya'], ncrRows), { flush: true }) : ''}`;
  sendHtml(c.res, await page(c, { active: 'qc', title: `Inspeksi ${insp.inspection_number}`, subtitle: `${insp.project_code} — ${insp.project_name}`, body }));
}

async function ncrListPage(c: Ctx): Promise<void> {
  const status = c.query.get('status') ?? '';
  const params: unknown[] = [];
  let where = '';
  if (status) {
    params.push(status);
    where = `WHERE n.status = $1`;
  }
  const list = await query(
    `SELECT n.*, p.project_code, p.name AS project_name, i.inspection_number FROM ncrs n JOIN projects p ON p.id = n.project_id
     LEFT JOIN inspections i ON i.id = n.inspection_id ${where} ORDER BY n.created_at DESC LIMIT 200`,
    params
  );
  const rows = list.rows.map((n: any) => [
    `<strong>${esc(n.ncr_number)}</strong>`,
    `<a href="/projects/${esc(n.project_id)}">${esc(n.project_code)}</a> — ${esc(n.project_name)}`,
    n.inspection_number ? `<a href="/qc/${esc(n.inspection_id)}">${esc(n.inspection_number)}</a>` : '—',
    `<span class="small">${esc(String(n.description).slice(0, 90))}</span>`,
    badge(n.severity),
    badge(n.status),
    `<span class="num">${rupiah(n.cost)}</span>`,
    `<a class="btn btn-sm" href="/qc/ncr/${esc(n.id)}">Detail</a>`,
  ]);
  const body = `
    <div class="card-head">
      <form method="get" action="/qc/ncr" class="convert-form">
        <select name="status">${[['', 'Semua status'], ['open', 'Terbuka'], ['in_progress', 'Ditangani'], ['closed', 'Selesai']].map(([k, v]) => `<option value="${k}"${k === status ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="btn-row"><a class="btn btn-sm" href="/qc">← Inspeksi QC</a></span>
    </div>
    ${card('Non-Conformance Report (NCR)', table(['Nomor', 'Proyek', 'Inspeksi', 'Masalah', 'Tingkat', 'Status', '#Biaya', ''], rows, 'Belum ada NCR. NCR dibuat dari inspeksi QC yang gagal.'), { flush: true })}
    <p class="small muted">Biaya rework NCR yang ditutup dengan biaya &gt; 0 otomatis dijurnal: Dr Beban Rework / Cr Bank.</p>`;
  sendHtml(c.res, await page(c, { active: 'ncr', title: 'NCR', subtitle: 'Catatan ketidaksesuaian mutu, tindakan perbaikan, dan biaya rework.', body }));
}

async function ncrDetailPage(c: Ctx, ncrId: string): Promise<void> {
  const ncr = (
    await query(
      `SELECT n.*, p.project_code, p.name AS project_name, i.inspection_number FROM ncrs n JOIN projects p ON p.id = n.project_id
       LEFT JOIN inspections i ON i.id = n.inspection_id WHERE n.id = $1`,
      [ncrId]
    )
  ).rows[0];
  if (!ncr) throw new Error('NCR tidak ditemukan.');
  const actions: string[] = [];
  if (ncr.status === 'open' && c.user) {
    actions.push(postButton(c, `/qc/ncr/${ncrId}/start`, 'Mulai Tindak Lanjut', { cls: 'btn-primary' }));
  }

  const closeForm =
    ncr.status !== 'closed'
      ? `<section class="card"><h2>Tutup NCR</h2>
          <form method="post" action="/qc/ncr/${esc(ncrId)}/close" class="stack">
            <div class="grid-2">
              ${field('Disposisi *', '<select name="disposition"><option value="rework">Rework (perbaikan ulang)</option><option value="repair">Repair</option><option value="use_as_is">Dipakai apa adanya (disetujui)</option><option value="reject">Reject / bongkar</option><option value="return">Return ke supplier</option></select>')}
              ${field('Biaya rework (Rp)', '<input type="number" name="cost" min="0" step="1" value="0">', 'Bila > 0 dijurnal Dr Beban Rework / Cr Bank.')}
            </div>
            ${field('Tindakan korektif *', '<textarea name="corrective_action" rows="2" required placeholder="mis. las ulang & pengecatan, diverifikasi QC"></textarea>')}
            <div class="form-actions"><button class="btn btn-primary" type="submit" data-confirm="Tutup NCR ini?">Tutup NCR</button></div>
          </form>
        </section>`
      : '';

  const body = `
    <p class="crumbs"><a href="/qc/ncr">← Semua NCR</a></p>
    ${card(
      `NCR ${ncr.ncr_number}`,
      infoList([
        ['Status', badge(ncr.status)],
        ['Proyek', `<a href="/projects/${esc(ncr.project_id)}">${esc(ncr.project_code)} — ${esc(ncr.project_name)}</a>`],
        ['Inspeksi asal', ncr.inspection_number ? `<a href="/qc/${esc(ncr.inspection_id)}">${esc(ncr.inspection_number)}</a>` : '—'],
        ['Tingkat', badge(ncr.severity)],
        ['Deskripsi', esc(ncr.description)],
        ['Disposisi', esc(ncr.disposition ?? '—')],
        ['Tindakan korektif', esc(ncr.corrective_action ?? '—')],
        ['Biaya rework', rupiah(ncr.cost)],
        ['Ditutup', ncr.closed_at ? formatDateTime(ncr.closed_at) : 'Belum'],
      ]),
      { actions: actions.join('') }
    )}
    ${closeForm}`;
  sendHtml(c.res, await page(c, { active: 'ncr', title: `NCR ${ncr.ncr_number}`, subtitle: ncr.project_code, body }));
}

/* ============================== LAPANGAN & BAST ============================== */

async function siteReportsPage(c: Ctx): Promise<void> {
  const list = await query(
    `SELECT sr.*, p.project_code, p.name AS project_name FROM site_reports sr JOIN projects p ON p.id = sr.project_id ORDER BY sr.report_date DESC, sr.created_at DESC LIMIT 200`
  );
  const rows = list.rows.map((r: any) => [
    `<code>${esc(r.report_number)}</code>`,
    `<a href="/projects/${esc(r.project_id)}">${esc(r.project_code)}</a> — ${esc(r.project_name)}`,
    formatDate(isoDate(r.report_date)),
    esc(r.weather ?? '—'),
    String(r.workers_count ?? 0),
    `<span class="small">${esc(r.work_done)}</span>`,
    r.issues ? `<span class="small muted">${esc(r.issues)}</span>` : '—',
    `${Number(r.progress_percent)}%`,
  ]);
  const body = `${card('Laporan Harian Lapangan', table(['Nomor', 'Proyek', 'Tanggal', 'Cuaca', '#Pekerja', 'Pekerjaan', 'Kendala', 'Progres'], rows, 'Belum ada laporan harian. Buat dari halaman proyek.'), { flush: true })}
    <p class="small muted">Progres kumulatif dari laporan lapangan akan memperbarui progres proyek (tidak menurunkan progres yang sudah tercatat).</p>`;
  sendHtml(c.res, await page(c, { active: 'site-reports', title: 'Laporan Lapangan', subtitle: 'Laporan harian pekerjaan di lokasi proyek.', body }));
}

async function bastListPage(c: Ctx): Promise<void> {
  const list = await query(
    `SELECT b.*, p.project_code, p.name AS project_name FROM basts b JOIN projects p ON p.id = b.project_id ORDER BY b.created_at DESC LIMIT 200`
  );
  const rows = list.rows.map((b: any) => [
    `<a href="/bast/${esc(b.id)}"><strong>${esc(b.bast_number)}</strong></a>`,
    `<a href="/projects/${esc(b.project_id)}">${esc(b.project_code)}</a> — ${esc(b.project_name)}`,
    formatDate(isoDate(b.bast_date)),
    b.handover_type === 'final' ? 'Akhir' : 'Sebagian',
    `${Number(b.progress_percent)}%`,
    badge(b.status),
    `<span class="btn-row"><a class="btn btn-sm" href="/bast/${esc(b.id)}">Detail</a><a class="btn btn-sm" target="_blank" href="/bast/${esc(b.id)}/print">Cetak</a></span>`,
  ]);
  const body = `${card('Berita Acara Serah Terima (BAST)', table(['Nomor', 'Proyek', 'Tanggal', 'Jenis', 'Progres', 'Status', 'Aksi'], rows, 'Belum ada BAST. Buat dari halaman proyek setelah pekerjaan selesai.'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'bast', title: 'BAST', subtitle: 'Dokumen serah terima pekerjaan kepada pelanggan.', body }));
}

async function bastDetailPage(c: Ctx, bastId: string): Promise<void> {
  const b = (
    await query(
      `SELECT b.*, p.project_code, p.name AS project_name, p.location, p.contract_number, p.status AS project_status
       FROM basts b JOIN projects p ON p.id = b.project_id WHERE b.id = $1`,
      [bastId]
    )
  ).rows[0];
  if (!b) throw new Error('BAST tidak ditemukan.');
  const punch = (await query(`SELECT * FROM punch_items WHERE project_id = $1 ORDER BY status, created_at`, [b.project_id])).rows;
  const openPunch = punch.filter((x: any) => x.status !== 'closed').length;
  const actions = [`<a class="btn btn-sm" target="_blank" href="/bast/${esc(bastId)}/print">Cetak BAST</a>`];

  const signForm =
    b.status === 'draft' && c.user
      ? `<section class="card"><h2>Tanda Tangani BAST</h2>
          ${openPunch ? `<div class="callout callout-warn">Masih ada ${openPunch} item punch list terbuka. Pastikan hal ini dicatat pada berita acara sebelum ditandatangani.</div>` : ''}
          <form method="post" action="/bast/${esc(bastId)}/sign" class="stack">
            <div class="grid-3">
              ${field('Nama penanda tangan pelanggan *', '<input type="text" name="client_signer_name" required placeholder="mis. Bpk. Budi">')}
              ${field('Jabatan pelanggan', '<input type="text" name="client_signer_title" placeholder="mis. Direktur / PIC">')}
              ${field('Nama penanda tangan perusahaan *', `<input type="text" name="company_signer_name" required value="${esc((await getSettings()).signerName)}">`)}
            </div>
            <p class="small muted" style="margin:0">Menandatangani BAST akan mengubah status menjadi <strong>ditandatangani</strong>${b.handover_type === 'final' ? ' dan menetapkan progres proyek 100%' : ''}.</p>
            <div class="form-actions"><button class="btn btn-primary" type="submit" data-confirm="Tandai BAST telah ditandatangani kedua pihak?">Tandai Ditandatangani</button></div>
          </form>
        </section>`
      : '';

  const punchRows = punch.map((x: any) => [
    esc(x.description),
    badge(x.priority),
    x.due_date ? formatDate(x.due_date) : '—',
    badge(x.status),
    x.status === 'open' ? postButton(c, `/punch/${x.id}/close`, 'Tutup') : '',
  ]);

  const body = `
    <p class="crumbs"><a href="/bast">← Semua BAST</a></p>
    ${card(
      `BAST ${b.bast_number}`,
      infoList([
        ['Status', badge(b.status)],
        ['Proyek', `<a href="/projects/${esc(b.project_id)}">${esc(b.project_code)} — ${esc(b.project_name)}</a> ${badge(b.project_status)}`],
        ['Tanggal BAST', formatDate(isoDate(b.bast_date))],
        ['Jenis', b.handover_type === 'final' ? 'Serah terima akhir' : 'Serah terima sebagian'],
        ['Progres', `${Number(b.progress_percent)}%`],
        ['Uraian', esc(b.work_description ?? '—')],
        ['Catatan', esc(b.notes ?? '—')],
        ['Penanda tangan pelanggan', b.client_signer_name ? `${esc(b.client_signer_name)}${b.client_signer_title ? ` (${esc(b.client_signer_title)})` : ''}` : '—'],
        ['Penanda tangan perusahaan', esc(b.company_signer_name ?? '—')],
        ['Ditandatangani', b.signed_at ? formatDateTime(b.signed_at) : 'Belum'],
      ]),
      { actions: actions.join('') }
    )}
    ${signForm}
    ${card('Punch List Proyek', table(['Uraian', 'Prioritas', 'Tenggat', 'Status', ''], punchRows, 'Tidak ada item punch list'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'bast', title: `BAST ${b.bast_number}`, subtitle: `${b.project_code} — ${b.project_name}`, body }));
}

async function bastPrintRoute(c: Ctx): Promise<void> {
  const b = (
    await query(
      `SELECT b.*, p.project_code, p.name AS project_name, p.location, p.contract_number, p.warranty_months,
              COALESCE(cu.company_name, l.contact_person, 'Pelanggan') AS customer_company,
              cu.contact_person AS cu_contact, cu.address AS cu_address,
              l.contact_person AS lead_contact, l.customer_id
       FROM basts b JOIN projects p ON p.id = b.project_id
       LEFT JOIN leads l ON l.id = p.lead_id LEFT JOIN customers cu ON cu.id = COALESCE(p.customer_id, l.customer_id)
       WHERE b.id = $1`,
      [c.params.id]
    )
  ).rows[0];
  if (!b) throw new Error('BAST tidak ditemukan.');
  const punch = (await query(`SELECT description, status, priority FROM punch_items WHERE project_id = $1 ORDER BY created_at`, [b.project_id])).rows;
  const settings = await getSettings();
  const html = renderBastPrint({
    settings,
    bast: {
      bast_number: b.bast_number,
      bast_date: b.bast_date,
      handover_type: b.handover_type,
      work_description: b.work_description,
      progress_percent: Number(b.progress_percent),
      notes: b.notes,
      status: b.status,
      client_signer_name: b.client_signer_name,
      client_signer_title: b.client_signer_title,
      company_signer_name: b.company_signer_name,
    },
    project: {
      project_code: b.project_code,
      name: b.project_name,
      location: b.location,
      contract_number: b.contract_number,
      warranty_months: b.warranty_months != null ? Number(b.warranty_months) : null,
    },
    customer: {
      company_name: b.customer_company,
      contact_person: b.cu_contact ?? b.lead_contact ?? null,
      address: b.cu_address ?? null,
    },
    punchItems: punch.map((x: any) => ({ description: x.description, status: x.status, priority: x.priority })),
  });
  sendHtml(c.res, html);
}

/* ============================== ROUTES ============================== */

export const qualityRoutes: Route[] = [
  // --- QC ---
  { method: 'GET', path: '/qc', handler: (c) => qcListPage(c) },
  { method: 'GET', path: '/qc/ncr', handler: (c) => ncrListPage(c) },
  { method: 'POST', path: '/qc/ncr/:id/start', perm: 'qc:manage', handler: async (c) => {
      const ncr = (await query(`SELECT id, status, ncr_number FROM ncrs WHERE id = $1`, [c.params.id])).rows[0];
      if (!ncr) throw new Error('NCR tidak ditemukan.');
      if (ncr.status !== 'open') throw new Error('NCR tidak dalam status terbuka.');
      await query(`UPDATE ncrs SET status = 'in_progress' WHERE id = $1`, [ncr.id]);
      await recordAudit(humanAudit(c.user, 'start_ncr', 'ncr', ncr.id, { newValues: { status: 'in_progress' }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/qc/ncr/${ncr.id}`, `NCR ${ncr.ncr_number} mulai ditindaklanjuti.`, 'ok');
    } },
  { method: 'POST', path: '/qc/ncr/:id/close', perm: 'qc:manage', handler: async (c) => {
      const disposition = inputTrim(c, 'disposition', 'rework');
      const corrective = inputTrim(c, 'corrective_action');
      if (!corrective) throw new Error('Tindakan korektif wajib diisi.');
      const cost = Math.max(0, inputMoney(c, 'cost', 0));
      const out = await withTx(async (client) => {
        const ncr = (await client.query(`SELECT * FROM ncrs WHERE id = $1 FOR UPDATE`, [c.params.id])).rows[0];
        if (!ncr) throw new Error('NCR tidak ditemukan.');
        if (ncr.status === 'closed') throw new Error('NCR ini sudah ditutup.');
        if (cost > 0) {
          await postJournal(client, {
            entryDate: todayIso(),
            description: `Biaya rework NCR ${ncr.ncr_number}`,
            lines: directCostJournal({ amount: cost, category: 'rework', description: `Biaya rework NCR ${ncr.ncr_number}`, paid_from: 'bank' }),
            referenceType: 'ncr',
            referenceId: ncr.id,
            projectId: ncr.project_id,
            userId: c.user.id,
          });
        }
        if (ncr.inspection_id) {
          await client.query(`UPDATE inspections SET status = 'failed' WHERE id = $1 AND status = 'passed'`, [ncr.inspection_id]);
        }
        await client.query(
          `UPDATE ncrs SET status = 'closed', disposition = $2, corrective_action = $3, cost = $4, closed_by = $5, closed_at = now() WHERE id = $1`,
          [ncr.id, disposition, corrective, cost, c.user.id]
        );
        return { ncr_number: ncr.ncr_number, project_id: ncr.project_id };
      });
      await recordAudit(humanAudit(c.user, 'close_ncr', 'ncr', c.params.id, { newValues: { status: 'closed', disposition, cost, corrective_action: corrective }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/qc/ncr/${c.params.id}`, `NCR ${out.ncr_number} ditutup.${cost > 0 ? ` Biaya rework ${rupiah(cost)} dijurnal (Dr Beban Rework / Cr Bank).` : ''}`, 'ok');
    } },
  { method: 'GET', path: '/qc/ncr/:id', handler: (c) => ncrDetailPage(c, c.params.id) },
  { method: 'GET', path: '/qc/:id', handler: (c) => qcDetailPage(c, c.params.id) },
  { method: 'POST', path: '/projects/:id/inspections', perm: 'qc:manage', handler: async (c) => {
      const p = (await query(`SELECT id, project_code, status FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      const stage = ['in_process', 'final', 'site'].includes(inputTrim(c, 'stage')) ? inputTrim(c, 'stage') : 'in_process';
      const inspectionDate = /^\d{4}-\d{2}-\d{2}$/.test(inputTrim(c, 'inspection_date')) ? inputTrim(c, 'inspection_date') : todayIso();
      const checklist: ChecklistItem[] = CHECK_LABELS.filter(([key]) => c.body.get(key) === '1').map(([key, label]) => ({ key, label, ok: true }));
      if (!checklist.length) throw new Error('Pilih minimal satu item checklist pemeriksaan.');
      const woId = inputTrim(c, 'wo_id') || null;
      const num = await nextDoc('INS');
      const ins = await query<{ id: string }>(
        `INSERT INTO inspections (inspection_number, project_id, wo_id, inspection_date, stage, status, checklist, inspected_by) VALUES ($1,$2,$3,$4,$5,'draft',$6,$7) RETURNING id`,
        [num, p.id, woId, inspectionDate, stage, JSON.stringify(checklist), c.user.id]
      );
      await recordAudit(humanAudit(c.user, 'create_inspection', 'inspection', ins.rows[0].id, { newValues: { inspection_number: num, stage, items: checklist.length }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/qc/${ins.rows[0].id}`, `Inspeksi ${num} dibuat (${checklist.length} item checklist). Isi hasil pemeriksaan.`, 'ok');
    } },
  { method: 'POST', path: '/qc/:id/result', perm: 'qc:manage', handler: async (c) => {
      const insp = (await query(`SELECT * FROM inspections WHERE id = $1`, [c.params.id])).rows[0];
      if (!insp) throw new Error('Inspeksi tidak ditemukan.');
      if (insp.status !== 'draft') throw new Error('Hasil inspeksi ini sudah diisi.');
      const checklist = parseChecklist(insp.checklist).map((it, idx) => ({ ...it, ok: c.body.get(`ok_${idx}`) === '1' }));
      const result = inputTrim(c, 'result') === 'passed' ? 'passed' : 'failed';
      const notes = inputTrim(c, 'result_notes') || null;
      if (result === 'passed' && checklist.some((x) => !x.ok)) throw new Error('Hasil "lulus" tidak konsisten: masih ada item yang tidak dicentang lulus. Pilih "gagal" atau centang semua item.');
      if (result === 'failed' && checklist.every((x) => x.ok)) throw new Error('Hasil "gagal" harus memiliki minimal satu item tidak lulus. Hilangkan centang pada item yang tidak sesuai.');
      await query(`UPDATE inspections SET status = $2, checklist = $3, result_notes = $4, inspected_by = COALESCE(inspected_by, $5) WHERE id = $1`, [insp.id, result, JSON.stringify(checklist), notes, c.user.id]);
      await recordAudit(humanAudit(c.user, 'record_inspection_result', 'inspection', insp.id, { oldValues: { status: 'draft' }, newValues: { status: result, notes }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/qc/${insp.id}`, result === 'passed' ? 'Inspeksi LULUS.' : 'Inspeksi GAGAL. Buat NCR untuk menindaklanjuti ketidaksesuaian.', result === 'passed' ? 'ok' : 'warn');
    } },
  { method: 'POST', path: '/qc/:id/ncr', perm: 'qc:manage', handler: async (c) => {
      const insp = (await query(`SELECT * FROM inspections WHERE id = $1`, [c.params.id])).rows[0];
      if (!insp) throw new Error('Inspeksi tidak ditemukan.');
      if (insp.status !== 'failed') throw new Error('NCR hanya dapat dibuat dari inspeksi yang gagal.');
      const existing = (await query(`SELECT ncr_number FROM ncrs WHERE inspection_id = $1 LIMIT 1`, [insp.id])).rows[0];
      if (existing) throw new Error(`Inspeksi ini sudah memiliki NCR ${existing.ncr_number}.`);
      const description = inputTrim(c, 'description');
      if (!description) throw new Error('Deskripsi ketidaksesuaian wajib diisi.');
      const severity = ['low', 'medium', 'high'].includes(inputTrim(c, 'severity')) ? inputTrim(c, 'severity') : 'medium';
      const num = await nextDoc('NCR');
      const ins = await query<{ id: string }>(
        `INSERT INTO ncrs (ncr_number, project_id, inspection_id, description, severity, status, created_by) VALUES ($1,$2,$3,$4,$5,'open',$6) RETURNING id`,
        [num, insp.project_id, insp.id, description, severity, c.user.id]
      );
      await recordAudit(humanAudit(c.user, 'create_ncr', 'ncr', ins.rows[0].id, { newValues: { ncr_number: num, inspection_id: insp.id, severity, description }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/qc/ncr/${ins.rows[0].id}`, `NCR ${num} dibuat dari inspeksi ${insp.inspection_number}.`, 'ok');
    } },

  // --- Laporan lapangan ---
  { method: 'GET', path: '/site-reports', handler: (c) => siteReportsPage(c) },
  { method: 'POST', path: '/projects/:id/site-reports', perm: 'site:manage', handler: async (c) => {
      const p = (await query(`SELECT id, project_code, status FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      const workDone = inputTrim(c, 'work_done');
      if (!workDone) throw new Error('Uraian pekerjaan wajib diisi.');
      const reportDate = /^\d{4}-\d{2}-\d{2}$/.test(inputTrim(c, 'report_date')) ? inputTrim(c, 'report_date') : todayIso();
      const progress = Math.min(100, Math.max(0, Math.round(inputNum(c, 'progress_percent', 0))));
      const workers = Math.max(0, inputInt(c, 'workers_count', 0));
      const num = await nextDoc('SR');
      const ins = await query<{ id: string }>(
        `INSERT INTO site_reports (report_number, project_id, report_date, weather, workers_count, work_done, issues, progress_percent, reported_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [num, p.id, reportDate, inputTrim(c, 'weather') || null, workers, workDone, inputTrim(c, 'issues') || null, progress, c.user.id]
      );
      await query(`UPDATE projects SET progress_percent = GREATEST(progress_percent, $2) WHERE id = $1`, [p.id, progress]);
      await recordAudit(humanAudit(c.user, 'create_site_report', 'project', p.id, { newValues: { report_number: num, report_id: ins.rows[0].id, progress_percent: progress }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/projects/${p.id}#lapangan`, `Laporan lapangan ${num} disimpan (progres ${progress}%).`, 'ok');
    } },

  // --- Punch list ---
  { method: 'POST', path: '/projects/:id/punch', perm: 'bast:manage', handler: async (c) => {
      const p = (await query(`SELECT id, project_code FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      const description = inputTrim(c, 'description');
      if (!description) throw new Error('Deskripsi item punch wajib diisi.');
      const priority = ['low', 'medium', 'high'].includes(inputTrim(c, 'priority')) ? inputTrim(c, 'priority') : 'medium';
      const due = /^\d{4}-\d{2}-\d{2}$/.test(inputTrim(c, 'due_date')) ? inputTrim(c, 'due_date') : null;
      const ins = await query<{ id: string }>(`INSERT INTO punch_items (project_id, description, priority, due_date, status, created_by) VALUES ($1,$2,$3,$4,'open',$5) RETURNING id`, [p.id, description, priority, due, c.user.id]);
      await recordAudit(humanAudit(c.user, 'add_punch_item', 'project', p.id, { newValues: { punch_id: ins.rows[0].id, description, priority }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/projects/${p.id}#lapangan`, 'Item punch list ditambahkan.', 'ok');
    } },
  { method: 'POST', path: '/punch/:id/close', perm: 'bast:manage', handler: async (c) => {
      const x = (await query(`SELECT * FROM punch_items WHERE id = $1`, [c.params.id])).rows[0];
      if (!x) throw new Error('Item punch list tidak ditemukan.');
      if (x.status === 'closed') throw new Error('Item punch list ini sudah ditutup.');
      await query(`UPDATE punch_items SET status = 'closed', closed_at = now() WHERE id = $1`, [x.id]);
      await recordAudit(humanAudit(c.user, 'close_punch_item', 'project', x.project_id, { newValues: { punch_id: x.id, status: 'closed' }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, c.back(`/projects/${x.project_id}#lapangan`), 'Item punch list ditutup.', 'ok');
    } },

  // --- BAST ---
  { method: 'GET', path: '/bast', handler: (c) => bastListPage(c) },
  { method: 'POST', path: '/projects/:id/bast', perm: 'bast:manage', handler: async (c) => {
      const p = (await query(`SELECT id, project_code, name, progress_percent FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      const bastDate = /^\d{4}-\d{2}-\d{2}$/.test(inputTrim(c, 'bast_date')) ? inputTrim(c, 'bast_date') : todayIso();
      const handoverType = inputTrim(c, 'handover_type') === 'partial' ? 'partial' : 'final';
      const progress = handoverType === 'final' ? 100 : Math.min(100, Math.max(0, Math.round(inputNum(c, 'progress_percent', Number(p.progress_percent ?? 0)))));
      const num = await nextDoc('BAST');
      const ins = await query<{ id: string }>(
        `INSERT INTO basts (bast_number, project_id, bast_date, handover_type, work_description, progress_percent, notes, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'draft',$8) RETURNING id`,
        [num, p.id, bastDate, handoverType, inputTrim(c, 'work_description') || p.name, progress, inputTrim(c, 'notes') || null, c.user.id]
      );
      await recordAudit(humanAudit(c.user, 'create_bast', 'bast', ins.rows[0].id, { newValues: { bast_number: num, project_id: p.id, handover_type: handoverType, progress_percent: progress }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/bast/${ins.rows[0].id}`, `Draft BAST ${num} dibuat. Tinjau, tanda tangani, lalu cetak.`, 'ok');
    } },
  { method: 'GET', path: '/bast/:id', handler: (c) => bastDetailPage(c, c.params.id) },
  { method: 'GET', path: '/bast/:id/print', handler: (c) => bastPrintRoute(c) },
  { method: 'POST', path: '/bast/:id/sign', perm: 'bast:manage', handler: async (c) => {
      const clientName = inputTrim(c, 'client_signer_name');
      const companyName = inputTrim(c, 'company_signer_name');
      if (!clientName || !companyName) throw new Error('Nama penanda tangan pelanggan dan perusahaan wajib diisi.');
      const out = await withTx(async (client) => {
        const b = (await client.query(`SELECT * FROM basts WHERE id = $1 FOR UPDATE`, [c.params.id])).rows[0];
        if (!b) throw new Error('BAST tidak ditemukan.');
        if (b.status !== 'draft') throw new Error('BAST ini sudah ditandatangani.');
        await client.query(
          `UPDATE basts SET status = 'signed', client_signer_name = $2, client_signer_title = $3, company_signer_name = $4, signed_at = now() WHERE id = $1`,
          [b.id, clientName, inputTrim(c, 'client_signer_title') || null, companyName]
        );
        if (b.handover_type === 'final') {
          await client.query(`UPDATE projects SET progress_percent = 100 WHERE id = $1`, [b.project_id]);
        }
        return b;
      });
      await recordAudit(humanAudit(c.user, 'sign_bast', 'bast', c.params.id, { oldValues: { status: 'draft' }, newValues: { status: 'signed', client_signer_name: clientName, company_signer_name: companyName }, policyCheck: 'RED_LINE', ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/bast/${c.params.id}`, `BAST ditandatangani. Cetak dokumen untuk arsip pelanggan.${out.handover_type === 'final' ? ' Progres proyek ditetapkan 100%.' : ''}`, 'ok');
    } },

  // --- Biaya langsung & material proyek ---
  { method: 'POST', path: '/projects/:id/material-issue', perm: ['stock:manage', 'production:report'], handler: async (c) => {
      const itemId = inputTrim(c, 'item_id');
      if (!itemId) throw new Error('Material wajib dipilih.');
      const warehouseId = inputTrim(c, 'warehouse_id') || null;
      const qty = inputNum(c, 'quantity', 0);
      if (qty <= 0) throw new Error('Kuantitas harus lebih dari 0.');
      const moveDate = /^\d{4}-\d{2}-\d{2}$/.test(inputTrim(c, 'move_date')) ? inputTrim(c, 'move_date') : todayIso();
      const out = await withTx(async (client) => {
        const p = (await client.query(`SELECT id, project_code, name FROM projects WHERE id = $1`, [c.params.id])).rows[0];
        if (!p) throw new Error('Proyek tidak ditemukan.');
        const item = (await client.query(`SELECT id, code, name, unit FROM items WHERE id = $1`, [itemId])).rows[0];
        if (!item) throw new Error('Item tidak ditemukan.');
        const mv = await insertStockMove(client, {
          itemId,
          warehouseId,
          projectId: p.id,
          moveType: 'out',
          quantity: -qty,
          referenceType: 'material_issue',
          referenceId: p.id,
          moveDate,
          notes: inputTrim(c, 'notes') || `Material proyek ${p.project_code}`,
          userId: c.user.id,
        });
        return { p, item, mv };
      });
      await recordAudit(humanAudit(c.user, 'issue_project_material', 'project', out.p.id, { newValues: { move_number: out.mv.moveNumber, item: out.item.code, quantity: qty, total_cost: out.mv.totalCost }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/projects/${out.p.id}#biaya`, `Material ${out.item.code} keluar ${formatQty(qty)} ${out.item.unit} (${out.mv.moveNumber}), dibebankan ke proyek ${rupiah(out.mv.totalCost)}.`, 'ok');
    } },
  { method: 'POST', path: '/projects/:id/costs', perm: 'cost:create', handler: async (c) => {
      const category = inputTrim(c, 'category', 'lainnya');
      const validCats = ['subkon', 'transport', 'sewa_alat', 'consumable', 'lainnya'];
      if (!validCats.includes(category)) throw new Error('Kategori biaya tidak valid.');
      const paidFrom = ['bank', 'cash', 'utang'].includes(inputTrim(c, 'paid_from')) ? inputTrim(c, 'paid_from') : 'bank';
      const description = inputTrim(c, 'description');
      if (!description) throw new Error('Deskripsi biaya wajib diisi.');
      const amount = inputMoney(c, 'amount', 0);
      if (amount <= 0) throw new Error('Jumlah biaya harus lebih dari 0.');
      const costDate = /^\d{4}-\d{2}-\d{2}$/.test(inputTrim(c, 'cost_date')) ? inputTrim(c, 'cost_date') : todayIso();
      const out = await withTx(async (client) => {
        const p = (await client.query(`SELECT id, project_code FROM projects WHERE id = $1`, [c.params.id])).rows[0];
        if (!p) throw new Error('Proyek tidak ditemukan.');
        const ins = await client.query<{ id: string }>(
          `INSERT INTO direct_costs (project_id, cost_date, category, description, amount, paid_from, reference, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [p.id, costDate, category, description, amount, paidFrom, inputTrim(c, 'reference') || null, c.user.id]
        );
        await postJournal(client, {
          entryDate: costDate,
          description: `Biaya langsung ${category}: ${description}`,
          lines: directCostJournal({ amount, category, description, paid_from: paidFrom }),
          referenceType: 'direct_cost',
          referenceId: ins.rows[0].id,
          projectId: p.id,
          userId: c.user.id,
        });
        return { p, costId: ins.rows[0].id };
      });
      await recordAudit(humanAudit(c.user, 'create_direct_cost', 'project', out.p.id, { newValues: { direct_cost_id: out.costId, category, amount, paid_from: paidFrom, description }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/projects/${out.p.id}#biaya`, `Biaya langsung ${rupiah(amount)} dicatat & dijurnal.`, 'ok');
    } },
];
