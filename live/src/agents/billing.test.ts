import { describe, it, expect } from 'vitest';
import { runBilling } from './billing';
import type { AgentContext } from '../types/index';

const ctx: AgentContext = {
  userId: 'user-finance-01',
  userRoles: ['finance'],
  ipAddress: '192.168.1.13',
  userAgent: 'Mozilla/5.0',
};

describe('AG-11 Billing Agent', () => {
  it('membuat draft invoice DP 30% dengan PPN', () => {
    const { billingDraft, audit, warnings } = runBilling(
      {
        projectId: '77777777-7777-7777-7777-777777777777',
        invoiceType: 'dp',
        percent: 30,
        dpp: 224_000_000,
        ppnRate: 11,
        dueDays: 7,
        customerName: 'PT Mitra Logistik Nusantara',
      },
      ctx
    );

    expect(billingDraft.status).toBe('draft');
    expect(billingDraft.invoiceType).toBe('dp');
    expect(billingDraft.subtotal).toBe(67_200_000); // 30% × 224.000.000
    expect(billingDraft.ppn).toBe(7_392_000); // 11% × 67.200.000
    expect(billingDraft.pph).toBe(1_344_000); // 2% × 67.200.000
    expect(billingDraft.total).toBe(73_248_000); // subtotal + PPN − PPh 23
    expect(billingDraft.dueDate).toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(audit.action).toBe('create_invoice_draft');
    expect(audit.policyCheck).toBe('PASS');
    expect(warnings.length).toBe(0);
  });

  it('peringatan jika DPP nol', () => {
    const { warnings } = runBilling(
      {
        projectId: '77777777-7777-7777-7777-777777777777',
        invoiceType: 'dp',
        percent: 30,
        dpp: 0,
        dueDays: 7,
        customerName: 'Customer',
      },
      ctx
    );

    expect(warnings.some((w) => w.includes('DPP nol'))).toBe(true);
  });

  it('peringatan jika termin 100%', () => {
    const { warnings } = runBilling(
      {
        projectId: '77777777-7777-7777-7777-777777777777',
        invoiceType: 'termin_iii',
        percent: 100,
        dpp: 100_000_000,
        dueDays: 7,
        customerName: 'Customer',
      },
      ctx
    );

    expect(warnings.some((w) => w.includes('100%'))).toBe(true);
  });

  it('menolak input tidak valid', () => {
    expect(() =>
      runBilling(
        { projectId: 'x', invoiceType: 'dp', percent: 30, dpp: -1, dueDays: 7, customerName: '' },
        ctx
      )
    ).toThrow();
  });
});
