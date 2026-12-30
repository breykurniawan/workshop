import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseStaffCommand, processStaffCommand } from './wa-staff';

const { database, sender, settings } = vi.hoisted(() => ({
  database: vi.fn(),
  sender: vi.fn(),
  settings: vi.fn(),
}));
vi.mock('../lib/db', () => ({ query: database }));
vi.mock('./wa-store', () => ({ sendAndLog: sender }));
vi.mock('../lib/config', () => ({ getSettings: settings }));
vi.mock('../lib/audit', () => ({ recordAudit: vi.fn(), humanAudit: vi.fn(() => ({})) }));

const staff = {
  id: 'staff-contact', phone: '628111111111', name: 'Staf', contact_type: 'internal' as const,
  user_id: 'staff-user', is_active: true,
};
const staffConversation = { id: 'staff-conv', phone: staff.phone };
const customerConversation = {
  id: 'a1b2c3d4-0000-4000-8000-000000000000',
  phone: '628222222222',
  assigned_to: staff.user_id,
};
beforeEach(() => {
  database.mockReset();
  sender.mockReset();
  settings.mockReset();
  settings.mockResolvedValue({ waStaffRelayEnabled: true });
  sender.mockResolvedValue({ ok: true });
  database.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM users u')) return { rows: [{ id: staff.user_id }] };
    if (sql.includes('FROM wa_conversations c')) return { rows: [customerConversation] };
    return { rows: [] };
  });
});

describe('perintah sub-channel staf', () => {
  it('membaca permintaan daftar percakapan yang ditugaskan', () => {
    expect(parseStaffCommand('  TUGAS   SAYA ')).toEqual({ kind: 'list' });
  });
  it('membaca balasan dengan kode percakapan tanpa mengubah isi pesan', () => {
    expect(parseStaffCommand('BALAS a1b2c3d4 Selamat pagi, Pak.')).toEqual({
      kind: 'reply', code: 'a1b2c3d4', text: 'Selamat pagi, Pak.',
    });
  });
  it('menolak kode, isi pesan, dan teks yang tidak valid', () => {
    expect(parseStaffCommand('BALAS a1b2c3d4')).toEqual({ kind: 'invalid' });
    expect(parseStaffCommand('BALAS nomor Telepon saya')).toEqual({ kind: 'invalid' });
    expect(parseStaffCommand('halo pelanggan')).toBeNull();
  });
});

describe('relay balasan staf', () => {
  it('hanya meneruskan dari nomor internal terhubung ke percakapan yang ditugaskan', async () => {
    const result = await processStaffCommand(staff, staffConversation, 'BALAS a1b2c3d4 Halo pelanggan');
    expect(result).toBe(true);
    expect(sender).toHaveBeenCalledWith(customerConversation, 'Halo pelanggan', {
      sentBy: staff.user_id, purpose: 'staff_relay',
    });
    expect(sender).toHaveBeenCalledWith(staffConversation, expect.stringContaining('terkirim'), {
      purpose: 'staff_ack',
    });
  });
  it('menampilkan ringkasan pesan terakhir pelanggan hanya untuk tugas staf itu', async () => {
    database.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM users u')) return { rows: [{ id: staff.user_id }] };
      if (sql.includes('FROM wa_conversations c')) return { rows: [{
        ...customerConversation, name: 'Pelanggan', last_body: 'Mohon jadwal pemasangan besok',
      }] };
      return { rows: [] };
    });
    await processStaffCommand(staff, staffConversation, 'TUGAS SAYA');
    expect(sender).toHaveBeenCalledWith(staffConversation,
      expect.stringContaining('Mohon jadwal pemasangan besok'), { purpose: 'staff_ack' });
    expect(sender).not.toHaveBeenCalledWith(customerConversation, expect.anything(), expect.anything());
  });
  it('tidak meneruskan pesan dari kontak internal tanpa akun yang ditautkan', async () => {
    await processStaffCommand({ ...staff, user_id: null }, staffConversation, 'BALAS a1b2c3d4 Halo');
    expect(sender).not.toHaveBeenCalledWith(customerConversation, expect.anything(), expect.anything());
  });
  it('tidak meneruskan balasan untuk percakapan milik staf lain', async () => {
    database.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM users u')) return { rows: [{ id: staff.user_id }] };
      if (sql.includes('FROM wa_conversations c')) return { rows: [] };
      return { rows: [] };
    });
    await processStaffCommand(staff, staffConversation, 'BALAS a1b2c3d4 Halo');
    expect(sender).not.toHaveBeenCalledWith(customerConversation, expect.anything(), expect.anything());
  });
  it('tidak meneruskan balasan saat fitur belum diaktifkan Owner', async () => {
    settings.mockResolvedValue({ waStaffRelayEnabled: false });
    await processStaffCommand(staff, staffConversation, 'BALAS a1b2c3d4 Halo');
    expect(sender).not.toHaveBeenCalledWith(customerConversation, expect.anything(), expect.anything());
  });
});
