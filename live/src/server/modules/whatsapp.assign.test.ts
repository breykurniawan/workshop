import { beforeEach, describe, expect, it, vi } from 'vitest';

const { database } = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock('../../lib/db', () => ({ query: database }));
vi.mock('../../lib/config', () => ({ getSettings: async () => ({ waStaffRelayEnabled: false }), appUrl: () => 'http://localhost:3000' }));
vi.mock('../../lib/audit', () => ({ recordAudit: vi.fn(), humanAudit: vi.fn(() => ({})) }));
vi.mock('../../services/wa-store', () => ({
  sendToPhone: vi.fn(), sendAndLog: vi.fn(), waPhoneDisplay: vi.fn(),
}));

import { whatsappRoutes } from './whatsapp';

beforeEach(() => { database.mockReset(); });

describe('penugasan sub-channel', () => {
  it('Owner dapat menugaskan percakapan kepada pengguna lain yang memiliki akses inbox', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const userId = '22222222-2222-4222-8222-222222222222';
    database.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT assigned_to FROM wa_conversations')) return { rows: [{ assigned_to: null }] };
      if (sql.includes('FROM users u')) return { rows: [{ id: userId }] };
      return { rows: [] };
    });
    const route = whatsappRoutes.find((r) => r.path === '/whatsapp/:id/assign' && r.method === 'POST');
    if (!route) throw new Error('Route tidak ditemukan.');
    const response = { setHeader() {}, writeHead() {}, end() {} };
    await route.handler({
      params: { id }, user: { id: 'owner-id', roles: ['owner'] },
      body: new URLSearchParams({ assign: 'staff', user_id: userId }),
      ip: '127.0.0.1', ua: 'test', res: response,
    } as never);
    expect(database).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE wa_conversations SET assigned_to'),
      [id, userId]
    );
    expect(database.mock.calls.some(([sql]) => String(sql).includes('ai_enabled = false'))).toBe(true);
  });
  it('staf lain tidak boleh mengambil atau melepas tugas tanpa izin pengelola', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    database.mockResolvedValue({ rows: [{ assigned_to: 'pemilik-lain' }] });
    const route = whatsappRoutes.find((r) => r.path === '/whatsapp/:id/assign' && r.method === 'POST');
    if (!route) throw new Error('Route tidak ditemukan.');
    await expect(route.handler({
      params: { id }, user: { id: 'staf-baru', roles: ['gudang'] },
      body: new URLSearchParams({ assign: 'none' }),
      ip: '127.0.0.1', ua: 'test',
      res: { setHeader() {}, writeHead() {}, end() {} },
    } as never)).rejects.toThrow('Penugasan');
  });
  it('staf tidak boleh membalas dari aplikasi untuk percakapan yang ditugaskan ke staf lain', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    database.mockResolvedValue({ rows: [{ id, phone: '628222222222', status: 'pending_human', assigned_to: 'pemilik-lain' }] });
    const route = whatsappRoutes.find((r) => r.path === '/whatsapp/:id/reply' && r.method === 'POST');
    if (!route) throw new Error('Route tidak ditemukan.');
    await expect(route.handler({
      params: { id }, user: { id: 'staf-baru', roles: ['gudang'] },
      body: new URLSearchParams({ body: 'Halo' }),
      ip: '127.0.0.1', ua: 'test',
      res: { setHeader() {}, writeHead() {}, end() {} },
    } as never)).rejects.toThrow('ditugaskan');
  });
});
