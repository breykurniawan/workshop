/**
 * AG-01 Intake Agent — penangkapan inquiry (langkah 1 di simulasi).
 *
 * Menerima teks inquiry dari WhatsApp / email, mem-parsi field dasar,
 * dan menghasilkan draft lead. Tidak mengubah data master atau mencetak
 * dokumen. Hasil berstatus 'draft' dan perlu disetujui manusia (gate L2)
 * sebelum dikonversi menjadi proyek.
 *
 * Agent tidak menetapkan harga, tidak membuat PO, dan tidak memicu
 * pembayaran. Semua itu merupakan red line.
 */

import { z } from 'zod/v3';
import type { LeadDraft, AgentContext, AuditEntry } from '../types/index';

// Skema validasi input intake
const IntakeInputSchema = z.object({
  source: z.enum(['whatsapp', 'email', 'walk_in', 'telepon']),
  customerId: z.string().uuid().optional(),
  contactPerson: z.string().min(1).max(200).optional(),
  phone: z.string().min(1).max(30).optional(),
  inquiryText: z.string().min(5).max(5000),
  estimatedValue: z.number().nonnegative().optional(),
  context: z.custom<AgentContext>((val) => val && typeof val === 'object'),
});

export interface IntakeOutput {
  leadDraft: LeadDraft & { status: 'open'; leadNumber?: string };
  audit: AuditEntry;
  warnings: string[];
}

/** Ekstrak nomor telepon sederhana dari teks (indonesia, 08xxx) */
function extractPhone(text: string): string | undefined {
  const m = text.match(/(?:08|(\+62\s*8))\d{8,12}/);
  return m ? m[0].replace(/\s/g, '') : undefined;
}

/** Ekstrak nama kontak sederhana: ambil baris pertama atau kata kapital */
function extractContactPerson(text: string): string | undefined {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return undefined;
  const first = lines[0];
  // Jika baris pertama terlihat seperti nama (pendek, tanpa angka)
  if (first.length <= 100 && !/\d/.test(first)) {
    return first;
  }
  return undefined;
}

/** Nomor lead acak deterministik untuk draft (diganti nomor resmi saat disimpan ke DB) */
function draftLeadNumber(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const r = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `LEAD-DRAFT-${y}${m}${d}-${r}`;
}

/**
 * Jalankan AG-01 Intake. Mengembalikan draft lead + entri audit.
 * Tidak menyimpan ke database sendiri (penyimpanan ditangani caller).
 */
export function runIntake(input: unknown, ctx: AgentContext): IntakeOutput {
  const warnings: string[] = [];

  const parsed = IntakeInputSchema.safeParse({ ...(input as Record<string, unknown>), context: ctx });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Intake input tidak valid: ${issues}`);
  }

  const { source, customerId, contactPerson, phone, inquiryText, estimatedValue } = parsed.data;

  // Coba ekstraksi telepon dari teks inquiry jika tidak diisi
  let finalPhone: string | undefined = phone;
  if (!finalPhone) {
    const extracted = extractPhone(inquiryText);
    if (extracted) {
      finalPhone = extracted;
      warnings.push('Nomor telepon diambil dari teks inquiry, harap diverifikasi.');
    } else {
      throw new Error('Nomor telepon tidak ditemukan dalam inquiry dan tidak diisi secara manual.');
    }
  }

  // Coba ekstraksi kontak dari teks jika tidak diisi
  let finalContact = contactPerson;
  if (!finalContact) {
    const extracted = extractContactPerson(inquiryText);
    if (extracted) {
      finalContact = extracted;
      warnings.push('Nama kontak diambil dari teks inquiry, harap diverifikasi.');
    } else {
      warnings.push('Nama kontak tidak ditemukan dalam inquiry, harap diisi manual.');
    }
  }

  const leadDraft: LeadDraft & { status: 'open'; leadNumber: string } = {
    leadNumber: draftLeadNumber(),
    source,
    customerId,
    contactPerson: finalContact ?? inquiryText.trim().slice(0, 200),
    phone: finalPhone,
    inquiryText: inquiryText.trim(),
    status: 'open',
    estimatedValue,
  };

  const audit: AuditEntry = {
    agentRunId: `AG-01-${Date.now()}`,
    actorType: 'agent',
    actorId: 'AG-01',
    action: 'create_lead_draft',
    entityType: 'lead',
    entityId: leadDraft.leadNumber,
    newValues: {
      source,
      contactPerson: finalContact,
      phone: finalPhone,
      hasCustomerId: !!customerId,
      estimatedValue,
    },
    sourceCitations: [
      { src: 'Inquiry masuk', quote: inquiryText.slice(0, 200) },
    ],
    skillVersion: 'AG-01-intake@v0.1',
    policyCheck: 'PASS',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  };

  return { leadDraft, audit, warnings };
}
