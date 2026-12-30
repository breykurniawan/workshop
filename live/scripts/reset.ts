/**
 * PERINGATAN: menghapus seluruh skema public (SEMUA DATA) lalu menerapkan ulang
 * schema/001_live.sql. Hanya untuk lingkungan uji coba / setup ulang dari nol.
 *
 *   npm run db:reset -- --force
 */
import 'dotenv/config';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { ROOT, requireDatabaseUrl } from './_lib';

async function main() {
  if (!process.argv.includes('--force') && process.env.CONFIRM_RESET !== '1') {
    console.error('Ditolak: reset menghapus SELURUH data. Jalankan dengan `npm run db:reset -- --force` bila benar-benar yakin.');
    process.exit(1);
  }
  const schemaDir = path.join(ROOT, 'schema');
  const files = readdirSync(schemaDir).filter((f) => f.endsWith('.sql')).sort();
  const client = new Client({ connectionString: requireDatabaseUrl() });
  await client.connect();
  try {
    console.log('Menghapus skema public (drop cascade) ...');
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
    for (const name of files) {
      const sql = readFileSync(path.join(schemaDir, name), 'utf8');
      await client.query(sql);
    }
    console.log('Selesai: database kosong dengan skema live terpasang. Jalankan `npm run db:seed`.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Reset gagal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
