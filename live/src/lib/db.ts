/**
 * Koneksi PostgreSQL (pg) untuk versi live.
 * Pool dikonfigurasi dari environment; sediakan helper transaksi agar
 * posting jurnal + dokumen sumber selalu atomik.
 */
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

let pool: Pool | null = null;

export type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export function getPool(): Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error('DATABASE_URL belum diatur. Salin .env.example ke .env dan isi nilai yang benar.');
    }
    pool = new Pool({
      connectionString: url,
      max: Number(process.env.PGPOOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS ?? 15_000),
    });
    pool.on('error', (err) => {
      console.error('[db] idle client error', err.message);
    });
  }
  return pool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
  db?: Queryable
): Promise<QueryResult<T>> {
  return (db ?? getPool()).query<T>(text, params);
}

/**
 * Jalankan fungsi dalam satu transaksi. Rollback otomatis bila error.
 */
export async function withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // abaikan rollback gagal
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
