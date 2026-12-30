/** Modul gudang (persediaan & mutasi stok) dan produksi (Work Order, langkah, material, upah, laporan). */
import type { Route, Ctx } from '../ctx';
import { inputDate, inputMoney, inputNum, inputTrim } from '../ctx';
import { query, withTx } from '../../lib/db';
import { nextDoc } from '../../lib/docnum';
import { humanAudit, recordAudit } from '../../lib/audit';
import { postJournal } from '../../lib/ledger';
import { laborJournal } from '../../engine/journal';
import { getStockBalances, insertStockMove, defaultWarehouseId } from '../../services/stock';
import { badge, card, field, infoList, page, postButton, table } from '../ui';
import { esc, flashRedirect, formatDate, formatDateTime, formatQty, isoDate, rupiah, sendHtml, todayIso } from '../http';
import { normalizeWorkMode, woStepsFor, WORK_MODE_LABELS } from './sales';

function clampInt(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(v)));
}

/* ============================== PERSEDIAAN ============================== */

async function inventoryPage(c: Ctx): Promise<void> {
  const warehouseId = c.query.get('warehouse') ?? '';
  const lowOnly = c.query.get('low') === '1';
  const [all, warehouses, items] = await Promise.all([
    getStockBalances({ warehouseId: warehouseId || undefined }),
    query(`SELECT id, code, name FROM warehouses WHERE is_active = true ORDER BY code`),
    query(`SELECT id, code, name, unit, category FROM items WHERE is_active = true AND category IN ('material','consumable') ORDER BY category, code`),
  ]);
  const rowsData = lowOnly ? all.filter((b) => b.low) : all;
  const rows = rowsData.map((b) => [
    `<code>${esc(b.itemCode)}</code>`,
    esc(b.itemName),
    `<span class="small">${esc(b.warehouseName)}</span>`,
    `<span class="small muted">${esc(b.category)}</span>`,
    `<span class="num">${formatQty(b.quantity)}</span> ${esc(b.unit)}`,
    `<span class="num">${rupiah(b.avgCost)}</span>`,
    `<span class="num">${rupiah(b.value)}</span>`,
    `<span class="num">${formatQty(b.minStock)}</span>`,
    b.low ? badge('low') : badge('active'),
  ]);
  const totalValue = rowsData.reduce((s, b) => s + b.value, 0);

  const adjustForm = `<details><summary><strong>+ Penyesuaian Stok (opname / koreksi)</strong></summary>
    <form method="post" action="/inventory/adjust" class="stack" style="margin-top:12px">
      <div class="grid-3">
        ${field('Item *', `<select name="item_id" required><option value="">— pilih item —</option>${items.rows.map((i: any) => `<option value="${esc(i.id)}">${esc(i.code)} — ${esc(i.name)} (${esc(i.unit)})</option>`).join('')}</select>`)}
        ${field('Gudang *', `<select name="warehouse_id" required>${warehouses.rows.map((w: any) => `<option value="${esc(w.id)}"${w.id === warehouseId ? ' selected' : ''}>${esc(w.name)}</option>`).join('')}</select>`)}
        ${field('Arah *', '<select name="direction"><option value="in">Tambah (+)</option><option value="out">Kurangi (−)</option></select>')}
      </div>
      <div class="grid-3">
        ${field('Kuantitas *', '<input type="number" name="quantity" min="0.001" step="0.001" required>')}
        ${field('Harga satuan (Rp)', '<input type="number" name="unit_cost" min="0" step="1" placeholder="wajib untuk tambah">', 'Untuk pengurangan dipakai harga rata-rata berjalan.')}
        ${field('Tanggal', `<input type="date" name="move_date" value="${todayIso()}">`)}
      </div>
      ${field('Catatan', '<input type="text" name="notes" placeholder="mis. hasil stock opname, barang rusak">')}
      <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Penyesuaian &amp; Jurnal</button></div>
      <p class="small muted" style="margin:0">Penambahan: Dr Persediaan / Cr Pendapatan Lain-lain. Pengurangan tanpa proyek: Dr Beban Lain-lain / Cr Persediaan.</p>
    </form></details>`;

  const body = `
    <div class="stats">
      <div class="stat"><div class="stat-label">Total Nilai Persediaan</div><div class="stat-value">${rupiah(totalValue)}</div><div class="stat-hint">${rowsData.length} baris stok ditampilkan</div></div>
      <div class="stat"><div class="stat-label">Item Stok Rendah</div><div class="stat-value">${all.filter((b) => b.low).length}</div><div class="stat-hint">pada atau di bawah stok minimum</div></div>
      <div class="stat"><div class="stat-label">Gudang Aktif</div><div class="stat-value">${warehouses.rows.length}</div><div class="stat-hint">lokasi penyimpanan</div></div>
    </div>
    <div class="card-head">
      <form method="get" action="/inventory" class="convert-form">
        <select name="warehouse"><option value="">Semua gudang</option>${warehouses.rows.map((w: any) => `<option value="${esc(w.id)}"${w.id === warehouseId ? ' selected' : ''}>${esc(w.name)}</option>`).join('')}</select>
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="low" value="1"${lowOnly ? ' checked' : ''}> Hanya stok rendah</label>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="btn-row"><a class="btn btn-sm" href="/inventory/moves">Mutasi Stok →</a></span>
    </div>
    ${card('', adjustForm)}
    ${card('Saldo Persediaan (rata-rata bergerak)', table(['Kode', 'Item', 'Gudang', 'Kategori', '#Stok', '#Harga Rata-rata', '#Nilai', '#Min', 'Status'], rows, 'Belum ada stok. Stok bertambah setelah GR diposting atau penyesuaian.'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'inventory', title: 'Persediaan', subtitle: 'Saldo stok per item & gudang dengan metode rata-rata bergerak (moving average).', body }));
}

async function movesPage(c: Ctx): Promise<void> {
  const moves = await query(
    `SELECT sm.*, i.code AS item_code, i.name AS item_name, i.unit, w.name AS warehouse_name, p.project_code
     FROM stock_moves sm JOIN items i ON i.id = sm.item_id JOIN warehouses w ON w.id = sm.warehouse_id
     LEFT JOIN projects p ON p.id = sm.project_id ORDER BY sm.created_at DESC, sm.id DESC LIMIT 300`
  );
  const rows = moves.rows.map((m: any) => [
    `<span class="nowrap small">${formatDate(isoDate(m.move_date))}</span><br><code class="small">${esc(m.move_number)}</code>`,
    `<code>${esc(m.item_code)}</code> ${esc(m.item_name)}`,
    `<span class="small">${esc(m.warehouse_name)}</span>`,
    m.project_code ? `<a href="/projects/${esc(m.project_id)}">${esc(m.project_code)}</a>` : '—',
    Number(m.quantity) < 0 ? '<span class="badge badge-warn">keluar</span>' : `<span class="badge badge-ok">${esc(m.move_type === 'adjust' ? 'penyesuaian' : 'masuk')}</span>`,
    `<span class="num">${Number(m.quantity) > 0 ? '+' : ''}${formatQty(m.quantity)}</span> ${esc(m.unit)}`,
    `<span class="num">${rupiah(m.unit_cost)}</span>`,
    `<span class="num">${rupiah(m.total_cost)}</span>`,
    `<span class="small muted">${esc(m.reference_type ?? '—')}${m.notes ? `<br>${esc(m.notes)}` : ''}</span>`,
  ]);
  const body = `${card('Mutasi Stok Terbaru (maks. 300)', table(['Tanggal / No.', 'Item', 'Gudang', 'Proyek', 'Arah', '#Qty', '#Harga', '#Nilai', 'Referensi'], rows, 'Belum ada mutasi stok'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'stock-moves', title: 'Mutasi Stok', subtitle: 'Semua barang masuk, keluar, dan penyesuaian beserta referensi dokumennya.', body }));
}

/* ============================== WORK ORDER ============================== */

async function woListPage(c: Ctx): Promise<void> {
  const status = c.query.get('status') ?? '';
  const params: unknown[] = [];
  let where = '';
  if (status) {
    params.push(status);
    where = `WHERE w.status = $1`;
  }
  const list = await query(
    `SELECT w.*, p.project_code, p.name AS project_name, COALESCE(cu.company_name, l.contact_person, '—') AS customer_name
     FROM work_orders w JOIN projects p ON p.id = w.project_id
     LEFT JOIN customers cu ON cu.id = p.customer_id LEFT JOIN leads l ON l.id = p.lead_id
     ${where} ORDER BY w.created_at DESC LIMIT 200`,
    params
  );
  const rows = list.rows.map((w: any) => [
    `<a href="/work-orders/${esc(w.id)}"><strong>${esc(w.wo_number)}</strong></a><br><span class="small muted">${formatDate(w.created_at)}</span>`,
    `<a href="/projects/${esc(w.project_id)}">${esc(w.project_code)}</a> — ${esc(w.project_name)}<br><span class="small muted">${esc(w.customer_name)}</span>`,
    esc(w.title),
    `<span class="small nowrap">${w.planned_start ? formatDate(isoDate(w.planned_start)) : '—'} – ${w.planned_end ? formatDate(isoDate(w.planned_end)) : '—'}</span>`,
    `<div class="small">${Number(w.progress_percent)}%</div>`,
    badge(w.status),
    `<a class="btn btn-sm" href="/work-orders/${esc(w.id)}">Detail</a>`,
  ]);
  const body = `
    <div class="card-head">
      <form method="get" action="/work-orders" class="convert-form">
        <select name="status">${[['', 'Semua status'], ['draft', 'Draft'], ['released', 'Dirilis'], ['in_progress', 'Berjalan'], ['completed', 'Selesai']].map(([k, v]) => `<option value="${k}"${k === status ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="small muted">Work order dibuat dari halaman proyek (menarik langkah standar & material BOM yang disetujui).</span>
    </div>
    ${card('Daftar Work Order', table(['Nomor', 'Proyek', 'Judul', 'Rencana', 'Progres', 'Status', ''], rows, 'Belum ada work order'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'work-orders', title: 'Work Order', subtitle: 'Perintah kerja produksi workshop & pemasangan lapangan.', body }));
}

async function woDetailPage(c: Ctx, woId: string): Promise<void> {
  const wo = (
    await query(
      `SELECT w.*, p.project_code, p.name AS project_name, p.status AS project_status FROM work_orders w JOIN projects p ON p.id = w.project_id WHERE w.id = $1`,
      [woId]
    )
  ).rows[0];
  if (!wo) throw new Error('Work Order tidak ditemukan.');
  const [stepsQ, matsQ, laborQ, ratesQ, reportsQ, itemsQ, whsQ] = await Promise.all([
    query(`SELECT * FROM work_order_steps WHERE wo_id = $1 ORDER BY seq, id`, [woId]),
    query(`SELECT * FROM work_order_materials WHERE wo_id = $1 ORDER BY id`, [woId]),
    query(`SELECT * FROM labor_logs WHERE wo_id = $1 ORDER BY work_date DESC, created_at DESC`, [woId]),
    query(`SELECT role_name, rate_per_day FROM labor_rates WHERE is_active = true ORDER BY role_name`),
    query(`SELECT pr.*, s.name AS step_name, s.seq AS step_seq FROM production_reports pr LEFT JOIN work_order_steps s ON s.id = pr.step_id WHERE pr.wo_id = $1 ORDER BY pr.report_date DESC, pr.created_at DESC`, [woId]),
    query(`SELECT id, code, name, unit, category FROM items WHERE is_active = true AND category IN ('material','consumable') ORDER BY category, code`),
    query(`SELECT id, name FROM warehouses WHERE is_active = true ORDER BY code`),
  ]);
  const steps = stepsQ.rows;
  const mats = matsQ.rows;
  const labor = laborQ.rows;
  const rates = ratesQ.rows;
  const reports = reportsQ.rows;
  const editable = ['released', 'in_progress'].includes(wo.status);

  const actions: string[] = [`<a class="btn btn-sm" href="/projects/${esc(wo.project_id)}#produksi">Proyek ${esc(wo.project_code)} →</a>`];
  if (wo.status === 'draft' && c.user) {
    actions.push(postButton(c, `/work-orders/${woId}/release`, 'Rilis Work Order', { cls: 'btn-primary', confirm: 'Rilis work order agar tim produksi dapat mulai bekerja & mengambil material?' }));
  }
  if (editable && c.user) {
    actions.push(postButton(c, `/work-orders/${woId}/complete`, 'Selesaikan WO', { cls: 'btn-primary', confirm: 'Tandai work order selesai? Pastikan seluruh langkah & QC telah dilakukan.' }));
  }

  const stepRows = steps.map((s: any) => [
    String(s.seq),
    `<strong>${esc(s.name)}</strong>${s.completed_at ? `<br><span class="small muted">selesai ${formatDateTime(s.completed_at)}</span>` : s.started_at ? `<br><span class="small muted">mulai ${formatDateTime(s.started_at)}</span>` : ''}`,
    editable && c.user
      ? `<form method="post" action="/work-orders/${woId}/steps/${s.id}" class="convert-form">
          <select name="status">${[['pending', 'Menunggu'], ['in_progress', 'Berjalan'], ['done', 'Selesai']].map(([k, v]) => `<option value="${k}"${s.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
          <input type="number" name="actual_hours" min="0" step="0.5" value="${esc(Number(s.actual_hours ?? 0))}" title="Jam aktual" style="width:72px"> jam
          <input type="text" name="notes" value="${esc(s.notes ?? '')}" placeholder="catatan" style="width:150px">
          <button class="btn btn-sm" type="submit">Simpan</button>
        </form>`
      : badge(s.status === 'pending' ? 'pending' : s.status === 'done' ? 'done' : 'in_progress'),
    `<span class="num">${formatQty(s.actual_hours)}${s.planned_hours ? ` / ${formatQty(s.planned_hours)}` : ''}</span>`,
  ]);

  const matRows = mats.map((m: any) => {
    const remaining = Math.max(0, Number(m.quantity_planned) - Number(m.quantity_issued));
    return [
      m.item_code ? `<code>${esc(m.item_code)}</code>` : '—',
      `<strong>${esc(m.description)}</strong>`,
      `<span class="num">${formatQty(m.quantity_planned)}</span> ${esc(m.unit)}`,
      `<span class="num">${formatQty(m.quantity_issued)}</span> ${esc(m.unit)}`,
      `<span class="num">${formatQty(remaining)}</span>`,
      `<span class="num">${rupiah(m.unit_cost)}</span>`,
    ];
  });

  const issueForm =
    editable && c.user
      ? `<section class="card"><h2>Keluarkan Material dari Gudang</h2>
          <form method="post" action="/work-orders/${woId}/materials" class="stack">
            <div class="grid-3">
              ${field('Material *', `<select name="item_id" required><option value="">— pilih material —</option>${itemsQ.rows.map((i: any) => `<option value="${esc(i.id)}">${esc(i.code)} — ${esc(i.name)} (${esc(i.unit)})</option>`).join('')}</select>`)}
              ${field('Gudang', `<select name="warehouse_id">${whsQ.rows.map((w: any) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select>`)}
              ${field('Tanggal', `<input type="date" name="move_date" value="${todayIso()}">`)}
            </div>
            <div class="grid-2">
              ${field('Kuantitas *', '<input type="number" name="quantity" min="0.001" step="0.001" required>')}
              ${field('Catatan', '<input type="text" name="notes" placeholder="mis. untuk rangka utama">')}
            </div>
            <p class="small muted" style="margin:0">Material keluar dinilai dengan harga rata-rata bergerak dan otomatis dibebankan ke proyek (Dr Beban Material Proyek / Cr Persediaan).</p>
            <div class="form-actions"><button class="btn btn-primary" type="submit">Keluarkan Material</button></div>
          </form>
        </section>`
      : '';

  const laborRows = labor.map((l: any) => [
    `<span class="nowrap small">${formatDate(isoDate(l.work_date))}</span>`,
    `<strong>${esc(l.role_name)}</strong>${l.worker_name ? `<br><span class="small muted">${esc(l.worker_name)}</span>` : ''}`,
    `<span class="num">${formatQty(l.days)}</span> OH`,
    `<span class="num">${rupiah(l.rate)}</span>`,
    `<span class="num">${rupiah(l.cost)}</span>`,
  ]);

  const laborForm =
    editable && c.user
      ? `<section class="card"><h2>Catat Upah Tenaga Kerja (OH)</h2>
          <form method="post" action="/work-orders/${woId}/labor" class="stack">
            <div class="grid-3">
              ${field('Peran *', `<select name="role_name" required>${rates.map((r: any) => `<option value="${esc(r.role_name)}">${esc(r.role_name)} — ${rupiah(r.rate_per_day)}/hari</option>`).join('')}</select>`)}
              ${field('Nama pekerja', '<input type="text" name="worker_name" placeholder="mis. Asep">')}
              ${field('Tanggal kerja *', `<input type="date" name="work_date" value="${todayIso()}" required>`)}
            </div>
            <div class="grid-3">
              ${field('Jumlah hari (OH) *', '<input type="number" name="days" min="0.25" step="0.25" value="1" required>')}
              ${field('Tarif/hari (Rp)', '<input type="number" name="rate" min="0" step="1" placeholder="kosongkan = tarif master">')}
              ${field('Catatan', '<input type="text" name="notes">')}
            </div>
            <div class="form-actions"><button class="btn" type="submit">Simpan Upah &amp; Jurnal (Dr Beban Upah / Cr Utang Gaji)</button></div>
          </form>
        </section>`
      : '';

  const reportRows = reports.map((r: any) => [
    `<span class="nowrap small">${formatDate(isoDate(r.report_date))}</span>`,
    r.step_seq ? `${r.step_seq}. ${esc(r.step_name ?? '')}` : '—',
    `${Number(r.progress_percent)}%`,
    `<span class="num">${formatQty(r.hours)} jam</span>`,
    r.quantity_output != null ? `<span class="num">${formatQty(r.quantity_output)}</span>` : '—',
    `<span class="small">${esc(r.notes ?? '—')}</span>`,
  ]);

  const reportForm =
    editable && c.user
      ? `<section class="card"><h2>Laporan Produksi Harian</h2>
          <form method="post" action="/work-orders/${woId}/production-report" class="stack">
            <div class="grid-3">
              ${field('Tanggal *', `<input type="date" name="report_date" value="${todayIso()}" required>`)}
              ${field('Tahap / langkah', `<select name="step_id"><option value="">— umum —</option>${steps.map((s: any) => `<option value="${esc(s.id)}">${s.seq}. ${esc(s.name)}</option>`).join('')}</select>`)}
              ${field('Progres kumulatif WO (%)', `<input type="number" name="progress_percent" min="0" max="100" value="${esc(wo.progress_percent ?? 0)}">`)}
            </div>
            <div class="grid-3">
              ${field('Jam kerja', '<input type="number" name="hours" min="0" step="0.5" value="0">')}
              ${field('Output (qty, opsional)', '<input type="number" name="quantity_output" min="0" step="0.001">')}
              ${field('Catatan', '<input type="text" name="notes" placeholder="pekerjaan yang diselesaikan">')}
            </div>
            <div class="form-actions"><button class="btn" type="submit">Simpan Laporan Produksi</button></div>
          </form>
        </section>`
      : '';

  const body = `
    <p class="crumbs"><a href="/work-orders">← Semua Work Order</a></p>
    ${card(
      `Work Order ${wo.wo_number}`,
      `${infoList([
        ['Status', badge(wo.status)],
        ['Proyek', `<a href="/projects/${esc(wo.project_id)}">${esc(wo.project_code)} — ${esc(wo.project_name)}</a> ${badge(wo.project_status)}`],
        ['Judul', `<strong>${esc(wo.title)}</strong>`],
        ['Rencana', `${wo.planned_start ? formatDate(isoDate(wo.planned_start)) : '—'} s.d. ${wo.planned_end ? formatDate(isoDate(wo.planned_end)) : '—'}`],
        ['Progres', `${Number(wo.progress_percent)}%`],
        ['Dirilis', wo.released_at ? formatDateTime(wo.released_at) : 'Belum'],
        ['Selesai', wo.completed_at ? formatDateTime(wo.completed_at) : 'Belum'],
        ['Catatan', esc(wo.notes ?? '—')],
      ])}`,
      { actions: actions.join('') }
    )}
    ${wo.status === 'draft' ? `<div class="callout callout-warn">Work order masih draft. Rilis WO terlebih dahulu agar langkah, material, dan upah dapat dicatat.</div>` : ''}
    ${card('Langkah Pengerjaan', table(['#', 'Langkah', 'Status / Ubah', '#Jam Aktual'], stepRows, 'Tidak ada langkah'), { flush: true })}
    ${card('Kebutuhan Material (dari BOM)', table(['Kode', 'Uraian', '#Rencana', '#Terpakai', '#Sisa', '#Harga Rata-rata'], matRows, 'Tidak ada material terencana'), { flush: true })}
    ${issueForm}
    ${card('Riwayat Upah Tenaga Kerja', table(['Tanggal', 'Peran / Pekerja', '#Hari', '#Tarif', '#Biaya'], laborRows, 'Belum ada upah tercatat'), { flush: true })}
    ${laborForm}
    ${card('Laporan Produksi', table(['Tanggal', 'Tahap', 'Progres', '#Jam', '#Output', 'Catatan'], reportRows, 'Belum ada laporan produksi'), { flush: true })}
    ${reportForm}`;
  sendHtml(c.res, await page(c, { active: 'work-orders', title: `WO ${wo.wo_number}`, subtitle: `${wo.project_code} — ${wo.title}`, body }));
}

/* ============================== ROUTES ============================== */

export const warehouseRoutes: Route[] = [
  // --- Persediaan ---
  { method: 'GET', path: '/inventory', handler: (c) => inventoryPage(c) },
  { method: 'POST', path: '/inventory/adjust', perm: 'stock:manage', handler: async (c) => {
      const itemId = inputTrim(c, 'item_id');
      if (!itemId) throw new Error('Item wajib dipilih.');
      const warehouseId = inputTrim(c, 'warehouse_id') || (await defaultWarehouseId());
      const direction = inputTrim(c, 'direction', 'in');
      const qty = inputNum(c, 'quantity', 0);
      if (qty <= 0) throw new Error('Kuantitas penyesuaian harus lebih dari 0.');
      const signed = direction === 'out' ? -qty : qty;
      const unitCost = inputMoney(c, 'unit_cost', 0);
      if (signed > 0 && unitCost <= 0) throw new Error('Harga satuan wajib diisi untuk penambahan stok.');
      const moveDate = inputDate(c, 'move_date', todayIso())!;
      const result = await withTx(async (client) =>
        insertStockMove(client, {
          itemId,
          warehouseId,
          moveType: 'adjust',
          quantity: signed,
          unitCost: signed > 0 ? unitCost : undefined,
          referenceType: 'adjustment',
          moveDate,
          notes: inputTrim(c, 'notes') || 'Penyesuaian stok',
          userId: c.user.id,
        })
      );
      await recordAudit(humanAudit(c.user, 'adjust_stock', 'item', itemId, { newValues: { move_number: result.moveNumber, quantity: result.quantity, unit_cost: result.unitCost }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, '/inventory', `Penyesuaian ${result.moveNumber} dicatat: ${signed > 0 ? '+' : ''}${formatQty(result.quantity)} (nilai ${rupiah(result.totalCost)}).`, 'ok');
    } },
  { method: 'GET', path: '/inventory/moves', handler: (c) => movesPage(c) },

  // --- Work Order ---
  { method: 'GET', path: '/work-orders', handler: (c) => woListPage(c) },
  { method: 'POST', path: '/projects/:id/work-orders', perm: 'wo:manage', handler: async (c) => {
      const p = (await query(`SELECT id, project_code, name, work_mode FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      const workMode = normalizeWorkMode(p.work_mode);
      const defaultSteps = woStepsFor(workMode);
      const title = inputTrim(c, 'title') || (workMode === 'bengkel' ? `Fabrikasi ${p.name}` : workMode === 'lapangan' ? `Pemasangan lapangan ${p.name}` : `Fabrikasi & pemasangan ${p.name}`);
      const plannedStart = inputDate(c, 'planned_start', todayIso());
      const plannedEnd = inputDate(c, 'planned_end', null);
      const boms = (await query(
        `SELECT b.*, i.code AS master_code, i.name AS master_name, i.unit AS master_unit, i.cost_price
         FROM bom_items b LEFT JOIN items i ON i.id = b.item_id WHERE b.project_id = $1 AND b.status = 'approved' ORDER BY b.created_at, b.id`,
        [p.id]
      )).rows;
      const woNumber = await nextDoc('WO');
      const woId = await withTx(async (client) => {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO work_orders (wo_number, project_id, title, notes, planned_start, planned_end, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,'draft',$7) RETURNING id`,
          [woNumber, p.id, title, inputTrim(c, 'notes') || null, plannedStart, plannedEnd, c.user.id]
        );
        let seq = 1;
        for (const name of defaultSteps) {
          await client.query(`INSERT INTO work_order_steps (wo_id, seq, name, status) VALUES ($1,$2,$3,'pending')`, [ins.rows[0].id, seq++, name]);
        }
        for (const b of boms) {
          if (Number(b.quantity) <= 0) continue;
          await client.query(
            `INSERT INTO work_order_materials (wo_id, item_id, item_code, description, quantity_planned, quantity_issued, unit, unit_cost) VALUES ($1,$2,$3,$4,$5,0,$6,$7)`,
            [ins.rows[0].id, b.item_id ?? null, b.master_code ?? b.item_code ?? null, b.master_name ?? b.description ?? b.item_code ?? 'Material', b.quantity, b.master_unit ?? b.unit ?? 'unit', Math.round(Number(b.cost_price ?? b.unit_price ?? 0))]
          );
        }
        return ins.rows[0].id;
      });
      await recordAudit(humanAudit(c.user, 'create_work_order', 'work_order', woId, { newValues: { wo_number: woNumber, project_id: p.id, work_mode: workMode, materials: boms.length }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/work-orders/${woId}`, `Work Order ${woNumber} dibuat (${defaultSteps.length} langkah · tipe ${WORK_MODE_LABELS[workMode]}${boms.length ? `, ${boms.length} material dari BOM` : ''}). Rilis WO untuk memulai produksi.`, 'ok');
    } },
  { method: 'GET', path: '/work-orders/:id', handler: (c) => woDetailPage(c, c.params.id) },
  { method: 'POST', path: '/work-orders/:id/release', perm: 'wo:manage', handler: async (c) => {
      const wo = (await query(`SELECT id, status, wo_number FROM work_orders WHERE id = $1`, [c.params.id])).rows[0];
      if (!wo) throw new Error('Work Order tidak ditemukan.');
      if (wo.status !== 'draft') throw new Error('Work Order sudah dirilis.');
      await query(`UPDATE work_orders SET status = 'released', released_by = $2, released_at = now() WHERE id = $1`, [wo.id, c.user.id]);
      await recordAudit(humanAudit(c.user, 'release_work_order', 'work_order', wo.id, { oldValues: { status: 'draft' }, newValues: { status: 'released' }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/work-orders/${wo.id}`, `Work Order ${wo.wo_number} dirilis. Tim produksi dapat mulai bekerja.`, 'ok');
    } },
  { method: 'POST', path: '/work-orders/:id/steps/:stepId', perm: ['production:report', 'wo:manage'], handler: async (c) => {
      const step = (await query(`SELECT * FROM work_order_steps WHERE id = $1 AND wo_id = $2`, [c.params.stepId, c.params.id])).rows[0];
      if (!step) throw new Error('Langkah work order tidak ditemukan.');
      const wo = (await query(`SELECT id, status FROM work_orders WHERE id = $1`, [c.params.id])).rows[0];
      if (!['released', 'in_progress'].includes(wo.status)) throw new Error('WO harus dirilis dan belum selesai untuk memperbarui langkah.');
      const status = ['pending', 'in_progress', 'done'].includes(inputTrim(c, 'status')) ? inputTrim(c, 'status') : step.status;
      const hours = Math.max(0, inputNum(c, 'actual_hours', Number(step.actual_hours ?? 0)));
      const notes = inputTrim(c, 'notes') || null;
      await withTx(async (client) => {
        await client.query(
          `UPDATE work_order_steps SET status = $2, actual_hours = $3, notes = $4,
             started_at = CASE WHEN $2 IN ('in_progress','done') THEN COALESCE(started_at, now()) ELSE started_at END,
             completed_at = CASE WHEN $2 = 'done' THEN COALESCE(completed_at, now()) ELSE NULL END
           WHERE id = $1`,
          [step.id, status, hours, notes]
        );
        const steps = (await client.query(`SELECT status FROM work_order_steps WHERE wo_id = $1`, [wo.id])).rows;
        const done = steps.filter((s: any) => s.status === 'done').length;
        const progress = steps.length ? Math.round((done / steps.length) * 100) : 0;
        await client.query(
          `UPDATE work_orders SET progress_percent = GREATEST(progress_percent, $2), status = CASE WHEN status = 'released' AND $2 > 0 THEN 'in_progress' ELSE status END WHERE id = $1`,
          [wo.id, progress]
        );
      });
      await recordAudit(humanAudit(c.user, 'update_wo_step', 'work_order', wo.id, { newValues: { step_id: step.id, status, hours }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/work-orders/${wo.id}`, `Langkah "${step.name}" diperbarui (${status}).`, 'ok');
    } },
  { method: 'POST', path: '/work-orders/:id/materials', perm: ['production:report', 'wo:manage', 'stock:manage'], handler: async (c) => {
      const itemId = inputTrim(c, 'item_id');
      if (!itemId) throw new Error('Material wajib dipilih.');
      const qty = inputNum(c, 'quantity', 0);
      if (qty <= 0) throw new Error('Kuantitas material harus lebih dari 0.');
      const moveDate = inputDate(c, 'move_date', todayIso())!;
      const warehouseId = inputTrim(c, 'warehouse_id') || null;
      const out = await withTx(async (client) => {
        const wo = (await client.query(
          `SELECT w.*, p.name AS project_name FROM work_orders w JOIN projects p ON p.id = w.project_id WHERE w.id = $1 FOR UPDATE OF w`,
          [c.params.id]
        )).rows[0];
        if (!wo) throw new Error('Work Order tidak ditemukan.');
        if (!['released', 'in_progress'].includes(wo.status)) throw new Error('WO harus dirilis dan belum selesai untuk mengeluarkan material.');
        const item = (await client.query(`SELECT id, code, name, unit FROM items WHERE id = $1`, [itemId])).rows[0];
        if (!item) throw new Error('Item tidak ditemukan.');
        const mv = await insertStockMove(client, {
          itemId,
          warehouseId,
          projectId: wo.project_id,
          woId: wo.id,
          moveType: 'out',
          quantity: -qty,
          referenceType: 'work_order',
          referenceId: wo.id,
          moveDate,
          notes: inputTrim(c, 'notes') || `Material WO ${wo.wo_number} — ${wo.project_name}`,
          userId: c.user.id,
        });
        const existing = (await client.query(`SELECT id FROM work_order_materials WHERE wo_id = $1 AND item_id = $2 ORDER BY id LIMIT 1`, [wo.id, itemId])).rows[0];
        if (existing) {
          await client.query(`UPDATE work_order_materials SET quantity_issued = quantity_issued + $2, unit_cost = $3 WHERE id = $1`, [existing.id, qty, mv.unitCost]);
        } else {
          await client.query(
            `INSERT INTO work_order_materials (wo_id, item_id, item_code, description, quantity_planned, quantity_issued, unit, unit_cost) VALUES ($1,$2,$3,$4,0,$5,$6,$7)`,
            [wo.id, item.id, item.code, item.name, qty, item.unit, mv.unitCost]
          );
        }
        if (wo.status === 'released') await client.query(`UPDATE work_orders SET status = 'in_progress' WHERE id = $1`, [wo.id]);
        return { mv, item, wo };
      });
      await recordAudit(humanAudit(c.user, 'issue_wo_material', 'work_order', out.wo.id, { newValues: { move_number: out.mv.moveNumber, item: out.item.code, quantity: qty, total_cost: out.mv.totalCost }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/work-orders/${out.wo.id}`, `Material ${out.item.code} keluar ${formatQty(qty)} ${out.item.unit} (${out.mv.moveNumber}), dibebankan ke proyek ${rupiah(out.mv.totalCost)}.`, 'ok');
    } },
  { method: 'POST', path: '/work-orders/:id/labor', perm: ['production:report', 'wo:manage'], handler: async (c) => {
      const roleName = inputTrim(c, 'role_name');
      const rateRow = (await query(`SELECT role_name, rate_per_day FROM labor_rates WHERE role_name = $1 AND is_active = true`, [roleName])).rows[0];
      if (!rateRow) throw new Error('Peran tenaga kerja tidak ditemukan di master upah.');
      const days = inputNum(c, 'days', 0);
      if (days <= 0) throw new Error('Jumlah hari (OH) harus lebih dari 0.');
      const rate = inputMoney(c, 'rate', 0) || Number(rateRow.rate_per_day);
      const cost = Math.round(days * rate);
      const workDate = inputDate(c, 'work_date', todayIso())!;
      const out = await withTx(async (client) => {
        const wo = (await client.query(`SELECT * FROM work_orders WHERE id = $1 FOR UPDATE`, [c.params.id])).rows[0];
        if (!wo) throw new Error('Work Order tidak ditemukan.');
        if (!['released', 'in_progress'].includes(wo.status)) throw new Error('WO harus dirilis dan belum selesai untuk mencatat upah.');
        const ins = await client.query<{ id: string }>(
          `INSERT INTO labor_logs (project_id, wo_id, role_name, worker_name, work_date, days, rate, cost, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [wo.project_id, wo.id, roleName, inputTrim(c, 'worker_name') || null, workDate, days, rate, cost, inputTrim(c, 'notes') || null, c.user.id]
        );
        await postJournal(client, {
          entryDate: workDate,
          description: `Upah ${roleName} ${days} OH — WO ${wo.wo_number}`,
          lines: laborJournal({ cost, role_name: roleName, work_date: workDate }),
          referenceType: 'labor_log',
          referenceId: ins.rows[0].id,
          projectId: wo.project_id,
          userId: c.user.id,
        });
        if (wo.status === 'released') await client.query(`UPDATE work_orders SET status = 'in_progress' WHERE id = $1`, [wo.id]);
        return { wo, laborId: ins.rows[0].id };
      });
      await recordAudit(humanAudit(c.user, 'log_labor', 'work_order', out.wo.id, { newValues: { labor_id: out.laborId, role: roleName, days, rate, cost }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/work-orders/${out.wo.id}`, `Upah ${roleName} ${days} OH dicatat (${rupiah(cost)}), dijurnal Dr Beban Upah / Cr Utang Gaji.`, 'ok');
    } },
  { method: 'POST', path: '/work-orders/:id/production-report', perm: 'production:report', handler: async (c) => {
      const wo = (await query(`SELECT * FROM work_orders WHERE id = $1`, [c.params.id])).rows[0];
      if (!wo) throw new Error('Work Order tidak ditemukan.');
      if (!['released', 'in_progress'].includes(wo.status)) throw new Error('WO harus dirilis dan belum selesai untuk laporan produksi.');
      const reportDate = inputDate(c, 'report_date', todayIso())!;
      const progress = clampInt(inputNum(c, 'progress_percent', Number(wo.progress_percent ?? 0)), 0, 100);
      const hours = Math.max(0, inputNum(c, 'hours', 0));
      const qtyOut = inputTrim(c, 'quantity_output') ? inputNum(c, 'quantity_output', 0) : null;
      const stepId = inputTrim(c, 'step_id') || null;
      if (stepId) {
        const s = await query(`SELECT id FROM work_order_steps WHERE id = $1 AND wo_id = $2`, [stepId, wo.id]);
        if (!s.rows[0]) throw new Error('Langkah work order tidak valid.');
      }
      const ins = await query<{ id: string }>(
        `INSERT INTO production_reports (wo_id, report_date, step_id, progress_percent, hours, quantity_output, notes, reported_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [wo.id, reportDate, stepId, progress, hours, qtyOut, inputTrim(c, 'notes') || null, c.user.id]
      );
      await query(
        `UPDATE work_orders SET progress_percent = GREATEST(progress_percent, $2), status = CASE WHEN status = 'released' THEN 'in_progress' ELSE status END WHERE id = $1`,
        [wo.id, progress]
      );
      await recordAudit(humanAudit(c.user, 'production_report', 'work_order', wo.id, { newValues: { report_id: ins.rows[0].id, progress, hours }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/work-orders/${wo.id}`, `Laporan produksi disimpan (progres ${progress}%).`, 'ok');
    } },
  { method: 'POST', path: '/work-orders/:id/complete', perm: 'wo:manage', handler: async (c) => {
      const wo = (await query(`SELECT id, status, wo_number FROM work_orders WHERE id = $1`, [c.params.id])).rows[0];
      if (!wo) throw new Error('Work Order tidak ditemukan.');
      if (!['released', 'in_progress'].includes(wo.status)) throw new Error('Hanya WO berstatus dirilis/berjalan yang dapat diselesaikan.');
      await query(`UPDATE work_orders SET status = 'completed', progress_percent = 100, completed_at = now() WHERE id = $1`, [wo.id]);
      await recordAudit(humanAudit(c.user, 'complete_work_order', 'work_order', wo.id, { oldValues: { status: wo.status }, newValues: { status: 'completed' }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/work-orders/${wo.id}`, `Work Order ${wo.wo_number} selesai. Lanjutkan inspeksi QC & BAST.`, 'ok');
    } },
];
