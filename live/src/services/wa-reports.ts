/** Penyusun teks laporan terjadwal WhatsApp (digest, aging AR/AP, stok menipis). */
import { query } from '../lib/db';
import { getSettings } from '../lib/config';
import { buildDigest, digestToText, getApAging, getArAging, type AgingReport } from './reports';
import { todayIso } from '../server/http';

export const WA_REPORT_TYPES = ['digest', 'ar_aging', 'ap_aging', 'low_stock'] as const;
export type WaReportType = (typeof WA_REPORT_TYPES)[number];

export const WA_REPORT_LABEL: Record<WaReportType, string> = {
  digest: 'Digest manajemen',
  ar_aging: 'Aging piutang (AR)',
  ap_aging: 'Aging utang (AP)',
  low_stock: 'Stok menipis',
};

export function isWaReportType(v: string): v is WaReportType {
  return (WA_REPORT_TYPES as readonly string[]).includes(v);
}

function rp(n: unknown): string {
  return `Rp ${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;
}

function qtyText(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toLocaleString('id-ID', { maximumFractionDigits: 3 });
}

function agingText(report: AgingReport, title: string, partyLabel: string, companyName: string): string {
  const b = report.buckets;
  const lines = [`${title} — ${companyName}`, `Per ${report.today}`];
  if (b.total <= 0) {
    lines.push('Tidak ada saldo terbuka.');
    return lines.join('\n');
  }
  lines.push(`Total outstanding: ${rp(b.total)}`);
  lines.push(`• Belum jatuh tempo: ${rp(b.current)}`);
  lines.push(`• 1–30 hari: ${rp(b.d1_30)} | 31–60 hari: ${rp(b.d31_60)}`);
  lines.push(`• 61–90 hari: ${rp(b.d61_90)} | >90 hari: ${rp(b.gt90)}`);
  const overdue = report.rows.filter((r) => r.outstanding > 0 && r.daysOverdue > 0);
  if (overdue.length) {
    lines.push('', `Lewat jatuh tempo (${partyLabel}):`);
    for (const r of overdue.slice(0, 12)) {
      lines.push(`• ${r.number} — ${r.party}: ${rp(r.outstanding)} (lewat ${r.daysOverdue} hari)`);
    }
    if (overdue.length > 12) lines.push(`… dan ${overdue.length - 12} dokumen lain.`);
  }
  return lines.join('\n');
}

async function lowStockText(companyName: string, today: string): Promise<string> {
  const rows = (
    await query<{ code: string; name: string; unit: string; min_stock: string; quantity: string }>(
      `SELECT i.code, i.name, i.unit, i.min_stock, COALESCE(SUM(sm.quantity), 0) AS quantity
       FROM items i LEFT JOIN stock_moves sm ON sm.item_id = i.id
       WHERE i.is_active = true AND i.min_stock > 0
       GROUP BY i.id, i.code, i.name, i.unit, i.min_stock
       HAVING COALESCE(SUM(sm.quantity), 0) < i.min_stock
       ORDER BY i.code`
    )
  ).rows;
  const lines = [`⚠️ Peringatan Stok Menipis — ${companyName}`, `Per ${today}`];
  if (!rows.length) {
    lines.push('Semua stok berada di atas batas minimum. ✅');
    return lines.join('\n');
  }
  lines.push('');
  for (const r of rows.slice(0, 30)) {
    lines.push(`• ${r.code} — ${r.name}: ${qtyText(Number(r.quantity))} ${r.unit} (min ${qtyText(Number(r.min_stock))})`);
  }
  if (rows.length > 30) lines.push(`… dan ${rows.length - 30} item lain.`);
  return lines.join('\n');
}

/** Susun teks laporan WhatsApp sesuai jenis laporan. */
export async function buildWaReportText(type: string): Promise<string> {
  const settings = await getSettings();
  const company = settings.companyName;
  const today = todayIso();
  switch (type) {
    case 'digest': {
      const d = await buildDigest();
      return digestToText(d, company);
    }
    case 'ar_aging': {
      return agingText(await getArAging(today), 'Ringkasan Piutang (AR)', 'pelanggan', company);
    }
    case 'ap_aging': {
      return agingText(await getApAging(today), 'Ringkasan Utang (AP)', 'supplier', company);
    }
    case 'low_stock':
      return lowStockText(company, today);
    default:
      throw new Error(`Jenis laporan WhatsApp tidak dikenal: ${type}`);
  }
}
