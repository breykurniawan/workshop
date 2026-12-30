import { describe, it, expect } from 'vitest';
import { runContract, DEFAULT_TERMINS } from './contract';
import type { AgentContext } from '../types/index';

const ctx: AgentContext = {
  userId: 'user-finance-01',
  userRoles: ['finance'],
  ipAddress: '192.168.1.13',
  userAgent: 'Mozilla/5.0',
};

describe('AG-05 Contract Agent', () => {
  it('membuat draft kontrak dengan perhitungan PPN deterministik', () => {
    const { contractDraft, audit } = runContract(
      {
        projectId: '44444444-4444-4444-4444-444444444444',
        contractNumber: 'PO-2026-018',
        contractDate: '2026-10-01',
        valueDpp: 224_000_000,
        ppnRate: 11,
        pphRate: 2,
        termins: DEFAULT_TERMINS,
        paymentTerms: 'DP 30%, Termin II 40%, Termin III 25%, Retensi 5%.',
        penaltyPerMille: 1,
        penaltyCapPercent: 5,
        warrantyMonths: 12,
      },
      ctx
    );

    expect(contractDraft.status).toBe('draft');
    expect(contractDraft.valueDpp).toBe(224_000_000);
    expect(contractDraft.valuePpn).toBe(24_640_000); // 11% × 224.000.000
    expect(contractDraft.valuePph).toBe(4_480_000); // 2% × 224.000.000
    expect(contractDraft.valueTotal).toBe(244_160_000); // DPP + PPN − PPh 23
    expect(contractDraft.contractNumber).toBe('PO-2026-018');
    expect(contractDraft.risks.length).toBeGreaterThan(0);
    expect(contractDraft.risks.some((r) => r.includes('Retensi'))).toBe(true);
    expect(audit.action).toBe('create_contract_draft');
    expect(audit.policyCheck).toBe('PASS');
  });

  it('peringatan jika nilai kontrak >= 100 juta', () => {
    const { contractDraft } = runContract(
      {
        projectId: '44444444-4444-4444-4444-444444444444',
        contractNumber: 'PO-2026-019',
        contractDate: '2026-10-01',
        valueDpp: 150_000_000,
        ppnRate: 11,
        termins: DEFAULT_TERMINS,
        paymentTerms: 'DP 30%.',
      },
      ctx
    );

    expect(contractDraft.risks.some((r) => r.includes('100 juta'))).toBe(true);
  });

  it('peringatan jika DPP nol', () => {
    const { warnings } = runContract(
      {
        projectId: '44444444-4444-4444-4444-444444444444',
        contractNumber: 'PO-2026-020',
        contractDate: '2026-10-01',
        valueDpp: 0,
        ppnRate: 11,
        termins: DEFAULT_TERMINS,
        paymentTerms: 'DP 30%.',
      },
      ctx
    );

    expect(warnings.some((w) => w.includes('DPP nol'))).toBe(true);
  });

  it('menolak input tidak valid', () => {
    expect(() =>
      runContract(
        { projectId: 'x', contractNumber: '', contractDate: 'not-a-date', valueDpp: -1, ppnRate: 11, paymentTerms: '' },
        ctx
      )
    ).toThrow();
  });
});
