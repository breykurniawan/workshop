/**
 * Posting jurnal tekan-database (atomik di dalam transaksi pemanggil).
 * - Memvalidasi keseimbangan debit/kredit lewat engine/journal.
 * - Menolak posting ke periode akuntansi yang sudah ditutup.
 * - Idempoten per (reference_type, reference_id): dokumen yang sudah dijurnal tidak dijurnal ulang.
 */
import type { PoolClient } from 'pg';
import { assertBalanced, type JournalLine } from '../engine/journal';

export interface PostJournalInput {
  entryDate: string; // YYYY-MM-DD
  description: string;
  lines: JournalLine[];
  referenceType: string;
  referenceId?: string | null;
  projectId?: string | null;
  userId?: string | null;
}

export interface PostJournalResult {
  id: string;
  entryNumber: string;
  skipped: boolean;
}

export async function ensureOpenPeriod(client: PoolClient, date: string): Promise<void> {
  const period = date.slice(0, 7);
  const res = await client.query<{ status: string }>(`SELECT status FROM accounting_periods WHERE period = $1`, [period]);
  if (res.rows[0]?.status === 'closed') {
    throw new Error(`Periode akuntansi ${period} sudah ditutup. Buka kembali periode atau gunakan tanggal di periode terbuka.`);
  }
}

export async function postJournal(client: PoolClient, input: PostJournalInput): Promise<PostJournalResult> {
  const lines = input.lines.filter((l) => l.debit > 0 || l.credit > 0);
  if (!lines.length) throw new Error('Jurnal kosong.');
  assertBalanced(lines);

  if (input.referenceId) {
    const existing = await client.query<{ id: string; entry_number: string }>(
      `SELECT id, entry_number FROM journal_entries WHERE reference_type = $1 AND reference_id = $2 AND status = 'posted' LIMIT 1`,
      [input.referenceType, input.referenceId]
    );
    if (existing.rows[0]) {
      return { id: existing.rows[0].id, entryNumber: existing.rows[0].entry_number, skipped: true };
    }
  }

  const entryDate = input.entryDate.slice(0, 10);
  await ensureOpenPeriod(client, entryDate);

  const year = Number(entryDate.slice(0, 4));
  const numRes = await client.query<{ n: string }>(`SELECT next_doc_number('JE', $1) AS n`, [year]);
  const entryNumber = numRes.rows[0].n;

  const entryRes = await client.query<{ id: string }>(
    `INSERT INTO journal_entries (entry_number, entry_date, description, reference_type, reference_id, project_id, status, posted_by, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,'posted',$7,$7) RETURNING id`,
    [entryNumber, entryDate, input.description, input.referenceType, input.referenceId ?? null, input.projectId ?? null, input.userId ?? null]
  );
  const entryId = entryRes.rows[0].id;

  const codes = Array.from(new Set(lines.map((l) => l.accountCode)));
  const accRes = await client.query<{ id: string; code: string }>(`SELECT id, code FROM accounts WHERE code = ANY($1::text[])`, [codes]);
  const accMap = new Map(accRes.rows.map((r) => [r.code, r.id]));
  for (const c of codes) {
    if (!accMap.has(c)) throw new Error(`Akun ${c} tidak ditemukan di bagan akun.`);
  }

  for (const l of lines) {
    await client.query(
      `INSERT INTO journal_lines (entry_id, account_id, description, debit, credit, project_id)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [entryId, accMap.get(l.accountCode), l.description ?? input.description, Math.round(l.debit), Math.round(l.credit), input.projectId ?? null]
    );
  }
  return { id: entryId, entryNumber, skipped: false };
}
