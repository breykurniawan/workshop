/** Modul pengadaan: Purchase Request, Purchase Order, Penerimaan Barang, Faktur Supplier (3-way match). */
import type { Route, Ctx } from '../ctx';
import { agentCtx, inputDate, inputMoney, inputNum, inputTrim } from '../ctx';
import { query, withTx, type Queryable } from '../../lib/db';
import { nextDoc } from '../../lib/docnum';
import { humanAudit, recordAudit } from '../../lib/audit';
import { getSettings } from '../../lib/config';
import { sendMail } from '../../lib/mailer';
import { postJournal } from '../../lib/ledger';
import { goodsReceiptJournal, supplierInvoiceJournal, supplierPaymentJournal } from '../../engine/journal';
import { threeWayMatch, type ThreeWayResult } from '../../engine/match';
import { addDays } from '../../engine/billing';
import { insertStockMove, ensureProjectSiteWarehouse } from '../../services/stock';
import { runProcurement } from '../../agents/procurement';
import { badge, card, emptyState, field, infoList, page, postButton, table } from '../ui';
import { esc, flashRedirect, formatDate, formatDateTime, formatPercent, formatQty, isoDate, rupiah, sendHtml, todayIso } from '../http';
import { renderPoPrint } from '../print';
import { can, type Permission } from '../auth';

/* ============================== PURCHASE REQUEST ============================== */

async function prListPage(c: Ctx): Promise<void> {
  const list = await query(
    `SELECT pr.*, p.project_code, p.name AS project_name,
            (SELECT count(*) FROM purchase_request_items i WHERE i.pr_id = pr.id) AS item_count,
            (SELECT po.po_number FROM purchase_orders po WHERE po.pr_id = pr.id ORDER BY po.created_at DESC LIMIT 1) AS po_number
     FROM purchase_requests pr LEFT JOIN projects p ON p.id = pr.project_id
     ORDER BY pr.created_at DESC LIMIT 200`
  );
  const projects = await query(
    `SELECT p.id, p.project_code, p.name FROM projects p JOIN surveys s ON s.id = p.survey_id WHERE p.status <> 'cancelled' ORDER BY p.created_at DESC LIMIT 100`
  );
  const rows = list.rows.map((r: any) => [
    `<a href="/procurement/pr/${esc(r.id)}"><strong>${esc(r.pr_number)}</strong></a>`,
    r.project_id ? `<a href="/projects/${esc(r.project_id)}">${esc(r.project_code)}</a> — ${esc(r.project_name ?? '')}` : '—',
    String(Number(r.item_count)),
    r.needed_date ? formatDate(isoDate(r.needed_date)) : '—',
    badge(r.status),
    r.po_number ? esc(r.po_number) : '—',
    `<a class="btn btn-sm" href="/procurement/pr/${esc(r.id)}">Detail</a>`,
  ]);

  const agentForm = `<details style="margin-bottom:12px"><summary><strong>+ Buat Draft PR dengan AG-06 (dari data survei)</strong></summary>
    <form method="post" action="/procurement/pr/agent" class="stack" style="margin-top:10px">
      ${field('Proyek (wajib punya survei) *', `<select name="project_id" required><option value="">— pilih proyek —</option>${projects.rows.map((p: any) => `<option value="${esc(p.id)}">${esc(p.project_code)} — ${esc(p.name)}</option>`).join('')}</select>`)}
      <div class="form-actions"><button class="btn" type="submit">Generate Draft PR</button></div>
      <p class="small muted" style="margin:0">AG-06 hanya membuat draft kebutuhan dari dimensi survei; harga & persetujuan tetap oleh manusia.</p>
    </form></details>`;

  const body = `
    ${card('', agentForm)}
    ${card('Daftar Purchase Request', table(['Nomor', 'Proyek', '#Item', 'Dibutuhkan', 'Status', 'PO', ''], rows, 'Belum ada PR. Buat dari halaman proyek (dari BOM yang disetujui) atau gunakan AG-06.'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'pr', title: 'Purchase Request', subtitle: 'Permintaan pembelian material/jasa dari proyek. Disetujui Owner sebelum diterbitkan PO.', body }));
}

async function prDetailPage(c: Ctx, prId: string): Promise<void> {
  const pr = (
    await query(
      `SELECT pr.*, p.project_code, p.name AS project_name FROM purchase_requests pr LEFT JOIN projects p ON p.id = pr.project_id WHERE pr.id = $1`,
      [prId]
    )
  ).rows[0];
  if (!pr) throw new Error('Purchase Request tidak ditemukan.');
  const items = (await query(`SELECT * FROM purchase_request_items WHERE pr_id = $1 ORDER BY sort_order, id`, [prId])).rows;
  const po = (await query(`SELECT id, po_number, status FROM purchase_orders WHERE pr_id = $1 ORDER BY created_at DESC LIMIT 1`, [prId])).rows[0] ?? null;
  const suppliers = (await query(`SELECT id, company_name FROM suppliers WHERE is_active = true ORDER BY company_name`)).rows;
  const settings = await getSettings();
  const estSubtotal = items.reduce((s: number, it: any) => s + Number(it.quantity) * Number(it.est_unit_price ?? 0), 0);
  const estPpn = Math.round((estSubtotal * settings.ppnRate) / 100);
  const estTotal = estSubtotal + estPpn;

  const actions: string[] = [];
  if (pr.status === 'submitted' && c.user) {
    if (canPerm(c, 'pr:approve')) {
      actions.push(postButton(c, `/procurement/pr/${prId}/approve`, 'Setujui PR (Owner)', { cls: 'btn-primary', confirm: 'Setujui Purchase Request ini? PR yang disetujui dapat diterbitkan menjadi PO.' }));
      actions.push(postButton(c, `/procurement/pr/${prId}/reject`, 'Tolak', { confirm: 'Tolak PR ini?' }));
    }
  }

  const itemRows = items.map((it: any, i: number) => [
    String(i + 1),
    it.item_code ? `<code>${esc(it.item_code)}</code>` : '—',
    `<strong>${esc(it.description)}</strong>`,
    `<span class="num">${formatQty(it.quantity)}</span> ${esc(it.unit)}`,
    `<span class="num">${rupiah(it.est_unit_price)}</span>`,
    `<span class="num">${rupiah(it.est_total)}</span>`,
  ]);

  const poForm =
    pr.status === 'approved' && !po
      ? canPerm(c, 'po:create')
        ? `<section class="card"><h2>Terbitkan Purchase Order dari PR ini</h2>
            <form method="post" action="/procurement/po" class="stack">
              <input type="hidden" name="pr_id" value="${esc(prId)}">
              <div class="grid-3">
                ${field('Supplier *', `<select name="supplier_id" required><option value="">— pilih supplier —</option>${suppliers.map((s: any) => `<option value="${esc(s.id)}">${esc(s.company_name)}</option>`).join('')}</select>`)}
                ${field('Tanggal pesanan *', `<input type="date" name="order_date" required value="${todayIso()}">`)}
                ${field('Perkiraan kirim', '<input type="date" name="expected_date">')}
              </div>
              <div class="grid-2">
                ${field('PPN (%)', `<input type="number" name="ppn_rate" min="0" max="100" step="0.01" value="${esc(settings.ppnRate)}">`)}
                ${field('Syarat pembayaran', `<input type="text" name="terms" value="Pembayaran 14 hari setelah barang diterima &amp; faktur lengkap">`)}
              </div>
              ${field('Catatan', '<input type="text" name="notes" placeholder="mis. dikirim bertahap">')}
              <div class="table-wrap"><table class="table"><thead><tr><th>Item</th><th>Qty</th><th>Harga satuan (Rp) *</th><th class="num">Subtotal estimasi</th></tr></thead><tbody>
                ${items
                  .map((it: any) => {
                    const qty = Number(it.quantity) || 0;
                    const price = Number(it.est_unit_price) || 0;
                    return `<tr data-po-row data-qty="${esc(qty)}">
                      <td><code>${esc(it.item_code ?? '—')}</code> ${esc(it.description)}<input type="hidden" name="pr_item_id" value="${esc(it.id)}"></td>
                      <td>${formatQty(it.quantity)} ${esc(it.unit)}</td>
                      <td><input type="number" name="price_${esc(it.id)}" min="1" step="1" required value="${esc(price)}" style="width:140px"></td>
                      <td class="num" data-po-subtotal>${rupiah(qty * price)}</td>
                    </tr>`;
                  })
                  .join('')}
              </tbody></table></div>
              ${items.length > 0 ? `<div id="po-estimate-summary" style="margin-top:10px;padding:10px;background:#f5f5f4;border-radius:8px;border:1px solid #e7e5e4">
                <table class="table" style="width:auto;margin:0">
                  <tr><td style="width:220px">Subtotal estimasi (DPP)</td><td class="num" id="po-estimate-subtotal">${rupiah(estSubtotal)}</td></tr>
                  <tr><td>PPN ${esc(settings.ppnRate)}%</td><td class="num" id="po-estimate-ppn">${rupiah(estPpn)}</td></tr>
                  <tr><td style="font-weight:700">Total estimasi PO</td><td class="num" style="font-weight:700" id="po-estimate-total">${rupiah(estTotal)}</td></tr>
                </table>
              </div>` : ''}
              <div class="form-actions"><button class="btn btn-primary" type="submit">Buat PO (menunggu persetujuan Owner)</button></div>
            </form></section>`
        : `<div class="callout callout-info">PR disetujui. PO dapat diterbitkan oleh Purchasing/Owner.</div>`
      : '';

  const body = `
    <p class="crumbs"><a href="/procurement/pr">← Semua Purchase Request</a></p>
    ${card(
      `Purchase Request ${pr.pr_number}`,
      `${infoList([
        ['Status', badge(pr.status)],
        ['Proyek', pr.project_id ? `<a href="/projects/${esc(pr.project_id)}">${esc(pr.project_code)} — ${esc(pr.project_name)}</a>` : '—'],
        ['Dibutuhkan', pr.needed_date ? formatDate(isoDate(pr.needed_date)) : '—'],
        ['Dibuat', formatDateTime(pr.created_at)],
        ['Disetujui', pr.approved_at ? formatDateTime(pr.approved_at) : '—'],
        ['Catatan', esc(pr.notes ?? '—')],
        ['Purchase Order', po ? `<a href="/procurement/po/${esc(po.id)}">${esc(po.po_number)}</a> ${badge(po.status)}` : 'Belum ada'],
      ])}`,
      { actions: actions.join('') }
    )}
    ${card('Item Kebutuhan', table(['#', 'Kode', 'Uraian', '#Qty', '#Estimasi Harga', '#Estimasi Total'], itemRows, 'Tidak ada item'), { flush: true })}
    ${poForm}
    ${po ? '' : ''}`;
  sendHtml(c.res, await page(c, { active: 'pr', title: `PR ${pr.pr_number}`, subtitle: pr.project_name ?? '', body }));
}

function canPerm(c: Ctx, perm: Permission): boolean {
  return can(c.user, perm);
}

/* ============================== PURCHASE ORDER ============================== */

async function poListPage(c: Ctx): Promise<void> {
  const status = c.query.get('status') ?? '';
  const params: unknown[] = [];
  let where = '';
  if (status) {
    params.push(status);
    where = `WHERE po.status = $1`;
  }
  const list = await query(
    `SELECT po.*, s.company_name AS supplier_name, p.project_code, p.name AS project_name
     FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN projects p ON p.id = po.project_id
     ${where} ORDER BY po.created_at DESC LIMIT 200`,
    params
  );
  const rows = list.rows.map((r: any) => [
    `<a href="/procurement/po/${esc(r.id)}"><strong>${esc(r.po_number)}</strong></a><br><span class="small muted">${formatDate(isoDate(r.order_date))}</span>`,
    esc(r.supplier_name),
    r.project_id ? `<a href="/projects/${esc(r.project_id)}">${esc(r.project_code)}</a><br><span class="small muted">${esc(r.project_name ?? '')}</span>` : '—',
    `<span class="num">${rupiah(r.subtotal)}</span>`,
    `<span class="num">${rupiah(r.total)}</span>`,
    badge(r.status),
    `<span class="btn-row"><a class="btn btn-sm" href="/procurement/po/${esc(r.id)}">Detail</a><a class="btn btn-sm" target="_blank" href="/procurement/po/${esc(r.id)}/print">Cetak</a></span>`,
  ]);
  const body = `
    <div class="card-head">
      <form method="get" action="/procurement/po" class="convert-form">
        <select name="status">${[['', 'Semua status'], ['pending_approval', 'Menunggu persetujuan'], ['approved', 'Disetujui'], ['sent', 'Terkirim'], ['partially_received', 'Diterima sebagian'], ['received', 'Diterima'], ['cancelled', 'Dibatalkan']].map(([k, v]) => `<option value="${k}"${k === status ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="small muted">PO diterbitkan dari PR yang disetujui. Persetujuan PO adalah red line Owner.</span>
    </div>
    ${card('Daftar Purchase Order', table(['Nomor', 'Supplier', 'Proyek', '#Subtotal', '#Total', 'Status', 'Aksi'], rows, 'Belum ada Purchase Order'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'po', title: 'Purchase Order', subtitle: 'Pesanan pembelian ke supplier beserta status persetujuan, pengiriman, dan penerimaan.', body }));
}

async function poDetailPage(c: Ctx, poId: string): Promise<void> {
  const po = (
    await query(
      `SELECT po.*, s.company_name AS supplier_name, p.project_code, p.name AS project_name, pr.pr_number
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN projects p ON p.id = po.project_id LEFT JOIN purchase_requests pr ON pr.id = po.pr_id WHERE po.id = $1`,
      [poId]
    )
  ).rows[0];
  if (!po) throw new Error('Purchase Order tidak ditemukan.');
  const items = (await query(`SELECT * FROM purchase_order_items WHERE po_id = $1 ORDER BY sort_order, id`, [poId])).rows;
  const grs = (await query(`SELECT id, gr_number, receipt_date, status FROM goods_receipts WHERE po_id = $1 ORDER BY created_at DESC`, [poId])).rows;
  const sis = (await query(`SELECT id, internal_number, si_number, invoice_date, total, pph, status FROM supplier_invoices WHERE po_id = $1 ORDER BY created_at DESC`, [poId])).rows;
  const postedGr = grs.some((g: any) => g.status === 'posted');
  const openReceive = ['approved', 'sent', 'partially_received'].includes(po.status);

  const actions: string[] = [`<a class="btn btn-sm" target="_blank" href="/procurement/po/${esc(poId)}/print">Cetak PO</a>`];
  if (po.status === 'pending_approval' && canPerm(c, 'po:approve')) {
    actions.push(postButton(c, `/procurement/po/${poId}/approve`, 'Setujui PO (Owner)', { cls: 'btn-primary', confirm: 'Setujui Purchase Order ini? Komitmen pembelian tercatat di jejak audit (red line).' }));
  }
  if (po.status === 'approved' && canPerm(c, 'po:send')) {
    actions.push(postButton(c, `/procurement/po/${poId}/send`, 'Kirim ke Supplier', { cls: 'btn-primary', confirm: 'Tandai PO terkirim dan kirim email ke supplier (bila email tersedia)?' }));
  }
  if (openReceive && canPerm(c, 'gr:create')) actions.push(`<a class="btn btn-sm" href="/procurement/gr/new?po_id=${esc(poId)}">+ Terima Barang (GR)</a>`);
  if (postedGr && ['approved', 'sent', 'partially_received', 'received'].includes(po.status) && canPerm(c, 'si:create')) {
    actions.push(`<a class="btn btn-sm" href="/procurement/supplier-invoices/new?po_id=${esc(poId)}">+ Catat Faktur Supplier</a>`);
  }

  const itemRows = items.map((it: any, i: number) => {
    const remaining = Number(it.quantity) - Number(it.received_qty);
    return [
      String(i + 1),
      it.item_code ? `<code>${esc(it.item_code)}</code>` : '—',
      `<strong>${esc(it.description)}</strong>`,
      `<span class="num">${formatQty(it.quantity)}</span> ${esc(it.unit)}`,
      `<span class="num">${formatQty(it.received_qty)}</span>`,
      `<span class="num">${formatQty(remaining)}</span>`,
      `<span class="num">${rupiah(it.unit_price)}</span>`,
      `<span class="num">${rupiah(it.total_price)}</span>`,
    ];
  });
  const grRows = grs.map((g: any) => [
    `<a href="/procurement/gr/${esc(g.id)}"><strong>${esc(g.gr_number)}</strong></a>`,
    formatDate(isoDate(g.receipt_date)),
    badge(g.status),
  ]);
  const siRows = sis.map((s: any) => [
    `<a href="/procurement/supplier-invoices/${esc(s.id)}"><strong>${esc(s.internal_number)}</strong></a>`,
    esc(s.si_number),
    formatDate(isoDate(s.invoice_date)),
    `<span class="num">${rupiah(Number(s.total) - Number(s.pph))}</span>`,
    badge(s.status),
  ]);

  const body = `
    <p class="crumbs"><a href="/procurement/po">← Semua Purchase Order</a></p>
    ${card(
      `Purchase Order ${po.po_number}`,
      `${infoList([
        ['Status', badge(po.status)],
        ['Supplier', esc(po.supplier_name)],
        ['Proyek', po.project_id ? `<a href="/projects/${esc(po.project_id)}">${esc(po.project_code)} — ${esc(po.project_name)}</a>` : '—'],
        ['PR asal', po.pr_id ? `<a href="/procurement/pr/${esc(po.pr_id)}">${esc(po.pr_number)}</a>` : '—'],
        ['Tanggal pesanan', formatDate(isoDate(po.order_date))],
        ['Perkiraan kirim', po.expected_date ? formatDate(isoDate(po.expected_date)) : '—'],
        ['Subtotal', rupiah(po.subtotal)],
        ['PPN', `${formatPercent(po.ppn_rate)} → ${rupiah(po.ppn)}`],
        ['Total PO', `<strong>${rupiah(po.total)}</strong>`],
        ['Syarat', esc(po.terms ?? '—')],
        ['Catatan', esc(po.notes ?? '—')],
        ['Disetujui', po.approved_at ? formatDateTime(po.approved_at) : '—'],
        ['Terkirim', po.sent_at ? formatDateTime(po.sent_at) : '—'],
      ])}`,
      { actions: actions.join('') }
    )}
    ${card('Item Pesanan', table(['#', 'Kode', 'Uraian', '#Dipesan', '#Diterima', '#Sisa', '#Harga', '#Jumlah'], itemRows), { flush: true })}
    <div class="grid-2">
      ${card('Penerimaan Barang (GR)', grRows.length ? table(['Nomor', 'Tanggal', 'Status'], grRows) : emptyState('Belum ada penerimaan', 'Catat penerimaan barang saat barang tiba di gudang.'))}
      ${card('Faktur Supplier', siRows.length ? table(['Faktur Internal', 'No. Supplier', 'Tanggal', '#Neto', 'Status'], siRows) : emptyState('Belum ada faktur supplier', 'Faktur dicatat setelah barang diterima, lalu diverifikasi 3-way match.'))}
    </div>`;
  sendHtml(c.res, await page(c, { active: 'po', title: `PO ${po.po_number}`, subtitle: po.supplier_name, body }));
}

async function poPrintRoute(c: Ctx): Promise<void> {
  const po: any = (
    await query(
      `SELECT po.*, s.company_name AS supplier_name, s.contact_person AS supplier_contact, s.address AS supplier_address,
              s.phone AS supplier_phone, s.email AS supplier_email, p.project_code, p.name AS project_name
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN projects p ON p.id = po.project_id WHERE po.id = $1`,
      [c.params.id]
    )
  ).rows[0];
  if (!po) throw new Error('Purchase Order tidak ditemukan.');
  const items: any[] = (await query(`SELECT * FROM purchase_order_items WHERE po_id = $1 ORDER BY sort_order, id`, [c.params.id])).rows;
  const settings = await getSettings();
  const html = renderPoPrint({
    settings,
    po,
    supplier: {
      company_name: po.supplier_name,
      contact_person: po.supplier_contact,
      address: po.supplier_address,
      phone: po.supplier_phone,
      email: po.supplier_email,
    },
    project: po.project_id ? { project_code: po.project_code, name: po.project_name } : null,
    items,
  });
  sendHtml(c.res, html);
}

/* ============================== GOODS RECEIPT ============================== */

async function grListPage(c: Ctx): Promise<void> {
  const list = await query(
    `SELECT gr.*, po.po_number, s.company_name AS supplier_name, p.project_code,
            w.name AS warehouse_name, w.is_site AS warehouse_is_site,
            (SELECT count(*) FROM goods_receipt_items i WHERE i.gr_id = gr.id) AS item_count
     FROM goods_receipts gr JOIN purchase_orders po ON po.id = gr.po_id
     LEFT JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN projects p ON p.id = gr.project_id
     LEFT JOIN warehouses w ON w.id = gr.warehouse_id
     ORDER BY gr.created_at DESC LIMIT 200`
  );
  const rows = list.rows.map((r: any) => [
    `<a href="/procurement/gr/${esc(r.id)}"><strong>${esc(r.gr_number)}</strong></a>`,
    `<a href="/procurement/po/${esc(r.po_id)}">${esc(r.po_number)}</a>`,
    esc(r.supplier_name ?? '—'),
    r.project_code
      ? `<a href="/projects/${esc(r.project_id)}">${esc(r.project_code)}</a>${r.warehouse_is_site ? `<br><span class="small muted">📍 ${esc(r.warehouse_name)}</span>` : ''}`
      : '—',
    formatDate(isoDate(r.receipt_date)),
    String(Number(r.item_count)),
    badge(r.status),
    `<span class="btn-row"><a class="btn btn-sm" href="/procurement/gr/${esc(r.id)}">Detail</a>${r.status === 'draft' && canPerm(c, 'gr:post') ? postButton(c, `/procurement/gr/${r.id}/post`, 'Posting', { cls: 'btn-primary', confirm: 'Posting penerimaan barang? Stok bertambah dan jurnal Dr Persediaan / Cr GR-IR dibuat.' }) : ''}</span>`,
  ]);
  const body = `${card('Daftar Penerimaan Barang', table(['Nomor GR', 'PO', 'Supplier', 'Proyek', 'Tanggal', '#Item', 'Status', 'Aksi'], rows, 'Belum ada penerimaan barang. Buat dari halaman Purchase Order.'), { flush: true })}
    <p class="small muted">GR draft belum memengaruhi stok. Setelah diposting: stok bertambah (rata-rata bergerak), PO diperbarui, dan jurnal <code>Dr Persediaan / Cr Penerimaan Barang Belum Ditagih (GR/IR)</code> dicatat.</p>`;
  sendHtml(c.res, await page(c, { active: 'gr', title: 'Penerimaan Barang (GR)', subtitle: 'Pencatatan barang masuk dari supplier berdasarkan PO.', body }));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function grNewPage(c: Ctx): Promise<void> {
  const poId = c.query.get('po_id') ?? '';
  if (!UUID_RE.test(poId)) {
    const pos = await query(
      `SELECT po.id, po.po_number, po.status, po.total, s.company_name AS supplier_name, pr.project_code, pr.name AS project_name
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN projects pr ON pr.id = po.project_id
       WHERE po.status IN ('approved','sent','partially_received') ORDER BY po.created_at DESC LIMIT 100`
    );
    const rows = pos.rows.map((r: any) => [
      `<a href="/procurement/po/${esc(r.id)}"><strong>${esc(r.po_number)}</strong></a>`,
      esc(r.supplier_name),
      r.project_code ? `${esc(r.project_code)} — ${esc(r.project_name)}` : '—',
      `<span class="num">${rupiah(r.total)}</span>`,
      badge(r.status),
      `<a class="btn btn-sm btn-primary" href="/procurement/gr/new?po_id=${esc(r.id)}">Terima Barang</a>`,
    ]);
    const body = `<p class="crumbs"><a href="/procurement/gr">← Semua Penerimaan Barang</a></p>
      ${card('Pilih Purchase Order untuk Diterima', table(['PO', 'Supplier', 'Proyek', '#Total', 'Status', 'Aksi'], rows, 'Tidak ada PO yang siap diterima. Setujui PO terlebih dahulu.'), { flush: true })}`;
    sendHtml(c.res, await page(c, { active: 'gr', title: 'Penerimaan Barang Baru', subtitle: 'Pilih PO yang disetujui/dikirim untuk dicatat penerimaannya.', body }));
    return;
  }
  const po = (
    await query(
      `SELECT po.*, s.company_name AS supplier_name,
              p.project_code, p.name AS project_name, p.work_mode, p.location AS project_location
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN projects p ON p.id = po.project_id WHERE po.id = $1`,
      [poId]
    )
  ).rows[0];
  if (!po) throw new Error('PO tidak ditemukan. Pilih PO dari daftar Purchase Order.');
  if (!['approved', 'sent', 'partially_received'].includes(po.status)) throw new Error('PO belum disetujui/dikirim atau sudah diterima seluruhnya.');
  const items = (await query(
    `SELECT poi.*, i.code AS master_code FROM purchase_order_items poi LEFT JOIN items i ON i.id = poi.item_id WHERE poi.po_id = $1 ORDER BY poi.sort_order, poi.id`,
    [poId]
  )).rows;
  const rows = items
    .map((it: any) => {
      const remaining = Math.max(0, Number(it.quantity) - Number(it.received_qty));
      return `<tr>
        <td>${esc(it.master_code ?? it.item_code ?? '—')}<br><strong>${esc(it.description)}</strong>${it.item_id ? '' : '<br><span class="small" style="color:var(--warn)">Item belum terhubung ke master — posting stok tidak tersedia.</span>'}</td>
        <td class="num">${formatQty(it.quantity)} ${esc(it.unit)}</td>
        <td class="num">${formatQty(it.received_qty)}</td>
        <td><input type="number" name="qty_${esc(it.id)}" min="0" max="${remaining}" step="0.001" value="${remaining > 0 ? remaining : 0}" style="width:100px"></td>
        <td>${esc(it.unit)}</td>
        <td class="num">${rupiah(it.unit_price)}</td>
      </tr>`;
    })
    .join('');
  const body = `
    <p class="crumbs"><a href="/procurement/po/${esc(po.id)}">← Kembali ke PO ${esc(po.po_number)}</a></p>
    <section class="card">
      <h2>Terima Barang untuk PO ${esc(po.po_number)} — ${esc(po.supplier_name)}</h2>
      <form method="post" action="/procurement/gr" class="stack">
        <input type="hidden" name="po_id" value="${esc(po.id)}">
        <div class="grid-2">
          ${field('Tanggal penerimaan *', `<input type="date" name="receipt_date" required value="${todayIso()}">`)}
          ${field('Catatan / nomor surat jalan', '<input type="text" name="notes" placeholder="mis. SJ-12345, barang lengkap">')}
        </div>
        ${po.project_code
          ? field(
              'Tujuan penerimaan barang *',
              `<select name="receive_target" required>
                 <option value="warehouse"${po.work_mode !== 'lapangan' ? ' selected' : ''}>Gudang utama perusahaan</option>
                 <option value="site"${po.work_mode === 'lapangan' ? ' selected' : ''}>Langsung di lokasi proyek ${esc(po.project_code)}</option>
               </select>`,
              po.work_mode === 'lapangan'
                ? 'Proyek full onsite: default langsung ke lokasi proyek. Stok masuk ke gudang virtual lokasi proyek, bukan gudang pusat.'
                : 'Pilih "Langsung di lokasi proyek" agar stok masuk ke gudang lokasi proyek (dicatat terpisah dari gudang pusat).'
            )
          : '<input type="hidden" name="receive_target" value="warehouse">'}
        <div class="table-wrap"><table class="table"><thead><tr><th>Item</th><th class="num">Dipesan</th><th class="num">Sudah diterima</th><th>Terima sekarang</th><th>Satuan</th><th class="num">Harga PO</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="small muted">Isi 0 untuk item yang belum diterima. Draft GR dapat ditinjau sebelum diposting.</p>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Draft GR</button><a class="btn" href="/procurement/po/${esc(po.id)}">Batal</a></div>
      </form>
    </section>`;
  sendHtml(c.res, await page(c, { active: 'gr', title: 'Penerimaan Barang Baru', subtitle: `PO ${po.po_number} · ${po.supplier_name}`, body }));
}

async function grDetailPage(c: Ctx, grId: string): Promise<void> {
  const gr = (
    await query(
      `SELECT gr.*, po.po_number, po.status AS po_status, s.company_name AS supplier_name, p.project_code, p.name AS project_name,
              w.name AS warehouse_name, w.code AS warehouse_code, w.is_site AS warehouse_is_site
       FROM goods_receipts gr JOIN purchase_orders po ON po.id = gr.po_id
       LEFT JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN projects p ON p.id = gr.project_id
       LEFT JOIN warehouses w ON w.id = gr.warehouse_id WHERE gr.id = $1`,
      [grId]
    )
  ).rows[0];
  if (!gr) throw new Error('Penerimaan barang tidak ditemukan.');
  const items = (await query(`SELECT * FROM goods_receipt_items WHERE gr_id = $1 ORDER BY id`, [grId])).rows;
  const moves = (await query(
    `SELECT sm.move_number, sm.quantity, sm.unit_cost, sm.total_cost, i.code AS item_code FROM stock_moves sm JOIN items i ON i.id = sm.item_id
     WHERE sm.reference_type = 'goods_receipt' AND sm.reference_id = $1 ORDER BY sm.created_at`,
    [grId]
  )).rows;
  const actions: string[] = [];
  if (gr.status === 'draft' && canPerm(c, 'gr:post')) {
    actions.push(postButton(c, `/procurement/gr/${grId}/post`, 'Posting Penerimaan', { cls: 'btn-primary', confirm: 'Posting GR? Stok dan jurnal akan dibuat; tindakan ini tidak dapat dibatalkan.' }));
  }
  const rows = items.map((it: any, i: number) => [
    String(i + 1),
    it.item_code ? `<code>${esc(it.item_code)}</code>` : '—',
    `<strong>${esc(it.description)}</strong>`,
    `<span class="num">${formatQty(it.quantity_ordered)}</span>`,
    `<span class="num">${formatQty(it.quantity_received)}</span> ${esc(it.unit)}`,
    `<span class="num">${rupiah(it.unit_price)}</span>`,
    `<span class="num">${rupiah(Math.round(Number(it.quantity_received) * Number(it.unit_price)))}</span>`,
  ]);
  const moveRows = moves.map((m: any) => [
    `<code>${esc(m.move_number)}</code>`,
    `<code>${esc(m.item_code)}</code>`,
    `<span class="num">+${formatQty(m.quantity)}</span>`,
    `<span class="num">${rupiah(m.unit_cost)}</span>`,
    `<span class="num">${rupiah(m.total_cost)}</span>`,
  ]);
  const body = `
    <p class="crumbs"><a href="/procurement/gr">← Semua Penerimaan Barang</a></p>
    ${card(
      `Penerimaan ${gr.gr_number}`,
      `${infoList([
        ['Status', badge(gr.status)],
        ['PO', `<a href="/procurement/po/${esc(gr.po_id)}">${esc(gr.po_number)}</a> ${badge(gr.po_status)}`],
        ['Supplier', esc(gr.supplier_name ?? '—')],
        ['Proyek', gr.project_id ? `<a href="/projects/${esc(gr.project_id)}">${esc(gr.project_code)} — ${esc(gr.project_name)}</a>` : '—'],
        ['Tujuan penerimaan', gr.warehouse_is_site
          ? `<strong>Langsung di lokasi proyek</strong> <span class="small muted">(${esc(gr.warehouse_name)})</span>`
          : gr.warehouse_id ? `Gudang: <strong>${esc(gr.warehouse_name)}</strong>` : 'Gudang utama perusahaan'],
        ['Tanggal terima', formatDate(isoDate(gr.receipt_date))],
        ['Catatan', esc(gr.notes ?? '—')],
        ['Diposting', gr.status === 'posted' ? formatDateTime(gr.created_at) : 'Belum'],
      ])}`,
      { actions: actions.join('') }
    )}
    ${card('Item Diterima', table(['#', 'Kode', 'Uraian', '#Dipesan', '#Diterima', '#Harga', '#Nilai'], rows), { flush: true })}
    ${moves.length ? card('Mutasi Stok yang Dibuat', table(['No. Mutasi', 'Item', '#Qty', '#Harga', '#Nilai'], moveRows), { flush: true }) : ''}`;
  sendHtml(c.res, await page(c, { active: 'gr', title: `GR ${gr.gr_number}`, subtitle: gr.po_number, body }));
}

/* ============================== FAKTUR SUPPLIER (AP) ============================== */

async function computeSiMatch(db: Queryable | undefined, siId: string, poId: string | null): Promise<ThreeWayResult> {
  if (!poId) throw new Error('Faktur supplier belum terhubung ke PO.');
  const poItems = (await query(`SELECT id, description, quantity, unit_price FROM purchase_order_items WHERE po_id = $1 ORDER BY sort_order, id`, [poId], db)).rows;
  const receipts = (await query(
    `SELECT gri.po_item_id, gri.quantity_received FROM goods_receipt_items gri JOIN goods_receipts gr ON gr.id = gri.gr_id WHERE gr.po_id = $1 AND gr.status = 'posted'`,
    [poId],
    db
  )).rows;
  const invItems = (await query(`SELECT po_item_id, quantity, unit_price FROM supplier_invoice_items WHERE si_id = $1`, [siId], db)).rows;
  return threeWayMatch({
    po: poItems.map((r: any) => ({ poItemId: r.id, description: r.description, orderedQty: Number(r.quantity), unitPrice: Number(r.unit_price) })),
    receipts: receipts.map((r: any) => ({ poItemId: r.po_item_id, quantity: Number(r.quantity_received) })),
    invoices: invItems.map((r: any) => ({ poItemId: r.po_item_id ?? '', quantity: Number(r.quantity), unitPrice: Number(r.unit_price) })),
  });
}

async function applySiMatch(client: import('pg').PoolClient, siId: string, poId: string | null): Promise<{ result: ThreeWayResult; status: 'matched' | 'variance'; note: string }> {
  const result = await computeSiMatch(client, siId, poId);
  const status: 'matched' | 'variance' = result.status === 'matched' ? 'matched' : 'variance';
  const note = result.notes.length ? result.notes.join(' | ') : 'Cocok: kuantitas & harga sesuai PO dan penerimaan barang.';
  await client.query(`UPDATE supplier_invoices SET status = $2, match_note = $3 WHERE id = $1 AND status IN ('draft','matched','variance')`, [siId, status, note]);
  return { result, status, note };
}

async function siListPage(c: Ctx): Promise<void> {
  const status = c.query.get('status') ?? '';
  const params: unknown[] = [];
  let where = '';
  if (status) {
    params.push(status);
    where = `WHERE si.status = $1`;
  }
  const list = await query(
    `SELECT si.*, s.company_name AS supplier_name, po.po_number, p.project_code
     FROM supplier_invoices si JOIN suppliers s ON s.id = si.supplier_id
     LEFT JOIN purchase_orders po ON po.id = si.po_id LEFT JOIN projects p ON p.id = si.project_id
     ${where} ORDER BY si.created_at DESC LIMIT 200`,
    params
  );
  const rows = list.rows.map((r: any) => {
    const net = Number(r.total) - Number(r.pph);
    const outstanding = Math.max(0, net - Number(r.paid_amount));
    return [
      `<a href="/procurement/supplier-invoices/${esc(r.id)}"><strong>${esc(r.internal_number)}</strong></a><br><span class="small muted">No. supplier: ${esc(r.si_number)}</span>`,
      esc(r.supplier_name),
      r.po_number ? `<a href="/procurement/po/${esc(r.po_id)}">${esc(r.po_number)}</a>` : '—',
      formatDate(isoDate(r.invoice_date)),
      formatDate(isoDate(r.due_date)),
      `<span class="num">${rupiah(net)}</span>`,
      `<span class="num">${rupiah(outstanding)}</span>`,
      badge(r.status),
      `<a class="btn btn-sm" href="/procurement/supplier-invoices/${esc(r.id)}">Detail</a>`,
    ];
  });
  const body = `
    <div class="card-head">
      <form method="get" action="/procurement/supplier-invoices" class="convert-form">
        <select name="status">${[['', 'Semua status'], ['matched', 'Cocok (3-way)'], ['variance', 'Ada selisih'], ['approved', 'Disetujui'], ['partial', 'Dibayar sebagian'], ['paid', 'Lunas'], ['draft', 'Draft']].map(([k, v]) => `<option value="${k}"${k === status ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="small muted">Faktur supplier dibuat dari PO yang sudah ada penerimaan barang. 3-way match membandingkan PO, GR, dan faktur.</span>
    </div>
    ${card('Daftar Faktur Supplier', table(['Faktur Internal', 'Supplier', 'PO', 'Tgl Faktur', 'Jatuh Tempo', '#Neto (total−PPh)', '#Sisa', 'Status', ''], rows, 'Belum ada faktur supplier'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'si', title: 'Faktur Supplier', subtitle: 'Pencatatan utang usaha dan verifikasi 3-way match sebelum pembayaran.', body }));
}

async function siNewPage(c: Ctx): Promise<void> {
  const poId = c.query.get('po_id') ?? '';
  if (!UUID_RE.test(poId)) {
    const pos = await query(
      `SELECT po.id, po.po_number, po.status, po.total, s.company_name AS supplier_name, pr.project_code, pr.name AS project_name
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN projects pr ON pr.id = po.project_id
       WHERE po.status <> 'cancelled' AND EXISTS (SELECT 1 FROM goods_receipts gr WHERE gr.po_id = po.id AND gr.status = 'posted')
       ORDER BY po.created_at DESC LIMIT 100`
    );
    const rows = pos.rows.map((r: any) => [
      `<a href="/procurement/po/${esc(r.id)}"><strong>${esc(r.po_number)}</strong></a>`,
      esc(r.supplier_name),
      r.project_code ? `${esc(r.project_code)} — ${esc(r.project_name)}` : '—',
      `<span class="num">${rupiah(r.total)}</span>`,
      badge(r.status),
      `<a class="btn btn-sm btn-primary" href="/procurement/supplier-invoices/new?po_id=${esc(r.id)}">Catat Faktur</a>`,
    ]);
    const body = `<p class="crumbs"><a href="/procurement/supplier-invoices">← Semua Faktur Supplier</a></p>
      ${card('Pilih PO yang Sudah Diterima Barangnya', table(['PO', 'Supplier', 'Proyek', '#Total', 'Status', 'Aksi'], rows, 'Belum ada PO dengan penerimaan barang (GR) yang diposting.'), { flush: true })}`;
    sendHtml(c.res, await page(c, { active: 'si', title: 'Faktur Supplier Baru', subtitle: 'Pilih PO yang sudah ada penerimaan barangnya untuk dicocokkan 3-way.', body }));
    return;
  }
  const po = (
    await query(
      `SELECT po.*, s.company_name AS supplier_name FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id WHERE po.id = $1`,
      [poId]
    )
  ).rows[0];
  if (!po) throw new Error('PO tidak ditemukan.');
  const items = (await query(`SELECT poi.*, i.code AS master_code FROM purchase_order_items poi LEFT JOIN items i ON i.id = poi.item_id WHERE poi.po_id = $1 ORDER BY poi.sort_order, poi.id`, [poId])).rows;
  const receipts = (await query(
    `SELECT gri.po_item_id, SUM(gri.quantity_received) AS qty FROM goods_receipt_items gri JOIN goods_receipts gr ON gr.id = gri.gr_id WHERE gr.po_id = $1 AND gr.status = 'posted' GROUP BY gri.po_item_id`,
    [poId]
  )).rows;
  const invoiced = (await query(
    `SELECT sii.po_item_id, SUM(sii.quantity) AS qty FROM supplier_invoice_items sii JOIN supplier_invoices si ON si.id = sii.si_id WHERE si.po_id = $1 AND si.status <> 'cancelled' GROUP BY sii.po_item_id`,
    [poId]
  )).rows;
  const receivedMap = new Map(receipts.map((r: any) => [r.po_item_id, Number(r.qty)]));
  const invoicedMap = new Map(invoiced.map((r: any) => [r.po_item_id, Number(r.qty)]));
  if (![...receivedMap.values()].some((v) => v > 0)) throw new Error('Belum ada penerimaan barang (GR) yang diposting untuk PO ini. Posting GR terlebih dahulu.');
  const settings = await getSettings();
  const s = settings;
  const rows = items
    .map((it: any) => {
      const received = receivedMap.get(it.id) ?? 0;
      const inv = invoicedMap.get(it.id) ?? 0;
      const billable = Math.max(0, received - inv);
      return `<tr>
        <td>${esc(it.master_code ?? it.item_code ?? '—')}<br><strong>${esc(it.description)}</strong></td>
        <td class="num">${formatQty(received)}</td>
        <td class="num">${formatQty(inv)}</td>
        <td class="num">${formatQty(Math.max(0, Number(it.quantity) - received))}</td>
        <td>${esc(it.unit)}</td>
        <td><input type="number" name="qty_${esc(it.id)}" min="0" step="0.001" value="${billable > 0 ? billable : 0}" style="width:90px"></td>
        <td><input type="number" name="price_${esc(it.id)}" min="0" step="1" value="${esc(it.unit_price)}" style="width:120px"></td>
      </tr>`;
    })
    .join('');
  const body = `
    <p class="crumbs"><a href="/procurement/po/${esc(po.id)}">← Kembali ke PO ${esc(po.po_number)}</a></p>
    <section class="card">
      <h2>Catat Faktur Supplier — PO ${esc(po.po_number)} (${esc(po.supplier_name)})</h2>
      <form method="post" action="/procurement/supplier-invoices" class="stack">
        <input type="hidden" name="po_id" value="${esc(po.id)}">
        <div class="grid-3">
          ${field('Nomor faktur supplier *', '<input type="text" name="si_number" required placeholder="mis. INV/SUP/2026/001">')}
          ${field('Tanggal faktur *', `<input type="date" name="invoice_date" required value="${todayIso()}">`)}
          ${field('Jatuh tempo *', `<input type="date" name="due_date" required value="${addDays(new Date(), s.invoiceDueDays)}">`)}
        </div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Item</th><th class="num">Diterima (GR)</th><th class="num">Sudah ditagih</th><th class="num">Sisa diterima</th><th>Satuan</th><th>Qty ditagih</th><th>Harga satuan (Rp)</th></tr></thead><tbody>${rows}</tbody></table></div>
        <div class="grid-2">
          ${field('PPN masukan (%)', `<input type="number" name="ppn_rate" min="0" max="100" step="0.01" value="${esc(po.ppn_rate)}">`)}
          ${field('PPh 23 dipotong (%)', `<input type="number" name="pph_rate" min="0" max="100" step="0.01" value="${esc(s.pphRate)}">`)}
        </div>
        ${field('Catatan', '<input type="text" name="notes" placeholder="mis. faktur pajak menyusul">')}
        <p class="small muted">Jika harga/qty faktur berbeda dari PO atau penerimaan, sistem menandai selisih dan persetujuan wajib disertai alasan override.</p>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan &amp; Verifikasi 3-Way Match</button></div>
      </form>
    </section>`;
  sendHtml(c.res, await page(c, { active: 'si', title: 'Faktur Supplier Baru', subtitle: `PO ${po.po_number} · ${po.supplier_name}`, body }));
}

async function siDetailPage(c: Ctx, siId: string): Promise<void> {
  const si = (
    await query(
      `SELECT si.*, s.company_name AS supplier_name, po.po_number, p.project_code, p.name AS project_name
       FROM supplier_invoices si JOIN suppliers s ON s.id = si.supplier_id
       LEFT JOIN purchase_orders po ON po.id = si.po_id LEFT JOIN projects p ON p.id = si.project_id WHERE si.id = $1`,
      [siId]
    )
  ).rows[0];
  if (!si) throw new Error('Faktur supplier tidak ditemukan.');
  const items = (await query(`SELECT sii.*, poi.description AS po_desc FROM supplier_invoice_items sii LEFT JOIN purchase_order_items poi ON poi.id = sii.po_item_id WHERE sii.si_id = $1 ORDER BY sii.id`, [siId])).rows;
  const payments = (await query(`SELECT * FROM supplier_payments WHERE si_id = $1 ORDER BY payment_date, created_at`, [siId])).rows;
  let match: ThreeWayResult | null = null;
  if (si.po_id) {
    try {
      match = await computeSiMatch(undefined, siId, si.po_id);
    } catch {
      match = null;
    }
  }
  const netPayable = Number(si.total) - Number(si.pph);
  const outstanding = Math.max(0, netPayable - Number(si.paid_amount));
  const canMatch = ['draft', 'matched', 'variance'].includes(si.status);
  const canApprove = ['matched', 'variance'].includes(si.status);

  const itemRows = items.map((it: any, i: number) => [
    String(i + 1),
    `<strong>${esc(it.description)}</strong>`,
    `<span class="num">${formatQty(it.quantity)}</span>`,
    `<span class="num">${rupiah(it.unit_price)}</span>`,
    `<span class="num">${rupiah(it.total_price)}</span>`,
  ]);

  const matchRows = match
    ? match.lines.map((l) => [
        `<strong>${esc(l.description)}</strong>`,
        `<span class="num">${formatQty(l.orderedQty)}</span>`,
        `<span class="num">${formatQty(l.receivedQty)}</span>`,
        `<span class="num">${formatQty(l.invoicedQty)}</span>`,
        `<span class="num">${rupiah(l.poUnitPrice)}</span>`,
        `<span class="num">${l.invoiceUnitPrice != null ? rupiah(l.invoiceUnitPrice) : '—'}</span>`,
        l.status === 'matched' ? badge('matched') : l.status === 'not_invoiced' ? badge('pending') : badge('variance'),
        `<span class="small">${esc(l.notes.join('; ') || '—')}</span>`,
      ])
    : [];

  const actions: string[] = [];
  if (canMatch && canPerm(c, 'si:match')) {
    actions.push(postButton(c, `/procurement/supplier-invoices/${siId}/match`, 'Verifikasi Ulang 3-Way Match', { cls: 'btn-primary' }));
  }
  const approveForm =
    canApprove && canPerm(c, 'si:approve')
      ? `<section class="card"><h2>Persetujuan Faktur</h2>
          ${si.status === 'variance' ? `<div class="callout callout-warn">Terdapat selisih hasil 3-way match. Persetujuan atas selisih adalah <strong>red line</strong> Finance/Owner dan wajib mencantumkan alasan override.</div>` : `<div class="callout callout-info">Faktur cocok dengan PO dan penerimaan barang. Menyetujui akan memposting jurnal: Dr GR/IR (subtotal), Dr PPN Masukan, Cr Utang Usaha (neto), Cr PPh 23 Terutang.</div>`}
          <form method="post" action="/procurement/supplier-invoices/${esc(siId)}/approve" class="stack">
            ${si.status === 'variance' ? field('Alasan override selisih *', '<textarea name="override_reason" rows="2" required placeholder="mis. harga disepakati naik karena perubahan spesifikasi, disetujui Owner"></textarea>') : ''}
            <div class="form-actions"><button class="btn btn-primary" type="submit" data-confirm="Setujui faktur supplier ini dan posting jurnal?">${si.status === 'variance' ? 'Setujui dengan Override' : 'Setujui Faktur &amp; Posting Jurnal'}</button></div>
          </form>
        </section>`
      : '';

  const payForm =
    ['approved', 'partial'].includes(si.status) && canPerm(c, 'ap:pay') && outstanding > 0
      ? `<section class="card"><h2>Catat Pembayaran Supplier</h2>
          <form method="post" action="/procurement/supplier-invoices/${esc(siId)}/pay" class="stack">
            <div class="grid-3">
              ${field('Tanggal bayar *', `<input type="date" name="payment_date" required value="${todayIso()}">`)}
              ${field('Jumlah (Rp) *', `<input type="number" name="amount" min="1" max="${outstanding}" step="1" required value="${outstanding}">`, `Sisa utang neto: ${rupiah(outstanding)}`)}
              ${field('Metode', '<select name="method"><option value="transfer">Transfer bank</option><option value="tunai">Tunai</option><option value="giro">Giro</option></select>')}
            </div>
            <div class="grid-2">
              ${field('Referensi', '<input type="text" name="reference" placeholder="No. bukti transfer / cek / giro">')}
              ${field('Catatan', '<input type="text" name="notes">')}
            </div>
            <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Pembayaran &amp; Jurnal</button></div>
          </form>
        </section>`
      : '';

  const payRows = payments.map((p: any) => [
    `<code>${esc(p.payment_number)}</code>`,
    formatDate(isoDate(p.payment_date)),
    esc(p.method ?? '—'),
    esc(p.reference ?? '—'),
    `<span class="num">${rupiah(p.amount)}</span>`,
  ]);

  const body = `
    <p class="crumbs"><a href="/procurement/supplier-invoices">← Semua Faktur Supplier</a></p>
    ${card(
      `Faktur Supplier ${si.internal_number}`,
      `${infoList([
        ['Status', badge(si.status)],
        ['No. faktur supplier', `<strong>${esc(si.si_number)}</strong>`],
        ['Supplier', esc(si.supplier_name)],
        ['PO', si.po_id ? `<a href="/procurement/po/${esc(si.po_id)}">${esc(si.po_number)}</a>` : '—'],
        ['Proyek', si.project_id ? `<a href="/projects/${esc(si.project_id)}">${esc(si.project_code)} — ${esc(si.project_name)}</a>` : '—'],
        ['Tanggal faktur', formatDate(isoDate(si.invoice_date))],
        ['Jatuh tempo', formatDate(isoDate(si.due_date))],
        ['Subtotal (DPP)', rupiah(si.subtotal)],
        ['PPN masukan', `${formatPercent(si.ppn_rate)} → ${rupiah(si.ppn)}`],
        ['PPh 23 dipotong', `${formatPercent(si.pph_rate)} → ${rupiah(si.pph)}`],
        ['Total bruto (subtotal+PPN)', rupiah(si.total)],
        ['Utang neto (total−PPh)', `<strong>${rupiah(netPayable)}</strong>`],
        ['Sudah dibayar', rupiah(si.paid_amount)],
        ['Sisa utang', `<strong>${rupiah(outstanding)}</strong>`],
        ['Catatan', esc(si.notes ?? '—')],
        ['Disetujui', si.approved_at ? formatDateTime(si.approved_at) : '—'],
      ])}`,
      { actions: actions.join('') }
    )}
    ${card('Item Faktur', table(['#', 'Uraian', '#Qty', '#Harga Satuan', '#Jumlah'], itemRows), { flush: true })}
    ${match ? card(
      'Hasil 3-Way Match (PO vs Penerimaan vs Faktur)',
      `${match.status === 'matched' ? '<div class="callout callout-info">Semua baris cocok.</div>' : `<div class="callout callout-warn"><strong>Selisih terdeteksi:</strong> ${esc(match.notes.join(' | '))}</div>`}
       ${table(['Item', '#PO', '#Diterima', '#Ditagih', '#Harga PO', '#Harga Faktur', 'Hasil', 'Catatan'], matchRows)}
       ${si.match_note ? `<p class="small muted" style="margin-top:8px">Catatan tersimpan: ${esc(si.match_note)}</p>` : ''}`
    ) : ''}
    ${approveForm}
    ${payForm}
    ${payments.length ? card('Riwayat Pembayaran Supplier', table(['No. Pembayaran', 'Tanggal', 'Metode', 'Referensi', '#Jumlah'], payRows), { flush: true }) : ''}`;
  sendHtml(c.res, await page(c, { active: 'si', title: `Faktur ${si.internal_number}`, subtitle: `${si.supplier_name} · ${si.si_number}`, body }));
}

/* ============================== ROUTES ============================== */

export const procurementRoutes: Route[] = [
  // --- PR ---
  { method: 'GET', path: '/procurement/pr', handler: (c) => prListPage(c) },
  { method: 'POST', path: '/procurement/pr/agent', perm: 'pr:create', handler: async (c) => {
      const projectId = inputTrim(c, 'project_id');
      const p = (
        await query(
          `SELECT p.id, s.structure_type, s.width_m, s.length_m, s.height_m FROM projects p JOIN surveys s ON s.id = p.survey_id WHERE p.id = $1`,
          [projectId]
        )
      ).rows[0];
      if (!p) throw new Error('Pilih proyek yang memiliki data survei.');
      let out;
      try {
        out = runProcurement(
          { projectId: p.id, structureType: p.structure_type, widthM: Number(p.width_m), lengthM: Number(p.length_m), heightM: Number(p.height_m), quantity: 1 },
          agentCtx(c)
        );
      } catch (err) {
        throw new Error(err instanceof Error ? err.message : 'AG-06 gagal membuat draft PR.');
      }
      const draft = out.prDraft;
      if (!draft || !draft.items.length) throw new Error('AG-06 tidak menghasilkan item kebutuhan.');
      const prNumber = await nextDoc('PR');
      const prId = await withTx(async (client) => {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO purchase_requests (pr_number, project_id, needed_date, notes, status, created_by) VALUES ($1,$2,$3,$4,'submitted',$5) RETURNING id`,
          [prNumber, p.id, addDays(new Date(), 7), `Draft AG-06: ${draft.justification}`, c.user.id]
        );
        let order = 0;
        for (const it of draft.items) {
          const master = (await client.query<{ id: string }>(`SELECT id FROM items WHERE upper(code) = upper($1) LIMIT 1`, [it.itemCode])).rows[0];
          await client.query(
            `INSERT INTO purchase_request_items (pr_id, item_id, item_code, description, quantity, unit, est_unit_price, est_total, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [ins.rows[0].id, master?.id ?? null, it.itemCode, it.description, it.quantity, it.unit, Math.round(it.unitEstimate), Math.round(it.quantity * it.unitEstimate), order++]
          );
        }
        return ins.rows[0].id;
      });
      await recordAudit({ ...out.audit, entityType: 'purchase_request', entityId: prId, newValues: { ...out.audit.newValues, pr_number: prNumber } });
      flashRedirect(c.res, `/procurement/pr/${prId}`, `Draft PR ${prNumber} dibuat oleh AG-06 (${draft.items.length} item).${out.warnings.length ? ` Catatan: ${out.warnings.join(' ')}` : ''}`, out.warnings.length ? 'warn' : 'ok');
    } },
  { method: 'GET', path: '/procurement/pr/:id', handler: (c) => prDetailPage(c, c.params.id) },
  { method: 'POST', path: '/procurement/pr/:id/approve', perm: 'pr:approve', handler: async (c) => {
      const r = await query(`SELECT id, status FROM purchase_requests WHERE id = $1`, [c.params.id]);
      if (!r.rows[0]) throw new Error('Purchase Request tidak ditemukan.');
      if (!['draft', 'submitted'].includes(r.rows[0].status)) throw new Error('PR tidak dalam status menunggu persetujuan.');
      await query(`UPDATE purchase_requests SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [c.params.id, c.user.id]);
      await recordAudit(humanAudit(c.user, 'approve_pr', 'purchase_request', c.params.id, { oldValues: { status: r.rows[0].status }, newValues: { status: 'approved' }, policyCheck: 'RED_LINE', ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/procurement/pr/${c.params.id}`, 'PR disetujui. Terbitkan PO ke supplier.', 'ok');
    } },
  { method: 'POST', path: '/procurement/pr/:id/reject', perm: 'pr:approve', handler: async (c) => {
      const r = await query(`SELECT id, status FROM purchase_requests WHERE id = $1`, [c.params.id]);
      if (!r.rows[0]) throw new Error('Purchase Request tidak ditemukan.');
      if (!['draft', 'submitted'].includes(r.rows[0].status)) throw new Error('PR tidak dapat ditolak pada status ini.');
      await query(`UPDATE purchase_requests SET status = 'rejected' WHERE id = $1`, [c.params.id]);
      await recordAudit(humanAudit(c.user, 'reject_pr', 'purchase_request', c.params.id, { oldValues: { status: r.rows[0].status }, newValues: { status: 'rejected' }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/procurement/pr/${c.params.id}`, 'PR ditolak.', 'ok');
    } },
  { method: 'POST', path: '/projects/:id/pr', perm: 'pr:create', handler: async (c) => {
      const p = (await query(`SELECT id, project_code FROM projects WHERE id = $1`, [c.params.id])).rows[0];
      if (!p) throw new Error('Proyek tidak ditemukan.');
      const boms = (
        await query(
          `SELECT b.*, i.code AS master_code, i.name AS master_name, i.unit AS master_unit, i.cost_price
           FROM bom_items b LEFT JOIN items i ON i.id = b.item_id WHERE b.project_id = $1 AND b.status = 'approved' ORDER BY b.created_at, b.id`,
          [p.id]
        )
      ).rows;
      if (!boms.length) throw new Error('Belum ada BOM yang disetujui untuk proyek ini.');
      // Ambil kuantitas final dari penawaran yang tidak ditolak (utamakan accepted/approved),
      // atau estimasi terkonversi terakhir, agar PR mengikuti qty di penawaran — bukan qty BOM awal
      // yang mungkin sudah direvisi saat estimasi/penawaran.
      const quote = (
        await query(
          `SELECT id FROM quotes WHERE project_id = $1 AND status NOT IN ('rejected','expired')
           ORDER BY CASE status WHEN 'accepted' THEN 0 WHEN 'approved' THEN 1 WHEN 'sent' THEN 2 WHEN 'pending_approval' THEN 3 ELSE 4 END, created_at DESC LIMIT 1`,
          [p.id]
        )
      ).rows[0];
      type SourceLine = { item_id: string | null; description: string; quantity: number; unit: string | null };
      let sourceLines: SourceLine[] = [];
      if (quote) {
        sourceLines = (
          await query(`SELECT item_id, description, quantity, unit FROM quote_items WHERE quote_id = $1 ORDER BY sort_order, id`, [quote.id])
        ).rows.map((r: any) => ({ item_id: r.item_id ?? null, description: String(r.description ?? ''), quantity: Number(r.quantity), unit: r.unit ?? null }));
      } else {
        const est = (
          await query(`SELECT id FROM estimates WHERE project_id = $1 AND status = 'converted' ORDER BY created_at DESC LIMIT 1`, [p.id])
        ).rows[0];
        if (est) {
          sourceLines = (
            await query(`SELECT item_id, description, quantity, unit FROM estimate_lines WHERE estimate_id = $1 AND line_type = 'material' ORDER BY sort_order, id`, [est.id])
          ).rows.map((r: any) => ({ item_id: r.item_id ?? null, description: String(r.description ?? ''), quantity: Number(r.quantity), unit: r.unit ?? null }));
        }
      }
      const baseDesc = (s: unknown) => String(s ?? '').split(' — ')[0].trim().toLowerCase();
      const sourceMatch = (b: any): SourceLine | undefined => {
        const byId = b.item_id ? sourceLines.find((l) => l.item_id && l.item_id === b.item_id) : undefined;
        if (byId) return byId;
        return sourceLines.find((l) => {
          const d = baseDesc(l.description);
          return d !== '' && (d === baseDesc(b.description) || d === baseDesc(b.master_name));
        });
      };
      const prNumber = await nextDoc('PR');
      const prId = await withTx(async (client) => {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO purchase_requests (pr_number, project_id, needed_date, notes, status, created_by) VALUES ($1,$2,$3,$4,'submitted',$5) RETURNING id`,
          [prNumber, p.id, addDays(new Date(), 7), `Kebutuhan material dari BOM proyek ${p.project_code}`, c.user.id]
        );
        let order = 0;
        for (const b of boms) {
          const src = sourceMatch(b);
          const qty = src ? src.quantity : Number(b.quantity);
          if (!(qty > 0)) continue;
          const unit = src?.unit || b.master_unit || b.unit || 'unit';
          const est = Math.round(Number(b.cost_price ?? b.unit_price ?? 0));
          await client.query(
            `INSERT INTO purchase_request_items (pr_id, item_id, item_code, description, quantity, unit, est_unit_price, est_total, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [ins.rows[0].id, b.item_id ?? null, b.master_code ?? b.item_code ?? null, b.master_name ?? b.description ?? b.item_code ?? 'Material', qty, unit, est, Math.round(qty * est), order++]
          );
        }
        return ins.rows[0].id;
      });
      await recordAudit(humanAudit(c.user, 'create_pr', 'purchase_request', prId, { newValues: { pr_number: prNumber, project_id: p.id, lines: boms.length }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/procurement/pr/${prId}`, `Purchase Request ${prNumber} dibuat dari BOM (${boms.length} item). Menunggu persetujuan Owner.`, 'ok');
    } },

  // --- PO ---
  { method: 'GET', path: '/procurement/po', handler: (c) => poListPage(c) },
  { method: 'POST', path: '/procurement/po', perm: 'po:create', handler: async (c) => {
      const prId = inputTrim(c, 'pr_id');
      const pr = (await query(`SELECT * FROM purchase_requests WHERE id = $1`, [prId])).rows[0];
      if (!pr) throw new Error('Purchase Request tidak ditemukan.');
      if (pr.status !== 'approved') throw new Error('PR harus disetujui sebelum diterbitkan PO.');
      const dup = await query(`SELECT po_number FROM purchase_orders WHERE pr_id = $1 AND status <> 'cancelled'`, [prId]);
      if (dup.rows[0]) throw new Error(`PR ini sudah diterbitkan menjadi PO ${dup.rows[0].po_number}.`);
      const supplierId = inputTrim(c, 'supplier_id');
      const supplier = (await query(`SELECT id, company_name FROM suppliers WHERE id = $1 AND is_active = true`, [supplierId])).rows[0];
      if (!supplier) throw new Error('Supplier wajib dipilih.');
      const items = (await query(`SELECT * FROM purchase_request_items WHERE pr_id = $1 ORDER BY sort_order, id`, [prId])).rows;
      if (!items.length) throw new Error('PR tidak memiliki item.');
      const settings = await getSettings();
      const ppnRate = Math.min(100, Math.max(0, inputNum(c, 'ppn_rate', settings.ppnRate)));
      const prices: Array<{ it: any; price: number; total: number }> = [];
      let subtotal = 0;
      for (const it of items) {
        const price = inputMoney(c, `price_${it.id}`, 0);
        if (price <= 0) throw new Error(`Harga satuan untuk "${it.description}" wajib diisi (> 0).`);
        const total = Math.round(Number(it.quantity) * price);
        subtotal += total;
        prices.push({ it, price, total });
      }
      const ppn = Math.round((subtotal * ppnRate) / 100);
      const total = subtotal + ppn;
      const orderDate = inputDate(c, 'order_date', todayIso())!;
      const expectedDate = inputDate(c, 'expected_date', null);
      const poNumber = await nextDoc('PO');
      const poId = await withTx(async (client) => {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO purchase_orders (po_number, pr_id, project_id, supplier_id, order_date, expected_date, subtotal, ppn_rate, ppn, total, terms, notes, status, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending_approval',$13) RETURNING id`,
          [poNumber, prId, pr.project_id, supplier.id, orderDate, expectedDate, subtotal, ppnRate, ppn, total, inputTrim(c, 'terms') || settings.defaultTerms, inputTrim(c, 'notes') || null, c.user.id]
        );
        let order = 0;
        for (const p of prices) {
          await client.query(
            `INSERT INTO purchase_order_items (po_id, item_id, item_code, description, quantity, unit, unit_price, total_price, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [ins.rows[0].id, p.it.item_id ?? null, p.it.item_code ?? null, p.it.description, p.it.quantity, p.it.unit, p.price, p.total, order++]
          );
        }
        return ins.rows[0].id;
      });
      await recordAudit(humanAudit(c.user, 'create_po', 'purchase_order', poId, { newValues: { po_number: poNumber, supplier: supplier.company_name, subtotal, total }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/procurement/po/${poId}`, `PO ${poNumber} dibuat untuk ${supplier.company_name} (${rupiah(total)}). Menunggu persetujuan Owner.`, 'ok');
    } },
  { method: 'GET', path: '/procurement/po/:id', handler: (c) => poDetailPage(c, c.params.id) },
  { method: 'GET', path: '/procurement/po/:id/print', handler: (c) => poPrintRoute(c) },
  { method: 'POST', path: '/procurement/po/:id/approve', perm: 'po:approve', handler: async (c) => {
      const po = (await query(`SELECT id, status, project_id, subtotal, total, po_number FROM purchase_orders WHERE id = $1`, [c.params.id])).rows[0];
      if (!po) throw new Error('Purchase Order tidak ditemukan.');
      if (po.status !== 'pending_approval') throw new Error('PO tidak dalam status menunggu persetujuan.');
      await query(`UPDATE purchase_orders SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [po.id, c.user.id]);
      await recordAudit(humanAudit(c.user, 'approve_po', 'purchase_order', po.id, { oldValues: { status: 'pending_approval' }, newValues: { status: 'approved', total: Number(po.total) }, policyCheck: 'RED_LINE', ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/procurement/po/${po.id}`, 'PO disetujui Owner. Kirim ke supplier atau lanjutkan penerimaan barang.', 'ok');
    } },
  { method: 'POST', path: '/procurement/po/:id/send', perm: 'po:send', handler: async (c) => {
      const po = (
        await query(
          `SELECT po.*, s.company_name AS supplier_name, s.email AS supplier_email FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id WHERE po.id = $1`,
          [c.params.id]
        )
      ).rows[0];
      if (!po) throw new Error('Purchase Order tidak ditemukan.');
      if (!['approved', 'sent'].includes(po.status)) throw new Error('PO harus disetujui sebelum dikirim.');
      const settings = await getSettings();
      let msg = 'PO ditandai terkirim.';
      let type: 'ok' | 'warn' = 'ok';
      if (po.supplier_email) {
        const text = [
          `Yth. ${po.supplier_name},`,
          `Bersama ini kami sampaikan Purchase Order No. ${po.po_number} tanggal ${formatDate(isoDate(po.order_date))}.`,
          `Nilai pesanan: ${rupiah(po.subtotal)} (DPP) + PPN ${rupiah(po.ppn)} = ${rupiah(po.total)}.`,
          po.expected_date ? `Perkiraan pengiriman: ${formatDate(isoDate(po.expected_date))}.` : '',
          `Mohon konfirmasi ketersediaan dan cantumkan nomor PO pada surat jalan & faktur.`,
          '',
          `Hormat kami,`,
          settings.companyName,
          settings.address,
          `WA ${settings.phone} · ${settings.email}`,
        ]
          .filter((l) => l !== '')
          .join('\n');
        const mail = await sendMail({ to: po.supplier_email, subject: `Purchase Order ${po.po_number} — ${settings.companyName}`, text, referenceType: 'purchase_order', referenceId: po.id, sentBy: c.user.id });
        if (mail.ok) msg = `PO ditandai terkirim dan email terkirim ke ${po.supplier_email}.`;
        else if (mail.skipped) {
          msg = 'PO ditandai terkirim. Email dilewati karena SMTP belum dikonfigurasi — kirim manual atau lengkapi .env.';
          type = 'warn';
        } else {
          msg = `PO ditandai terkirim, tetapi email gagal: ${mail.error}`;
          type = 'warn';
        }
      } else {
        msg = 'PO ditandai terkirim. Supplier belum memiliki email — kirim manual/WhatsApp.';
        type = 'warn';
      }
      await query(`UPDATE purchase_orders SET status = 'sent', sent_at = COALESCE(sent_at, now()) WHERE id = $1`, [po.id]);
      await recordAudit(humanAudit(c.user, 'send_po', 'purchase_order', po.id, { newValues: { status: 'sent', email: po.supplier_email ?? null }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/procurement/po/${po.id}`, msg, type);
    } },

  // --- GR ---
  { method: 'GET', path: '/procurement/gr', handler: (c) => grListPage(c) },
  { method: 'GET', path: '/procurement/gr/new', perm: 'gr:create', handler: (c) => grNewPage(c) },
  { method: 'POST', path: '/procurement/gr', perm: 'gr:create', handler: async (c) => {
      const poId = inputTrim(c, 'po_id');
      const po = (await query(`SELECT * FROM purchase_orders WHERE id = $1`, [poId])).rows[0];
      if (!po) throw new Error('PO tidak ditemukan.');
      if (!['approved', 'sent', 'partially_received'].includes(po.status)) throw new Error('PO belum disetujui/dikirim atau sudah diterima seluruhnya.');
      const items = (await query(`SELECT * FROM purchase_order_items WHERE po_id = $1 ORDER BY sort_order, id`, [poId])).rows;
      const receiptDate = inputDate(c, 'receipt_date', todayIso())!;
      const lines: Array<{ it: any; qty: number }> = [];
      for (const it of items) {
        const qty = inputNum(c, `qty_${it.id}`, 0);
        if (qty < 0) throw new Error('Kuantitas tidak boleh negatif.');
        const remaining = Number(it.quantity) - Number(it.received_qty);
        if (qty > remaining + 0.0005) throw new Error(`Kuantitas diterima untuk "${it.description}" melebihi sisa pesanan (${remaining}).`);
        if (qty > 0) lines.push({ it, qty: Math.round(qty * 1000) / 1000 });
      }
      if (!lines.length) throw new Error('Isi minimal satu kuantitas penerimaan.');
      const receiveTarget = inputTrim(c, 'receive_target') === 'site' ? 'site' : 'warehouse';
      const grNumber = await nextDoc('GR');
      let grWarehouseId: string | null = null;
      const grResult = await withTx(async (client) => {
        let siteName: string | null = null;
        if (receiveTarget === 'site') {
          if (!po.project_id) throw new Error('PO belum terhubung ke proyek — penerimaan langsung di lokasi proyek tidak tersedia.');
          const project = (await client.query(`SELECT id, project_code, name, location FROM projects WHERE id = $1`, [po.project_id])).rows[0];
          if (!project) throw new Error('Proyek tidak ditemukan.');
          const siteWh = await ensureProjectSiteWarehouse(client, project);
          grWarehouseId = siteWh.id;
          siteName = siteWh.name;
        }
        const ins = await client.query<{ id: string }>(
          `INSERT INTO goods_receipts (gr_number, po_id, project_id, supplier_id, warehouse_id, receipt_date, notes, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,'draft',$8) RETURNING id`,
          [grNumber, po.id, po.project_id, po.supplier_id, grWarehouseId, receiptDate, inputTrim(c, 'notes') || null, c.user.id]
        );
        for (const l of lines) {
          await client.query(
            `INSERT INTO goods_receipt_items (gr_id, po_item_id, item_id, item_code, description, quantity_ordered, quantity_received, unit, unit_price) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [ins.rows[0].id, l.it.id, l.it.item_id ?? null, l.it.item_code ?? null, l.it.description, l.it.quantity, l.qty, l.it.unit, l.it.unit_price]
          );
        }
        return { grId: ins.rows[0].id, siteName };
      });
      await recordAudit(humanAudit(c.user, 'create_gr', 'goods_receipt', grResult.grId, { newValues: { gr_number: grNumber, po_id: po.id, lines: lines.length, receive_target: receiveTarget, warehouse_id: grWarehouseId }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/procurement/gr/${grResult.grId}`, `Draft GR ${grNumber} dibuat${grResult.siteName ? ` (tujuan: ${grResult.siteName})` : ''}. Tinjau lalu posting untuk menambah stok & jurnal.`, 'ok');
    } },
  { method: 'GET', path: '/procurement/gr/:id', handler: (c) => grDetailPage(c, c.params.id) },
  { method: 'POST', path: '/procurement/gr/:id/post', perm: 'gr:post', handler: async (c) => {
      const result = await withTx(async (client) => {
        const grRes = await client.query(`SELECT * FROM goods_receipts WHERE id = $1 FOR UPDATE`, [c.params.id]);
        const gr = grRes.rows[0];
        if (!gr) throw new Error('Penerimaan barang tidak ditemukan.');
        if (gr.status !== 'draft') throw new Error('GR ini sudah diposting.');
        const items = (await client.query(`SELECT * FROM goods_receipt_items WHERE gr_id = $1 ORDER BY id`, [gr.id])).rows;
        if (!items.length) throw new Error('GR tidak memiliki item.');
        // Serialisasi posting semua GR untuk PO yang sama, termasuk draf lama.
        const po = (await client.query(
          'SELECT project_id, status FROM purchase_orders WHERE id = $1 FOR UPDATE', [gr.po_id]
        )).rows[0];
        if (!po || !['approved', 'sent', 'partially_received'].includes(po.status)) {
          throw new Error('PO sudah ditutup atau belum siap menerima barang.');
        }
        gr.project_id ??= po.project_id;
        const receiptDate = isoDate(gr.receipt_date);
        let destName = 'gudang utama';
        if (gr.warehouse_id) {
          const wh = (await client.query(`SELECT name FROM warehouses WHERE id = $1`, [gr.warehouse_id])).rows[0];
          if (!wh) throw new Error('Gudang tujuan penerimaan tidak ditemukan.');
          destName = wh.name;
        }
        let subtotal = 0;
        for (const it of items) {
          if (!it.item_id) throw new Error(`Item "${it.description}" belum terhubung ke master item. Lengkapi master item atau buat GR ulang.`);
          const qty = Number(it.quantity_received);
          const price = Number(it.unit_price);
          if (!Number.isFinite(qty) || qty <= 0) throw new Error('Jumlah penerimaan harus positif.');
          const updated = await client.query(
            `UPDATE purchase_order_items SET received_qty = received_qty + $2
             WHERE id = $1 AND po_id = $3 AND item_id = $4 AND received_qty + $2 <= quantity`,
            [it.po_item_id, qty, gr.po_id, it.item_id]
          );
          if (updated.rowCount !== 1) throw new Error('Baris PO tidak cocok atau jumlah melebihi sisa pesanan.');
          await insertStockMove(client, {
            itemId: it.item_id,
            warehouseId: gr.warehouse_id ?? undefined,
            projectId: gr.project_id,
            moveType: 'in',
            quantity: qty,
            unitCost: price,
            referenceType: 'goods_receipt',
            referenceId: gr.id,
            moveDate: receiptDate,
            notes: `GR ${gr.gr_number}`,
            userId: c.user.id,
          });
          subtotal += Math.round(qty * price);
        }
        if (subtotal <= 0) throw new Error('Nilai penerimaan nol — periksa kuantitas & harga.');
        await postJournal(client, {
          entryDate: receiptDate,
          description: `Penerimaan barang ${gr.gr_number}`,
          lines: goodsReceiptJournal({ subtotal, gr_number: gr.gr_number }),
          referenceType: 'goods_receipt',
          referenceId: gr.id,
          projectId: gr.project_id,
          userId: c.user.id,
        });
        await client.query(`UPDATE goods_receipts SET status = 'posted', received_by = $2 WHERE id = $1`, [gr.id, c.user.id]);
        const poItems = (await client.query(`SELECT quantity, received_qty FROM purchase_order_items WHERE po_id = $1`, [gr.po_id])).rows;
        const all = poItems.every((pi: any) => Number(pi.received_qty) >= Number(pi.quantity) - 0.0005);
        const any = poItems.some((pi: any) => Number(pi.received_qty) > 0.0005);
        const newStatus = all ? 'received' : any ? 'partially_received' : 'sent';
        await client.query(`UPDATE purchase_orders SET status = $2 WHERE id = $1 AND status IN ('approved','sent','partially_received')`, [gr.po_id, newStatus]);
        await recordAudit(humanAudit(c.user, 'post_gr', 'goods_receipt', c.params.id, { newValues: { subtotal, gr_number: gr.gr_number, destination: destName }, ipAddress: c.ip, userAgent: c.ua }), client);
        return { subtotal, grNumber: gr.gr_number, projectId: gr.project_id, destName };
      });
      flashRedirect(c.res, `/procurement/gr/${c.params.id}`, `GR ${result.grNumber} diposting: stok bertambah di ${result.destName}, jurnal Dr Persediaan / Cr GR-IR ${rupiah(result.subtotal)}.`, 'ok');
    } },

  // --- Faktur Supplier ---
  { method: 'GET', path: '/procurement/supplier-invoices', handler: (c) => siListPage(c) },
  { method: 'GET', path: '/procurement/supplier-invoices/new', perm: 'si:create', handler: (c) => siNewPage(c) },
  { method: 'POST', path: '/procurement/supplier-invoices', perm: 'si:create', handler: async (c) => {
      const poId = inputTrim(c, 'po_id');
      const po = (await query(`SELECT * FROM purchase_orders WHERE id = $1`, [poId])).rows[0];
      if (!po) throw new Error('PO tidak ditemukan.');
      const siNumber = inputTrim(c, 'si_number');
      if (!siNumber) throw new Error('Nomor faktur supplier wajib diisi.');
      const poItems = (await query(`SELECT * FROM purchase_order_items WHERE po_id = $1 ORDER BY sort_order, id`, [poId])).rows;
      const invoiceDate = inputDate(c, 'invoice_date', todayIso())!;
      const dueDate = inputDate(c, 'due_date', addDays(new Date(), 14))!;
      const lines: Array<{ it: any; qty: number; price: number; total: number }> = [];
      let subtotal = 0;
      for (const it of poItems) {
        const qty = inputNum(c, `qty_${it.id}`, 0);
        if (qty < 0) throw new Error('Kuantitas tidak boleh negatif.');
        const price = inputMoney(c, `price_${it.id}`, Number(it.unit_price));
        if (qty > 0) {
          if (price < 0) throw new Error('Harga tidak valid.');
          const total = Math.round(qty * price);
          subtotal += total;
          lines.push({ it, qty: Math.round(qty * 1000) / 1000, price, total });
        }
      }
      if (!lines.length) throw new Error('Isi minimal satu kuantitas yang ditagihkan.');
      const ppnRate = Math.min(100, Math.max(0, inputNum(c, 'ppn_rate', Number(po.ppn_rate))));
      const pphRate = Math.min(100, Math.max(0, inputNum(c, 'pph_rate', 2)));
      const ppn = Math.round((subtotal * ppnRate) / 100);
      const pph = Math.round((subtotal * pphRate) / 100);
      const totalGross = subtotal + ppn;
      const internalNumber = await nextDoc('SI');
      const siId = await withTx(async (client) => {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO supplier_invoices (internal_number, si_number, supplier_id, po_id, project_id, invoice_date, due_date, subtotal, ppn_rate, ppn, pph_rate, pph, total, status, notes, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'draft',$14,$15) RETURNING id`,
          [internalNumber, siNumber, po.supplier_id, po.id, po.project_id, invoiceDate, dueDate, subtotal, ppnRate, ppn, pphRate, pph, totalGross, inputTrim(c, 'notes') || null, c.user.id]
        );
        for (const l of lines) {
          await client.query(
            `INSERT INTO supplier_invoice_items (si_id, po_item_id, item_id, description, quantity, unit_price, total_price) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [ins.rows[0].id, l.it.id, l.it.item_id ?? null, l.it.description, l.qty, l.price, l.total]
          );
        }
        await applySiMatch(client, ins.rows[0].id, po.id);
        return ins.rows[0].id;
      });
      const after = (await query(`SELECT status, match_note FROM supplier_invoices WHERE id = $1`, [siId])).rows[0];
      await recordAudit(humanAudit(c.user, 'create_supplier_invoice', 'supplier_invoice', siId, { newValues: { internal_number: internalNumber, si_number: siNumber, subtotal, total: totalGross, match_status: after.status }, ipAddress: c.ip, userAgent: c.ua }));
      if (after.status === 'matched') flashRedirect(c.res, `/procurement/supplier-invoices/${siId}`, `Faktur ${internalNumber} dicatat dan COCOK hasil 3-way match. Menunggu persetujuan Finance/Owner.`, 'ok');
      else flashRedirect(c.res, `/procurement/supplier-invoices/${siId}`, `Faktur ${internalNumber} dicatat, tetapi ADA SELISIH: ${after.match_note ?? ''}`, 'warn');
    } },
  { method: 'GET', path: '/procurement/supplier-invoices/:id', handler: (c) => siDetailPage(c, c.params.id) },
  { method: 'POST', path: '/procurement/supplier-invoices/:id/match', perm: 'si:match', handler: async (c) => {
      const out = await withTx(async (client) => {
        const si = (await client.query(`SELECT id, po_id, status FROM supplier_invoices WHERE id = $1 FOR UPDATE`, [c.params.id])).rows[0];
        if (!si) throw new Error('Faktur supplier tidak ditemukan.');
        if (!['draft', 'matched', 'variance'].includes(si.status)) throw new Error('Faktur yang sudah disetujui tidak dapat di-match ulang.');
        return applySiMatch(client, si.id, si.po_id);
      });
      await recordAudit(humanAudit(c.user, 'match_supplier_invoice', 'supplier_invoice', c.params.id, { newValues: { status: out.status, notes: out.note }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/procurement/supplier-invoices/${c.params.id}`, out.status === 'matched' ? '3-way match: COCOK.' : `3-way match: ADA SELISIH — ${out.note}`, out.status === 'matched' ? 'ok' : 'warn');
    } },
  { method: 'POST', path: '/procurement/supplier-invoices/:id/approve', perm: 'si:approve', handler: async (c) => {
      const overrideReason = inputTrim(c, 'override_reason');
      const out = await withTx(async (client) => {
        const si = (await client.query(`SELECT * FROM supplier_invoices WHERE id = $1 FOR UPDATE`, [c.params.id])).rows[0];
        if (!si) throw new Error('Faktur supplier tidak ditemukan.');
        if (!['matched', 'variance'].includes(si.status)) throw new Error('Faktur harus berstatus cocok/selisih hasil 3-way match sebelum disetujui.');
        const isVariance = si.status === 'variance';
        if (isVariance && !overrideReason) throw new Error('Faktur memiliki selisih. Isi alasan override untuk menyetujui (red line).');
        const netPayable = Number(si.total) - Number(si.pph);
        if (netPayable <= 0) throw new Error('Nilai utang neto tidak valid.');
        await postJournal(client, {
          entryDate: isoDate(si.invoice_date),
          description: `Faktur supplier ${si.internal_number} (${si.si_number})`,
          lines: supplierInvoiceJournal({ subtotal: Number(si.subtotal), ppn: Number(si.ppn), pph: Number(si.pph), total: Number(si.total), internal_number: si.internal_number }),
          referenceType: 'supplier_invoice',
          referenceId: si.id,
          projectId: si.project_id,
          userId: c.user.id,
        });
        const note = isVariance ? `${si.match_note ?? ''}${si.match_note ? ' | ' : ''}OVERRIDE: ${overrideReason}` : si.match_note;
        await client.query(`UPDATE supplier_invoices SET status = 'approved', approved_by = $2, approved_at = now(), match_note = $3 WHERE id = $1`, [si.id, c.user.id, note]);
        return { isVariance, netPayable, internalNumber: si.internal_number };
      });
      await recordAudit(humanAudit(c.user, 'approve_supplier_invoice', 'supplier_invoice', c.params.id, { newValues: { status: 'approved', override_reason: overrideReason || null }, policyCheck: out.isVariance ? 'RED_LINE' : 'PASS', ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/procurement/supplier-invoices/${c.params.id}`, `Faktur ${out.internalNumber} disetujui & dijurnal. Utang usaha neto ${rupiah(out.netPayable)}.`, out.isVariance ? 'warn' : 'ok');
    } },
  { method: 'POST', path: '/procurement/supplier-invoices/:id/pay', perm: 'ap:pay', handler: async (c) => {
      const out = await withTx(async (client) => {
        const si = (await client.query(`SELECT * FROM supplier_invoices WHERE id = $1 FOR UPDATE`, [c.params.id])).rows[0];
        if (!si) throw new Error('Faktur supplier tidak ditemukan.');
        if (!['approved', 'partial'].includes(si.status)) throw new Error('Faktur harus disetujui terlebih dahulu sebelum dibayar.');
        const net = Number(si.total) - Number(si.pph);
        const paid = Number(si.paid_amount);
        const outstanding = net - paid;
        if (outstanding <= 0) throw new Error('Faktur ini sudah lunas.');
        let amount = inputMoney(c, 'amount', 0);
        if (amount <= 0) amount = outstanding;
        if (amount > outstanding) throw new Error(`Jumlah pembayaran melebihi sisa utang neto (${rupiah(outstanding)}).`);
        const payDate = inputDate(c, 'payment_date', todayIso())!;
        const method = ['transfer', 'tunai', 'giro'].includes(inputTrim(c, 'method')) ? inputTrim(c, 'method') : 'transfer';
        const payNumber = await nextDoc('SPAY');
        const ins = await client.query<{ id: string }>(
          `INSERT INTO supplier_payments (payment_number, supplier_id, si_id, project_id, payment_date, amount, method, reference, notes, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [payNumber, si.supplier_id, si.id, si.project_id, payDate, amount, method, inputTrim(c, 'reference') || null, inputTrim(c, 'notes') || null, c.user.id]
        );
        await postJournal(client, {
          entryDate: payDate,
          description: `Pembayaran supplier ${si.internal_number} — ${payNumber}`,
          lines: supplierPaymentJournal({ amount, method, payment_number: payNumber }),
          referenceType: 'supplier_payment',
          referenceId: ins.rows[0].id,
          projectId: si.project_id,
          userId: c.user.id,
        });
        const newPaid = paid + amount;
        const newStatus = newPaid >= net ? 'paid' : 'partial';
        await client.query(`UPDATE supplier_invoices SET paid_amount = $2, status = $3 WHERE id = $1`, [si.id, newPaid, newStatus]);
        return { amount, payNumber, newStatus, net, paid: newPaid };
      });
      await recordAudit(humanAudit(c.user, 'pay_supplier_invoice', 'supplier_invoice', c.params.id, { newValues: { payment_number: out.payNumber, amount: out.amount, status: out.newStatus }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/procurement/supplier-invoices/${c.params.id}`, `Pembayaran ${out.payNumber} sebesar ${rupiah(out.amount)} dicatat. ${out.newStatus === 'paid' ? 'Faktur lunas.' : `Sisa utang ${rupiah(out.net - out.paid)}.`}`, 'ok');
    } },
];
