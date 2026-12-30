import { describe, it, expect } from 'vitest';
import { runEstimating } from './estimating';
import type { AgentContext } from '../types/index';

const ctx: AgentContext = {
  userId: 'user-estimator-01',
  userRoles: ['estimator'],
  ipAddress: '192.168.1.12',
  userAgent: 'Mozilla/5.0',
};

describe('AG-04 Estimating Agent', () => {
  it('menghitung estimasi via engine deterministik', () => {
    const { estimateDraft, audit, warnings } = runEstimating(
      {
        projectId: '33333333-3333-3333-3333-333333333333',
        marginPercent: 20,
        overheadPercent: 5,
        validityDays: 30,
        exclusions: 'Pondasi dan angkur di luar cakupan.',
        lines: [
          { lineType: 'material', description: 'Spandek 0.8mm', quantity: 220, unit: 'm2', unitCost: 300_000 },
          { lineType: 'upah', description: 'Upah fabrikasi & pasang', quantity: 20, unit: 'OH', unitCost: 250_000 },
        ],
      },
      ctx
    );

    // HPP = (66.000.000 + 5.000.000) × 1,05 = 74.550.000 → harga margin 20% = 93.188.000 (dibulatkan ke ribuan ke atas)
    expect(estimateDraft.hpp).toBe(74_550_000);
    expect(estimateDraft.price).toBe(93_188_000);
    expect(estimateDraft.ppn).toBe(10_250_680); // 11% × harga
    expect(estimateDraft.pph).toBe(1_863_760); // 2% × harga
    expect(estimateDraft.total).toBe(101_574_920); // harga + PPN − PPh
    expect(estimateDraft.marginAmount).toBe(93_188_000 - 74_550_000);
    expect(estimateDraft.status).toBe('draft');
    expect(estimateDraft.sellLines.length).toBeGreaterThan(0);
    expect(estimateDraft.exclusions).toContain('Pondasi');
    expect(audit.action).toBe('create_estimate_draft');
    expect(audit.policyCheck).toBe('PASS');
    expect(warnings.some((w) => w.includes('Pondasi'))).toBe(true);
  });

  it('margin > 30% ditandai RED_LINE', () => {
    const { estimateDraft, audit } = runEstimating(
      {
        projectId: '33333333-3333-3333-3333-333333333333',
        marginPercent: 40,
        validityDays: 30,
        lines: [{ lineType: 'material', description: 'Baja WF', quantity: 40_000, unit: 'kg', unitCost: 2_500 }],
      },
      ctx
    );

    expect(audit.policyCheck).toBe('RED_LINE');
    expect(estimateDraft.price).toBeGreaterThan(estimateDraft.hpp);
    expect(estimateDraft.marginPercent).toBe(40);
  });

  it('peringatan jika margin < 10%', () => {
    const { warnings } = runEstimating(
      {
        projectId: '33333333-3333-3333-3333-333333333333',
        marginPercent: 5,
        validityDays: 30,
        lines: [{ lineType: 'material', description: 'Baja WF', quantity: 40_000, unit: 'kg', unitCost: 2_500 }],
      },
      ctx
    );

    expect(warnings.some((w) => w.includes('di bawah 10%'))).toBe(true);
  });

  it('menolak input tidak valid', () => {
    expect(() =>
      runEstimating({ projectId: 'x', marginPercent: 20, validityDays: 30, lines: [] }, ctx)
    ).toThrow();
    expect(() =>
      runEstimating(
        {
          projectId: '33333333-3333-3333-3333-333333333333',
          marginPercent: 100,
          validityDays: 30,
          lines: [{ lineType: 'material', description: 'Baja', quantity: 1, unit: 'kg', unitCost: 100 }],
        },
        ctx
      )
    ).toThrow();
  });
});
