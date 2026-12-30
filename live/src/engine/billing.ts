/**
 * Engine invoice deterministik (billing).
 *
 *   subtotal = round(dpp * percent / 100)
 *   ppn      = round(subtotal * ppnRate / 100)
 *   pph      = round(subtotal * pphRate / 100)
 *   total    = subtotal - discount + ppn - pph   (jumlah yang ditagihkan)
 *   dueDate  = tanggal terbit + dueDays
 */

export interface InvoiceAmountInput {
  dpp: number;
  percent: number;
  ppnRate?: number;
  pphRate?: number;
  discount?: number;
}

export interface InvoiceAmountResult {
  subtotal: number;
  discount: number;
  ppnRate: number;
  ppn: number;
  pphRate: number;
  pph: number;
  total: number;
}

export function computeInvoiceAmount(input: InvoiceAmountInput): InvoiceAmountResult {
  const { dpp, percent, ppnRate = 11, pphRate = 2, discount = 0 } = input;

  if (!Number.isFinite(dpp) || dpp < 0) throw new Error('DPP harus berupa angka non-negatif');
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) throw new Error('Persen harus antara 0 dan 100 (inklusif 100)');
  if (!Number.isFinite(ppnRate) || ppnRate < 0 || ppnRate > 100) throw new Error('PPN rate harus antara 0 dan 100');
  if (!Number.isFinite(pphRate) || pphRate < 0 || pphRate > 100) throw new Error('PPh rate harus antara 0 dan 100');
  if (!Number.isFinite(discount) || discount < 0) throw new Error('Diskon tidak valid');

  const subtotal = Math.round(dpp * (percent / 100));
  const ppn = Math.round(subtotal * (ppnRate / 100));
  const pph = Math.round(subtotal * (pphRate / 100));
  const total = subtotal - Math.round(discount) + ppn - pph;

  return { subtotal, discount: Math.round(discount), ppnRate, ppn, pphRate, pph, total };
}

/** Tambah hari ke tanggal, kembalikan string YYYY-MM-DD */
export function addDays(date: Date, days: number): string {
  const result = new Date(date.getTime());
  result.setDate(result.getDate() + days);
  const y = result.getFullYear();
  const m = String(result.getMonth() + 1).padStart(2, '0');
  const d = String(result.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Status tampilan invoice: draft | sent | partial | paid | cancelled | overdue */
export function invoiceDisplayStatus(invoice: { status: string; due_date: string | Date; total?: number | string | null; paid_amount?: number | string | null }, today = new Date()): string {
  if (invoice.status === 'sent' || invoice.status === 'partial') {
    const total = Number(invoice.total ?? 0);
    const paid = Number(invoice.paid_amount ?? 0);
    if (total > 0 && paid >= total) return 'paid';
    const due = typeof invoice.due_date === 'string' ? invoice.due_date.slice(0, 10) : toIsoDate(invoice.due_date);
    if (isOverdue(due, 'sent', today)) return 'overdue';
  }
  return invoice.status;
}

export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Cek terlambat: berlaku untuk invoice berstatus sent/partial dan sudah lewat due date. */
export function isOverdue(dueDate: string, status: string, today: Date): boolean {
  if (status !== 'sent' && status !== 'partial') return false;
  const [y, m, d] = dueDate.slice(0, 10).split('-').map(Number);
  const due = new Date(y, m - 1, d);
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return due < t;
}

/** Selisih hari (positif = sudah melewati jatuh tempo). */
export function daysOverdue(dueDate: string, today = new Date()): number {
  const [y, m, d] = dueDate.slice(0, 10).split('-').map(Number);
  const due = new Date(y, m - 1, d).getTime();
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return Math.floor((t - due) / 86_400_000);
}

export type AgingBucket = 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'gt90';

export interface AgingResult {
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  gt90: number;
  total: number;
}

/** Kelompokkan piutang/utang terbuka ke bucket umur (hari lewat jatuh tempo). */
export function agingBuckets(items: Array<{ dueDate: string; outstanding: number }>, today = new Date()): AgingResult {
  const res: AgingResult = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, gt90: 0, total: 0 };
  for (const it of items) {
    const amt = Number(it.outstanding);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    const days = daysOverdue(it.dueDate, today);
    if (days <= 0) res.current += amt;
    else if (days <= 30) res.d1_30 += amt;
    else if (days <= 60) res.d31_60 += amt;
    else if (days <= 90) res.d61_90 += amt;
    else res.gt90 += amt;
    res.total += amt;
  }
  return res;
}
