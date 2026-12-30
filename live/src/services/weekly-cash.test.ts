import { expect, it } from 'vitest';
import { weeklyCash } from './reports';

it('memasukkan tagihan terlambat sekali dan berhenti setelah 13 minggu', () => {
  const row = (dueDate: string, outstanding: number) => ({dueDate, outstanding});
  const series = weeklyCash('2026-01-01', 100,
    [row('2025-12-02', 10), row('2026-01-07', 20), row('2026-01-08', 30), row('2026-04-02', 99)],
    [row('2026-01-01', 5), row('2026-04-01', 200)]);
  expect(series).toHaveLength(14);
  expect(series.slice(0, 3)).toEqual([100,125,155]);
  expect(series[13]).toBe(-45);
});
it('menjaga saldo saat tanggal kosong atau tagihan sudah lunas', () => {
  expect(weeklyCash('2026-01-01',0,[{dueDate:'',outstanding:5}],[{dueDate:'2026-01-01',outstanding:0}])).toEqual(Array(14).fill(0));
});
