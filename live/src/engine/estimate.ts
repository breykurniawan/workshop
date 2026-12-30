/**
 * Engine estimasi biaya (cost build-up) & alokasi harga jual ke baris RAB.
 *
 * HPP = material + upah + consumable + overhead
 * overhead = round((material + upah + consumable) × overheadPercent / 100)
 * harga  = computePrice(HPP, margin)  (dibulatkan ke ribuan ke atas)
 *
 * Semua angka uang dihitung di sini; agen hanya menyusun draft.
 */
import { computePrice, computeTaxes } from './pricing';

export type EstimateLineType = 'material' | 'upah' | 'consumable';

export interface CostLineInput {
  lineType: EstimateLineType;
  itemId?: string | null;
  itemCode?: string | null;
  description: string;
  spec?: string | null;
  quantity: number;
  unit: string;
  unitCost: number;
}

export interface CostLineResult extends CostLineInput {
  totalCost: number;
}

export interface EstimateComputationInput {
  lines: CostLineInput[];
  overheadPercent?: number;
  marginPercent: number;
  ppnRate?: number;
  pphRate?: number;
  discountPercent?: number;
}

export interface EstimateComputation {
  lines: CostLineResult[];
  materialCost: number;
  laborCost: number;
  consumableCost: number;
  directCost: number;
  overheadPercent: number;
  overheadCost: number;
  hpp: number;
  marginPercent: number;
  price: number;
  ppn: number;
  pph: number;
  total: number;
  marginAmount: number;
}

export function computeEstimate(input: EstimateComputationInput): EstimateComputation {
  const { lines, overheadPercent = 5, marginPercent, ppnRate = 11, pphRate = 2 } = input;
  if (!Array.isArray(lines) || lines.length === 0) throw new Error('Minimal satu baris biaya diperlukan.');

  let materialCost = 0;
  let laborCost = 0;
  let consumableCost = 0;
  const outLines: CostLineResult[] = [];

  for (const l of lines) {
    if (!Number.isFinite(l.quantity) || l.quantity <= 0) throw new Error(`Kuantitas tidak valid untuk "${l.description}".`);
    if (!Number.isFinite(l.unitCost) || l.unitCost < 0) throw new Error(`Harga satuan tidak valid untuk "${l.description}".`);
    if (!l.description?.trim()) throw new Error('Deskripsi baris biaya wajib diisi.');
    const totalCost = Math.round(l.quantity * l.unitCost);
    outLines.push({ ...l, totalCost });
    if (l.lineType === 'material') materialCost += totalCost;
    else if (l.lineType === 'upah') laborCost += totalCost;
    else if (l.lineType === 'consumable') consumableCost += totalCost;
    else throw new Error(`Jenis baris biaya tidak dikenal: ${String(l.lineType)}`);
  }

  const directCost = materialCost + laborCost + consumableCost;
  if (!Number.isFinite(overheadPercent) || overheadPercent < 0 || overheadPercent > 100) throw new Error('Overhead harus antara 0 dan 100.');
  const overheadCost = Math.round(directCost * (overheadPercent / 100));
  const hpp = directCost + overheadCost;
  if (hpp <= 0) throw new Error('HPP nol — periksa baris biaya (isi harga satuan material/upah).');

  const pricing = computePrice({ hpp, marginPercent, ppnRate, pphRate });
  // Diskon opsional pada saat penawaran (dihitung engine agar tetap konsisten)
  const taxes = computeTaxes({ subtotal: pricing.price, discountPercent: input.discountPercent ?? 0, ppnRate, pphRate });

  return {
    lines: outLines,
    materialCost,
    laborCost,
    consumableCost,
    directCost,
    overheadPercent,
    overheadCost,
    hpp,
    marginPercent,
    price: pricing.price,
    ppn: taxes.ppn,
    pph: taxes.pph,
    total: taxes.total,
    marginAmount: pricing.price - pricing.hpp,
  };
}

export interface QuoteLineDraft {
  itemId?: string | null;
  itemCode?: string | null;
  description: string;
  spec?: string | null;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
}

/**
 * Alokasikan harga jual total (targetPrice) ke baris RAB secara proporsional
 * terhadap biaya tiap baris. Total tepat sama dengan targetPrice; harga satuan
 * dibulatkan 2 desimal dan total baris terakhir menyerap pembulatan.
 */
export function allocateSellPrices(lines: CostLineResult[], targetPrice: number): QuoteLineDraft[] {
  if (!lines.length) return [];
  if (!Number.isFinite(targetPrice) || targetPrice < 0) throw new Error('Harga target tidak valid.');
  const totalCost = lines.reduce((s, l) => s + l.totalCost, 0);
  if (totalCost <= 0) throw new Error('Total biaya nol — tidak dapat mengalokasikan harga.');

  const out: QuoteLineDraft[] = [];
  let allocated = 0;
  lines.forEach((l, idx) => {
    const isLast = idx === lines.length - 1;
    let totalPrice: number;
    if (isLast) {
      totalPrice = targetPrice - allocated;
    } else {
      totalPrice = Math.round((targetPrice * l.totalCost) / totalCost / 100) * 100;
    }
    if (totalPrice < 0) totalPrice = 0;
    allocated += totalPrice;
    const unitPrice = Math.round((totalPrice / l.quantity) * 100) / 100;
    out.push({
      itemId: l.itemId ?? null,
      itemCode: l.itemCode ?? null,
      description: l.description,
      spec: l.spec ?? null,
      quantity: l.quantity,
      unit: l.unit,
      unitPrice,
      totalPrice,
    });
  });
  return out;
}

/** Validasi ringan untuk subtotal item quotation yang diinput manual. */
export function validateQuoteSubtotal(subtotal: number, hpp: number, marginPercent: number): { ok: boolean; message?: string } {
  if (subtotal < hpp) {
    return { ok: false, message: 'Harga jual di bawah HPP — penawaran rugi, harus persetujuan Owner eksplisit.' };
  }
  const impliedMargin = subtotal > 0 ? ((subtotal - hpp) / subtotal) * 100 : 0;
  if (impliedMargin + 1 < marginPercent) {
    return { ok: false, message: `Margin aktual ${impliedMargin.toFixed(1)}% di bawah target ${marginPercent}% — harga/diskon adalah red line.` };
  }
  return { ok: true };
}
