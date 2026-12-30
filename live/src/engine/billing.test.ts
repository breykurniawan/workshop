import { describe, it, expect } from 'vitest';
import { computeInvoiceAmount, addDays, isOverdue } from './billing';

describe('engine deterministik: invoice', () => {
  it('DP 30% dari DPP Rp 224.000.000 → subtotal Rp 67.200.000 + PPN Rp 7.392.000 − PPh Rp 1.344.000 = Rp 73.248.000', () => {
    const r = computeInvoiceAmount({ dpp: 224_000_000, percent: 30 });
    expect(r.subtotal).toBe(67_200_000);
    expect(r.ppn).toBe(7_392_000);
    expect(r.pph).toBe(1_344_000);
    expect(r.total).toBe(73_248_000); // total = DPP + PPN − PPh 23
  });

  it('Termin II 40% dari DPP Rp 224.000.000', () => {
    const r = computeInvoiceAmount({ dpp: 224_000_000, percent: 40 });
    expect(r.subtotal).toBe(89_600_000);
    expect(r.ppn).toBe(9_856_000);
    expect(r.pph).toBe(1_792_000);
    expect(r.total).toBe(97_664_000);
  });

  it('PPN 0% → total = subtotal − PPh', () => {
    const r = computeInvoiceAmount({ dpp: 100_000_000, percent: 50, ppnRate: 0 });
    expect(r.pph).toBe(1_000_000);
    expect(r.total).toBe(49_000_000);
  });

  it('PPh 0% dan PPN 0% → total = subtotal', () => {
    const r = computeInvoiceAmount({ dpp: 100_000_000, percent: 50, ppnRate: 0, pphRate: 0 });
    expect(r.total).toBe(50_000_000);
  });

  it('persentase tidak valid ditolak', () => {
    expect(() => computeInvoiceAmount({ dpp: 100, percent: 0 })).toThrow();
    expect(() => computeInvoiceAmount({ dpp: 100, percent: 120 })).toThrow();
    expect(() => computeInvoiceAmount({ dpp: -1, percent: 30 })).toThrow();
  });

  it('addDays menambah hari kalender', () => {
    expect(addDays(new Date(2026, 8, 25), 7)).toBe('2026-10-02');
    expect(addDays(new Date(2026, 11, 28), 5)).toBe('2027-01-02');
  });

  it('isOverdue hanya untuk status sent yang lewat jatuh tempo', () => {
    const today = new Date(2026, 9, 10);
    expect(isOverdue('2026-10-02', 'sent', today)).toBe(true);
    expect(isOverdue('2026-10-02', 'paid', today)).toBe(false);
    expect(isOverdue('2026-10-20', 'sent', today)).toBe(false);
  });
});
