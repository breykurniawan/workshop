import { describe, it, expect } from 'vitest';
import { runIntake } from './intake';
import type { AgentContext } from '../types/index';

const ctx: AgentContext = {
  userId: 'user-sales-01',
  userRoles: ['sales'],
  ipAddress: '192.168.1.10',
  userAgent: 'Mozilla/5.0',
};

describe('AG-01 Intake Agent', () => {
  it('membuat draft lead dari inquiry WhatsApp', () => {
    const { leadDraft, audit, warnings } = runIntake(
      {
        source: 'whatsapp',
        contactPerson: 'Bpk. Hendra Wijaya',
        phone: '081234567890',
        inquiryText: 'Halo, saya ingin tawar kanopi parkir 2 unit untuk gudang di Cikarang.',
        estimatedValue: 200_000_000,
      },
      ctx
    );

    expect(leadDraft.status).toBe('open');
    expect(leadDraft.source).toBe('whatsapp');
    expect(leadDraft.contactPerson).toBe('Bpk. Hendra Wijaya');
    expect(leadDraft.phone).toBe('081234567890');
    expect(leadDraft.inquiryText).toContain('kanopi parkir');
    expect(leadDraft.estimatedValue).toBe(200_000_000);
    expect(leadDraft.leadNumber).toMatch(/^LEAD-DRAFT-/);
    expect(audit.actorType).toBe('agent');
    expect(audit.action).toBe('create_lead_draft');
    expect(audit.policyCheck).toBe('PASS');
    expect(warnings).toHaveLength(0);
  });

  it('mengekstrak telepon dari teks inquiry jika tidak diisi', () => {
    const { leadDraft, warnings } = runIntake(
      {
        source: 'email',
        contactPerson: 'Ibu Sari',
        inquiryText: 'Hubungi saya di 081298765432 untuk pembuatan rak heavy duty.',
      },
      ctx
    );

    expect(leadDraft.phone).toBe('081298765432');
    expect(warnings.some((w) => w.includes('telepon'))).toBe(true);
  });

  it('menolak input yang tidak valid', () => {
    expect(() =>
      runIntake({ source: 'whatsapp', contactPerson: '', phone: '', inquiryText: 'hi' }, ctx)
    ).toThrow();
  });

  it('audit mencatat sitasa dokumen sumber', () => {
    const { audit } = runIntake(
      {
        source: 'telepon',
        contactPerson: 'Bpk. Andi',
        phone: '0811111111',
        inquiryText: 'Inquiry tentang konstruksi baja.',
      },
      ctx
    );

    expect(audit.sourceCitations?.length).toBeGreaterThan(0);
    expect(audit.skillVersion).toBe('AG-01-intake@v0.1');
  });
});
