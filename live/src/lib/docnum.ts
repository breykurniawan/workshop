/** Penomoran dokumen atomik memakai fungsi SQL next_doc_number(prefix, year). */
import { query, type Queryable } from './db';

export type DocPrefix =
  | 'LEAD'
  | 'SRV'
  | 'PRJ'
  | 'BOM'
  | 'EST'
  | 'QUO'
  | 'PR'
  | 'PO'
  | 'GR'
  | 'SI'
  | 'SPAY'
  | 'SM'
  | 'WO'
  | 'INS'
  | 'NCR'
  | 'SR'
  | 'BAST'
  | 'INV'
  | 'PAY'
  | 'JE'
  | 'WAD';

export async function nextDoc(prefix: DocPrefix, year?: number, db?: Queryable): Promise<string> {
  const y = year ?? new Date().getFullYear();
  const res = await query<{ n: string }>(`SELECT next_doc_number($1, $2) AS n`, [prefix, y], db);
  return res.rows[0].n;
}
