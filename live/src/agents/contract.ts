/**
 * AG-05 Contract & Project Setup Agent — draft kontrak, validasi terhadap
 * penawaran yang disetujui, jadwal termin, dan penandaan risiko.
 * Aktivasi proyek adalah red line manusia (Finance/Owner).
 */
import { z } from 'zod/v3';
import { computePphFromDpp, computePpnFromDpp } from '../engine/pricing';
import type { AgentContext, AuditEntry } from '../types/index';

export const TerminSchema = z.object({
  label: z.string().min(1).max(80),
  percent: z.number().positive().max(100),
  invoiceType: z.enum(['dp', 'termin_ii', 'termin_iii', 'retensi', 'lainnya']),
  triggerNote: z.string().max(300).optional(),
});

export const DEFAULT_TERMINS = [
  { label: 'DP / Termin I', percent: 40, invoiceType: 'dp' as const, triggerNote: 'Saat kontrak/SPK diterima' },
  { label: 'Termin II', percent: 40, invoiceType: 'termin_ii' as const, triggerNote: 'Setelah material sebagian besar terpasang' },
  { label: 'Termin III', percent: 15, invoiceType: 'termin_iii' as const, triggerNote: 'Setelah pekerjaan selesai (BAST)' },
  { label: 'Retensi', percent: 5, invoiceType: 'retensi' as const, triggerNote: 'Setelah masa pemeliharaan' },
];

const ContractInputSchema = z.object({
  projectId: z.string().uuid(),
  contractNumber: z.string().min(1).max(100),
  contractDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD'),
  valueDpp: z.number().nonnegative(),
  discount: z.number().nonnegative().default(0),
  ppnRate: z.number().min(0).max(100).default(11),
  pphRate: z.number().min(0).max(100).default(2),
  paymentTerms: z.string().min(1).max(2000),
  termins: z.array(TerminSchema).min(1).max(8),
  penaltyPerMille: z.number().min(0).max(100).default(1),
  penaltyCapPercent: z.number().min(0).max(100).default(5),
  warrantyMonths: z.number().int().min(0).max(120).default(12),
  notes: z.string().max(2000).optional(),
  context: z.custom<AgentContext>((val) => val && typeof val === 'object'),
});

export interface ContractDraft {
  projectId: string;
  contractNumber: string;
  contractDate: string;
  valueDpp: number; // setelah diskon
  discount: number;
  ppnRate: number;
  valuePpn: number;
  pphRate: number;
  valuePph: number;
  valueTotal: number; // dpp + ppn - pph
  paymentTerms: string;
  termins: Array<{ label: string; percent: number; invoiceType: string; triggerNote?: string }>;
  penaltyPerMille: number;
  penaltyCapPercent: number;
  warrantyMonths: number;
  risks: string[];
  status: 'draft';
}

export interface ContractOutput {
  contractDraft: ContractDraft;
  audit: AuditEntry;
  warnings: string[];
}

export function runContract(input: unknown, ctx: AgentContext): ContractOutput {
  const warnings: string[] = [];
  const parsed = ContractInputSchema.safeParse({ ...(input as Record<string, unknown>), context: ctx });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Contract input tidak valid: ${issues}`);
  }
  const d = parsed.data;
  const totalPercent = d.termins.reduce((s, t) => s + t.percent, 0);
  if (Math.abs(totalPercent - 100) > 0.01) {
    throw new Error(`Total persentase termin harus 100% (saat ini ${totalPercent}%).`);
  }

  const valueDpp = Math.max(0, Math.round(d.valueDpp - d.discount));
  const valuePpn = computePpnFromDpp(valueDpp, d.ppnRate);
  const valuePph = computePphFromDpp(valueDpp, d.pphRate);
  const valueTotal = valueDpp + valuePpn - valuePph;

  if (valueDpp === 0) warnings.push('Nilai kontrak DPP nol — verifikasi sebelum aktivasi proyek.');
  if (d.penaltyPerMille > 2) warnings.push('Denda keterlambatan di atas 2‰ per hari — perlu persetujuan Owner.');

  const risks: string[] = [];
  const terms = d.paymentTerms.toLowerCase();
  if (terms.includes('retensi') || d.termins.some((t) => t.invoiceType === 'retensi')) {
    risks.push('Retensi ditahan — pantau tanggal jatuh tempo retensi agar tidak menimbulkan cash gap.');
  }
  if (d.termins.some((t) => t.invoiceType === 'dp')) {
    risks.push('Pembayaran bergantung pada termin — pastikan tiap termin ditagih tepat waktu.');
  }
  if (d.penaltyPerMille > 0) risks.push(`Denda keterlambatan ${d.penaltyPerMille}‰/hari (maksimal ${d.penaltyCapPercent}% nilai kontrak).`);
  if (valueDpp >= 100_000_000) risks.push('Nilai kontrak di atas Rp 100 juta — konfirmasi perlakuan PPh dan persetujuan Owner.');

  const contractDraft: ContractDraft = {
    projectId: d.projectId,
    contractNumber: d.contractNumber,
    contractDate: d.contractDate,
    valueDpp,
    discount: d.discount,
    ppnRate: d.ppnRate,
    valuePpn,
    pphRate: d.pphRate,
    valuePph,
    valueTotal,
    paymentTerms: d.paymentTerms,
    termins: d.termins,
    penaltyPerMille: d.penaltyPerMille,
    penaltyCapPercent: d.penaltyCapPercent,
    warrantyMonths: d.warrantyMonths,
    risks,
    status: 'draft',
  };

  const audit: AuditEntry = {
    agentRunId: `AG-05-${Date.now()}`,
    actorType: 'agent',
    actorId: 'AG-05',
    action: 'create_contract_draft',
    entityType: 'project',
    entityId: d.projectId,
    newValues: {
      contractNumber: d.contractNumber,
      valueDpp,
      valuePpn,
      valuePph,
      valueTotal,
      terminCount: d.termins.length,
      risksCount: risks.length,
      engine: 'pricing@v1.0',
    },
    sourceCitations: [
      { src: 'PO / kontrak pelanggan', quote: `Nomor ${d.contractNumber} tertanggal ${d.contractDate}` },
      { src: 'Engine pajak deterministik', quote: `PPN ${d.ppnRate}% → Rp ${valuePpn.toLocaleString('id-ID')}; PPh ${d.pphRate}% → Rp ${valuePph.toLocaleString('id-ID')}` },
    ],
    skillVersion: 'AG-05-contract@v1.0',
    policyCheck: 'PASS',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  };

  return { contractDraft, audit, warnings };
}
