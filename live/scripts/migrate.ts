/**
 * Terapkan seluruh skema produksi schema/*.sql (urut nama berkas) ke database pada DATABASE_URL.
 * Idempoten: seluruh DDL memakai IF NOT EXISTS / ON CONFLICT DO NOTHING.
 *
 *   npm run db:migrate
 */
import 'dotenv/config';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { ROOT, requireDatabaseUrl } from './_lib';

async function main() {
  const schemaDir = path.join(ROOT, 'schema');
  const files = readdirSync(schemaDir).filter((f) => f.endsWith('.sql')).sort();
  const client = new Client({ connectionString: requireDatabaseUrl() });
  await client.connect();
  try {
    for (const name of files) {
      const file = path.join(schemaDir, name);
      const sql = readFileSync(file, 'utf8');
      console.log(`Menerapkan skema ${path.relative(process.cwd(), file)} ...`);
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('COMMIT');
    }
    const tables = await client.query<{ n: string }>(
      `SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    const acc = await client.query<{ n: string }>(`SELECT count(*) AS n FROM accounts`).catch(() => ({ rows: [{ n: '?' }] }));
    const roles = await client.query<{ n: string }>(`SELECT count(*) AS n FROM roles`).catch(() => ({ rows: [{ n: '?' }] }));
    console.log(`Skema diterapkan: ${tables.rows[0]?.n ?? '?'} tabel, ${acc.rows[0]?.n ?? '?'} akun COA, ${roles.rows[0]?.n ?? '?'} role.`);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // abaikan
    }
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Migrasi gagal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
