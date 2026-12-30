/** Modul akuntansi & laporan: jurnal umum, neraca saldo, laba rugi, arus kas, tutup buku, profitabilitas proyek, digest manajemen. */
import type { Route, Ctx } from '../ctx';
import { inputDate, inputMoney, inputTrim } from '../ctx';
import { query, withTx } from '../../lib/db';
import { humanAudit, recordAudit } from '../../lib/audit';
import { getSettings } from '../../lib/config';
import { sendMail } from '../../lib/mailer';
import { postJournal } from '../../lib/ledger';
import { manualJournal, type JournalLine } from '../../engine/journal';
import {
  REF_LABELS,
  buildDigest,
  digestToText,
  getCashAndBankBalance,
  getCashflow,
  getIncomeStatement,
  getTrialBalance,
} from '../../services/reports';
import { computeAllProjects } from '../../services/projects';
import { toCsv } from '../../lib/csv';
import { badge, card, emptyState, field, infoList, page, pill, postButton, table } from '../ui';
import { esc, flashRedirect, formatDate, formatDateTime, formatPercent, isoDate, rupiah, sendCsv, sendHtml, todayIso } from '../http';

function rangeDefaults(c: Ctx): { from: string; to: string } {
  const today = todayIso();
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const fromRaw = c.query.get('from') ?? '';
  const toRaw = c.query.get('to') ?? '';
  const ok = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
  return { from: ok(fromRaw) ? fromRaw : yearStart, to: ok(toRaw) ? toRaw : today };
}

function rangeForm(action: string, from: string, to: string, extra = ''): string {
  return `<form method="get" action="${esc(action)}" class="convert-form">
    <label class="small">Dari <input type="date" name="from" value="${esc(from)}"></label>
    <label class="small">s.d. <input type="date" name="to" value="${esc(to)}"></label>
    ${extra}
    <button class="btn" type="submit">Tampilkan</button>
    <a class="btn btn-sm" href="${esc(action)}?from=${esc(from)}&amp;to=${esc(to)}&amp;export=csv">Ekspor CSV</a>
  </form>`;
}

/* ============================== JURNAL UMUM ============================== */

async function journalsPage(c: Ctx): Promise<void> {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(c.query.get('from') ?? '') ? c.query.get('from')! : '';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(c.query.get('to') ?? '') ? c.query.get('to')! : '';
  const refType = c.query.get('ref') ?? '';
  const highlight = c.query.get('entry') ?? '';
  const params: unknown[] = [];
  const conds: string[] = [`je.status = 'posted'`];
  if (from) {
    params.push(from);
    conds.push(`je.entry_date >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    conds.push(`je.entry_date <= $${params.length}`);
  }
  if (refType) {
    params.push(refType);
    conds.push(`je.reference_type = $${params.length}`);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const entries = await query(
    `SELECT je.*, p.project_code, u.username AS posted_by_name
     FROM journal_entries je LEFT JOIN projects p ON p.id = je.project_id LEFT JOIN users u ON u.id = je.posted_by
     ${where} ORDER BY je.entry_date DESC, je.entry_number DESC LIMIT 200`,
    params
  );
  const ids = entries.rows.map((e: any) => e.id);
  const linesRes = ids.length
    ? await query(
        `SELECT jl.entry_id, jl.description, jl.debit, jl.credit, a.code, a.name FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
         WHERE jl.entry_id = ANY($1::uuid[]) ORDER BY jl.entry_id, a.code, jl.id`,
        [ids]
      )
    : { rows: [] as any[] };
  const linesByEntry = new Map<string, any[]>();
  for (const l of linesRes.rows) {
    const arr = linesByEntry.get(l.entry_id) ?? [];
    arr.push(l);
    linesByEntry.set(l.entry_id, arr);
  }
  if (c.query.get('export') === 'csv') {
    const rows: Array<Array<string | number>> = [];
    for (const e of entries.rows) {
      for (const l of linesByEntry.get(e.id) ?? []) {
        rows.push([isoDate(e.entry_date), e.entry_number, e.description, e.reference_type ?? '', l.code, l.name, l.description ?? '', Number(l.debit), Number(l.credit)]);
      }
    }
    sendCsv(c.res, `jurnal-umum-${todayIso()}.csv`, toCsv(['Tanggal', 'No. Jurnal', 'Deskripsi', 'Referensi', 'Kode Akun', 'Nama Akun', 'Keterangan Baris', 'Debit', 'Kredit'], rows));
    return;
  }

  const blocks = entries.rows
    .map((e: any) => {
      const lines = linesByEntry.get(e.id) ?? [];
      const totalDebit = lines.reduce((s, l) => s + Number(l.debit), 0);
      const lineHtml = lines
        .map(
          (l) => `<tr><td><code>${esc(l.code)}</code></td><td>${esc(l.name)}</td><td><span class="small muted">${esc(l.description ?? '')}</span></td><td class="num">${Number(l.debit) ? rupiah(l.debit) : ''}</td><td class="num">${Number(l.credit) ? rupiah(l.credit) : ''}</td></tr>`
        )
        .join('');
      return `<details class="card"${highlight === e.id ? ' open' : ''} style="padding:12px 16px"><summary style="cursor:pointer;display:flex;gap:12px;flex-wrap:wrap;align-items:center">
          <code><strong>${esc(e.entry_number)}</strong></code>
          <span class="small nowrap">${formatDate(e.entry_date)}</span>
          <span style="flex:1;min-width:200px">${esc(e.description)}</span>
          ${e.project_code ? `<a class="badge badge-info" href="/projects/${esc(e.project_id)}">${esc(e.project_code)}</a>` : ''}
          ${pill(REF_LABELS[e.reference_type] ?? e.reference_type ?? 'manual', 'muted')}
          <span class="num small">${rupiah(totalDebit)}</span>
        </summary>
        <div class="table-wrap" style="margin-top:10px"><table class="table"><thead><tr><th>Akun</th><th>Nama</th><th>Keterangan</th><th class="num">Debit</th><th class="num">Kredit</th></tr></thead><tbody>${lineHtml}
          <tr><td colspan="3"><strong>Total</strong></td><td class="num"><strong>${rupiah(totalDebit)}</strong></td><td class="num"><strong>${rupiah(lines.reduce((s, l) => s + Number(l.credit), 0))}</strong></td></tr></tbody></table></div>
        <p class="small muted" style="margin:6px 0 0">Diposting ${formatDateTime(e.posted_at)} oleh ${esc(e.posted_by_name ?? 'sistem')}${e.reference_id ? ` · Ref ID ${esc(e.reference_id)}` : ''}</p>
      </details>`;
    })
    .join('');

  const refOptions = ['', 'invoice', 'payment', 'goods_receipt', 'stock_move', 'supplier_invoice', 'supplier_payment', 'direct_cost', 'labor_log', 'ncr', 'manual']
    .map((k) => `<option value="${esc(k)}"${k === refType ? ' selected' : ''}>${esc(k ? REF_LABELS[k] ?? k : 'Semua jenis referensi')}</option>`)
    .join('');
  const body = `
    <div class="card-head">
      <form method="get" action="/accounting/journals" class="convert-form">
        <input type="date" name="from" value="${esc(from)}" title="Dari tanggal">
        <input type="date" name="to" value="${esc(to)}" title="Sampai tanggal">
        <select name="ref">${refOptions}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="btn-row"><a class="btn btn-sm" href="/accounting/journals?export=csv">Ekspor CSV</a><a class="btn btn-sm btn-primary" href="/accounting/journals/new">+ Jurnal Manual</a></span>
    </div>
    ${blocks || emptyState('Belum ada jurnal', 'Jurnal terbentuk otomatis saat invoice diterbitkan, pembayaran dicatat, GR diposting, faktur supplier disetujui, dan transaksi biaya lainnya.')}
    <p class="small muted">Menampilkan maks. 200 entri terbaru. Klik baris untuk melihat rincian baris debit/kredit.</p>`;
  sendHtml(c.res, await page(c, { active: 'journals', title: 'Jurnal Umum', subtitle: 'Buku jurnal double-entry seluruh transaksi keuangan.', body }));
}

async function journalNewPage(c: Ctx): Promise<void> {
  const accounts = (await query(`SELECT code, name, type FROM accounts WHERE is_active = true ORDER BY code`)).rows;
  const options = accounts.map((a: any) => `<option value="${esc(a.code)}">${esc(a.code)} — ${esc(a.name)}</option>`).join('');
  const rows = Array.from({ length: 6 }, (_, i) => `<tr>
      <td><select name="account_${i + 1}" style="width:100%"><option value="">— akun —</option>${options}</select></td>
      <td><input type="number" name="debit_${i + 1}" min="0" step="1" placeholder="0" style="width:120px"></td>
      <td><input type="number" name="credit_${i + 1}" min="0" step="1" placeholder="0" style="width:120px"></td>
      <td><input type="text" name="desc_${i + 1}" placeholder="keterangan baris (opsional)" style="width:100%"></td>
    </tr>`).join('');
  const body = `
    <p class="crumbs"><a href="/accounting/journals">← Jurnal Umum</a></p>
    <section class="card">
      <h2>Buat Jurnal Manual</h2>
      <form method="post" action="/accounting/journals" class="stack">
        <div class="grid-3">
          ${field('Tanggal jurnal *', `<input type="date" name="entry_date" required value="${todayIso()}" max="${todayIso()}">`)}
          ${field('Deskripsi *', '<input type="text" name="description" required placeholder="mis. penyesuaian beban listrik kantor">')}
          ${field('Proyek terkait (opsional)', '<input type="text" name="project_code" placeholder="—">', 'Isi kode proyek (mis. PRJ-2026-0001) untuk membebankan baris ke proyek.')}
        </div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Akun</th><th>Debit (Rp)</th><th>Kredit (Rp)</th><th>Keterangan baris</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="small muted" style="margin:0">Total debit harus sama dengan total kredit. Minimal 2 baris berisi. Jurnal manual yang sudah diposting tidak dapat diubah — buat jurnal koreksi bila perlu.</p>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Posting Jurnal</button><a class="btn" href="/accounting/journals">Batal</a></div>
      </form>
    </section>`;
  sendHtml(c.res, await page(c, { active: 'journals', title: 'Jurnal Manual', subtitle: 'Pencatatan penyesuaian & transaksi lain yang tidak otomatis.', body }));
}

/* ============================== NERACA SALDO ============================== */

async function trialBalancePage(c: Ctx): Promise<void> {
  const { from, to } = rangeDefaults(c);
  const r = await getTrialBalance(from, to);
  if (c.query.get('export') === 'csv') {
    const csv = toCsv(
      ['Kode', 'Nama Akun', 'Tipe', 'Debit Periode', 'Kredit Periode', 'Saldo'],
      r.rows.map((x) => [x.code, x.name, x.type, x.debitPeriod, x.creditPeriod, x.balance])
    );
    sendCsv(c.res, `neraca-saldo-${from}-${to}.csv`, csv);
    return;
  }
  const rows = r.rows.map((x) => [
    `<code>${esc(x.code)}</code>`,
    esc(x.name),
    pill(x.type, 'muted'),
    `<span class="num">${x.debitPeriod ? rupiah(x.debitPeriod) : '—'}</span>`,
    `<span class="num">${x.creditPeriod ? rupiah(x.creditPeriod) : '—'}</span>`,
    `<span class="num"><strong>${x.balance === 0 ? '—' : rupiah(Math.abs(x.balance))}</strong></span>`,
    `<span class="small">${x.balance > 0 ? 'Debit' : x.balance < 0 ? 'Kredit' : '—'}</span>`,
  ]);
  const body = `
    <div class="card-head">${rangeForm('/accounting/trial-balance', from, to)}<span class="badge ${r.balanced ? 'badge-ok' : 'badge-err'}">${r.balanced ? 'Seimbang' : 'TIDAK SEIMBANG'}</span></div>
    <div class="stats">
      <div class="stat"><div class="stat-label">Mutasi Debit Periode</div><div class="stat-value">${rupiah(r.totalDebitPeriod)}</div></div>
      <div class="stat"><div class="stat-label">Mutasi Kredit Periode</div><div class="stat-value">${rupiah(r.totalCreditPeriod)}</div></div>
      <div class="stat"><div class="stat-label">Saldo Debit s.d. ${formatDate(to)}</div><div class="stat-value">${rupiah(r.totalEndDebit)}</div></div>
      <div class="stat"><div class="stat-label">Saldo Kredit s.d. ${formatDate(to)}</div><div class="stat-value">${rupiah(r.totalEndCredit)}</div></div>
    </div>
    ${card('Neraca Saldo', table(['Kode', 'Nama Akun', 'Tipe', 'Debit Periode', 'Kredit Periode', '#Saldo', 'Posisi'], rows, 'Belum ada jurnal pada rentang tanggal ini.'), { flush: true })}
    <p class="small muted">Saldo adalah akumulasi s.d. tanggal akhir (bukan hanya periode). Debit positif, kredit negatif — ditampilkan nilai absolut beserta posisinya.</p>`;
  sendHtml(c.res, await page(c, { active: 'trial-balance', title: 'Neraca Saldo', subtitle: 'Ringkasan saldo seluruh akun buku besar.', body }));
}

async function incomeStatementPage(c: Ctx): Promise<void> {
  const { from, to } = rangeDefaults(c);
  const r = await getIncomeStatement(from, to);
  if (c.query.get('export') === 'csv') {
    const rows: Array<Array<string | number>> = [];
    for (const x of r.revenue) rows.push(['Pendapatan', x.code, x.name, x.amount]);
    rows.push(['Total Pendapatan', '', '', r.totalRevenue]);
    for (const x of r.expense) rows.push(['Beban', x.code, x.name, x.amount]);
    rows.push(['Total Beban', '', '', r.totalExpense]);
    rows.push(['Laba (Rugi) Bersih', '', '', r.netIncome]);
    sendCsv(c.res, `laba-rugi-${from}-${to}.csv`, toCsv(['Kelompok', 'Kode', 'Nama Akun', 'Jumlah'], rows));
    return;
  }
  const revRows = r.revenue.map((x) => [`<code>${esc(x.code)}</code>`, esc(x.name), `<span class="num">${rupiah(x.amount)}</span>`]);
  const expRows = r.expense.map((x) => [`<code>${esc(x.code)}</code>`, esc(x.name), `<span class="num">${rupiah(x.amount)}</span>`]);
  const margin = r.totalRevenue > 0 ? (r.netIncome / r.totalRevenue) * 100 : 0;
  const body = `
    <div class="card-head">${rangeForm('/accounting/income-statement', from, to)}</div>
    <div class="stats">
      <div class="stat"><div class="stat-label">Total Pendapatan</div><div class="stat-value">${rupiah(r.totalRevenue)}</div></div>
      <div class="stat"><div class="stat-label">Total Beban</div><div class="stat-value">${rupiah(r.totalExpense)}</div></div>
      <div class="stat"><div class="stat-label">Laba (Rugi) Bersih</div><div class="stat-value" style="${r.netIncome < 0 ? 'color:var(--err)' : ''}">${rupiah(r.netIncome)}</div><div class="stat-hint">Margin bersih ${formatPercent(margin, 1)}</div></div>
    </div>
    <div class="grid-2">
      ${card('Pendapatan', table(['Kode', 'Akun', '#Jumlah'], revRows, 'Belum ada pendapatan pada periode ini.'))}
      ${card('Beban', table(['Kode', 'Akun', '#Jumlah'], expRows, 'Belum ada beban pada periode ini.'))}
    </div>
    ${card('Laba Rugi Ringkas', table(['Pos', '#Jumlah'], [
      ['Total Pendapatan', `<span class="num">${rupiah(r.totalRevenue)}</span>`],
      ['Total Beban', `<span class="num">(${rupiah(r.totalExpense)})</span>`],
      [`<strong>Laba (Rugi) Bersih</strong>`, `<span class="num"><strong>${rupiah(r.netIncome)}</strong></span>`],
    ]), { flush: true })}
    <p class="small muted">Disusun dari akun pendapatan (4-xxxx) dan beban (5-xxxx, 6-2xxx) yang diposting pada periode ${formatDate(from)} s.d. ${formatDate(to)}. Beban pokok proyek diakui saat material keluar gudang / upah & biaya langsung dicatat, bukan saat HPP penawaran.</p>`;
  sendHtml(c.res, await page(c, { active: 'income-statement', title: 'Laporan Laba Rugi', subtitle: 'Pendapatan, beban, dan laba bersih periode.', body }));
}

async function cashflowPage(c: Ctx): Promise<void> {
  const { from, to } = rangeDefaults(c);
  const r = await getCashflow(from, to);
  const cashNow = await getCashAndBankBalance();
  if (c.query.get('export') === 'csv') {
    const rows: Array<Array<string | number>> = [
      ['Saldo awal kas & bank', '', '', r.opening],
      ['Penerimaan', '', '', r.inflow],
      ['Pengeluaran', '', '', r.outflow],
      ['Saldo akhir', '', '', r.closing],
    ];
    for (const x of r.byRef) rows.push(['Arus kas per referensi', x.refType, REF_LABELS[x.refType] ?? '', x.inflow - x.outflow]);
    sendCsv(c.res, `arus-kas-${from}-${to}.csv`, toCsv(['Keterangan', 'Referensi', 'Label', 'Jumlah'], rows));
    return;
  }
  const refRows = r.byRef.map((x) => [
    esc(REF_LABELS[x.refType] ?? x.refType),
    `<span class="num">${x.inflow ? rupiah(x.inflow) : '—'}</span>`,
    `<span class="num">${x.outflow ? rupiah(x.outflow) : '—'}</span>`,
    `<span class="num"><strong>${rupiah(x.inflow - x.outflow)}</strong></span>`,
  ]);
  const body = `
    <div class="card-head">${rangeForm('/accounting/cashflow', from, to)}</div>
    <div class="stats">
      <div class="stat"><div class="stat-label">Saldo Awal (${formatDate(from)})</div><div class="stat-value">${rupiah(r.opening)}</div></div>
      <div class="stat"><div class="stat-label">Penerimaan</div><div class="stat-value">${rupiah(r.inflow)}</div></div>
      <div class="stat"><div class="stat-label">Pengeluaran</div><div class="stat-value">${rupiah(r.outflow)}</div></div>
      <div class="stat"><div class="stat-label">Saldo Akhir (${formatDate(to)})</div><div class="stat-value">${rupiah(r.closing)}</div></div>
    </div>
    ${card('Arus Kas per Jenis Transaksi', table(['Jenis', '#Masuk', '#Keluar', '#Neto'], refRows, 'Tidak ada mutasi kas/bank pada periode ini.'), { flush: true })}
    ${infoList([['Saldo kas & bank saat ini (semua waktu)', `<strong>${rupiah(cashNow.total)}</strong> (kas ${rupiah(cashNow.kas)} · bank ${rupiah(cashNow.bank)})`]])}
    <p class="small muted">Arus kas dihitung dari mutasi akun Kas (111002) &amp; Bank (112001) pada jurnal terposting. Transaksi non-kas (GR, faktur supplier, akrual) tidak dihitung sebagai arus kas.</p>`;
  sendHtml(c.res, await page(c, { active: 'cashflow', title: 'Arus Kas', subtitle: 'Mutasi kas dan bank per periode.', body }));
}

/* ============================== TUTUP BUKU ============================== */

async function periodsPage(c: Ctx): Promise<void> {
  const periods = await query(
    `SELECT p.period, p.status, p.closed_at, p.notes, p.closed_by, u.username AS closed_by_name,
            COALESCE((SELECT count(*) FROM journal_entries je WHERE to_char(je.entry_date, 'YYYY-MM') = p.period), 0) AS entry_count
     FROM (
       SELECT period, status, closed_at, notes, closed_by FROM accounting_periods
       UNION
       SELECT DISTINCT to_char(entry_date, 'YYYY-MM') AS period, 'open' AS status, NULL::timestamptz AS closed_at, NULL::text AS notes, NULL::uuid AS closed_by FROM journal_entries
     ) p
     LEFT JOIN users u ON u.id = p.closed_by
     ORDER BY p.period DESC LIMIT 36`
  );
  const rows = periods.rows
    .sort((a: any, b: any) => b.period.localeCompare(a.period))
    .map((p: any) => [
      `<strong>${esc(p.period)}</strong>`,
      badge(p.status === 'closed' ? 'closed' : 'open'),
      String(Number(p.entry_count)),
      p.closed_at ? `${formatDateTime(p.closed_at)} oleh ${esc(p.closed_by_name ?? '—')}` : '—',
      p.status === 'closed'
        ? postButton(c, `/accounting/periods/reopen`, 'Buka Kembali', { confirm: `Buka kembali periode ${p.period}? Posting ke periode ini akan diizinkan lagi.`, fields: { period: p.period } })
        : postButton(c, `/accounting/periods/close`, 'Tutup Periode', { cls: 'btn-primary', confirm: `Tutup periode ${p.period}? Setelah ditutup, tidak ada jurnal (otomatis/manual) yang dapat diposting ke periode ini sampai dibuka kembali.` , fields: { period: p.period } }),
    ]);
  const body = `
    ${card('Tutup Buku per Periode', table(['Periode', 'Status', '#Jurnal', 'Ditutup', 'Aksi'], rows, 'Belum ada periode / jurnal.'), { flush: true })}
    ${card('Tutup Periode Baru / Catatan', `
      <form method="post" action="/accounting/periods/close" class="convert-form">
        <label class="small">Periode (YYYY-MM) <input type="text" name="period" pattern="\\d{4}-\\d{2}" placeholder="2026-11" required size="9"></label>
        <input type="text" name="notes" placeholder="catatan penutupan (opsional)" style="min-width:260px">
        <button class="btn btn-primary" type="submit" data-confirm="Tutup periode ini?">Tutup Periode</button>
      </form>
      <p class="small muted" style="margin:8px 0 0">Menutup periode mencegah posting jurnal baru bertanggal di dalamnya (termasuk dari invoice, pembayaran, GR, faktur supplier, upah, biaya). Pastikan seluruh transaksi &amp; rekonsiliasi periode tersebut sudah lengkap.</p>`)}
    <p class="small muted">Disarankan: cetak/ekspor Neraca Saldo, Laba Rugi, dan Arus Kas sebelum menutup periode sebagai arsip.</p>`;
  sendHtml(c.res, await page(c, { active: 'periods', title: 'Tutup Buku', subtitle: 'Kunci periode akuntansi yang sudah final.', body }));
}

/* ============================== LAPORAN PROYEK & DIGEST ============================== */

const FLAG_LABEL: Record<string, string> = { ok: 'Aman', watch: 'Pantau', risk: 'Risiko' };
const FLAG_BADGE: Record<string, string> = { ok: 'badge-ok', watch: 'badge-warn', risk: 'badge-err' };

async function projectProfitabilityPage(c: Ctx): Promise<void> {
  const all = await computeAllProjects();
  if (c.query.get('export') === 'csv') {
    const csv = toCsv(
      ['Kode', 'Proyek', 'Status', 'Nilai Kontrak DPP', 'Sudah Ditagih', 'Diterima', 'Material', 'Upah', 'Biaya Langsung', 'NCR', 'Total Biaya', 'EAC', 'Proyeksi Laba', 'Margin Proyeksi %', 'Margin Rencana %', 'Status Kesehatan'],
      all.map((p) => [p.projectCode, p.projectName, p.status, p.contractDpp, p.billedDpp, p.collected, p.actualMaterial, p.actualLabor, p.actualDirect, p.actualNcr, p.actualCost, p.eac, p.forecastProfit, p.forecastMarginPercent, p.plannedMarginPercent ?? '', FLAG_LABEL[p.flag] ?? p.flag])
    );
    sendCsv(c.res, `profitabilitas-proyek-${todayIso()}.csv`, csv);
    return;
  }
  const active = all.filter((p) => ['active', 'completed'].includes(p.status));
  const totals = active.reduce(
    (s, p) => ({
      contract: s.contract + p.contractDpp,
      cost: s.cost + p.actualCost,
      eac: s.eac + p.eac,
      profit: s.profit + p.forecastProfit,
      billed: s.billed + p.billedDpp,
      collected: s.collected + p.collected,
    }),
    { contract: 0, cost: 0, eac: 0, profit: 0, billed: 0, collected: 0 }
  );
  const rows = all.map((p) => [
    `<a href="/projects/${esc(p.projectId)}"><strong>${esc(p.projectCode)}</strong></a><br><span class="small muted">${esc(p.customerName ?? '—')}</span>`,
    `${esc(p.projectName)}<br>${badge(p.status)}`,
    `<span class="num">${rupiah(p.contractDpp)}</span>`,
    `<span class="num">${rupiah(p.billedDpp)}</span><br><span class="small muted">diterima ${rupiah(p.collected)}</span>`,
    `<span class="num">${rupiah(p.actualMaterial)}</span><br><span class="small muted">upah ${rupiah(p.actualLabor)} · lain ${rupiah(p.actualDirect + p.actualNcr)}</span>`,
    `<span class="num">${rupiah(p.eac)}</span>`,
    `<span class="num"><strong>${rupiah(p.forecastProfit)}</strong></span>`,
    `${formatPercent(p.forecastMarginPercent, 1)}${p.plannedMarginPercent != null ? `<br><span class="small muted">rencana ${formatPercent(p.plannedMarginPercent, 1)}</span>` : ''}`,
    `<span class="badge ${FLAG_BADGE[p.flag] ?? 'badge-muted'}">${esc(FLAG_LABEL[p.flag] ?? p.flag)}</span>`,
  ]);
  const body = `
    <div class="stats">
      <div class="stat"><div class="stat-label">Nilai Kontrak (proyek aktif/selesai)</div><div class="stat-value">${rupiah(totals.contract)}</div></div>
      <div class="stat"><div class="stat-label">Biaya Aktual</div><div class="stat-value">${rupiah(totals.cost)}</div></div>
      <div class="stat"><div class="stat-label">EAC (Estimasi Biaya Akhir)</div><div class="stat-value">${rupiah(totals.eac)}</div></div>
      <div class="stat"><div class="stat-label">Proyeksi Laba</div><div class="stat-value">${rupiah(totals.profit)}</div><div class="stat-hint">margin ${formatPercent(totals.contract > 0 ? (totals.profit / totals.contract) * 100 : 0, 1)}</div></div>
    </div>
    <div class="card-head">
      <span class="small muted">EAC = biaya aktual + sisa pekerjaan menurut progres (atau HPP rencana bila belum ada progres).</span>
      <span class="btn-row"><a class="btn btn-sm" href="/reports/projects?export=csv">Ekspor CSV</a></span>
    </div>
    ${card('Profitabilitas Proyek', table(['Proyek', 'Nama', '#Kontrak DPP', '#Ditagih / Diterima', '#Biaya Aktual', '#EAC', '#Proyeksi Laba', 'Margin', 'Kesehatan'], rows, 'Belum ada proyek.'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'report-projects', title: 'Profitabilitas Proyek', subtitle: 'Proyeksi laba/rugi tiap proyek berdasarkan biaya aktual dan progres.', body }));
}

async function digestPage(c: Ctx): Promise<void> {
  const settings = await getSettings();
  const d = await buildDigest();
  const text = digestToText(d, settings.companyName);
  const k = d.kpis;
  const riskRows = d.risky.map((p) => [
    `<a href="/projects/${esc(p.projectId)}"><strong>${esc(p.projectCode)}</strong></a>`,
    esc(p.projectName),
    `${p.progressPercent}%`,
    formatPercent(p.forecastMarginPercent, 1),
    `<span class="num">${rupiah(p.eac)}</span>`,
    `<span class="badge ${FLAG_BADGE[p.flag] ?? 'badge-muted'}">${esc(FLAG_LABEL[p.flag] ?? p.flag)}</span>`,
  ]);
  const pendingRows = d.pending.map((p) => [`<a href="${esc(p.href)}">${esc(p.label)}</a>`, String(p.count)]);
  const body = `
    <div class="card-head">
      <span class="small muted">Per ${formatDate(d.date)} · ringkasan otomatis untuk pimpinan (deterministik dari data sistem).</span>
      <span class="btn-row">
        <form method="post" action="/reports/digest/send" class="inline"><button class="btn btn-sm btn-primary" type="submit">Kirim Email Digest</button></form>
      </span>
    </div>
    <div class="stats">
      <div class="stat"><div class="stat-label">Kas &amp; Bank</div><div class="stat-value">${rupiah(k.cash.total)}</div><div class="stat-hint">kas ${rupiah(k.cash.kas)} · bank ${rupiah(k.cash.bank)}</div></div>
      <div class="stat"><div class="stat-label">Pendapatan Bulan Ini</div><div class="stat-value">${rupiah(k.revenueMtd)}</div><div class="stat-hint">tahun ini ${rupiah(k.revenueYtd)}</div></div>
      <div class="stat"><div class="stat-label">Laba Bersih Tahun Ini</div><div class="stat-value">${rupiah(k.netProfitYtd)}</div></div>
      <div class="stat"><div class="stat-label">Piutang Usaha</div><div class="stat-value">${rupiah(k.arOutstanding)}</div><div class="stat-hint">jatuh tempo ${rupiah(k.arOverdue)}</div></div>
      <div class="stat"><div class="stat-label">Utang Usaha</div><div class="stat-value">${rupiah(k.apOutstanding)}</div><div class="stat-hint">jatuh tempo 30 hari ${rupiah(k.apDue30)}</div></div>
      <div class="stat"><div class="stat-label">Proyeksi Kas 30 Hari</div><div class="stat-value">${rupiah(k.projection.closing)}</div></div>
    </div>
    <div class="grid-2">
      ${card('Proyek Perlu Perhatian', table(['Proyek', 'Nama', 'Progres', 'Margin Proyeksi', '#EAC', 'Status'], riskRows, 'Tidak ada proyek berisiko — semua dalam batas aman.'))}
      ${card('Menunggu Tindakan', table(['Item', '#Jumlah'], pendingRows))}
    </div>
    ${d.topOverdue.length ? card('Invoice Lewat Jatuh Tempo', table(['Invoice', 'Pelanggan', 'Proyek', 'Jatuh Tempo', '#Sisa', 'Terlambat'], d.topOverdue.map((r) => [`<a href="/invoices/${esc(r.id)}">${esc(r.number)}</a>`, esc(r.party), esc(r.projectName ?? '—'), formatDate(r.dueDate), `<span class="num">${rupiah(r.outstanding)}</span>`, `<span class="badge badge-err">${r.daysOverdue} hari</span>`])), { flush: true }) : ''}
    ${d.lowStock.length ? card('Stok di Bawah Minimum', table(['Kode', 'Item', '#Stok', '#Min', 'Satuan'], d.lowStock.map((s) => [`<code>${esc(s.code)}</code>`, esc(s.name), String(s.quantity), String(s.minStock), esc(s.unit)])), { flush: true }) : ''}
    ${card('Teks Digest (siap dikirim)', `<pre style="white-space:pre-wrap;font-family:inherit;font-size:.9rem;margin:0">${esc(text)}</pre>`)}`;
  sendHtml(c.res, await page(c, { active: 'report-digest', title: 'Digest Manajemen', subtitle: 'Ringkasan kondisi bisnis: kas, laba, piutang/utang, proyek berisiko, stok.', body }));
}

/* ============================== ROUTES ============================== */

export const accountingRoutes: Route[] = [
  { method: 'GET', path: '/accounting/journals', handler: (c) => journalsPage(c) },
  { method: 'GET', path: '/accounting/journals/new', perm: 'journal:create', handler: (c) => journalNewPage(c) },
  { method: 'POST', path: '/accounting/journals', perm: 'journal:create', handler: async (c) => {
      const description = inputTrim(c, 'description');
      if (!description) throw new Error('Deskripsi jurnal wajib diisi.');
      const entryDate = inputDate(c, 'entry_date', todayIso())!;
      const linesInput: Array<{ accountCode: string; description?: string; debit: number; credit: number }> = [];
      for (let i = 1; i <= 8; i++) {
        const code = inputTrim(c, `account_${i}`);
        const debit = inputMoney(c, `debit_${i}`, 0);
        const credit = inputMoney(c, `credit_${i}`, 0);
        if (!code && debit === 0 && credit === 0) continue;
        if (!code) throw new Error(`Baris ${i}: akun wajib dipilih bila ada nominal.`);
        if (debit < 0 || credit < 0) throw new Error(`Baris ${i}: nominal tidak boleh negatif.`);
        if (debit > 0 && credit > 0) throw new Error(`Baris ${i}: isi debit ATAU kredit, bukan keduanya.`);
        if (debit === 0 && credit === 0) continue;
        linesInput.push({ accountCode: code, description: inputTrim(c, `desc_${i}`) || undefined, debit, credit });
      }
      const lines: JournalLine[] = manualJournal(linesInput);
      const projectCode = inputTrim(c, 'project_code');
      let projectId: string | null = null;
      if (projectCode) {
        const p = (await query(`SELECT id FROM projects WHERE upper(project_code) = upper($1)`, [projectCode])).rows[0];
        if (!p) throw new Error(`Proyek dengan kode ${projectCode} tidak ditemukan.`);
        projectId = p.id;
      }
      const out = await withTx(async (client) =>
        postJournal(client, {
          entryDate,
          description,
          lines,
          referenceType: 'manual',
          referenceId: null,
          projectId,
          userId: c.user.id,
        })
      );
      await recordAudit(humanAudit(c.user, 'post_manual_journal', 'journal_entry', out.id, { newValues: { entry_number: out.entryNumber, description, lines: lines.length, amount: lines.reduce((s, l) => s + l.debit, 0) }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/accounting/journals?entry=${out.id}`, `Jurnal manual ${out.entryNumber} diposting.`, 'ok');
    } },
  { method: 'GET', path: '/accounting/trial-balance', perm: 'report:view', handler: (c) => trialBalancePage(c) },
  { method: 'GET', path: '/accounting/income-statement', perm: 'report:view', handler: (c) => incomeStatementPage(c) },
  { method: 'GET', path: '/accounting/cashflow', perm: 'report:view', handler: (c) => cashflowPage(c) },
  { method: 'GET', path: '/accounting/periods', perm: 'period:close', handler: (c) => periodsPage(c) },
  { method: 'POST', path: '/accounting/periods/close', perm: 'period:close', handler: async (c) => {
      const period = inputTrim(c, 'period');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error('Format periode harus YYYY-MM (mis. 2026-11).');
      const existing = (await query(`SELECT status FROM accounting_periods WHERE period = $1`, [period])).rows[0];
      if (existing?.status === 'closed') throw new Error(`Periode ${period} sudah ditutup.`);
      await query(
        `INSERT INTO accounting_periods (period, status, closed_by, closed_at, notes) VALUES ($1, 'closed', $2, now(), $3)
         ON CONFLICT (period) DO UPDATE SET status = 'closed', closed_by = EXCLUDED.closed_by, closed_at = now(), notes = EXCLUDED.notes`,
        [period, c.user.id, inputTrim(c, 'notes') || null]
      );
      await recordAudit(humanAudit(c.user, 'close_period', 'accounting_period', c.user.id, { newValues: { period, status: 'closed', notes: inputTrim(c, 'notes') || null }, policyCheck: 'RED_LINE', ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, '/accounting/periods', `Periode ${period} ditutup. Posting jurnal bertanggal di periode ini diblokir.`, 'ok');
    } },
  { method: 'POST', path: '/accounting/periods/reopen', perm: 'period:close', handler: async (c) => {
      const period = inputTrim(c, 'period');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error('Format periode tidak valid.');
      const existing = (await query(`SELECT status FROM accounting_periods WHERE period = $1`, [period])).rows[0];
      if (!existing || existing.status !== 'closed') throw new Error(`Periode ${period} tidak dalam status ditutup.`);
      await query(`UPDATE accounting_periods SET status = 'open', closed_by = NULL, closed_at = NULL WHERE period = $1`, [period]);
      await recordAudit(humanAudit(c.user, 'reopen_period', 'accounting_period', c.user.id, { oldValues: { period, status: 'closed' }, newValues: { period, status: 'open' }, policyCheck: 'RED_LINE', ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, '/accounting/periods', `Periode ${period} dibuka kembali.`, 'warn');
    } },
  { method: 'GET', path: '/reports/projects', perm: 'report:view', handler: (c) => projectProfitabilityPage(c) },
  { method: 'GET', path: '/reports/digest', perm: 'report:view', handler: (c) => digestPage(c) },
  { method: 'POST', path: '/reports/digest/send', perm: 'report:view', handler: async (c) => {
      const settings = await getSettings();
      const users = (await query(
        `SELECT DISTINCT u.email FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
         WHERE u.is_active = true AND u.email IS NOT NULL AND u.email <> '' AND r.code IN ('owner','finance','akuntan')`
      )).rows.map((u: any) => String(u.email));
      const recipients = Array.from(new Set([settings.email, ...users].filter(Boolean)));
      const d = await buildDigest();
      const text = digestToText(d, settings.companyName);
      let sent = 0;
      let skipped = 0;
      const errors: string[] = [];
      for (const to of recipients) {
        const mail = await sendMail({ to, subject: `Digest Manajemen ${settings.companyName} — ${d.date}`, text, referenceType: 'digest', sentBy: c.user.id });
        if (mail.ok) sent++;
        else if (mail.skipped) skipped++;
        else errors.push(`${to}: ${mail.error}`);
      }
      await recordAudit(humanAudit(c.user, 'send_digest_email', 'system', c.user.id, { newValues: { recipients, sent, skipped, errors }, ipAddress: c.ip, userAgent: c.ua }));
      if (sent === 0 && skipped > 0) flashRedirect(c.res, '/reports/digest', `Email digest dilewati (${skipped} penerima): SMTP belum dikonfigurasi di .env.`, 'warn');
      else if (errors.length) flashRedirect(c.res, '/reports/digest', `Digest terkirim ke ${sent} penerima; gagal: ${errors.join('; ')}`, 'warn');
      else flashRedirect(c.res, '/reports/digest', `Digest manajemen terkirim ke ${sent} penerima (${recipients.join(', ')}).`, 'ok');
    } },
];
