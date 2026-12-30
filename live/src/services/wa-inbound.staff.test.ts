import { describe, expect, it, vi } from 'vitest';
import { ingestWahaMessage } from './wa-inbound';

const { queryMock, commandMock, classifyMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  commandMock: vi.fn(),
  classifyMock: vi.fn(),
}));
vi.mock('../lib/db', () => ({ query: queryMock }));
vi.mock('./wa-store', () => ({
  normalizeWaPhone: (phone: string) => phone,
  getOrCreateContact: async () => ({ id: 'staff-ct', phone: '628111111111', is_active: true, contact_type: 'internal', user_id: 'user-1' }),
  getOrCreateConversation: async () => ({ id: 'staff-conv', phone: '628111111111', ai_enabled: false }),
  notifyHuman: vi.fn(), sendAndLog: vi.fn(),
}));
vi.mock('./wa-staff', () => ({ processStaffCommand: commandMock }));
vi.mock('./wa-ai', () => ({ classifyWaMessage: classifyMock }));

describe('WhatsApp staff relay ingestion', () => {
  it('handles staff commands before AI classification, even if AI is disabled', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO wa_messages')) return { rows: [{ id: 'in-1' }] };
      return { rows: [] };
    });
    commandMock.mockResolvedValue(true);
    const result = await ingestWahaMessage({
      waMessageId: 'staff-command-1', phone: '628111111111', fromJid: '628111111111@s.whatsapp.net',
      body: 'BALAS a1b2c3d4 Halo', msgType: 'chat', pushName: 'Staf',
      timestamp: new Date(), raw: {},
    });
    expect(result.status).toBe('handled');
    expect(commandMock).toHaveBeenCalledOnce();
    expect(classifyMock).not.toHaveBeenCalled();
  });
});
