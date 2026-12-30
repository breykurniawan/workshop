import { describe, it, expect } from 'vitest';
import {
  addWorkingDays,
  formatWibDateTime,
  jakartaDate,
  normalizeWorkingTime,
  wibParts,
  DAY_MS,
} from './crm-reminders';

/** Bangun waktu dari komponen WIB (UTC+7). */
function wib(y: number, m: number, d: number, hh: number, mm: number): Date {
  return new Date(Date.UTC(y, m - 1, d, hh - 7, mm));
}

describe('kalender kerja CRM (WIB)', () => {
  it('menggeser tenggat di luar jam kerja ke jam kerja berikutnya', () => {
    // 25 Des 2026 Jumat, 26 Sabtu, 27 Minggu, 28 Senin.
    expect(normalizeWorkingTime(wib(2026, 12, 27, 10, 0)).toISOString()).toBe(wib(2026, 12, 28, 8, 0).toISOString());
    // Sabtu 15:30 sudah tutup -> Senin 08:00.
    expect(normalizeWorkingTime(wib(2026, 12, 26, 15, 30)).toISOString()).toBe(wib(2026, 12, 28, 8, 0).toISOString());
    // Jumat 17:30 sudah tutup -> Sabtu 08:00.
    expect(normalizeWorkingTime(wib(2026, 12, 25, 17, 30)).toISOString()).toBe(wib(2026, 12, 26, 8, 0).toISOString());
    // Sebelum buka -> 08:00 hari yang sama.
    expect(normalizeWorkingTime(wib(2026, 12, 25, 6, 0)).toISOString()).toBe(wib(2026, 12, 25, 8, 0).toISOString());
    // Di dalam jam kerja tidak berubah.
    expect(normalizeWorkingTime(wib(2026, 12, 26, 9, 15)).toISOString()).toBe(wib(2026, 12, 26, 9, 15).toISOString());
    expect(normalizeWorkingTime(wib(2026, 12, 25, 16, 59)).toISOString()).toBe(wib(2026, 12, 25, 16, 59).toISOString());
    // Sabtu 14:59 masih buka.
    expect(normalizeWorkingTime(wib(2026, 12, 26, 14, 59)).toISOString()).toBe(wib(2026, 12, 26, 14, 59).toISOString());
  });

  it('menghitung H+N dalam hari kerja dan melewati Minggu', () => {
    // Jumat 25 Des 16:00 + 2 hari kerja: Sabtu (1), Minggu libur, Senin (2).
    expect(addWorkingDays(wib(2026, 12, 25, 16, 0), 2).toISOString()).toBe(wib(2026, 12, 28, 16, 0).toISOString());
    // +5 hari kerja dari Jumat = Kamis 31 Des.
    expect(addWorkingDays(wib(2026, 12, 25, 16, 0), 5).toISOString()).toBe(wib(2026, 12, 31, 16, 0).toISOString());
    // +10 hari kerja dari Jumat = Rabu 6 Jan 2027 (Sabtu 26 mulai dihitung, Minggu libur).
    expect(addWorkingDays(wib(2026, 12, 25, 16, 0), 10).toISOString()).toBe(wib(2027, 1, 6, 16, 0).toISOString());
    // Sabtu 14:30 + 1 = Senin 14:30.
    expect(addWorkingDays(wib(2026, 12, 26, 14, 30), 1).toISOString()).toBe(wib(2026, 12, 28, 14, 30).toISOString());
    // Jumat 17:30 + 1: hari kerja berikutnya Sabtu, tetapi sudah lewat jam kerja -> Senin 08:00.
    expect(addWorkingDays(wib(2026, 12, 25, 17, 30), 1).toISOString()).toBe(wib(2026, 12, 28, 8, 0).toISOString());
    // 0 hari hanya menormalkan waktu.
    expect(addWorkingDays(wib(2026, 12, 27, 12, 0), 0).toISOString()).toBe(wib(2026, 12, 28, 8, 0).toISOString());
  });

  it('menangani pergantian tahun', () => {
    expect(addWorkingDays(wib(2026, 12, 31, 10, 0), 1).toISOString()).toBe(wib(2027, 1, 1, 10, 0).toISOString());
    expect(normalizeWorkingTime(wib(2027, 1, 3, 12, 0)).toISOString()).toBe(wib(2027, 1, 4, 8, 0).toISOString());
  });

  it('membaca komponen WIB tanpa bergantung zona waktu server', () => {
    expect(jakartaDate(wib(2026, 12, 31, 23, 30))).toBe('2026-12-31');
    expect(wibParts(wib(2026, 12, 31, 23, 30))).toMatchObject({ y: 2026, m: 11, d: 31, dow: 4, hh: 23, mm: 30 });
    expect(formatWibDateTime(null)).toBe('—');
    expect(formatWibDateTime('bukan tanggal')).toBe('—');
    expect(DAY_MS).toBe(86400000);
  });
});
