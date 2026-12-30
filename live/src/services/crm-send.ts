/**
 * Bukti kirim CRM: satu permintaan unik per tindakan (kunci dedupe) dan
 * percobaan per pemanggilan penyedia. Dipakai oleh pengiriman penawaran,
 * invoice, draf, dan pengingat. Status permintaan dipisahkan dari status bisnis
 * dokumen agar kegagalan pencatatan tidak menelan bukti penyedia.
 */
import { withTx } from '../lib/db';
import type { Queryable } from './crm-reminders';

export type SendOutcome = 'sent' | 'failed' | 'skipped' | 'uncertain';

export async function claimSendRequest(
  db: Queryable,
  input: {
    dedupeKey: string;
    caseId?: string | null;
    channel: 'wa' | 'email';
    recipient: string;
    subject?: string | null;
    bodyPreview?: string | null;
    userId?: string | null;
  }
): Promise<{ id: string; retry: boolean }> {
  const preview = String(input.bodyPreview ?? '').replace(/\s+/g, ' ').slice(0, 500);
  const ins = await db.query(
    `INSERT INTO crm_send_requests(dedupe_key,case_id,channel,recipient,subject,body_preview,status,created_by)
     VALUES ($1,$2,$3,$4,$5,$6,'pending',$7) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
    [input.dedupeKey, input.caseId ?? null, input.channel, input.recipient, input.subject ?? '', preview, input.userId ?? null]
  );
  if (ins.rows[0]) {
    const id = String(ins.rows[0].id);
    await db.query("UPDATE crm_send_requests SET status='sending', updated_at=now() WHERE id=$1", [id]);
    return { id, retry: false };
  }
  const prev = (await db.query('SELECT id,status FROM crm_send_requests WHERE dedupe_key=$1 FOR UPDATE', [input.dedupeKey])).rows[0];
  if (!prev) throw new Error('Permintaan pengiriman tidak ditemukan.');
  if (prev.status === 'sent') throw new Error('Tindakan ini sudah berhasil dikirim sebelumnya.');
  if (prev.status === 'uncertain')
    throw new Error('Hasil pengiriman sebelumnya belum pasti. Periksa bukti penyedia sebelum mengirim ulang.');
  if (prev.status === 'pending' || prev.status === 'sending')
    throw new Error('Pengiriman ini masih diproses. Muat ulang beberapa saat lagi.');
  await db.query("UPDATE crm_send_requests SET status='sending', error=NULL, updated_at=now() WHERE id=$1", [prev.id]);
  return { id: String(prev.id), retry: true };
}

export async function finishSendRequest(
  requestId: string,
  outcome: { ok: boolean; skipped?: boolean; uncertain?: boolean; error?: string | null; providerId?: string | null }
): Promise<SendOutcome> {
  const status: SendOutcome = outcome.ok
    ? 'sent'
    : outcome.skipped
      ? 'skipped'
      : outcome.uncertain
        ? 'uncertain'
        : 'failed';
  await withTx(async (db) => {
    await db.query(
      'UPDATE crm_send_requests SET status=$2, provider_id=$3, error=$4, updated_at=now() WHERE id=$1',
      [requestId, status, outcome.providerId ?? null, outcome.error ?? null]
    );
    await db.query(
      `INSERT INTO crm_send_attempts(request_id,attempt_no,outcome,provider_id,error)
       SELECT $1,COALESCE(max(attempt_no),0)+1,$2,$3,$4 FROM crm_send_attempts WHERE request_id=$1`,
      [requestId, status, outcome.providerId ?? null, outcome.error ?? null]
    );
  });
  return status;
}
