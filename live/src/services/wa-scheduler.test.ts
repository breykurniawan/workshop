import { describe, it, expect } from 'vitest';
import { isScheduleDue, jakartaParts, normalizeTimeOfDay, parseRecipients } from './wa-scheduler';
import { isWaReportType, WA_REPORT_LABEL } from './wa-reports';
import { canApproveDraft, draftPermission } from './wa-drafts';

describe('wa-scheduler: waktu Asia/Jakarta', () => {
  it('mengonversi UTC ke tanggal/jam/hari Jakarta', () => {
    // 2026-12-22 10:05 UTC = 17:05 WIB (Selasa)
    const p = jakartaParts(new Date('2026-12-22T10:05:00Z'));
    expect(p).toEqual({ date: '2026-12-22', time: '17:05', weekday: 2 });

    // 2026-12-22 18:30 UTC = 2026-12-23 01:30 WIB (Rabu)
    const p2 = jakartaParts(new Date('2026-12-22T18:30:00Z'));
    expect(p2).toEqual({ date: '2026-12-23', time: '01:30', weekday: 3 });

    // Minggu 2026-12-27 00:00 WIB
    const p3 = jakartaParts(new Date('2026-12-26T17:00:00Z'));
    expect(p3.weekday).toBe(0);
    expect(p3.date).toBe('2026-12-27');
  });

  it('normalizeTimeOfDay memvalidasi & memformat HH:MM', () => {
    expect(normalizeTimeOfDay('8:5')).toBe('08:00');
    expect(normalizeTimeOfDay('8:05')).toBe('08:05');
    expect(normalizeTimeOfDay('17:00')).toBe('17:00');
    expect(normalizeTimeOfDay('25:99')).toBe('23:59');
    expect(normalizeTimeOfDay('bukan jam')).toBe('08:00');
  });

  it('parseRecipients menerima array, JSON, dan teks dipisah koma/baris', () => {
    expect(parseRecipients(['08123456789', '+62 812-3456-7890', '628555555555'])).toEqual(['628123456789', '6281234567890', '628555555555']);
    expect(parseRecipients('0812 3456 7890, 62813 1111 2222\n0812 3456 7890')).toEqual(['6281234567890', '6281311112222']);
    expect(parseRecipients('["08123456789"]')).toEqual(['628123456789']);
    expect(parseRecipients('abc')).toEqual([]);
    expect(parseRecipients(null)).toEqual([]);
  });

  it('isScheduleDue menghormati enabled, hari, jam, dan sekali per hari', () => {
    const base = { enabled: true, last_run_date: null, time_of_day: '17:00', days: 'weekdays' };
    const selasa1759 = new Date('2026-12-22T10:59:00Z'); // 17:59 WIB Selasa
    const selasa1700 = new Date('2026-12-22T10:00:00Z'); // 17:00 WIB Selasa
    const sabtu1700 = new Date('2026-12-26T10:00:00Z'); // Sabtu 17:00 WIB
    expect(isScheduleDue(base, selasa1759)).toBe(true);
    expect(isScheduleDue(base, selasa1700)).toBe(true);
    expect(isScheduleDue({ ...base, last_run_date: '2026-12-22' }, selasa1759)).toBe(false);
    expect(isScheduleDue({ ...base, enabled: false }, selasa1759)).toBe(false);
    expect(isScheduleDue({ ...base, days: 'daily' }, sabtu1700)).toBe(true);
    expect(isScheduleDue(base, sabtu1700)).toBe(false);
    expect(isScheduleDue(base, new Date('2026-12-22T09:59:00Z'))).toBe(false); // 16:59 WIB
  });
});

describe('wa-reports: jenis laporan', () => {
  it('isWaReportType & label', () => {
    expect(isWaReportType('digest')).toBe(true);
    expect(isWaReportType('low_stock')).toBe(true);
    expect(isWaReportType('lainnya')).toBe(false);
    expect(WA_REPORT_LABEL.ar_aging).toContain('piutang');
  });
});

describe('wa-drafts: izin persetujuan per tipe', () => {
  it('memetakan tipe draft ke izin modul masing-masing', () => {
    expect(draftPermission('stock_adjustment')).toBe('stock:manage');
    expect(draftPermission('direct_cost')).toBe('cost:create');
    expect(draftPermission('site_report')).toBe('site:manage');
    expect(draftPermission('survey')).toBe('survey:create');
    expect(draftPermission('lead')).toBe('lead:create');
    expect(draftPermission('tidak_ada')).toBe('wa:inbox');
  });

  it('canApproveDraft memeriksa peran pengguna', () => {
    expect(canApproveDraft({ roles: ['owner'] }, 'stock_adjustment')).toBe(true);
    expect(canApproveDraft({ roles: ['owner'] }, 'direct_cost')).toBe(true);
    expect(canApproveDraft({ roles: ['gudang'] }, 'stock_adjustment')).toBe(true);
    expect(canApproveDraft({ roles: ['sales'] }, 'stock_adjustment')).toBe(false);
    expect(canApproveDraft({ roles: ['sales'] }, 'lead')).toBe(true);
    expect(canApproveDraft({ roles: ['gudang'] }, 'lead')).toBe(false);
  });
});
