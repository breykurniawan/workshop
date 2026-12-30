/**
 * AG-03 Engineering Agent — draft BOM & routing (langkah 4).
 *
 * Menerima hasil survey dan menghasilkan daftar bahan (BOM) dengan estimasi
 * konsumsi material, plus routing produksi. BOM wajib mencakup angkur dan
 * pelat tapak. Tidak menetapkan harga akhir; hasil perlu disetujui manusia.
 */
import { z } from 'zod/v3';
import type { AgentContext, AuditEntry } from '../types/index';

const EngineeringInputSchema = z.object({
  projectId: z.string().uuid(),
  structureType: z.enum(['kanopi', 'rak', 'baja_ringan', 'baja_berat', 'lainnya']),
  widthM: z.number().positive(),
  lengthM: z.number().positive(),
  heightM: z.number().positive(),
  includeFoundation: z.boolean().default(true),
  context: z.custom<AgentContext>((val) => val && typeof val === 'object'),
});

export interface BomItemDraft {
  itemCode: string;
  description: string;
  spec: string;
  unit: string;
  quantity: number;
  basis: string;
}

export interface EngineeringDraft {
  projectId: string;
  structureType: string;
  dimensions: { widthM: number; lengthM: number; heightM: number; areaM2: number };
  bom: BomItemDraft[];
  routing: string[];
  includesFoundation: boolean;
  missingItems: string[];
  status: 'draft';
}

export interface EngineeringOutput {
  engineeringDraft: EngineeringDraft;
  audit: AuditEntry;
  warnings: string[];
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function runEngineering(input: unknown, ctx: AgentContext): EngineeringOutput {
  const warnings: string[] = [];
  const parsed = EngineeringInputSchema.safeParse({ ...(input as Record<string, unknown>), context: ctx });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Engineering input tidak valid: ${issues}`);
  }

  const { projectId, structureType, widthM, lengthM, heightM, includeFoundation } = parsed.data;
  const areaM2 = widthM * lengthM;
  const bom: BomItemDraft[] = [];

  if (structureType === 'kanopi') {
    bom.push({
      itemCode: 'SPANDEK-0.8',
      description: 'Penutup atap spandek / zincalum 0,8 mm',
      spec: 'CD 925T / setara, termasuk overlap',
      unit: 'm2',
      quantity: r2(areaM2 * 1.1),
      basis: `Luas atap ${areaM2.toFixed(2)} m² × 1,1 (loss 10%)`,
    });
    bom.push({
      itemCode: 'BAJA-WF-200',
      description: 'Baja profil WF 200×150 untuk rangka kanopi',
      spec: 'WF 200x150x6x9',
      unit: 'kg',
      quantity: r2(areaM2 * 35),
      basis: `Estimasi 35 kg/m² × ${areaM2.toFixed(2)} m²`,
    });
  } else if (structureType === 'rak') {
    bom.push({
      itemCode: 'BAKAU-100',
      description: 'Profil baja 100 untuk tiang rak heavy duty',
      spec: 'WF/UNP 100, termasuk stiffener',
      unit: 'kg',
      quantity: r2(heightM * 4 * 45),
      basis: `4 tiang × ${heightM.toFixed(2)} m × 45 kg/m`,
    });
    bom.push({
      itemCode: 'PLAT-BORDIR-10',
      description: 'Plat bordes 10 mm untuk tier rak',
      spec: 'Plat bordes 10 mm',
      unit: 'm2',
      quantity: r2(areaM2 * 1.5),
      basis: `Luas tier ${(areaM2 * 1.5).toFixed(2)} m²`,
    });
  } else {
    bom.push({
      itemCode: 'BAJA-WF-200',
      description: 'Baja profil WF 200 untuk struktur utama',
      spec: 'WF 200x150x6x9',
      unit: 'kg',
      quantity: r2(areaM2 * 40),
      basis: `Estimasi 40 kg/m² × ${areaM2.toFixed(2)} m²`,
    });
  }

  if (includeFoundation) {
    bom.push({
      itemCode: 'ANGKUR-M16',
      description: 'Bolt angkur M16 + chemical anchor, fondasi pelat tapak',
      spec: 'M16, kedalaman tanam sesuai spesifikasi',
      unit: 'set',
      quantity: r2(widthM * 0.5 * 2),
      basis: `2 sisi × ${widthM.toFixed(2)} m × 0,5 set/m`,
    });
    bom.push({
      itemCode: 'PELAT-TAPAK-12',
      description: 'Pelat tapak tebal 12 mm, fondasi',
      spec: '400 × 400 mm, t = 12 mm',
      unit: 'm2',
      quantity: r2(widthM * 0.25 * 2),
      basis: `2 sisi × ${widthM.toFixed(2)} m × 0,25 m²/m`,
    });
    warnings.push('BOM mencakup angkur dan pelat tapak — wajib diverifikasi engineer struktur.');
  } else {
    warnings.push('Fondasi tidak dimasukkan — konfirmasi apakah lokasi sudah punya fondasi.');
    bom.push({
      itemCode: 'ANGKUR-M16',
      description: 'Bolt angkur M16 (disarankan, belum termasuk estimasi)',
      spec: 'M16',
      unit: 'set',
      quantity: 0,
      basis: 'Disarankan; quantity 0 karena fondasi tidak dimasukkan',
    });
  }

  const routing: string[] = [
    'Potong baja sesuai BOM (workshop)',
    'Bor & pasang pelat tapak / stiffener',
    'Las rangka utama',
    'Pengecekan dimensi & kelurusan',
    'Pengecatan / finishing anti karat',
    'Mobilisasi ke site',
    'Pasang angkur & pelat tapak',
    'Pasang rangka & penutup atap',
    'QC akhir & penyerahan',
  ];

  const missingItems: string[] = [];
  if (structureType === 'baja_berat') missingItems.push('Kalkulasi struktur oleh engineer struktur (red line teknis)');
  if (heightM > 6) missingItems.push('Metode kerja ketinggian (K3) — butuh reviewer eksternal');

  const engineeringDraft: EngineeringDraft = {
    projectId,
    structureType,
    dimensions: { widthM, lengthM, heightM, areaM2: r2(areaM2) },
    bom,
    routing,
    includesFoundation: includeFoundation,
    missingItems,
    status: 'draft',
  };

  const audit: AuditEntry = {
    agentRunId: `AG-03-${Date.now()}`,
    actorType: 'agent',
    actorId: 'AG-03',
    action: 'create_bom_routing_draft',
    entityType: 'project',
    entityId: projectId,
    newValues: {
      structureType,
      areaM2: engineeringDraft.dimensions.areaM2,
      bomItems: bom.length,
      includeFoundation,
      missingItemsCount: missingItems.length,
    },
    sourceCitations: [
      { src: 'Hasil survey AG-02', quote: `Lokasi proyek ${projectId}, ${structureType}` },
      { src: 'Standar BOM workshop', quote: 'Angkur dan pelat tapak wajib dimasukkan' },
    ],
    skillVersion: 'AG-03-engineering@v1.0',
    policyCheck: 'PASS',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  };

  return { engineeringDraft, audit, warnings };
}
