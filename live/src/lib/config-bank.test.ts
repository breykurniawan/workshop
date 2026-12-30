import { describe, expect, it, vi } from 'vitest';

const calls: Array<{ sql: string; params?: unknown[] }> = [];
vi.mock('./db', () => ({
  query: vi.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    if (sql.includes('FROM settings')) return { rows: [{ value: {
      companyName: 'Perusahaan', bankName: 'Bank Lama', bankAccount: '0012345', bankAccountName: 'Pemilik',
    } }] };
    if (sql.includes('FROM company_bank_accounts')) return { rows: [] };
    return { rows: [] };
  }),
}));

import { getSettings, saveSettings, invalidateSettingsCache } from './config';

describe('bank account settings', () => {
  it('never revives a legacy bank account when no active default exists', async () => {
    invalidateSettingsCache();
    const settings = await getSettings(true);
    expect(settings.bankAccount).toBe('');
    await saveSettings({ tagline: 'Baru' });
    const saved = calls.find((call) => call.sql.includes('INSERT INTO settings'));
    const payload = JSON.parse(String(saved?.params?.[0]));
    expect(payload.bankName).toBeUndefined();
    expect(payload.bankAccount).toBeUndefined();
    expect(payload.bankAccountName).toBeUndefined();
  });
  it('keeps WhatsApp staff relay disabled unless Owner opts in', async () => {
    invalidateSettingsCache();
    expect((await getSettings(true)).waStaffRelayEnabled).toBe(false);
  });
});
