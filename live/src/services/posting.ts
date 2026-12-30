/** Penyusun baris jurnal untuk peristiwa persediaan & biaya (fungsi murni). */
import { ACC, type JournalLine } from '../engine/journal';

export function journalForStockMove(m: {
  qty: number;
  unitCost: number;
  totalCost: number;
  moveNumber: string;
  projectId?: string | null;
  referenceType?: string | null;
}): JournalLine[] {
  const amt = Math.round(m.totalCost);
  if (amt <= 0) return [];
  const desc = `Mutasi ${m.moveNumber}${m.referenceType ? ` (${m.referenceType})` : ''}`;
  if (m.qty < 0) {
    // Keluar: beban material proyek (bila ada proyek) atau beban lain-lain.
    const debit = m.projectId ? ACC.cogsMaterial : ACC.otherExpense;
    return [
      { accountCode: debit, description: desc, debit: amt, credit: 0 },
      { accountCode: ACC.inventory, description: desc, debit: 0, credit: amt },
    ];
  }
  // Masuk/penyesuaian positif: persediaan bertambah, lawan pendapatan lain-lain (koreksi stok).
  return [
    { accountCode: ACC.inventory, description: desc, debit: amt, credit: 0 },
    { accountCode: ACC.otherIncome, description: desc, debit: 0, credit: amt },
  ];
}
