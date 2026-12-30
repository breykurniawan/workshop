import { beforeEach, describe, expect, it, vi } from 'vitest';

const { database, audit } = vi.hoisted(() => ({ database: vi.fn(), audit: vi.fn() }));
vi.mock('../../lib/db', () => ({ query: database }));
vi.mock('../../lib/audit', () => ({ recordAudit: audit, humanAudit: vi.fn(() => ({})) }));
vi.mock('../../lib/config', () => ({ getSettings: async () => ({}), appUrl: () => 'http://localhost:3000' }));

import { whatsappRoutes } from './whatsapp';

beforeEach(() => {
  database.mockReset();
  audit.mockReset();
});

describe('tambah nomor WhatsApp staf', () => {
  it('tersedia sebagai aksi khusus pengelola WhatsApp', () => {
    const route = whatsappRoutes.find((r) => r.method === 'POST' && r.path === '/whatsapp/kontak');
    expect(route?.perm).toBe('wa:manage');
  });

  it('menyimpan nomor internal yang ditautkan ke pengguna aktif berizin', async () => {
    const route = whatsappRoutes.find((r) => r.method === 'POST' && r.path === '/whatsapp/kontak');
    if (!route) throw new Error('Route tidak ada');
    database.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM wa_contacts WHERE phone')) return { rows: [] };
      if (sql.includes('FROM users u')) return { rows: [{ id: '22222222-2222-4222-8222-222222222222' }] };
      if (sql.includes('INSERT INTO wa_contacts')) return { rows: [{ id: '11111111-1111-4111-8111-111111111111' }] };
      return { rows: [] };
    });
    await route.handler({
      user: { id: 'owner-id', roles: ['owner'] },
      body: new URLSearchParams({
        phone: '0812-3456-7890', name: 'Budi',
        user_id: '22222222-2222-4222-8222-222222222222',
      }),
      ip: '127.0.0.1', ua: 'test',
      res: { setHeader() {}, writeHead() {}, end() {} },
    } as never);
    expect(database).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO wa_contacts'), [
      '6281234567890', 'Budi', '22222222-2222-4222-8222-222222222222',
    ]);
    expect(audit).toHaveBeenCalledOnce();
  });
});
