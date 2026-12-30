export type StaffCommand =
  | { kind: 'list' }
  | { kind: 'reply'; code: string; text: string }
  | { kind: 'invalid' };

export function parseStaffCommand(text: string): StaffCommand | null {
  const command = text.trim();
  if (/^tugas\s+saya$/i.test(command)) return { kind: 'list' };
  if (!/^balas(?:\s|$)/i.test(command)) return null;
  const match = command.match(/^balas\s+([0-9a-f]{8})\s+([\s\S]+)$/i);
  if (!match || !match[2].trim() || match[2].trim().length > 4000) return { kind: 'invalid' };
  return { kind: 'reply', code: match[1].toLowerCase(), text: match[2].trim() };
}

export async function processStaffCommand(
  contact: { phone: string; user_id: string | null; contact_type: string; is_active: boolean },
  staffConversation: { id: string; phone: string },
  body: string
): Promise<boolean> {
  const command = parseStaffCommand(body);
  if (!command) return false;
  const acknowledge = async (text: string) => {
    await sendAndLog(staffConversation, text, { purpose: 'staff_ack' });
  };
  const settings = await getSettings();
  if (!settings.waStaffRelayEnabled) {
    await acknowledge('Sub-channel staf belum diaktifkan oleh Owner.');
    return true;
  }
  if (!contact.is_active || contact.contact_type !== 'internal' || !contact.user_id) {
    await acknowledge('Perintah tidak tersedia untuk nomor ini. Minta Owner menautkan kontak internal ke akun pengguna.');
    return true;
  }
  const user = (await query<{ id: string }>(
    `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE u.id = $1 AND u.is_active = true AND r.code = ANY($2::text[])`,
    [contact.user_id, PERMISSIONS['wa:inbox']]
  )).rows[0];
  if (!user) {
    await acknowledge('Akun Anda tidak aktif atau tidak memiliki izin Kotak Masuk WhatsApp.');
    return true;
  }
  if (command.kind === 'invalid') {
    await acknowledge('Format: BALAS <kode 8 karakter> <isi pesan>. Lihat kode dengan: TUGAS SAYA.');
    return true;
  }
  if (command.kind === 'list') {
    const tasks = (await query<{ id: string; phone: string; name: string | null; last_body: string | null }>(
      `SELECT c.id, c.phone, ct.name,
         (SELECT m.body FROM wa_messages m WHERE m.conversation_id=c.id AND m.direction='in'
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_body
       FROM wa_conversations c
       JOIN wa_contacts ct ON ct.id = c.contact_id
       WHERE c.assigned_to = $1 AND ct.is_active = true AND ct.contact_type <> 'internal'
         AND c.status <> 'resolved'
       ORDER BY c.last_message_at DESC LIMIT 10`,
      [user.id]
    )).rows;
    await acknowledge(tasks.length
      ? `Percakapan Anda:\n${tasks.map((t) => `${t.id.slice(0, 8)} — ${t.name ?? t.phone} (${t.phone})\n  Pesan: ${String(t.last_body ?? '(belum ada teks)').replace(/\s+/g, ' ').slice(0, 160)}`).join('\n')}\nBalas: BALAS <kode> <pesan>`
      : 'Belum ada percakapan aktif yang ditugaskan. Minta penugasan melalui Kotak Masuk aplikasi.');
    return true;
  }
  const matches = (await query<{ id: string; phone: string; assigned_to: string }>(
    `SELECT c.id, c.phone, c.assigned_to FROM wa_conversations c
     JOIN wa_contacts ct ON ct.id = c.contact_id
     WHERE c.id::text LIKE $1 || '%' AND c.assigned_to = $2
       AND ct.is_active = true AND ct.contact_type <> 'internal'
       AND c.phone <> $3
     LIMIT 2`,
    [command.code, user.id, contact.phone]
  )).rows;
  if (matches.length !== 1) {
    await acknowledge('Kode percakapan tidak ditemukan atau bukan tugas Anda. Kirim TUGAS SAYA untuk melihat daftar.');
    return true;
  }
  const target = matches[0];
  const delivery = await sendAndLog(target, command.text, { sentBy: user.id, purpose: 'staff_relay' });
  if (!delivery.ok) {
    await acknowledge(`Balasan TIDAK terkirim ke pelanggan: ${delivery.error ?? 'gateway tidak tersedia'}. Periksa aplikasi sebelum mencoba kembali.`);
    return true;
  }
  await query(`UPDATE wa_conversations SET status = 'open' WHERE id = $1`, [target.id]);
  await recordAudit(humanAudit(user, 'whatsapp_staff_relay', 'wa_conversation', target.id, {
    newValues: { source: 'staff_whatsapp', staff_phone: contact.phone, length: command.text.length, delivery: 'sent' },
  }));
  await acknowledge(`Balasan terkirim ke pelanggan melalui nomor bisnis (kode ${command.code}).`);
  return true;
}
import { query } from '../lib/db';
import { getSettings } from '../lib/config';
import { recordAudit, humanAudit } from '../lib/audit';
import { PERMISSIONS } from '../server/auth';
import { sendAndLog } from './wa-store';

