/**
 * Engine jurnal akuntansi (double-entry).
 * Fungsi murni ini menyusun baris debit/kredit dan memvalidasi keseimbangan.
 * Posting ke database dilakukan oleh src/lib/ledger.ts secara atomik.
 */

export const ACC = {
  // COA master 6 digit (lihat live/schema/005_master_coa.sql & 11_coa_dan_kode_akuntansi.md)
  kas: '111002',          // Kas Operasional
  bank: '112001',         // Bank Operasional
  ar: '113001',           // Piutang Customer
  inventory: '114099',    // Persediaan Material (Umum) — akun agregat
  ppnIn: '118001',        // PPN Masukan
  pphPrepaid: '118002',   // PPh Dibayar di Muka
  fixedAsset: '125001',   // Peralatan Las
  ap: '211001',           // Utang Supplier Material
  grir: '211099',         // GR/IR Clearing (Umum) — akun agregat
  ppnOut: '213001',       // PPN Keluaran
  pphPayable: '213003',   // PPh 23
  wages: '212001',        // Utang Gaji Karyawan
  capital: '310001',      // Modal Pemilik
  retained: '320000',     // Laba Ditahan
  revenue: '420099',      // Pendapatan Usaha (Umum) — akun agregat
  salesDiscount: '419099',// Diskon Penjualan (Umum) — akun agregat
  cogsMaterial: '510099', // Material Proyek (Umum) — akun agregat
  cogsLabor: '520099',    // Tenaga Kerja Langsung (Umum) — akun agregat
  subcontract: '540011',  // Subkontraktor
  transport: '540001',    // Transportasi Material Proyek
  equipRent: '540005',    // Sewa Alat Proyek
  consumable: '530006',   // Perlengkapan Produksi
  otherProject: '540099', // Biaya Proyek Lain-lain (Umum) — akun agregat
  office: '610099',       // Operasional Kantor (Umum) — akun agregat
  rework: '550003',       // Produk Cacat
  otherIncome: '450003',  // Pendapatan Lain-lain
  otherExpense: '810007', // Beban Nonoperasional
} as const;

export interface JournalLine {
  accountCode: string;
  description?: string;
  debit: number;
  credit: number;
}

export function balanceOf(lines: JournalLine[]): { debit: number; credit: number; ok: boolean } {
  let debit = 0;
  let credit = 0;
  for (const l of lines) {
    if (!Number.isFinite(l.debit) || l.debit < 0) throw new Error('Nominal debit tidak valid');
    if (!Number.isFinite(l.credit) || l.credit < 0) throw new Error('Nominal kredit tidak valid');
    if (l.debit > 0 && l.credit > 0) throw new Error(`Baris jurnal tidak boleh berisi debit dan kredit sekaligus (${l.accountCode})`);
    debit += Math.round(l.debit);
    credit += Math.round(l.credit);
  }
  return { debit, credit, ok: debit === credit };
}

export function assertBalanced(lines: JournalLine[]): void {
  const b = balanceOf(lines);
  if (!b.ok) throw new Error(`Jurnal tidak seimbang: debit ${b.debit.toLocaleString('id-ID')} ≠ kredit ${b.credit.toLocaleString('id-ID')}`);
}

/** Jurnal penerbitan invoice pelanggan:
 *  Dr Piutang Usaha (total), Dr PPh 23 dibayar dimuka (pph),
 *  Cr Pendapatan (subtotal - diskon), Cr PPN Keluaran (ppn).
 *  Jika ada diskon: Dr Diskon Penjualan (diskon) agar pendapatan bruto tetap utuh. */
export function invoiceJournal(inv: {
  subtotal: number;
  discount: number;
  ppn: number;
  pph: number;
  total: number;
  invoice_number?: string;
}): JournalLine[] {
  const lines: JournalLine[] = [];
  const desc = inv.invoice_number ? `Invoice ${inv.invoice_number}` : 'Invoice pelanggan';
  if (inv.total > 0) lines.push({ accountCode: ACC.ar, description: desc, debit: Math.round(inv.total), credit: 0 });
  if (inv.pph > 0) lines.push({ accountCode: ACC.pphPrepaid, description: `PPh 23 dipotong pelanggan — ${desc}`, debit: Math.round(inv.pph), credit: 0 });
  if (inv.subtotal > 0) lines.push({ accountCode: ACC.revenue, description: desc, debit: 0, credit: Math.round(inv.subtotal) });
  if (inv.discount > 0) lines.push({ accountCode: ACC.salesDiscount, description: `Diskon — ${desc}`, debit: Math.round(inv.discount), credit: 0 });
  if (inv.ppn > 0) lines.push({ accountCode: ACC.ppnOut, description: `PPN keluaran — ${desc}`, debit: 0, credit: Math.round(inv.ppn) });
  assertBalanced(lines);
  return lines;
}

/** Penerimaan pembayaran pelanggan: Dr Bank/Kas, Cr Piutang Usaha. */
export function paymentJournal(p: { amount: number; method?: string; payment_number?: string }): JournalLine[] {
  const amt = Math.round(p.amount);
  if (amt <= 0) throw new Error('Nominal pembayaran harus lebih dari 0');
  const cashAccount = p.method === 'tunai' ? ACC.kas : ACC.bank;
  const lines: JournalLine[] = [
    { accountCode: cashAccount, description: `Penerimaan ${p.payment_number ?? ''}`.trim(), debit: amt, credit: 0 },
    { accountCode: ACC.ar, description: `Pelunasan piutang ${p.payment_number ?? ''}`.trim(), debit: 0, credit: amt },
  ];
  assertBalanced(lines);
  return lines;
}

/** Penerimaan barang (GR): Dr Persediaan, Cr GR/IR clearing. */
export function goodsReceiptJournal(g: { subtotal: number; gr_number?: string }): JournalLine[] {
  const amt = Math.round(g.subtotal);
  if (amt <= 0) throw new Error('Nilai penerimaan barang nol — periksa kuantitas & harga PO.');
  const lines: JournalLine[] = [
    { accountCode: ACC.inventory, description: `Penerimaan barang ${g.gr_number ?? ''}`.trim(), debit: amt, credit: 0 },
    { accountCode: ACC.grir, description: `Penerimaan barang ${g.gr_number ?? ''}`.trim(), debit: 0, credit: amt },
  ];
  assertBalanced(lines);
  return lines;
}

/** Faktur supplier: Dr GR/IR (subtotal), Dr PPN Masukan, Cr Utang Usaha (neto), Cr PPh 23 terutang. */
export function supplierInvoiceJournal(si: {
  subtotal: number;
  ppn: number;
  pph: number;
  total: number; // bruto subtotal+ppn
  internal_number?: string;
}): JournalLine[] {
  const netPayable = Math.round(si.total - si.pph); // total bruto - PPh dipotong
  const desc = `Faktur supplier ${si.internal_number ?? ''}`.trim();
  const lines: JournalLine[] = [];
  if (si.subtotal > 0) lines.push({ accountCode: ACC.grir, description: desc, debit: Math.round(si.subtotal), credit: 0 });
  if (si.ppn > 0) lines.push({ accountCode: ACC.ppnIn, description: `PPN masukan — ${desc}`, debit: Math.round(si.ppn), credit: 0 });
  if (netPayable > 0) lines.push({ accountCode: ACC.ap, description: desc, debit: 0, credit: netPayable });
  if (si.pph > 0) lines.push({ accountCode: ACC.pphPayable, description: `PPh 23 dipotong — ${desc}`, debit: 0, credit: Math.round(si.pph) });
  assertBalanced(lines);
  return lines;
}

/** Pembayaran supplier: Dr Utang Usaha, Cr Bank/Kas. */
export function supplierPaymentJournal(p: { amount: number; method?: string; payment_number?: string }): JournalLine[] {
  const amt = Math.round(p.amount);
  if (amt <= 0) throw new Error('Nominal pembayaran harus lebih dari 0');
  const cashAccount = p.method === 'tunai' ? ACC.kas : ACC.bank;
  const lines: JournalLine[] = [
    { accountCode: ACC.ap, description: `Pembayaran supplier ${p.payment_number ?? ''}`.trim(), debit: amt, credit: 0 },
    { accountCode: cashAccount, description: `Pembayaran supplier ${p.payment_number ?? ''}`.trim(), debit: 0, credit: amt },
  ];
  assertBalanced(lines);
  return lines;
}

/** Material keluar ke proyek: Dr Beban Material Proyek, Cr Persediaan. */
export function materialIssueJournal(m: { totalCost: number; move_number?: string }): JournalLine[] {
  const amt = Math.round(m.totalCost);
  if (amt <= 0) return [];
  const desc = `Pemakaian material ${m.move_number ?? ''}`.trim();
  const lines: JournalLine[] = [
    { accountCode: ACC.cogsMaterial, description: desc, debit: amt, credit: 0 },
    { accountCode: ACC.inventory, description: desc, debit: 0, credit: amt },
  ];
  assertBalanced(lines);
  return lines;
}

/** Upah tenaga kerja langsung: Dr Beban Tenaga Kerja, Cr Utang Gaji. */
export function laborJournal(l: { cost: number; role_name?: string; work_date?: string }): JournalLine[] {
  const amt = Math.round(l.cost);
  if (amt <= 0) throw new Error('Biaya upah harus lebih dari 0');
  const desc = `Upah ${l.role_name ?? 'tenaga kerja'}${l.work_date ? ` ${l.work_date}` : ''}`;
  const lines: JournalLine[] = [
    { accountCode: ACC.cogsLabor, description: desc, debit: amt, credit: 0 },
    { accountCode: ACC.wages, description: desc, debit: 0, credit: amt },
  ];
  assertBalanced(lines);
  return lines;
}

export const DIRECT_COST_ACCOUNT: Record<string, string> = {
  subkon: ACC.subcontract,
  transport: ACC.transport,
  sewa_alat: ACC.equipRent,
  consumable: ACC.consumable,
  lainnya: ACC.otherProject,
  rework: ACC.rework,
};

/** Biaya langsung proyek: Dr Beban sesuai kategori, Cr Bank/Kas/Utang. */
export function directCostJournal(dc: { amount: number; category: string; description: string; paid_from?: string }): JournalLine[] {
  const amt = Math.round(dc.amount);
  if (amt <= 0) throw new Error('Nominal biaya harus lebih dari 0');
  const debitAccount = DIRECT_COST_ACCOUNT[dc.category] ?? ACC.otherProject;
  const creditAccount = dc.paid_from === 'cash' ? ACC.kas : dc.paid_from === 'utang' ? ACC.ap : ACC.bank;
  const lines: JournalLine[] = [
    { accountCode: debitAccount, description: dc.description, debit: amt, credit: 0 },
    { accountCode: creditAccount, description: dc.description, debit: 0, credit: amt },
  ];
  assertBalanced(lines);
  return lines;
}

/** Jurnal manual: validasi seimbang, kembalikan baris siap posting. */
export function manualJournal(lines: JournalLine[]): JournalLine[] {
  const clean = lines.filter((l) => l.debit > 0 || l.credit > 0);
  if (clean.length < 2) throw new Error('Jurnal manual membutuhkan minimal 2 baris.');
  assertBalanced(clean);
  return clean;
}

export function isBalanced(lines: JournalLine[]): boolean {
  try {
    return balanceOf(lines).ok;
  } catch {
    return false;
  }
}
