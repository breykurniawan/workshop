/**
 * AG-11 Billing & AR Agent — draft invoice termin (DP / Termin II / III / Retensi)
 * dari DPP kontrak. Semua angka dihitung engine deterministik.
 * Penerbitan, pengiriman, dan pencatatan penerimaan adalah gate manusia (Finance).
 */
import { z } from 'zod/v3';
import { addDays, computeInvoiceAmount } from '../engine/billing';
import type { AgentContext, AuditEntry } from '../types/index';

const BillingInputSchema = z.object({
  projectId: z.string().uuid(),
  invoiceType: z.enum(['dp', 'termin_ii', 'termin_iii', 'retensi', 'lainnya']),
  percent: z.number().positive().max(100),
  dpp: z.number().nonnegative(),
  ppnRate: z.number().min(0).max(100).default(11),
  pphRate: z.number().min(0).max(100).default(2),
  discount: z.number().nonnegative().default(0),
  dueDays: z.number().int().min(0).max(365).default(14),
  notes: z.string().max(2000).optional(),
  context: z.custom<AgentContext>((val) => val && typeof val === 'object'),
});

export interface BillingDraft {
  projectId: string;
  invoiceType: 'dp' | 'termin_ii' | 'termin_iii' | 'retensi' | 'lainnya';
  percent: number;
  dpp: number;
  subtotal: number;
  discount: number;
  ppnRate: number;
  ppn: number;
  pphRate: number;
  pph: number;
  total: number;
  dueDate: string;
  notes?: string;
  status: 'draft';
}

export interface BillingOutput {
  billingDraft: BillingDraft;
  audit: AuditEntry;
  warnings: string[];
}

export function runBilling(input: unknown, ctx: AgentContext, today = new Date()): BillingOutput {
  const warnings: string[] = [];
  const parsed = BillingInputSchema.safeParse({ ...(input as Record<string, unknown>), context: ctx });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Billing input tidak valid: ${issues}`);
  }
  const d = parsed.data;
  const amount = computeInvoiceAmount({ dpp: d.dpp, percent: d.percent, ppnRate: d.ppnRate, pphRate: d.pphRate, discount: d.discount });
  const dueDate = addDays(today, d.dueDays);

  if (d.dpp === 0) warnings.push('Nilai DPP nol — invoice tidak dapat ditagihkan.');
  if (d.percent >= 100) warnings.push('Termin 100% — pastikan bukan retensi/uang muka yang salah klasifikasi.');

  const billingDraft: BillingDraft = {
    projectId: d.projectId,
    invoiceType: d.invoiceType,
    percent: d.percent,
    dpp: d.dpp,
    subtotal: amount.subtotal,
    discount: amount.discount,
    ppnRate: amount.ppnRate,
    ppn: amount.ppn,
    pphRate: amount.pphRate,
    pph: amount.pph,
    total: amount.total,
    dueDate,
    notes: d.notes,
    status: 'draft',
  };

  const audit: AuditEntry = {
    agentRunId: `AG-11-${Date.now()}`,
    actorType: 'agent',
    actorId: 'AG-11',
    action: 'create_invoice_draft',
    entityType: 'project',
    entityId: d.projectId,
    newValues: {
      invoiceType: d.invoiceType,
      percent: d.percent,
      subtotal: amount.subtotal,
      ppn: amount.ppn,
      pph: amount.pph,
      total: amount.total,
      dueDate,
      engine: 'billing@v1.0',
    },
    sourceCitations: [
      { src: 'Kontrak / DPP proyek', quote: `DPP Rp ${d.dpp.toLocaleString('id-ID')}` },
      { src: 'Engine invoice deterministik', quote: `${d.percent}% → total Rp ${amount.total.toLocaleString('id-ID')}` },
    ],
    skillVersion: 'AG-11-billing@v1.0',
    policyCheck: 'PASS',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  };

  return { billingDraft, audit, warnings };
}
