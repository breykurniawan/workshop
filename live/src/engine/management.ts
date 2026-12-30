/**
 * Engine manajemen: perhitungan EAC (estimate at completion), margin proyeksi,
 * dan ringkasan proyek untuk digest mingguan. Murni, tanpa akses DB.
 */

export interface ProjectPnlInput {
  contractDpp: number;
  billedDpp: number;
  collected: number;
  actualCost: number; // material terpakai + upah + biaya langsung + rework
  progressPercent: number; // 0-100
  hppPlanned?: number | null;
}

export interface ProjectPnlResult {
  contractDpp: number;
  billedDpp: number;
  collected: number;
  outstanding: number;
  actualCost: number;
  progressPercent: number;
  eac: number; // estimasi total biaya akhir
  forecastProfit: number; // contractDpp - eac
  forecastMarginPercent: number;
  plannedMarginPercent: number | null;
  marginVariancePercent: number | null;
  flag: 'ok' | 'watch' | 'risk';
}

export function computeProjectPnl(input: ProjectPnlInput): ProjectPnlResult {
  const contractDpp = Number(input.contractDpp) || 0;
  const billedDpp = Number(input.billedDpp) || 0;
  const collected = Number(input.collected) || 0;
  const actualCost = Number(input.actualCost) || 0;
  const progress = Math.max(0, Math.min(100, Number(input.progressPercent) || 0));

  // EAC: jika ada progres, ekstrapolasi biaya aktual; minimal = biaya aktual.
  const eac = progress > 0 ? Math.max(actualCost, Math.round(actualCost / (progress / 100))) : actualCost;
  const forecastProfit = contractDpp - eac;
  const forecastMarginPercent = contractDpp > 0 ? (forecastProfit / contractDpp) * 100 : 0;
  const plannedMarginPercent = input.hppPlanned != null && contractDpp > 0 ? ((contractDpp - input.hppPlanned) / contractDpp) * 100 : null;

  let flag: ProjectPnlResult['flag'] = 'ok';
  if (forecastMarginPercent < 0) flag = 'risk';
  else if (forecastMarginPercent < 8 || (plannedMarginPercent != null && forecastMarginPercent < plannedMarginPercent - 5)) flag = 'watch';

  return {
    contractDpp,
    billedDpp,
    collected,
    outstanding: Math.max(0, billedDpp - collected),
    actualCost,
    progressPercent: progress,
    eac,
    forecastProfit,
    forecastMarginPercent: Math.round(forecastMarginPercent * 10) / 10,
    plannedMarginPercent: plannedMarginPercent != null ? Math.round(plannedMarginPercent * 10) / 10 : null,
    marginVariancePercent: plannedMarginPercent != null ? Math.round((forecastMarginPercent - plannedMarginPercent) * 10) / 10 : null,
    flag,
  };
}

/** Proyeksi kas sederhana: saldo bank/kas + AR jatuh tempo 30 hari - AP jatuh tempo 30 hari. */
export function cashProjection(input: { cashAndBank: number; arDue30: number; apDue30: number; overdueAr?: number }): {
  opening: number;
  inflow: number;
  outflow: number;
  closing: number;
} {
  const opening = Number(input.cashAndBank) || 0;
  const inflow = (Number(input.arDue30) || 0) + (Number(input.overdueAr) || 0);
  const outflow = Number(input.apDue30) || 0;
  return { opening, inflow, outflow, closing: opening + inflow - outflow };
}

/** Format ringkasan digest teks (dipakai email & halaman). */
export function digestHighlights(items: string[]): string {
  return items.map((s, i) => `${i + 1}. ${s}`).join('\n');
}
