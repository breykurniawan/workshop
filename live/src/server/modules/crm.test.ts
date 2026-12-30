import { describe, expect, it } from 'vitest';
import { parseDue, crmRoutes } from './crm';

describe('CRM follow-up', () => {
  it('interprets the scheduled minute in Jakarta regardless of server timezone', () => {
    expect(parseDue('2026-12-26T08:15', 0).toISOString()).toBe('2026-12-26T01:15:00.000Z');
  });
  it.each(['', '2026-02-29T09:00', '2026-01-01T24:00', '2026-01-01T08:00Z', 'not a date'])(
    'rejects invalid local times %s', value => {
      expect(() => parseDue(value, 0)).toThrow();
    }
  );
  it('rejects past appointments', () => {
    expect(() => parseDue('2026-01-01T08:00', Date.UTC(2026,0,1,1))).toThrow();
  });
  it('moves due times outside working hours to the next working time', () => {
    // Minggu 27 Des 2026 10:00 -> Senin 28 Des 2026 08:00 WIB.
    expect(parseDue('2026-12-27T10:00', Date.UTC(2026,11,25,0,0)).toISOString()).toBe('2026-12-28T01:00:00.000Z');
    // Sabtu 26 Des 2026 15:30 (setelah tutup) -> Senin 28 Des 2026 08:00 WIB.
    expect(parseDue('2026-12-26T15:30', Date.UTC(2026,11,25,0,0)).toISOString()).toBe('2026-12-28T01:00:00.000Z');
    // Jumat 25 Des 2026 17:30 -> Sabtu 26 Des 2026 08:00 WIB.
    expect(parseDue('2026-12-25T17:30', Date.UTC(2026,11,25,0,0)).toISOString()).toBe('2026-12-26T01:00:00.000Z');
    // Di dalam jam kerja tetap.
    expect(parseDue('2026-12-28T09:45', Date.UTC(2026,11,25,0,0)).toISOString()).toBe('2026-12-28T02:45:00.000Z');
  });
  it('protects every CRM route with lead management permission', () => {
    for (const route of crmRoutes) expect(route.perm).toBe('lead:manage');
  });
});
