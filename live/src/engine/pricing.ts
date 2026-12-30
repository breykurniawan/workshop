/**
 * Engine harga deterministik.
 *
 * Semua perhitungan uang (HPP, margin, PPN, PPh, diskon, DPP) dilakukan di sini,
 * bukan oleh LLM. Agent hanya menghasilkan narasi dan rekomendasi; angka harus
 * melalui engine ini.
 *
 *   price = ceil(HPP / (1 - margin/100) / 1000) * 1000
 *   ppn   = round(price * ppnRate / 100)
 *   pph   = round(price * pphRate / 100)     (PPh 23 dipotong pemberi kerja)
 *   total = price + ppn - pph
 */

export interface PricingInput {
  hpp: number;
  marginPercent: number;
  ppnRate?: number;
  pphRate?: number;
}

export interface PricingResult {
  hpp: number;
  marginPercent: number;
  ppnRate: number;
  pphRate: number;
  price: number;
  ppn: number;
  pph: number;
  total: number; // price + ppn - pph
  marginAmount: number;
}

function roundUpToThousand(v: number): number {
  return Math.ceil(v / 1000) * 1000;
}

function roundNearest(v: number): number {
  return Math.round(v);
}

/**
 * Hitung harga jual dari HPP + margin.
 */
export function computePrice(input: PricingInput): PricingResult {
  const { hpp, marginPercent, ppnRate = 11, pphRate = 2 } = input;

  if (!Number.isFinite(hpp) || hpp < 0) throw new Error('HPP harus berupa angka non-negatif');
  if (!Number.isFinite(marginPercent) || marginPercent < 0 || marginPercent >= 100) {
    throw new Error('Margin harus antara 0 dan 100 (eksklusif 100)');
  }
  if (!Number.isFinite(ppnRate) || ppnRate < 0 || ppnRate > 100) throw new Error('PPN rate harus antara 0 dan 100');
  if (!Number.isFinite(pphRate) || pphRate < 0 || pphRate > 100) throw new Error('PPh rate harus antara 0 dan 100');

  const divisor = 1 - marginPercent / 100;
  const price = roundUpToThousand(hpp / divisor);
  const ppn = roundNearest(price * (ppnRate / 100));
  const pph = roundNearest(price * (pphRate / 100));
  const total = price + ppn - pph;

  return { hpp, marginPercent, ppnRate, pphRate, price, ppn, pph, total, marginAmount: price - hpp };
}

export interface TaxInput {
  subtotal: number;
  discountPercent?: number;
  ppnRate?: number;
  pphRate?: number;
}

export interface TaxResult {
  subtotal: number;
  discountPercent: number;
  discountAmount: number;
  dpp: number; // subtotal - diskon
  ppnRate: number;
  ppn: number;
  pphRate: number;
  pph: number; // dihitung dari DPP setelah diskon
  total: number; // dpp + ppn - pph
}

/** Hitung diskon, PPN, PPh (dipotong), dan total neto yang ditagihkan. */
export function computeTaxes(input: TaxInput): TaxResult {
  const { subtotal, discountPercent = 0, ppnRate = 11, pphRate = 2 } = input;
  if (!Number.isFinite(subtotal) || subtotal < 0) throw new Error('Subtotal harus berupa angka non-negatif');
  if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
    throw new Error('Diskon harus antara 0 dan 100');
  }
  const discountAmount = roundNearest(subtotal * (discountPercent / 100));
  const dpp = subtotal - discountAmount;
  const ppn = roundNearest(dpp * (ppnRate / 100));
  const pph = roundNearest(dpp * (pphRate / 100));
  return {
    subtotal,
    discountPercent,
    discountAmount,
    dpp,
    ppnRate,
    ppn,
    pphRate,
    pph,
    total: dpp + ppn - pph,
  };
}

/** DPP dari total (termasuk PPN): DPP = total / (1 + ppnRate/100) */
export function computeDppFromTotal(total: number, ppnRate = 11): number {
  return roundNearest(total / (1 + ppnRate / 100));
}

/** PPN dari DPP */
export function computePpnFromDpp(dpp: number, ppnRate = 11): number {
  return roundNearest(dpp * (ppnRate / 100));
}

/** PPh 23 dari DPP */
export function computePphFromDpp(dpp: number, pphRate = 2): number {
  return roundNearest(dpp * (pphRate / 100));
}
