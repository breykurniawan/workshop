import { describe, it, expect } from 'vitest';
import { computePrice, computeDppFromTotal, computePpnFromDpp } from './pricing';

describe('engine deterministik: harga', () => {
  it('margin 20% pada HPP 183.670.240 → harga Rp 229.588.000 (sesuai simulasi)', () => {
    const r = computePrice({ hpp: 183_670_240, marginPercent: 20 });
    expect(r.price).toBe(229_588_000);
    expect(r.ppn).toBe(25_254_680); // 11% × 229.588.000
    expect(r.pph).toBe(4_591_760); // 2% × 229.588.000 (PPh 23 dipotong pelanggan)
    expect(r.total).toBe(250_250_920); // price + PPN − PPh
    expect(r.marginAmount).toBe(45_917_760);
  });

  it('margin 18% pada HPP 183.670.240 → harga dibulatkan ke ribuan ke atas', () => {
    const r = computePrice({ hpp: 183_670_240, marginPercent: 18 });
    // 183.670.240 / 0.82 = 223.988.097,56 → ceil ke ribuan = 223.989.000
    expect(r.price).toBe(223_989_000);
    expect(r.price > 183_670_240).toBe(true);
  });

  it('PPN 11% pada harga Rp 224.000.000 → Rp 24.640.000, total Rp 248.640.000', () => {
    // Cek PPN secara langsung
    const ppn = computePpnFromDpp(224_000_000, 11);
    expect(ppn).toBe(24_640_000);
    expect(computeDppFromTotal(248_640_000, 11)).toBe(224_000_000);
  });

  it('HPP 0 → semua nol', () => {
    const r = computePrice({ hpp: 0, marginPercent: 20 });
    expect(r.price).toBe(0);
    expect(r.ppn).toBe(0);
    expect(r.total).toBe(0);
  });

  it('margin ≥ 100 ditolak', () => {
    expect(() => computePrice({ hpp: 100_000, marginPercent: 100 })).toThrow();
    expect(() => computePrice({ hpp: 100_000, marginPercent: 150 })).toThrow();
  });

  it('HPP negatif ditolak', () => {
    expect(() => computePrice({ hpp: -1, marginPercent: 10 })).toThrow();
  });

  it('PPN rate 0 → PPN nol, total = price − PPh', () => {
    const r = computePrice({ hpp: 100_000, marginPercent: 10, ppnRate: 0 });
    expect(r.price).toBe(112_000); // ceil(100000/0.9/1000)*1000 = ceil(111.11)*1000 = 112000
    expect(r.ppn).toBe(0);
    expect(r.pph).toBe(2_240);
    expect(r.total).toBe(109_760);
  });

  it('HPP 100.000 margin 10 → price 112.000, PPN 12.320, PPh 2.240, total 122.080', () => {
    const r = computePrice({ hpp: 100_000, marginPercent: 10 });
    expect(r.price).toBe(112_000);
    expect(r.ppn).toBe(12_320); // 11% × 112.000
    expect(r.pph).toBe(2_240); // 2% × 112.000
    expect(r.total).toBe(122_080);
  });

  it('PPh rate 0 → total = price + PPN', () => {
    const r = computePrice({ hpp: 100_000, marginPercent: 10, pphRate: 0 });
    expect(r.pph).toBe(0);
    expect(r.total).toBe(124_320);
  });
});
