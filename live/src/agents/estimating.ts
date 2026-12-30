/**
 * AG-04 Estimating Agent — cost build-up (material + upah + consumable + overhead)
 * lalu harga jual dari margin. Semua angka dihitung engine deterministik
 * (src/engine/estimate.ts + pricing.ts). Hasil draft perlu persetujuan manusia
 * (red line harga & diskon).
 */
import { z } from 'zod/v3';
import { allocateSellPrices, computeEstimate, type CostLineInput } from '../engine/estimate';
import type { AgentContext, AuditEntry } from '../types/index';

const LineSchema = z.object({
  lineType: z.enum(['material', 'upah', 'consumable']),
  itemId: z.string().uuid().optional().nullable(),
  itemCode: z.string().max(60).optional().nullable(),
  description: z.string().min(1).max(300),
  spec: z.string().max(300).optional().nullable(),
  quantity: z.number().positive(),
  unit: z.string().min(1).max(30),
  unitCost: z.number().nonnegative(),
});

const EstimatingInputSchema = z.object({
  projectId: z.string().uuid(),
  lines: z.array(LineSchema).min(1).max(300),
  overheadPercent: z.number().min(0).max(100).default(5),
  marginPercent: z.number().min(0).max(99),
  discountPercent: z.number().min(0).max(100).default(0),
  validityDays: z.number().int().min(1).max(365).default(14),
  exclusions: z.string().max(2000).optional(),
  notes: z.string().max(2000).optional(),
  context: z.custom<AgentContext>((val) => val && typeof val === 'object'),
});

export interface EstimatingOutput {
  estimateDraft: {
    projectId: string;
    lines: Array<CostLineInput & { totalCost: number }>;
    materialCost: number;
    laborCost: number;
    consumableCost: number;
    overheadPercent: number;
    overheadCost: number;
    hpp: number;
    marginPercent: number;
    discountPercent: number;
    price: number;
    ppn: number;
    pph: number;
    total: number;
    marginAmount: number;
    validityDays: number;
    exclusions?: string;
    notes?: string;
    sellLines: ReturnType<typeof allocateSellPrices>;
    status: 'draft';
  };
  audit: AuditEntry;
  warnings: string[];
}

export function runEstimating(input: unknown, ctx: AgentContext): EstimatingOutput {
  const warnings: string[] = [];
  const parsed = EstimatingInputSchema.safeParse({ ...(input as Record<string, unknown>), context: ctx });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Estimating input tidak valid: ${issues}`);
  }
  const d = parsed.data;
  const comp = computeEstimate({
    lines: d.lines.map((l) => ({ ...l, itemId: l.itemId ?? null, itemCode: l.itemCode ?? null, spec: l.spec ?? null })),
    overheadPercent: d.overheadPercent,
    marginPercent: d.marginPercent,
    discountPercent: d.discountPercent,
  });
  const sellLines = allocateSellPrices(comp.lines, comp.price);

  if (d.marginPercent < 10) warnings.push('Margin di bawah 10% — verifikasi kelayakan komersial.');
  else if (d.marginPercent > 30) warnings.push('Margin di atas 30% — butuh persetujuan Owner (red line harga).');
  if (d.discountPercent > 10) warnings.push('Diskon di atas 10% — red line, wajib persetujuan Owner.');
  if (comp.laborCost === 0) warnings.push('Belum ada baris upah — pastikan tenaga kerja sudah diperhitungkan atau memang disuplai pelanggan.');
  if (comp.materialCost === 0) warnings.push('Belum ada baris material — pastikan material disuplai pelanggan atau sudah termasuk harga pekerjaan.');
  if (d.exclusions && d.exclusions.toLowerCase().includes('pondasi')) {
    warnings.push('Pondasi dikecualikan — pastikan pelanggan menyetujui exclusion ini.');
  }

  const audit: AuditEntry = {
    agentRunId: `AG-04-${Date.now()}`,
    actorType: 'agent',
    actorId: 'AG-04',
    action: 'create_estimate_draft',
    entityType: 'project',
    entityId: d.projectId,
    newValues: {
      hpp: comp.hpp,
      marginPercent: comp.marginPercent,
      price: comp.price,
      ppn: comp.ppn,
      pph: comp.pph,
      total: comp.total,
      lineCount: comp.lines.length,
      engine: 'estimate@v1.0',
    },
    sourceCitations: [
      { src: 'Cost build-up', quote: `Material ${comp.materialCost}, upah ${comp.laborCost}, consumable ${comp.consumableCost}, overhead ${comp.overheadCost}` },
      { src: 'Engine harga deterministik', quote: `margin ${d.marginPercent}% → harga Rp ${comp.price.toLocaleString('id-ID')}` },
    ],
    skillVersion: 'AG-04-estimating@v1.0',
    policyCheck: d.marginPercent > 30 || d.discountPercent > 10 ? 'RED_LINE' : 'PASS',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  };

  return {
    estimateDraft: {
      projectId: d.projectId,
      lines: comp.lines,
      materialCost: comp.materialCost,
      laborCost: comp.laborCost,
      consumableCost: comp.consumableCost,
      overheadPercent: comp.overheadPercent,
      overheadCost: comp.overheadCost,
      hpp: comp.hpp,
      marginPercent: comp.marginPercent,
      discountPercent: d.discountPercent,
      price: comp.price,
      ppn: comp.ppn,
      pph: comp.pph,
      total: comp.total,
      marginAmount: comp.marginAmount,
      validityDays: d.validityDays,
      exclusions: d.exclusions,
      notes: d.notes,
      sellLines,
      status: 'draft',
    },
    audit,
    warnings,
  };
}
