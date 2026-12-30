/**
 * AG-02 Survey Agent — kualifikasi scope & laporan survey (langkah 2-3 di simulasi).
 *
 * Menerima hasil survey lapangan, memvalidasi kebutuhan teknis (ukuran, lokasi,
 * jenis konstruksi), dan menghasilkan draft laporan survey. Tidak menetapkan
 * harga atau membuat PO. Hasil perlu disetujui manusia (gate L2) sebelum lanjut
 * ke engineering.
 */

import { z } from 'zod/v3';
import type { AgentContext, AuditEntry } from '../types/index';

const SurveyInputSchema = z.object({
  leadId: z.string().uuid(),
  surveyDate: z.string().datetime(), // ISO
  location: z.string().min(1).max(300),
  structureType: z.enum(['kanopi', 'rak', 'baja_ringan', 'baja_berat', 'lainnya']),
  widthM: z.number().positive(),
  lengthM: z.number().positive(),
  heightM: z.number().positive(),
  notes: z.string().max(2000).optional(),
  context: z.custom<AgentContext>((val) => val && typeof val === 'object'),
});

export interface SurveyDraft {
  leadId: string;
  surveyDate: string;
  location: string;
  structureType: string;
  dimensions: { widthM: number; lengthM: number; heightM: number; areaM2: number };
  requirements: string[];
  risks: string[];
  recommendedNext: 'engineering' | 'revision_needed' | 'site_revisit';
  status: 'draft';
}

export interface SurveyOutput {
  surveyDraft: SurveyDraft;
  audit: AuditEntry;
  warnings: string[];
}

export function runSurvey(input: unknown, ctx: AgentContext): SurveyOutput {
  const warnings: string[] = [];
  const parsed = SurveyInputSchema.safeParse({ ...(input as Record<string, unknown>), context: ctx });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Survey input tidak valid: ${issues}`);
  }

  const { leadId, surveyDate, location, structureType, widthM, lengthM, heightM, notes } = parsed.data;

  const areaM2 = widthM * lengthM;

  // Validasi logis sederhana
  if (areaM2 > 1000) {
    warnings.push('Luas konstruksi lebih dari 1000 m² — perlu verifikasi struktur dan izin bangunan.');
  }
  if (heightM > 6) {
    warnings.push('Tinggi lebih dari 6 meter — perlu perhitungan struktur khusus oleh engineer.');
  }
  if (structureType === 'baja_berat' && areaM2 > 500) {
    warnings.push('Rak berat di atas 500 m² — sarankan survey ulang untuk fondasi.');
  }

  const requirements: string[] = [];
  const risks: string[] = [];

  if (structureType === 'kanopi') {
    requirements.push('Penutup atap tahan cuaca (spandek / polycarbonat)');
    requirements.push('Angkur dan pelat tapak sesuai BOM');
    risks.push('Beban angin pada area terbuka');
  } else if (structureType === 'rak') {
    requirements.push('Rak heavy duty dengan beban tier ditentukan');
    requirements.push('Lantai berat dan pelat tapak');
    risks.push('Beban konsentrasi pada tiang rak');
  } else if (structureType === 'baja_berat') {
    requirements.push('Perhitungan struktur baja berat oleh engineer terpadu');
    risks.push('Butuh kalkulasi struktur dan possibly izin bangunan');
  }

  let recommendedNext: SurveyDraft['recommendedNext'] = 'engineering';
  if (warnings.some((w) => w.includes('izin bangunan') || w.includes('survey ulang'))) {
    recommendedNext = 'site_revisit';
  } else if (areaM2 > 1000 || heightM > 6) {
    recommendedNext = 'revision_needed';
  }

  const surveyDraft: SurveyDraft = {
    leadId,
    surveyDate,
    location,
    structureType,
    dimensions: { widthM, lengthM, heightM, areaM2: Math.round(areaM2 * 100) / 100 },
    requirements,
    risks,
    recommendedNext,
    status: 'draft',
  };

  const audit: AuditEntry = {
    agentRunId: `AG-02-${Date.now()}`,
    actorType: 'agent',
    actorId: 'AG-02',
    action: 'create_survey_report_draft',
    entityType: 'lead',
    entityId: leadId,
    newValues: {
      structureType,
      areaM2: surveyDraft.dimensions.areaM2,
      recommendedNext,
      warningsCount: warnings.length,
    },
    sourceCitations: [
      { src: 'Hasil survey lapangan', quote: `Lokasi: ${location}, ${widthM}m x ${lengthM}m x ${heightM}m` },
      ...(notes ? [{ src: 'Catatan survey', quote: notes.slice(0, 200) }] : []),
    ],
    skillVersion: 'AG-02-survey@v0.1',
    policyCheck: 'PASS',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  };

  return { surveyDraft, audit, warnings };
}
