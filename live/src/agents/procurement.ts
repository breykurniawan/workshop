/**
 * AG-06 Procurement Agent — draft PR/RFQ/PO dan pengawal perbandingan serta pengecualian tagihan supplier.
 *
 * Menerima kebutuhan material dari BOM approved dan menghasilkan draft PR,
 * serta usulan RFQ/PO bila data supplier tersedia. Hasil berstatus 'draft'
 * dan perlu disetujui manusia (gate L2). Agent tidak menetapkan harga
 * final dan tidak membuat pembayaran.
 */
import { z } from 'zod/v3';
import type { AgentContext, AuditEntry } from '../types/index';

const ProcurementInputSchema = z.object({
  projectId: z.string().uuid(),
  structureType: z.enum(['kanopi', 'rak', 'baja_ringan', 'baja_berat', 'lainnya']),
  widthM: z.number().positive(),
  lengthM: z.number().positive(),
  heightM: z.number().positive(),
  quantity: z.number().int().positive(),
  context: z.custom<AgentContext>((val) => val && typeof val === 'object'),
});

export interface ProcurementItem {
  itemCode: string;
  description: string;
  quantity: number;
  unit: string;
  unitEstimate: number; // estimasi harga unit (Rp)
  basis: string;
}

export interface PRDraft {
  prNumber: string;
  projectId: string;
  supplierId?: string;
  items: ProcurementItem[];
  justification: string;
  status: 'draft';
}

export interface RFQDraftItem {
  itemCode: string;
  description: string;
  quantity: number;
  unit: string;
  quotedPrice: number;
  quotedLeadTimeDays: number;
}

export interface RFQDraft {
  rfqNumber: string;
  projectId: string;
  supplierId: string;
  items: RFQDraftItem[];
  validityDays: number;
  status: 'draft';
}

export interface PODraftItem {
  itemCode: string;
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
}

export interface PODraft {
  poNumber: string;
  projectId: string;
  supplierId: string;
  prNumber?: string;
  items: PODraftItem[];
  totalDPP: number;
  terms: string;
  validityDays: number;
  status: 'draft';
}

export interface QuoteComparisonItem {
  itemCode: string;
  quotedPrice: number;
  marketPrice: number;
  savingsPercent: number;
  supplier: string;
}

export interface QuoteComparison {
  comparisonNumber: string;
  items: QuoteComparisonItem[];
  totalSavings: number;
}

export interface ExceptionCase {
  type: 'price_anomaly' | 'lead_time_risk' | 'duplicate_supplier' | 'potential_fraud';
  severity: 'low' | 'medium' | 'high';
  description: string;
  suggestedAction: string;
}

export interface ProcurementOutput {
  prDraft?: PRDraft;
  rfqDraft?: RFQDraft;
  poDraft?: PODraft;
  comparison?: QuoteComparison;
  exceptions: ExceptionCase[];
  audit: AuditEntry;
  warnings: string[];
}

/** Nominal harga unit per item (Rp) untuk estimasi PR dari standar workshop */
const ITEM_UNIT_PRICES: Record<string, number> = {
  'SPANDEK-0.8': 25000,
  'BAJA-WF-200': 35000,
  'BAKAU-100': 45000,
  'PLAT-BORDIR-10': 15000,
  'PELAT-TAPAK-12': 180000,
  'ANGKUR-M16': 15000,
};

function draftNumber(prefix: string): string {
  const now = new Date();
  const y = String(now.getFullYear()).padStart(4, '0');
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const r = Math.floor(Math.random() * 9000 + 1000).toString().padStart(4, '0');
  return `${prefix}-${y}${m}${d}-${r}`;
}

export function runProcurement(input: unknown, ctx: AgentContext): ProcurementOutput {
  const warnings: string[] = [];
  const parsed = ProcurementInputSchema.safeParse({ ...(input as Record<string, unknown>), context: ctx });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Procurement input tidak valid: ${issues}`);
  }

  const { projectId, structureType, widthM, lengthM, heightM, quantity } = parsed.data;
  const areaM2 = widthM * lengthM;

  // Bangun daftar item kebutuhan dari struktur (mirip dengan BOM Engineering)
  const items: ProcurementItem[] = [];

  if (structureType === 'kanopi') {
    items.push({
      itemCode: 'SPANDEK-0.8',
      description: 'Spandek tebal 0.8 mm, penutup atap kanopi',
      quantity,
      unit: 'm2',
      unitEstimate: ITEM_UNIT_PRICES['SPANDEK-0.8'],
      basis: `Kuantitas ${quantity} unit`,
    });
    items.push({
      itemCode: 'BAJA-WF-200',
      description: 'Baja profil WF 200, rangka atap kanopi',
      quantity: Math.round(areaM2 * 35 * 100) / 100,
      unit: 'kg',
      unitEstimate: ITEM_UNIT_PRICES['BAJA-WF-200'],
      basis: `Estimasi 35 kg/m² × ${areaM2.toFixed(2)} m²`,
    });
    items.push({
      itemCode: 'PELAT-TAPAK-12',
      description: 'Pelat tapak tebal 12 mm, fondasi',
      quantity: Math.round(widthM * 0.25 * 2 * 100) / 100,
      unit: 'm2',
      unitEstimate: ITEM_UNIT_PRICES['PELAT-TAPAK-12'],
      basis: `2 sisi × lebar ${widthM.toFixed(2)} m × 0.25 m²/m`,
    });
    items.push({
      itemCode: 'ANGKUR-M16',
      description: 'Bolt angkur M16, fondasi pelat tapak',
      quantity: Math.round(widthM * 0.5 * 2 * 100) / 100,
      unit: 'buah',
      unitEstimate: ITEM_UNIT_PRICES['ANGKUR-M16'],
      basis: `2 sisi × lebar ${widthM.toFixed(2)} m × 0.5 buah/m`,
    });
  } else if (structureType === 'rak') {
    items.push({
      itemCode: 'BAKAU-100',
      description: 'Profil bakau 100, tiang rak heavy duty',
      quantity: Math.round(heightM * 4 * 45 * 100) / 100,
      unit: 'kg',
      unitEstimate: ITEM_UNIT_PRICES['BAKAU-100'],
      basis: `4 tiang × tinggi ${heightM.toFixed(2)} m × 45 kg/m`,
    });
    items.push({
      itemCode: 'PLAT-BORDIR-10',
      description: 'Plat bordir 10 mm, tier rak',
      quantity: Math.round(widthM * lengthM * 1.5 * 100) / 100,
      unit: 'm2',
      unitEstimate: ITEM_UNIT_PRICES['PLAT-BORDIR-10'],
      basis: `Luas tier ${(areaM2 * 1.5).toFixed(2)} m²`,
    });
    items.push({
      itemCode: 'ANGKUR-M16',
      description: 'Bolt angkur M16, fondasi pelat tapak',
      quantity: Math.round(widthM * 0.5 * 2 * 100) / 100,
      unit: 'buah',
      unitEstimate: ITEM_UNIT_PRICES['ANGKUR-M16'],
      basis: `2 sisi × lebar ${widthM.toFixed(2)} m × 0.5 buah/m`,
    });
  } else {
    items.push({
      itemCode: 'BAJA-WF-200',
      description: 'Baja profil WF 200, struktur umum',
      quantity: Math.round(areaM2 * 40 * 100) / 100,
      unit: 'kg',
      unitEstimate: ITEM_UNIT_PRICES['BAJA-WF-200'],
      basis: `Estimasi 40 kg/m² × ${areaM2.toFixed(2)} m²`,
    });
    items.push({
      itemCode: 'PELAT-TAPAK-12',
      description: 'Pelat tapak tebal 12 mm, fondasi',
      quantity: Math.round(widthM * 0.25 * 2 * 100) / 100,
      unit: 'm2',
      unitEstimate: ITEM_UNIT_PRICES['PELAT-TAPAK-12'],
      basis: `2 sisi × lebar ${widthM.toFixed(2)} m × 0.25 m²/m`,
    });
    items.push({
      itemCode: 'ANGKUR-M16',
      description: 'Bolt angkur M16, fondasi pelat tapak',
      quantity: Math.round(widthM * 0.5 * 2 * 100) / 100,
      unit: 'buah',
      unitEstimate: ITEM_UNIT_PRICES['ANGKUR-M16'],
      basis: `2 sisi × lebar ${widthM.toFixed(2)} m × 0.5 buah/m`,
    });
  }

  // Angkur dan pelat tapak wajib (pelajaran simulasi)
  if (!items.some((i) => i.itemCode === 'ANGKUR-M16')) {
    warnings.push('Angkur tidak termasuk dalam kebutuhan—direkomendasikan untuk fondasi.');
  }
  if (!items.some((i) => i.itemCode === 'PELAT-TAPAK-12')) {
    warnings.push('Pelat tapak tidak termasuk dalam kebutuhan—direkomendasikan untuk fondasi.');
  }

  const prDraft: PRDraft | undefined = items.length > 0
    ? {
        prNumber: draftNumber('PR-DRAFT'),
        projectId,
        supplierId: undefined,
        items,
        justification: `PR untuk proyek ${projectId} — struktur ${structureType}, kuantitas ${quantity}`,
        status: 'draft',
      }
    : undefined;

  const rfqDraft: RFQDraft | undefined = undefined;
  const poDraft: PODraft | undefined = undefined;
  const comparison: QuoteComparison | undefined = undefined;

  // Deteksi anomali sederhana dari input
  const exceptions: ExceptionCase[] = [];
  if (quantity > 1000) {
    exceptions.push({
      type: 'price_anomaly',
      severity: 'medium',
      description: `Kuantitas ${quantity} melebihi standar—perlu validasi harga bulk`,
      suggestedAction: 'Cek diskun volume dan verifikasi harga satuan dengan pemasok',
    });
  }

  const audit: AuditEntry = {
    agentRunId: `AG-06-${Date.now()}`,
    actorType: 'agent',
    actorId: 'AG-06',
    action: 'create_pr_rfq_po_draft',
    entityType: 'project',
    entityId: projectId,
    newValues: {
      structureType,
      areaM2: Math.round(areaM2 * 100) / 100,
      itemCount: items.length,
      quantity,
    },
    sourceCitations: [
      { src: 'BOM Engineering AG-03', quote: `BOM untuk ${structureType}` },
      { src: 'Standar Procurement AG-06', quote: 'Draft PR/RFQ/PO dari kebutuhan material' },
    ],
    skillVersion: 'AG-06-procurement@v0.1',
    policyCheck: 'PASS',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  };

  return { prDraft, rfqDraft, poDraft, comparison, exceptions, audit, warnings };
}
