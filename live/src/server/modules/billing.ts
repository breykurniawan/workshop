/** Modul penagihan & piutang: invoice pelanggan, penerbitan, pengiriman, pembayaran, collection, aging AR/AP. */
import type { Route, Ctx } from '../ctx';
import { inputDate, inputMoney, inputTrim } from '../ctx';
import { query, withTx } from '../../lib/db';
import { nextDoc } from '../../lib/docnum';
import { humanAudit, recordAudit } from '../../lib/audit';
import { getSettings } from '../../lib/config';
import { getDefaultBankAccount, invoiceBankSettings } from '../../lib/company-banks';
import { sendMail } from '../../lib/mailer';
import { buildInvoicePdf } from '../../services/crm-documents';
import { claimSendRequest, finishSendRequest } from '../../services/crm-send';
import { waLink } from '../../lib/wa';
import { postJournal } from '../../lib/ledger';
import { invoiceJournal, paymentJournal } from '../../engine/journal';
import { getApAging, getArAging } from '../../services/reports';
import { toCsv } from '../../lib/csv';
import { badge, card, emptyState, field, infoList, page, pill, postButton, table } from '../ui';
import { esc, flashRedirect, formatDate, formatDateTime, formatPercent, isoDate, rupiah, sendCsv, sendHtml, todayIso } from '../http';
import { renderInvoicePrint } from '../print';
import { can, type Permission } from '../auth';

const TYPE_LABEL: Record<string, string> = {
  dp: 'Uang Muka (DP)',
  termin_ii: 'Termin II',
  termin_iii: 'Termin III',
  retensi: 'Retensi',
  lainnya: 'Tagihan lainnya',
};

const METHOD_LABEL: Record<string, string> = {
  transfer: 'Transfer bank',
  tunai: 'Tunai',
  giro: 'Giro',
  lainnya: 'Lainnya',
};

function canPerm(c: Ctx, perm: Permission): boolean {
  return can(c.user, perm);
}

function terminLabel(type: string, terminLabelRaw?: string | null): string {
  return terminLabelRaw || TYPE_LABEL[type] || type;
}

/* ============================== DAFTAR INVOICE ============================== */

async function invoicesPage(c: Ctx): Promise<void> {
  const status = c.query.get('status') ?? '';
  const params: unknown[] = [];
  let where = '';
  if (status) {
    params.push(status);
    where = `WHERE i.status = $1`;
  }
  const list = await query(
    `SELECT i.*, p.project_code, p.name AS project_name, COALESCE(cu.company_name, l.contact_person, 'Pelanggan') AS customer_name,
            t.label AS termin_name
     FROM invoices i JOIN projects p ON p.id = i.project_id
     LEFT JOIN leads l ON l.id = p.lead_id LEFT JOIN customers cu ON cu.id = COALESCE(p.customer_id, l.customer_id)
     LEFT JOIN project_termins t ON t.id = i.termin_id
     ${where} ORDER BY i.created_at DESC LIMIT 300`,
    params
  );
  if (c.query.get('export') === 'csv') {
    const csv = toCsv(
      ['Invoice', 'Tanggal', 'Pelanggan', 'Proyek', 'Termin', 'Total', 'Dibayar', 'Sisa', 'Jatuh Tempo', 'Status'],
      list.rows.map((r: any) => [
        r.invoice_number,
        isoDate(r.created_at),
        r.customer_name,
        `${r.project_code} — ${r.project_name}`,
        terminLabel(r.type, r.termin_name),
        Number(r.total),
        Number(r.paid_amount),
        Number(r.total) - Number(r.paid_amount),
        isoDate(r.due_date),
        r.status,
      ])
    );
    sendCsv(c.res, `daftar-invoice-${todayIso()}.csv`, csv);
    return;
  }
  const rows = list.rows.map((r: any) => {
    const outstanding = Number(r.total) - Number(r.paid_amount);
    return [
      `<a href="/invoices/${esc(r.id)}"><strong>${esc(r.invoice_number)}</strong></a><br><span class="small muted">${formatDate(r.created_at)}</span>`,
      esc(r.customer_name),
      `<a href="/projects/${esc(r.project_id)}">${esc(r.project_code)}</a> — ${esc(r.project_name)}`,
      terminLabel(r.type, r.termin_name),
      `<span class="num">${rupiah(r.total)}</span>`,
      `<span class="num">${rupiah(r.paid_amount)}</span>`,
      `<span class="num">${rupiah(outstanding)}</span>`,
      `<span class="nowrap small">${formatDate(isoDate(r.due_date))}</span>`,
      badge(r.status),
      `<span class="btn-row"><a class="btn btn-sm" href="/invoices/${esc(r.id)}">Detail</a><a class="btn btn-sm" target="_blank" href="/invoices/${esc(r.id)}/print">Cetak</a></span>`,
    ];
  });
  const totals = await query<{ total: string; paid: string; open: string; overdue: string }>(
    `SELECT COALESCE(SUM(total), 0) AS total, COALESCE(SUM(paid_amount), 0) AS paid,
            COALESCE(SUM(CASE WHEN status IN ('sent','partial') THEN total - paid_amount ELSE 0 END), 0) AS open,
            COALESCE(SUM(CASE WHEN status IN ('sent','partial') AND due_date < CURRENT_DATE THEN total - paid_amount ELSE 0 END), 0) AS overdue
     FROM invoices WHERE status <> 'cancelled'`
  );
  const t = totals.rows[0];
  const body = `
    <div class="stats">
      <div class="stat"><div class="stat-label">Total Tagihan (non-batal)</div><div class="stat-value">${rupiah(t.total)}</div></div>
      <div class="stat"><div class="stat-label">Sudah Dibayar</div><div class="stat-value">${rupiah(t.paid)}</div></div>
      <div class="stat"><div class="stat-label">Piutang Terbuka</div><div class="stat-value">${rupiah(t.open)}</div></div>
      <div class="stat"><div class="stat-label">Lewat Jatuh Tempo</div><div class="stat-value" style="${Number(t.overdue) > 0 ? 'color:var(--err)' : ''}">${rupiah(t.overdue)}</div></div>
    </div>
    <div class="card-head">
      <form method="get" action="/invoices" class="convert-form">
        <select name="status">${[['', 'Semua status'], ['draft', 'Draft'], ['sent', 'Terkirim'], ['partial', 'Dibayar sebagian'], ['paid', 'Lunas'], ['cancelled', 'Dibatalkan']].map(([k, v]) => `<option value="${k}"${k === status ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="btn-row"><a class="btn btn-sm" href="/invoices?export=csv${status ? `&amp;status=${esc(status)}` : ''}">Ekspor CSV</a><a class="btn btn-sm" href="/finance/ar">Aging Piutang →</a><a class="btn btn-sm" href="/finance/payments">Pembayaran Masuk →</a></span>
    </div>
    ${card('Daftar Invoice', table(['Invoice', 'Pelanggan', 'Proyek', 'Termin', '#Total', '#Dibayar', '#Sisa', 'Jatuh tempo', 'Status', 'Aksi'], rows, 'Belum ada invoice. Draft invoice dibuat dari halaman proyek (jadwal termin).'), { flush: true })}
    <p class="small muted">Draft invoice belum memengaruhi jurnal &amp; piutang. Setelah <strong>diterbitkan</strong>: jurnal Dr Piutang / Cr Pendapatan / Cr PPN Keluaran / Dr PPh dimuka dicatat dan invoice masuk aging AR.</p>`;
  sendHtml(c.res, await page(c, { active: 'invoices', title: 'Invoice & Piutang', subtitle: 'Tagihan pelanggan berdasarkan termin kontrak, pembayaran, dan penagihan.', body }));
}

/* ============================== DETAIL INVOICE ============================== */

async function invoiceDetailPage(c: Ctx, invoiceId: string): Promise<void> {
  const inv = (
    await query(
      `SELECT i.*, p.project_code, p.name AS project_name, p.location, p.customer_id AS project_customer_id, p.lead_id,
              t.label AS termin_name,
              COALESCE(cu.company_name, l.contact_person, 'Pelanggan') AS customer_name,
              cu.contact_person AS cu_contact, cu.phone AS cu_phone, cu.email AS cu_email,
              l.contact_person AS lead_contact, l.phone AS lead_phone,
              l.customer_id AS lead_customer_id
       FROM invoices i JOIN projects p ON p.id = i.project_id
       LEFT JOIN leads l ON l.id = p.lead_id
       LEFT JOIN customers cu ON cu.id = COALESCE(p.customer_id, l.customer_id)
       LEFT JOIN project_termins t ON t.id = i.termin_id
       WHERE i.id = $1`,
      [invoiceId]
    )
  ).rows[0];
  if (!inv) throw new Error('Invoice tidak ditemukan.');
  const payments = (await query(`SELECT * FROM payments WHERE invoice_id = $1 ORDER BY payment_date DESC, created_at DESC`, [invoiceId])).rows;
  const actionsLog = (await query(`SELECT * FROM collection_actions WHERE invoice_id = $1 ORDER BY action_date DESC, created_at DESC`, [invoiceId])).rows;
  const journal = (await query(`SELECT id, entry_number, entry_date, status FROM journal_entries WHERE reference_type = 'invoice' AND reference_id = $1`, [invoiceId])).rows[0] ?? null;
  const settings = invoiceBankSettings(await getSettings(), inv);

  const total = Number(inv.total);
  const paid = Number(inv.paid_amount);
  const outstanding = Math.max(0, total - paid);
  const contactName = inv.cu_contact ?? inv.lead_contact ?? inv.customer_name;
  const phone = inv.cu_phone ?? inv.lead_phone ?? null;
  const email = inv.cu_email ?? null;
  const label = terminLabel(inv.type, inv.termin_name);

  const actions: string[] = [`<a class="btn btn-sm" target="_blank" href="/invoices/${esc(invoiceId)}/print">Cetak / PDF</a>`];
  if (inv.status === 'draft' && canPerm(c, 'invoice:manage')) {
    actions.push(postButton(c, `/invoices/${invoiceId}/issue`, 'Terbitkan Invoice', { cls: 'btn-primary', confirm: 'Terbitkan invoice ini? Jurnal piutang & pendapatan akan diposting dan invoice masuk aging AR.' }));
  }
  if (['sent', 'partial'].includes(inv.status) && phone && settings.bankAccount) {
    const waMsg = `Yth. ${contactName}, berikut tagihan ${label} untuk proyek ${inv.project_name} (${inv.project_code}) dengan nomor invoice ${inv.invoice_number}. Total tagihan ${rupiah(total)}, sisa ${rupiah(outstanding)}, jatuh tempo ${formatDate(isoDate(inv.due_date))}. Pembayaran ke ${settings.bankName} ${settings.bankAccount} a.n. ${settings.bankAccountName}. Terima kasih. — ${settings.companyName}`;
    actions.push(`<a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(waLink(phone, waMsg))}">Kirim Pengingat WA</a>`);
  }

  const sendable = ['sent', 'partial'].includes(inv.status) && outstanding > 0;
  const sendForm = !sendable
    ? ''
    : inv.email_started_at
      ? `<span class="small">Pengiriman email menggantung sejak ${esc(formatDateTime(inv.email_started_at))}. Periksa folder terkirim dan log email sebelum membuka pengiriman ulang.</span>`
      : email && canPerm(c, 'invoice:manage')
        ? postButton(c, `/invoices/${invoiceId}/send-email`, `Kirim Email ke ${email}`, { confirm: `Kirim invoice ${inv.invoice_number} (PDF) ke ${email}?` })
        : '';
  const sendNote = !sendable
    ? 'Invoice lunas, dibatalkan, atau masih draft tidak dapat dikirim lewat email.'
    : sendForm
      ? `Kirim invoice ke pelanggan: ${sendForm}`
      : 'Tidak ada email pelanggan terdaftar — gunakan tautan WhatsApp atau kirim manual.';

  const payForm =
    ['sent', 'partial'].includes(inv.status) && canPerm(c, 'payment:record') && outstanding > 0
      ? `<section class="card"><h2>Catat Pembayaran Masuk</h2>
          <form method="post" action="/invoices/${esc(invoiceId)}/payments" class="stack">
            <div class="grid-3">
              ${field('Tanggal bayar *', `<input type="date" name="payment_date" required value="${todayIso()}">`)}
              ${field('Jumlah diterima (Rp) *', `<input type="number" name="amount" min="1" max="${outstanding}" step="1" required value="${outstanding}">`, `Sisa tagihan: ${rupiah(outstanding)}`)}
              ${field('Metode', `<select name="method"><option value="transfer">Transfer bank</option><option value="tunai">Tunai</option><option value="giro">Giro</option></select>`)}
            </div>
            <div class="grid-2">
              ${field('Referensi', '<input type="text" name="reference" placeholder="No. bukti transfer / cek / giro">')}
              ${field('Catatan', '<input type="text" name="notes">')}
            </div>
            <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Pembayaran &amp; Jurnal (Dr Bank/Kas, Cr Piutang)</button></div>
          </form>
        </section>`
      : '';

  const collectionForm =
    ['sent', 'partial'].includes(inv.status) && canPerm(c, 'collection:manage') && outstanding > 0
      ? `<section class="card"><h2>Catat Tindakan Penagihan</h2>
          <form method="post" action="/invoices/${esc(invoiceId)}/collection" class="stack">
            <div class="grid-3">
              ${field('Tanggal *', `<input type="date" name="action_date" required value="${todayIso()}">`)}
              ${field('Saluran', '<select name="channel"><option value="whatsapp">WhatsApp</option><option value="telepon">Telepon</option><option value="email">Email</option><option value="kunjungan">Kunjungan</option></select>')}
              ${field('Tindak lanjut berikutnya', '<input type="date" name="follow_up_date">')}
            </div>
            ${field('Catatan *', '<textarea name="note" rows="2" required placeholder="mis. dihubungi PIC, janji transfer Jumat"></textarea>')}
            <div class="form-actions"><button class="btn" type="submit">Simpan Tindakan Penagihan</button></div>
          </form>
        </section>`
      : '';

  const payRows = payments.map((p: any) => [
    `<code>${esc(p.payment_number)}</code>`,
    formatDate(isoDate(p.payment_date)),
    esc(METHOD_LABEL[p.method] ?? p.method),
    esc(p.reference ?? '—'),
    `<span class="num">${rupiah(p.amount)}</span>`,
  ]);
  const collRows = actionsLog.map((a: any) => [
    formatDate(isoDate(a.action_date)),
    pill(a.channel, 'muted'),
    esc(a.note),
    a.follow_up_date ? formatDate(isoDate(a.follow_up_date)) : '—',
  ]);

  const body = `
    <p class="crumbs"><a href="/invoices">← Semua Invoice</a></p>
    ${card(
      `Invoice ${inv.invoice_number}`,
      infoList([
        ['Status', badge(inv.status)],
        ['Pelanggan', `<strong>${esc(inv.customer_name)}</strong>${contactName && contactName !== inv.customer_name ? ` · ${esc(contactName)}` : ''}`],
        ['Proyek', `<a href="/projects/${esc(inv.project_id)}">${esc(inv.project_code)} — ${esc(inv.project_name)}</a>`],
        ['Termin', `${esc(label)}${inv.percent != null ? ` (${formatPercent(inv.percent)} DPP)` : ''}`],
        ['Subtotal', rupiah(inv.subtotal)],
        inv.discount > 0 ? ['Diskon', `− ${rupiah(inv.discount)}`] : ['Diskon', '—'],
        ['PPN', `${formatPercent(inv.ppn_rate)} → ${rupiah(inv.ppn)}`],
        ['PPh 23 dipotong', `${formatPercent(inv.pph_rate)} → − ${rupiah(inv.pph)}`],
        ['Total tagihan', `<strong>${rupiah(total)}</strong>`],
        ['Sudah dibayar', rupiah(paid)],
        ['Sisa tagihan', `<strong>${rupiah(outstanding)}</strong>`],
        ['Jatuh tempo', formatDate(isoDate(inv.due_date))],
        ['Tanggal terbit', inv.sent_at ? formatDateTime(inv.sent_at) : 'Belum terbit'],
        ['Jurnal', journal ? `<a href="/accounting/journals?entry=${esc(journal.id)}"><code>${esc(journal.entry_number)}</code></a> ${badge(journal.status)}` : 'Belum ada'],
        ['Catatan', esc(inv.notes ?? '—')],
      ]),
      { actions: actions.join('') }
    )}
    <div class="callout callout-info">${sendNote} Jumlah yang ditagihkan adalah <strong>total setelah PPh 23</strong>; PPh dipotong pelanggan dan dicatat sebagai PPh dibayar dimuka.</div>
    ${payForm}
    ${payments.length ? card('Riwayat Pembayaran', table(['No. Pembayaran', 'Tanggal', 'Metode', 'Referensi', '#Jumlah'], payRows), { flush: true }) : card('Riwayat Pembayaran', emptyState('Belum ada pembayaran', 'Pembayaran yang dicatat akan mengurangi sisa tagihan dan dijurnal Dr Bank/Kas, Cr Piutang.'))}
    ${collectionForm}
    ${actionsLog.length ? card('Riwayat Penagihan', table(['Tanggal', 'Saluran', 'Catatan', 'Tindak lanjut'], collRows), { flush: true }) : ''}`;
  sendHtml(c.res, await page(c, { active: 'invoices', title: `Invoice ${inv.invoice_number}`, subtitle: `${inv.customer_name} · ${inv.project_name}`, body }));
}

async function invoicePrintRoute(c: Ctx): Promise<void> {
  const inv = (
    await query(
      `SELECT i.*, p.project_code, p.name AS project_name, p.location, p.contract_number, t.label AS termin_name,
              COALESCE(cu.company_name, l.contact_person, 'Pelanggan') AS customer_name,
              cu.contact_person AS cu_contact, cu.address AS cu_address, cu.phone AS cu_phone, cu.email AS cu_email, cu.tax_id AS cu_tax_id,
              l.contact_person AS lead_contact, l.phone AS lead_phone
       FROM invoices i JOIN projects p ON p.id = i.project_id
       LEFT JOIN leads l ON l.id = p.lead_id
       LEFT JOIN customers cu ON cu.id = COALESCE(p.customer_id, l.customer_id)
       LEFT JOIN project_termins t ON t.id = i.termin_id
       WHERE i.id = $1`,
      [c.params.id]
    )
  ).rows[0];
  if (!inv) throw new Error('Invoice tidak ditemukan.');
  const settings = invoiceBankSettings(await getSettings(), inv);
  const html = renderInvoicePrint({
    settings,
    invoice: {
      invoice_number: inv.invoice_number,
      created_at: inv.created_at,
      due_date: inv.due_date,
      type: inv.type,
      percent: inv.percent,
      subtotal: Number(inv.subtotal),
      discount: Number(inv.discount),
      ppn_rate: inv.ppn_rate,
      ppn: Number(inv.ppn),
      pph_rate: inv.pph_rate,
      pph: Number(inv.pph),
      total: Number(inv.total),
      paid_amount: Number(inv.paid_amount),
      status: inv.status,
      notes: inv.notes,
    },
    project: { project_code: inv.project_code, name: inv.project_name, location: inv.location, contract_number: inv.contract_number },
    customer: {
      company_name: inv.customer_name,
      contact_person: inv.cu_contact ?? inv.lead_contact ?? null,
      address: inv.cu_address ?? null,
      phone: inv.cu_phone ?? inv.lead_phone ?? null,
      email: inv.cu_email ?? null,
      tax_id: inv.cu_tax_id ?? null,
    },
    contactPerson: inv.cu_contact ?? inv.lead_contact ?? null,
    terminLabel: terminLabel(inv.type, inv.termin_name),
  });
  sendHtml(c.res, html);
}

/* ============================== AGING & PEMBAYARAN ============================== */

async function arPage(c: Ctx): Promise<void> {
  const report = await getArAging(todayIso());
  if (c.query.get('export') === 'csv') {
    const csv = toCsv(
      ['Invoice', 'Pelanggan', 'Proyek', 'Tanggal', 'Jatuh Tempo', 'Total', 'Dibayar', 'Sisa', 'Hari Terlambat', 'Status'],
      report.rows.map((r) => [r.number, r.party, r.projectName ?? '', r.date, r.dueDate, r.total, r.paid, r.outstanding, r.daysOverdue, r.status])
    );
    sendCsv(c.res, `aging-piutang-${report.today}.csv`, csv);
    return;
  }
  const b = report.buckets;
  const rows = report.rows.map((r) => [
    `<a href="/invoices/${esc(r.id)}"><strong>${esc(r.number)}</strong></a>`,
    esc(r.party),
    esc(r.projectName ?? '—'),
    `<span class="nowrap">${formatDate(r.dueDate)}</span>`,
    `<span class="num">${rupiah(r.total)}</span>`,
    `<span class="num">${rupiah(r.paid)}</span>`,
    `<span class="num"><strong>${rupiah(r.outstanding)}</strong></span>`,
    r.daysOverdue > 0 ? `<span class="badge badge-err">${r.daysOverdue} hari</span>` : `<span class="badge badge-ok">belum lewat</span>`,
  ]);
  const body = `
    <div class="stats">
      <div class="stat"><div class="stat-label">Total Piutang</div><div class="stat-value">${rupiah(b.total)}</div></div>
      <div class="stat"><div class="stat-label">Belum Jatuh Tempo</div><div class="stat-value">${rupiah(b.current)}</div></div>
      <div class="stat"><div class="stat-label">Lewat 1–30 hari</div><div class="stat-value">${rupiah(b.d1_30)}</div></div>
      <div class="stat"><div class="stat-label">Lewat 31–60 hari</div><div class="stat-value">${rupiah(b.d31_60)}</div></div>
      <div class="stat"><div class="stat-label">Lewat 61–90 hari</div><div class="stat-value">${rupiah(b.d61_90)}</div></div>
      <div class="stat"><div class="stat-label">Lewat &gt; 90 hari</div><div class="stat-value" style="${b.gt90 > 0 ? 'color:var(--err)' : ''}">${rupiah(b.gt90)}</div></div>
    </div>
    <div class="card-head">
      <span class="small muted">Per tanggal ${formatDate(report.today)} · hanya invoice berstatus terkirim / dibayar sebagian.</span>
      <span class="btn-row"><a class="btn btn-sm" href="/finance/ar?export=csv">Ekspor CSV</a><a class="btn btn-sm" href="/invoices">Semua Invoice →</a></span>
    </div>
    ${card('Aging Piutang Usaha', table(['Invoice', 'Pelanggan', 'Proyek', 'Jatuh Tempo', '#Total', '#Dibayar', '#Sisa', 'Keterlambatan'], rows, 'Tidak ada piutang terbuka. Semua invoice lunas atau belum diterbitkan.'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'ar', title: 'Piutang & Aging', subtitle: 'Umur piutang usaha pelanggan per tanggal hari ini.', body }));
}

async function apPage(c: Ctx): Promise<void> {
  const report = await getApAging(todayIso());
  if (c.query.get('export') === 'csv') {
    const csv = toCsv(
      ['Faktur Internal', 'Supplier', 'Proyek', 'Tanggal', 'Jatuh Tempo', 'Neto', 'Dibayar', 'Sisa', 'Hari Terlambat', 'Status'],
      report.rows.map((r) => [r.number, r.party, r.projectName ?? '', r.date, r.dueDate, r.total, r.paid, r.outstanding, r.daysOverdue, r.status])
    );
    sendCsv(c.res, `aging-utang-${report.today}.csv`, csv);
    return;
  }
  const b = report.buckets;
  const rows = report.rows.map((r) => [
    `<a href="/procurement/supplier-invoices/${esc(r.id)}"><strong>${esc(r.number)}</strong></a>`,
    esc(r.party),
    esc(r.projectName ?? '—'),
    `<span class="nowrap">${formatDate(r.dueDate)}</span>`,
    `<span class="num">${rupiah(r.total)}</span>`,
    `<span class="num">${rupiah(r.paid)}</span>`,
    `<span class="num"><strong>${rupiah(r.outstanding)}</strong></span>`,
    r.daysOverdue > 0 ? `<span class="badge badge-err">${r.daysOverdue} hari</span>` : `<span class="badge badge-ok">belum lewat</span>`,
  ]);
  const body = `
    <div class="stats">
      <div class="stat"><div class="stat-label">Total Utang Usaha</div><div class="stat-value">${rupiah(b.total)}</div></div>
      <div class="stat"><div class="stat-label">Belum Jatuh Tempo</div><div class="stat-value">${rupiah(b.current)}</div></div>
      <div class="stat"><div class="stat-label">Lewat 1–30 hari</div><div class="stat-value">${rupiah(b.d1_30)}</div></div>
      <div class="stat"><div class="stat-label">Lewat 31–60 hari</div><div class="stat-value">${rupiah(b.d31_60)}</div></div>
      <div class="stat"><div class="stat-label">Lewat 61–90 hari</div><div class="stat-value">${rupiah(b.d61_90)}</div></div>
      <div class="stat"><div class="stat-label">Lewat &gt; 90 hari</div><div class="stat-value" style="${b.gt90 > 0 ? 'color:var(--err)' : ''}">${rupiah(b.gt90)}</div></div>
    </div>
    <div class="card-head">
      <span class="small muted">Per tanggal ${formatDate(report.today)} · faktur supplier disetujui / dibayar sebagian (nilai neto setelah PPh 23).</span>
      <span class="btn-row"><a class="btn btn-sm" href="/finance/ap?export=csv">Ekspor CSV</a><a class="btn btn-sm" href="/procurement/supplier-invoices">Faktur Supplier →</a></span>
    </div>
    ${card('Aging Utang Usaha', table(['Faktur', 'Supplier', 'Proyek', 'Jatuh Tempo', '#Neto', '#Dibayar', '#Sisa', 'Keterlambatan'], rows, 'Tidak ada utang terbuka.'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'ap', title: 'Utang & Aging', subtitle: 'Umur utang usaha kepada supplier per tanggal hari ini.', body }));
}

async function paymentsPage(c: Ctx): Promise<void> {
  if (c.query.get('export') === 'csv') {
    const list = await query(
      `SELECT p.*, i.invoice_number, pr.project_code, COALESCE(cu.company_name, l.contact_person, 'Pelanggan') AS customer_name
       FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN projects pr ON pr.id = p.project_id
       LEFT JOIN leads l ON l.id = pr.lead_id LEFT JOIN customers cu ON cu.id = COALESCE(pr.customer_id, l.customer_id)
       ORDER BY p.payment_date DESC, p.created_at DESC`
    );
    const csv = toCsv(
      ['No. Pembayaran', 'Tanggal', 'Invoice', 'Pelanggan', 'Proyek', 'Metode', 'Referensi', 'Jumlah'],
      list.rows.map((p: any) => [p.payment_number, isoDate(p.payment_date), p.invoice_number, p.customer_name, p.project_code, p.method, p.reference ?? '', p.amount])
    );
    sendCsv(c.res, `pembayaran-masuk-${todayIso()}.csv`, csv);
    return;
  }
  const list = await query(
    `SELECT p.*, i.invoice_number, pr.project_code, COALESCE(cu.company_name, l.contact_person, 'Pelanggan') AS customer_name
     FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN projects pr ON pr.id = p.project_id
     LEFT JOIN leads l ON l.id = pr.lead_id LEFT JOIN customers cu ON cu.id = COALESCE(pr.customer_id, l.customer_id)
     ORDER BY p.payment_date DESC, p.created_at DESC LIMIT 300`
  );
  const total = list.rows.reduce((s: number, r: any) => s + Number(r.amount), 0);
  const rows = list.rows.map((p: any) => [
    `<code>${esc(p.payment_number)}</code>`,
    `<span class="nowrap">${formatDate(isoDate(p.payment_date))}</span>`,
    `<a href="/invoices/${esc(p.invoice_id)}">${esc(p.invoice_number)}</a>`,
    `${esc(p.customer_name)}<br><span class="small muted">${esc(p.project_code)}</span>`,
    esc(METHOD_LABEL[p.method] ?? p.method),
    esc(p.reference ?? '—'),
    `<span class="num">${rupiah(p.amount)}</span>`,
  ]);
  const body = `<div class="card-head"><span class="small muted">Total ${list.rows.length} pembayaran ditampilkan: <strong>${rupiah(total)}</strong></span><span class="btn-row"><a class="btn btn-sm" href="/finance/payments?export=csv">Ekspor CSV</a></span></div>
    ${card('Pembayaran Masuk dari Pelanggan', table(['No. Pembayaran', 'Tanggal', 'Invoice', 'Pelanggan / Proyek', 'Metode', 'Referensi', '#Jumlah'], rows, 'Belum ada pembayaran masuk'), { flush: true })}
    <p class="small muted">Setiap pembayaran masuk dijurnal otomatis: Dr Bank (atau Kas untuk tunai) / Cr Piutang Usaha.</p>`;
  sendHtml(c.res, await page(c, { active: 'payments', title: 'Pembayaran Masuk', subtitle: 'Riwayat penerimaan pembayaran pelanggan atas invoice.', body }));
}

async function supplierPaymentsPage(c: Ctx): Promise<void> {
  if (c.query.get('export') === 'csv') {
    const list = await query(
      `SELECT sp.*, s.company_name AS supplier_name, si.internal_number, si.si_number, pr.project_code
       FROM supplier_payments sp JOIN suppliers s ON s.id = sp.supplier_id JOIN supplier_invoices si ON si.id = sp.si_id
       LEFT JOIN projects pr ON pr.id = sp.project_id ORDER BY sp.payment_date DESC, sp.created_at DESC`
    );
    const csv = toCsv(
      ['No. Pembayaran', 'Tanggal', 'Supplier', 'Faktur Internal', 'No. Faktur Supplier', 'Proyek', 'Metode', 'Referensi', 'Jumlah'],
      list.rows.map((p: any) => [p.payment_number, isoDate(p.payment_date), p.supplier_name, p.internal_number, p.si_number, p.project_code ?? '', p.method, p.reference ?? '', p.amount])
    );
    sendCsv(c.res, `pembayaran-supplier-${todayIso()}.csv`, csv);
    return;
  }
  const list = await query(
    `SELECT sp.*, s.company_name AS supplier_name, si.internal_number, si.si_number, pr.project_code
     FROM supplier_payments sp JOIN suppliers s ON s.id = sp.supplier_id JOIN supplier_invoices si ON si.id = sp.si_id
     LEFT JOIN projects pr ON pr.id = sp.project_id ORDER BY sp.payment_date DESC, sp.created_at DESC LIMIT 300`
  );
  const total = list.rows.reduce((s: number, r: any) => s + Number(r.amount), 0);
  const rows = list.rows.map((p: any) => [
    `<code>${esc(p.payment_number)}</code>`,
    `<span class="nowrap">${formatDate(isoDate(p.payment_date))}</span>`,
    esc(p.supplier_name),
    `<a href="/procurement/supplier-invoices/${esc(p.si_id)}">${esc(p.internal_number)}</a><br><span class="small muted">${esc(p.si_number)}</span>`,
    esc(p.project_code ?? '—'),
    esc(METHOD_LABEL[p.method] ?? p.method),
    `<span class="num">${rupiah(p.amount)}</span>`,
  ]);
  const body = `<div class="card-head"><span class="small muted">Total ${list.rows.length} pembayaran ditampilkan: <strong>${rupiah(total)}</strong></span><span class="btn-row"><a class="btn btn-sm" href="/finance/supplier-payments?export=csv">Ekspor CSV</a></span></div>
    ${card('Pembayaran ke Supplier', table(['No. Pembayaran', 'Tanggal', 'Supplier', 'Faktur', 'Proyek', 'Metode', '#Jumlah'], rows, 'Belum ada pembayaran supplier'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'supplier-payments', title: 'Pembayaran Supplier', subtitle: 'Riwayat pelunasan utang usaha kepada supplier.', body }));
}

/* ============================== ROUTES ============================== */

export const billingRoutes: Route[] = [
  { method: 'GET', path: '/invoices', handler: (c) => invoicesPage(c) },
  { method: 'GET', path: '/invoices/:id', handler: (c) => invoiceDetailPage(c, c.params.id) },
  { method: 'GET', path: '/invoices/:id/print', handler: (c) => invoicePrintRoute(c) },
  { method: 'POST', path: '/invoices/:id/issue', perm: 'invoice:manage', handler: async (c) => {
      const out = await withTx(async (client) => {
        const inv = (await client.query(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [c.params.id])).rows[0];
        if (!inv) throw new Error('Invoice tidak ditemukan.');
        if (inv.status !== 'draft') throw new Error('Hanya invoice draft yang dapat diterbitkan.');
        const total = Number(inv.total);
        if (total <= 0) throw new Error('Total invoice tidak valid.');
        const bank = await getDefaultBankAccount(client);
        if (!bank) throw new Error('Belum ada rekening utama. Atur rekening perusahaan di Admin → Pengaturan sebelum menerbitkan invoice.');
        const entryDate = todayIso();
        const posted = await postJournal(client, {
          entryDate,
          description: `Penerbitan invoice ${inv.invoice_number}`,
          lines: invoiceJournal({
            subtotal: Number(inv.subtotal),
            discount: Number(inv.discount),
            ppn: Number(inv.ppn),
            pph: Number(inv.pph),
            total,
            invoice_number: inv.invoice_number,
          }),
          referenceType: 'invoice',
          referenceId: inv.id,
          projectId: inv.project_id,
          userId: c.user.id,
        });
        await client.query(`UPDATE invoices SET status = 'sent', sent_at = now(),
          payment_bank_name=$2, payment_account_number=$3, payment_account_name=$4 WHERE id = $1`,
          [inv.id, bank.bank_name, bank.account_number, bank.account_name]);
        return { invoice_number: inv.invoice_number, entryNumber: posted.entryNumber, total };
      });
      await recordAudit(humanAudit(c.user, 'issue_invoice', 'invoice', c.params.id, { oldValues: { status: 'draft' }, newValues: { status: 'sent', journal: out.entryNumber, total: out.total }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/invoices/${c.params.id}`, `Invoice ${out.invoice_number} diterbitkan & dijurnal (${out.entryNumber}). Piutang ${rupiah(out.total)} tercatat.`, 'ok');
    } },
  { method: 'POST', path: '/invoices/:id/send-email', perm: 'invoice:manage', handler: async (c) => {
      const claim = await withTx(async (db) => {
        const inv = (
          await db.query(
            `SELECT i.*, i.xmin::text AS row_version, p.name AS project_name, p.project_code, p.contract_number,
                    p.lead_id, COALESCE(p.customer_id, l.customer_id) AS doc_customer_id,
                    COALESCE(cu.company_name, l.contact_person, 'Pelanggan') AS customer_name,
                    cu.contact_person AS cu_contact, cu.email AS cu_email, cu.is_active AS cu_active, l.contact_person AS lead_contact,
                    t.label AS termin_name
             FROM invoices i JOIN projects p ON p.id = i.project_id
             LEFT JOIN leads l ON l.id = p.lead_id
             LEFT JOIN customers cu ON cu.id = COALESCE(p.customer_id, l.customer_id)
             LEFT JOIN project_termins t ON t.id = i.termin_id
             WHERE i.id = $1 FOR UPDATE OF i`,
            [c.params.id]
          )
        ).rows[0];
        if (!inv) throw new Error('Invoice tidak ditemukan.');
        if (inv.status === 'draft') throw new Error('Terbitkan invoice terlebih dahulu sebelum dikirim ke pelanggan.');
        if (!['sent', 'partial'].includes(inv.status)) throw new Error('Invoice yang sudah lunas atau dibatalkan tidak dapat dikirim.');
        if (Number(inv.total) - Number(inv.paid_amount) <= 0) throw new Error('Invoice sudah lunas.');
        if (inv.email_started_at) throw new Error('Pengiriman invoice ini masih berjalan atau perlu diperiksa.');
        const email = String(inv.cu_email ?? '').trim();
        if (!email) throw new Error('Pelanggan belum memiliki alamat email. Lengkapi master pelanggan atau kirim manual.');
        if (!inv.doc_customer_id) throw new Error('Invoice belum tertaut ke pelanggan master.');
        if (inv.lead_id) {
          const blocked = (await db.query("SELECT crm_blocked($1,'email') AS blocked", [inv.lead_id])).rows[0]?.blocked;
          if (blocked) throw new Error('Kontak pelanggan diblokir untuk email.');
        }
        const settings = invoiceBankSettings(await getSettings(), inv);
        if (!settings.bankAccount) throw new Error('Invoice belum memiliki rekening pembayaran. Atur rekening utama sebelum mengirim.');
        const verified = await db.query(
          `SELECT 1 FROM crm_master_addresses a JOIN customers cu ON cu.id=a.customer_id AND cu.is_active
            WHERE a.customer_id=$1 AND a.channel='email' AND a.verified_at IS NOT NULL AND a.address=lower(trim($2))`,
          [inv.doc_customer_id, email]
        );
        if (!verified.rowCount) throw new Error('Email pelanggan belum terverifikasi di master. Verifikasi di Identitas & izin.');
        const claimed = await db.query(
          `UPDATE invoices i SET email_started_at=now() FROM projects p
             JOIN crm_master_addresses a ON a.customer_id=COALESCE(p.customer_id,(SELECT l2.customer_id FROM leads l2 WHERE l2.id=p.lead_id))
               AND a.channel='email' AND a.verified_at IS NOT NULL
            WHERE i.id=$1 AND i.project_id=p.id AND i.status IN ('sent','partial') AND i.paid_amount<i.total
              AND i.email_started_at IS NULL AND a.address=lower(trim($2))
              AND NOT (p.lead_id IS NOT NULL AND crm_blocked(p.lead_id,'email'))
              AND i.xmin::text=$3`,
          [inv.id, email, inv.row_version]
        );
        if (!claimed.rowCount) throw new Error('Status invoice, penerima atau pengiriman berubah. Muat ulang.');
        const outstanding = Number(inv.total) - Number(inv.paid_amount);
        const text = [
          `Yth. ${inv.cu_contact ?? inv.lead_contact ?? inv.customer_name},`,
          '',
          `Bersama ini kami sampaikan Invoice No. ${inv.invoice_number} tanggal ${formatDate(inv.created_at)} untuk proyek ${inv.project_name} (${inv.project_code}).`,
          '',
          `Termin       : ${terminLabel(inv.type, inv.termin_name)}${inv.percent != null ? ` (${Number(inv.percent)}% DPP)` : ''}`,
          `Total tagihan: ${rupiah(inv.total)}`,
          `Sudah dibayar: ${rupiah(inv.paid_amount)}`,
          `Sisa tagihan : ${rupiah(outstanding)}`,
          `Jatuh tempo  : ${formatDate(isoDate(inv.due_date))}`,
          '',
          'Instruksi pembayaran:',
          `${settings.bankName} No. ${settings.bankAccount} a.n. ${settings.bankAccountName}`,
          `Cantumkan nomor invoice ${inv.invoice_number} pada berita transfer dan kirimkan bukti transfer ke WA ${settings.phone} atau ${settings.email}.`,
          '',
          'Dokumen invoice resmi dalam format PDF terlampir pada email ini.',
          '',
          'Hormat kami,',
          settings.companyName,
          settings.address,
        ].join('\n');
        const subject = `Invoice ${inv.invoice_number} — ${inv.project_name} (${settings.companyName})`;
        const request = await claimSendRequest(db, {
          dedupeKey: `invoice:${inv.id}:${inv.row_version}`,
          caseId: inv.lead_id ?? null,
          channel: 'email',
          recipient: email,
          subject,
          bodyPreview: text,
          userId: c.user.id,
        });
        return { inv, email, text, subject, requestId: request.id, docCustomerId: String(inv.doc_customer_id) };
      });
      const inv = claim.inv;
      let pdf: Awaited<ReturnType<typeof buildInvoicePdf>>;
      try {
        pdf = await buildInvoicePdf(inv.id);
        if (String(pdf.invoice.doc_customer_id) !== claim.docCustomerId || String(pdf.invoice.id) !== String(inv.id)) {
          throw new Error('Dokumen invoice tidak sesuai dengan pelanggan proyek.');
        }
      } catch (err) {
        await finishSendRequest(claim.requestId, { ok: false, error: err instanceof Error ? err.message : String(err) });
        await query('UPDATE invoices SET email_started_at=NULL WHERE id=$1', [inv.id]);
        throw err;
      }
      const mail = await sendMail({
        to: claim.email,
        subject: claim.subject,
        text: claim.text,
        referenceType: 'invoice',
        referenceId: inv.id,
        sentBy: c.user.id,
        attachments: [{ filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' }],
      });
      await finishSendRequest(claim.requestId, {
        ok: mail.ok,
        skipped: mail.skipped,
        uncertain: mail.uncertain,
        error: mail.error,
      });
      if (mail.ok) {
        await withTx(async (db) => {
          await db.query('UPDATE invoices SET email_started_at=NULL WHERE id=$1', [inv.id]);
          await recordAudit(humanAudit(c.user, 'send_invoice_email', 'invoice', inv.id, {
            newValues: { to: claim.email, ok: true, request_id: claim.requestId, attachment: pdf.filename },
            ipAddress: c.ip, userAgent: c.ua,
          }), db);
        });
        flashRedirect(c.res, `/invoices/${inv.id}`, `Invoice ${inv.invoice_number} dikirim ke ${claim.email} (PDF terlampir).`, 'ok');
        return;
      }
      if (!mail.uncertain) await query('UPDATE invoices SET email_started_at=NULL WHERE id=$1', [inv.id]);
      await recordAudit(humanAudit(c.user, 'send_invoice_email', 'invoice', inv.id, {
        newValues: { to: claim.email, ok: false, skipped: mail.skipped ?? false, uncertain: mail.uncertain ?? false, request_id: claim.requestId, attachment: pdf.filename },
        ipAddress: c.ip, userAgent: c.ua,
      }));
      if (mail.uncertain) flashRedirect(c.res, `/invoices/${inv.id}`, 'Hasil pengiriman belum pasti. Periksa folder terkirim dan log email sebelum mengirim ulang.', 'warn');
      else if (mail.skipped) flashRedirect(c.res, `/invoices/${inv.id}`, 'Email dilewati karena SMTP belum dikonfigurasi. Lengkapi SMTP di .env atau kirim manual/WA.', 'warn');
      else flashRedirect(c.res, `/invoices/${inv.id}`, `Gagal mengirim email: ${mail.error}`, 'err');
    } },
  { method: 'POST', path: '/invoices/:id/payments', perm: 'payment:record', handler: async (c) => {
      const out = await withTx(async (client) => {
        const inv = (await client.query(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [c.params.id])).rows[0];
        if (!inv) throw new Error('Invoice tidak ditemukan.');
        if (!['sent', 'partial'].includes(inv.status)) throw new Error('Pembayaran hanya dapat dicatat untuk invoice yang sudah terbit dan belum lunas.');
        const total = Number(inv.total);
        const paid = Number(inv.paid_amount);
        const outstanding = total - paid;
        if (outstanding <= 0) throw new Error('Invoice ini sudah lunas.');
        let amount = inputMoney(c, 'amount', 0);
        if (amount <= 0) amount = outstanding;
        if (amount > outstanding) throw new Error(`Jumlah pembayaran melebihi sisa tagihan (${rupiah(outstanding)}).`);
        const payDate = inputDate(c, 'payment_date', todayIso())!;
        const methodRaw = inputTrim(c, 'method');
        const method = ['transfer', 'tunai', 'giro', 'lainnya'].includes(methodRaw) ? methodRaw : 'transfer';
        const payNumber = await nextDoc('PAY');
        const ins = await client.query<{ id: string }>(
          `INSERT INTO payments (payment_number, invoice_id, project_id, payment_date, amount, method, reference, notes, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [payNumber, inv.id, inv.project_id, payDate, amount, method, inputTrim(c, 'reference') || null, inputTrim(c, 'notes') || null, c.user.id]
        );
        await postJournal(client, {
          entryDate: payDate,
          description: `Pembayaran invoice ${inv.invoice_number} — ${payNumber}`,
          lines: paymentJournal({ amount, method, payment_number: payNumber }),
          referenceType: 'payment',
          referenceId: ins.rows[0].id,
          projectId: inv.project_id,
          userId: c.user.id,
        });
        const newPaid = paid + amount;
        const newStatus = newPaid >= total ? 'paid' : 'partial';
        await client.query(`UPDATE invoices SET paid_amount = $2, status = $3, paid_at = CASE WHEN $3 = 'paid' THEN $4::date ELSE paid_at END WHERE id = $1`, [inv.id, newPaid, newStatus, payDate]);
        return { payNumber, amount, newStatus, outstanding: total - newPaid, invoiceNumber: inv.invoice_number };
      });
      await recordAudit(humanAudit(c.user, 'record_payment', 'invoice', c.params.id, { newValues: { payment_number: out.payNumber, amount: out.amount, status: out.newStatus }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/invoices/${c.params.id}`, `Pembayaran ${out.payNumber} sebesar ${rupiah(out.amount)} dicatat & dijurnal. ${out.newStatus === 'paid' ? `Invoice ${out.invoiceNumber} LUNAS.` : `Sisa tagihan ${rupiah(out.outstanding)}.`}`, 'ok');
    } },
  { method: 'POST', path: '/invoices/:id/collection', perm: 'collection:manage', handler: async (c) => {
      const inv = (await query(`SELECT id, invoice_number FROM invoices WHERE id = $1`, [c.params.id])).rows[0];
      if (!inv) throw new Error('Invoice tidak ditemukan.');
      const note = inputTrim(c, 'note');
      if (!note) throw new Error('Catatan penagihan wajib diisi.');
      const channel = ['whatsapp', 'email', 'telepon', 'kunjungan'].includes(inputTrim(c, 'channel')) ? inputTrim(c, 'channel') : 'whatsapp';
      const actionDate = inputDate(c, 'action_date', todayIso())!;
      const followUp = inputDate(c, 'follow_up_date', null);
      const ins = await query<{ id: string }>(
        `INSERT INTO collection_actions (invoice_id, action_date, channel, note, follow_up_date, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [inv.id, actionDate, channel, note, followUp, c.user.id]
      );
      await recordAudit(humanAudit(c.user, 'log_collection_action', 'invoice', inv.id, { newValues: { collection_id: ins.rows[0].id, channel, note, follow_up_date: followUp }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/invoices/${inv.id}`, 'Tindakan penagihan dicatat.', 'ok');
    } },
  { method: 'GET', path: '/finance/ar', handler: (c) => arPage(c) },
  { method: 'GET', path: '/finance/ap', handler: (c) => apPage(c) },
  { method: 'GET', path: '/finance/payments', handler: (c) => paymentsPage(c) },
  { method: 'GET', path: '/finance/supplier-payments', handler: (c) => supplierPaymentsPage(c) },
];
