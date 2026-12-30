/** Laporan keuangan & manajemen (query agregat dari jurnal, invoice, dan data operasional). */
import { query, type Queryable } from '../lib/db';
import { agingBuckets, daysOverdue, type AgingResult } from '../engine/billing';
import { isoDate, todayIso } from '../server/http';
import { cashProjection } from '../engine/management';
import { ACC } from '../engine/journal';
import { computeAllProjects, type ProjectPnlRow } from './projects';

export interface TrialBalanceRow {
  code: string;
  name: string;
  type: string;
  normal: string;
  debitPeriod: number;
  creditPeriod: number;
  balance: number; // saldo kumulatif s.d. tanggal akhir (debit positif)
}

export interface TrialBalanceResult {
  from: string;
  to: string;
  rows: TrialBalanceRow[];
  totalDebitPeriod: number;
  totalCreditPeriod: number;
  totalEndDebit: number;
  totalEndCredit: number;
  balanced: boolean;
}

export async function getTrialBalance(from: string, to: string, db?: Queryable): Promise<TrialBalanceResult> {
  const res = await query<{
    code: string;
    name: string;
    type: string;
    normal_balance: string;
    debit_period: string;
    credit_period: string;
    balance: string;
  }>(
    `SELECT a.code, a.name, a.type, a.normal_balance,
            COALESCE(SUM(CASE WHEN je.entry_date BETWEEN $1 AND $2 THEN jl.debit ELSE 0 END), 0) AS debit_period,
            COALESCE(SUM(CASE WHEN je.entry_date BETWEEN $1 AND $2 THEN jl.credit ELSE 0 END), 0) AS credit_period,
            COALESCE(SUM(CASE WHEN je.entry_date <= $2 THEN jl.debit - jl.credit ELSE 0 END), 0) AS balance
     FROM accounts a
     LEFT JOIN journal_lines jl ON jl.account_id = a.id
     LEFT JOIN journal_entries je ON je.id = jl.entry_id AND je.status = 'posted'
     GROUP BY a.id
     HAVING COALESCE(SUM(CASE WHEN je.entry_date <= $2 THEN jl.debit - jl.credit ELSE 0 END), 0) <> 0
         OR COALESCE(SUM(CASE WHEN je.entry_date BETWEEN $1 AND $2 THEN jl.debit ELSE 0 END), 0) <> 0
     ORDER BY a.code`,
    [from, to],
    db
  );
  const rows: TrialBalanceRow[] = res.rows.map((r) => ({
    code: r.code,
    name: r.name,
    type: r.type,
    normal: r.normal_balance,
    debitPeriod: Number(r.debit_period),
    creditPeriod: Number(r.credit_period),
    balance: Number(r.balance),
  }));
  const totalDebitPeriod = rows.reduce((s, r) => s + r.debitPeriod, 0);
  const totalCreditPeriod = rows.reduce((s, r) => s + r.creditPeriod, 0);
  const totalEndDebit = rows.reduce((s, r) => s + (r.balance > 0 ? r.balance : 0), 0);
  const totalEndCredit = rows.reduce((s, r) => s + (r.balance < 0 ? -r.balance : 0), 0);
  return {
    from,
    to,
    rows,
    totalDebitPeriod,
    totalCreditPeriod,
    totalEndDebit,
    totalEndCredit,
    balanced: Math.abs(totalEndDebit - totalEndCredit) < 1 && Math.abs(totalDebitPeriod - totalCreditPeriod) < 1,
  };
}

export interface IncomeStatementLine {
  code: string;
  name: string;
  amount: number;
}

export interface IncomeStatementResult {
  from: string;
  to: string;
  revenue: IncomeStatementLine[];
  expense: IncomeStatementLine[];
  totalRevenue: number;
  totalExpense: number;
  netIncome: number;
}

export async function getIncomeStatement(from: string, to: string, db?: Queryable): Promise<IncomeStatementResult> {
  const res = await query<{ code: string; name: string; type: string; debit: string; credit: string }>(
    `SELECT a.code, a.name, a.type,
            COALESCE(SUM(jl.debit), 0) AS debit,
            COALESCE(SUM(jl.credit), 0) AS credit
     FROM accounts a
     JOIN journal_lines jl ON jl.account_id = a.id
     JOIN journal_entries je ON je.id = jl.entry_id AND je.status = 'posted'
     WHERE a.type IN ('revenue', 'expense') AND je.entry_date BETWEEN $1 AND $2
     GROUP BY a.id
     ORDER BY a.code`,
    [from, to],
    db
  );
  const revenue: IncomeStatementLine[] = [];
  const expense: IncomeStatementLine[] = [];
  for (const r of res.rows) {
    const debit = Number(r.debit);
    const credit = Number(r.credit);
    if (r.type === 'revenue') {
      const amount = credit - debit;
      if (amount !== 0) revenue.push({ code: r.code, name: r.name, amount });
    } else {
      const amount = debit - credit;
      if (amount !== 0) expense.push({ code: r.code, name: r.name, amount });
    }
  }
  const totalRevenue = revenue.reduce((s, r) => s + r.amount, 0);
  const totalExpense = expense.reduce((s, r) => s + r.amount, 0);
  return { from, to, revenue, expense, totalRevenue, totalExpense, netIncome: totalRevenue - totalExpense };
}

export interface CashflowResult {
  from: string;
  to: string;
  opening: number;
  inflow: number;
  outflow: number;
  closing: number;
  byRef: Array<{ refType: string; inflow: number; outflow: number }>;
}

export const REF_LABELS: Record<string, string> = {
  invoice: 'Penerimaan piutang (invoice)',
  payment: 'Pembayaran pelanggan',
  goods_receipt: 'Penerimaan barang (non-kas)',
  stock_move: 'Mutasi persediaan',
  supplier_invoice: 'Faktur supplier (non-kas)',
  supplier_payment: 'Pembayaran supplier',
  direct_cost: 'Biaya langsung proyek',
  labor_log: 'Upah tenaga kerja (utang gaji)',
  ncr: 'Biaya rework NCR',
  manual: 'Jurnal manual',
  opening: 'Saldo awal',
};

export async function getCashflow(from: string, to: string, db?: Queryable): Promise<CashflowResult> {
  const cashCodes = [ACC.kas, ACC.bank];
  const openRes = await query<{ bal: string }>(
    `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
     FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
     JOIN accounts a ON a.id = jl.account_id
     WHERE je.status = 'posted' AND a.code = ANY($1::text[]) AND je.entry_date < $2`,
    [cashCodes, from],
    db
  );
  const opening = Number(openRes.rows[0].bal);
  const flowRes = await query<{ ref_type: string; inflow: string; outflow: string }>(
    `SELECT COALESCE(je.reference_type, 'lainnya') AS ref_type,
            COALESCE(SUM(jl.debit), 0) AS inflow, COALESCE(SUM(jl.credit), 0) AS outflow
     FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
     JOIN accounts a ON a.id = jl.account_id
     WHERE je.status = 'posted' AND a.code = ANY($1::text[]) AND je.entry_date BETWEEN $2 AND $3
     GROUP BY 1 ORDER BY 1`,
    [cashCodes, from, to],
    db
  );
  const byRef = flowRes.rows.map((r) => ({ refType: r.ref_type, inflow: Number(r.inflow), outflow: Number(r.outflow) }));
  const inflow = byRef.reduce((s, r) => s + r.inflow, 0);
  const outflow = byRef.reduce((s, r) => s + r.outflow, 0);
  return { from, to, opening, inflow, outflow, closing: opening + inflow - outflow, byRef };
}

export async function getCashAndBankBalance(db?: Queryable): Promise<{ kas: number; bank: number; total: number }> {
  const res = await query<{ code: string; bal: string }>(
    `SELECT a.code, COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
     FROM accounts a
     JOIN journal_lines jl ON jl.account_id = a.id
     JOIN journal_entries je ON je.id = jl.entry_id AND je.status = 'posted'
     WHERE a.code = ANY($1::text[]) GROUP BY a.code`,
    [[ACC.kas, ACC.bank]],
    db
  );
  let kas = 0;
  let bank = 0;
  for (const r of res.rows) {
    if (r.code === ACC.kas) kas = Number(r.bal);
    if (r.code === ACC.bank) bank = Number(r.bal);
  }
  return { kas, bank, total: kas + bank };
}

export interface AgingRow {
  id: string;
  number: string;
  party: string;
  projectName: string | null;
  date: string;
  dueDate: string;
  total: number;
  paid: number;
  outstanding: number;
  daysOverdue: number;
  status: string;
}

export interface AgingReport {
  rows: AgingRow[];
  buckets: AgingResult;
  today: string;
}

export async function getArAging(today = todayIso(), db?: Queryable): Promise<AgingReport> {
  const res = await query(
    `SELECT i.id, i.invoice_number AS number, COALESCE(c.company_name, l.contact_person, 'Pelanggan') AS party,
            p.name AS project_name, i.created_at::date AS date, i.due_date, i.total, i.paid_amount, i.status
     FROM invoices i
     JOIN projects p ON p.id = i.project_id
     LEFT JOIN customers c ON c.id = p.customer_id
     LEFT JOIN leads l ON l.id = p.lead_id
     WHERE i.status IN ('sent','partial')
     ORDER BY i.due_date ASC`,
    [],
    db
  );
  const rows: AgingRow[] = res.rows.map((r) => {
    const total = Number(r.total);
    const paid = Number(r.paid_amount);
    const dueDate = isoDate(r.due_date);
    return {
      id: r.id,
      number: r.number,
      party: r.party,
      projectName: r.project_name,
      date: isoDate(r.date),
      dueDate,
      total,
      paid,
      outstanding: Math.max(0, total - paid),
      daysOverdue: Math.max(0, daysOverdue(dueDate, new Date(`${today}T00:00:00`))),
      status: r.status,
    };
  });
  const buckets = agingBuckets(rows.map((r) => ({ dueDate: r.dueDate, outstanding: r.outstanding })), new Date(`${today}T00:00:00`));
  return { rows, buckets, today };
}

export async function getApAging(today = todayIso(), db?: Queryable): Promise<AgingReport> {
  const res = await query(
    `SELECT si.id, si.internal_number AS number, s.company_name AS party, p.name AS project_name,
            si.invoice_date AS date, si.due_date, si.total, si.pph, si.paid_amount, si.status
     FROM supplier_invoices si
     JOIN suppliers s ON s.id = si.supplier_id
     LEFT JOIN projects p ON p.id = si.project_id
     WHERE si.status IN ('approved','partial')
     ORDER BY si.due_date ASC`,
    [],
    db
  );
  const rows: AgingRow[] = res.rows.map((r) => {
    const net = Number(r.total) - Number(r.pph);
    const paid = Number(r.paid_amount);
    const dueDate = isoDate(r.due_date);
    return {
      id: r.id,
      number: r.number,
      party: r.party,
      projectName: r.project_name,
      date: isoDate(r.date),
      dueDate,
      total: net,
      paid,
      outstanding: Math.max(0, net - paid),
      daysOverdue: Math.max(0, daysOverdue(dueDate, new Date(`${today}T00:00:00`))),
      status: r.status,
    };
  });
  const buckets = agingBuckets(rows.map((r) => ({ dueDate: r.dueDate, outstanding: r.outstanding })), new Date(`${today}T00:00:00`));
  return { rows, buckets, today };
}

// Akumulasi per tujuh hari. Tagihan yang sudah terlambat masuk minggu pertama.
export function weeklyCash(today: string, opening: number, ar: Pick<AgingRow, 'dueDate'|'outstanding'>[], ap: Pick<AgingRow, 'dueDate'|'outstanding'>[]) {
  const net = Array<number>(13).fill(0);
  for (const [rows, sign] of [[ar, 1], [ap, -1]] as const) {
    for (const row of rows) {
      const week = Math.max(0, Math.floor((Date.parse(row.dueDate) - Date.parse(today)) / 604800000));
      if (week < net.length && row.outstanding > 0) net[week] += sign * row.outstanding;
    }
  }
  let balance = opening;
  return [opening, ...net.map(change => balance += change)];
}

export interface DashboardData {
  weeklyCash: number[];
  cash: { kas: number; bank: number; total: number };
  revenueMtd: number;
  revenueYtd: number;
  netProfitYtd: number;
  arOutstanding: number;
  arOverdue: number;
  apOutstanding: number;
  apDue30: number;
  arDue30: number;
  overdueInvoices: number;
  activeProjects: number;
  counts: Record<string, number>;
  projection: { opening: number; inflow: number; outflow: number; closing: number };
}

export async function getDashboardData(db?: Queryable): Promise<DashboardData> {
  const today = todayIso();
  const monthStart = `${today.slice(0, 7)}-01`;
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const yearEnd = `${today.slice(0, 4)}-12-31`;

  const [cash, revMtd, revYtd, isYtd, ar, ap] = await Promise.all([
    getCashAndBankBalance(db),
    getIncomeStatement(monthStart, today, db),
    getIncomeStatement(yearStart, yearEnd, db),
    getIncomeStatement(yearStart, today, db),
    getArAging(today, db),
    getApAging(today, db),
  ]);

  const count = async (sql: string, params: unknown[] = []) => Number((await query<{ n: string }>(sql, params, db)).rows[0].n);
  const counts: Record<string, number> = {
    leadsOpen: await count(`SELECT count(*) AS n FROM leads WHERE status IN ('open','qualified')`),
    surveysPending: await count(`SELECT count(*) AS n FROM surveys WHERE status = 'draft'`),
    quotesPending: await count(`SELECT count(*) AS n FROM quotes WHERE status = 'pending_approval'`),
    quotesSent: await count(`SELECT count(*) AS n FROM quotes WHERE status = 'sent'`),
    prSubmitted: await count(`SELECT count(*) AS n FROM purchase_requests WHERE status = 'submitted'`),
    poPending: await count(`SELECT count(*) AS n FROM purchase_orders WHERE status = 'pending_approval'`),
    poOpen: await count(`SELECT count(*) AS n FROM purchase_orders WHERE status IN ('approved','sent','partially_received')`),
    grDraft: await count(`SELECT count(*) AS n FROM goods_receipts WHERE status = 'draft'`),
    siVariance: await count(`SELECT count(*) AS n FROM supplier_invoices WHERE status IN ('variance','matched')`),
    woOpen: await count(`SELECT count(*) AS n FROM work_orders WHERE status IN ('released','in_progress')`),
    ncrOpen: await count(`SELECT count(*) AS n FROM ncrs WHERE status <> 'closed'`),
    bastDraft: await count(`SELECT count(*) AS n FROM basts WHERE status = 'draft'`),
    invoicesOverdue: await count(
      `SELECT count(*) AS n FROM invoices WHERE status IN ('sent','partial') AND due_date < $1 AND paid_amount < total`,
      [today]
    ),
    projectsActive: await count(`SELECT count(*) AS n FROM projects WHERE status IN ('active','on_hold')`),
    lowStock: 0,
  };
  const lowRes = await query<{ n: string }>(
    `SELECT count(*) AS n FROM (
       SELECT sm.item_id, sm.warehouse_id, SUM(sm.quantity) AS qty, i.min_stock
       FROM stock_moves sm JOIN items i ON i.id = sm.item_id
       GROUP BY sm.item_id, sm.warehouse_id, i.min_stock
       HAVING i.min_stock > 0 AND SUM(sm.quantity) <= i.min_stock
     ) t`,
    [],
    db
  );
  counts.lowStock = Number(lowRes.rows[0].n);

  const arDue30 = ar.rows
    .filter((r) => r.outstanding > 0 && r.daysOverdue >= 0 && r.daysOverdue <= 30)
    .reduce((s, r) => s + r.outstanding, 0);
  const apDue30 = ap.rows
    .filter((r) => r.outstanding > 0 && r.daysOverdue >= 0 && r.daysOverdue <= 30)
    .reduce((s, r) => s + r.outstanding, 0);
  const arOverdue = ar.rows.filter((r) => r.daysOverdue > 0).reduce((s, r) => s + r.outstanding, 0);

  return {
    cash,
    weeklyCash: weeklyCash(today, cash.total, ar.rows, ap.rows),
    revenueMtd: revMtd.totalRevenue,
    revenueYtd: revYtd.totalRevenue,
    netProfitYtd: isYtd.netIncome,
    arOutstanding: ar.buckets.total,
    arOverdue,
    apOutstanding: ap.buckets.total,
    apDue30,
    arDue30,
    overdueInvoices: ar.rows.filter((r) => r.daysOverdue > 0 && r.outstanding > 0).length,
    activeProjects: counts.projectsActive,
    counts,
    projection: cashProjection({ cashAndBank: cash.total, arDue30, apDue30, overdueAr: arOverdue }),
  };
}

export interface DigestData {
  date: string;
  kpis: DashboardData;
  projects: ProjectPnlRow[];
  risky: ProjectPnlRow[];
  pending: Array<{ label: string; count: number; href: string }>;
  topOverdue: AgingRow[];
  lowStock: Array<{ code: string; name: string; quantity: number; minStock: number; unit: string }>;
}

export async function buildDigest(db?: Queryable): Promise<DigestData> {
  const kpis = await getDashboardData(db);
  const projects = await computeAllProjects(db);
  const ar = await getArAging(kpis ? todayIso() : todayIso(), db);
  const lowRes = await query<{ code: string; name: string; quantity: string; min_stock: string; unit: string }>(
    `SELECT i.code, i.name, SUM(sm.quantity) AS quantity, i.min_stock, i.unit
     FROM stock_moves sm JOIN items i ON i.id = sm.item_id
     GROUP BY i.id HAVING i.min_stock > 0 AND SUM(sm.quantity) <= i.min_stock ORDER BY i.code`,
    [],
    db
  );
  const pending: Array<{ label: string; count: number; href: string }> = [
    { label: 'Penawaran menunggu persetujuan Owner', count: kpis.counts.quotesPending, href: '/quotes' },
    { label: 'Purchase Request menunggu persetujuan', count: kpis.counts.prSubmitted, href: '/procurement/pr' },
    { label: 'Purchase Order menunggu persetujuan', count: kpis.counts.poPending, href: '/procurement/po' },
    { label: 'Faktur supplier perlu verifikasi/approval', count: kpis.counts.siVariance, href: '/procurement/supplier-invoices' },
    { label: 'GR draft belum diposting', count: kpis.counts.grDraft, href: '/procurement/gr' },
    { label: 'Invoice pelanggan jatuh tempo', count: kpis.counts.invoicesOverdue, href: '/finance/ar' },
    { label: 'NCR belum ditutup', count: kpis.counts.ncrOpen, href: '/qc/ncr' },
    { label: 'BAST draft belum ditandatangani', count: kpis.counts.bastDraft, href: '/bast' },
  ];
  return {
    date: todayIso(),
    kpis,
    projects,
    risky: projects.filter((p) => p.flag !== 'ok'),
    pending,
    topOverdue: ar.rows.filter((r) => r.outstanding > 0 && r.daysOverdue > 0).slice(0, 10),
    lowStock: lowRes.rows.map((r) => ({
      code: r.code,
      name: r.name,
      quantity: Number(r.quantity),
      minStock: Number(r.min_stock),
      unit: r.unit,
    })),
  };
}

/** Teks digest untuk email & tampilan. */
export function digestToText(d: DigestData, companyName: string): string {
  const rp = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;
  const lines: string[] = [];
  lines.push(`Ringkasan manajemen ${companyName} per ${d.date}`);
  lines.push('');
  lines.push(`Kas & bank: ${rp(d.kpis.cash.total)}`);
  lines.push(`Pendapatan bulan ini: ${rp(d.kpis.revenueMtd)} | tahun ini: ${rp(d.kpis.revenueYtd)}`);
  lines.push(`Laba bersih tahun ini (s.d. hari ini): ${rp(d.kpis.netProfitYtd)}`);
  lines.push(`Piutang usaha: ${rp(d.kpis.arOutstanding)} (jatuh tempo ${rp(d.kpis.arOverdue)})`);
  lines.push(`Utang usaha: ${rp(d.kpis.apOutstanding)} (jatuh tempo 30 hari ${rp(d.kpis.apDue30)})`);
  lines.push(`Proyeksi kas 30 hari: ${rp(d.kpis.projection.closing)}`);
  lines.push('');
  lines.push('Proyek berisiko / perlu perhatian:');
  if (d.risky.length === 0) lines.push('- Tidak ada (semua proyek dalam batas aman).');
  for (const p of d.risky) {
    lines.push(`- ${p.projectCode} ${p.projectName}: progres ${p.progressPercent}%, proyeksi margin ${p.forecastMarginPercent}% (${p.flag === 'risk' ? 'RISIKO RUGI' : 'PANTAU'}), EAC ${rp(p.eac)}`);
  }
  lines.push('');
  lines.push('Menunggu tindakan:');
  for (const p of d.pending.filter((x) => x.count > 0)) lines.push(`- ${p.label}: ${p.count}`);
  if (d.topOverdue.length) {
    lines.push('');
    lines.push('Invoice lewat jatuh tempo:');
    for (const r of d.topOverdue) lines.push(`- ${r.number} ${r.party}: ${rp(r.outstanding)} (lewat ${r.daysOverdue} hari)`);
  }
  if (d.lowStock.length) {
    lines.push('');
    lines.push('Stok di bawah minimum:');
    for (const s of d.lowStock) lines.push(`- ${s.code} ${s.name}: ${s.quantity} ${s.unit} (min ${s.minStock})`);
  }
  return lines.join('\n');
}
