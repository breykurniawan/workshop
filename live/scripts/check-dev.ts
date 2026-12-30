import 'dotenv/config';
import { Client } from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, requireDatabaseUrl } from './_lib';

async function main() {
  const url = requireDatabaseUrl();
  const target = 'bengkel_workshop_dev';
  if (new URL(url).pathname !== '/' + target) throw Error('Target harus ' + target);
  const db = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await db.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL search_path = pg_catalog, public");
    const info = (await db.query('SELECT current_database() AS db, current_user AS login')).rows[0];
    if (info.db !== target) throw Error('Database tidak sesuai.');
    console.log(info);
    const dir = join(ROOT, 'schema');
    const expected = readdirSync(dir).filter(n => n.endsWith('.sql')).flatMap(n =>
      Array.from(readFileSync(join(dir,n),'utf8').matchAll(/^CREATE TABLE IF NOT EXISTS (\w+)/gim), m => m[1]));
    const tables = new Set((await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows.map(r => r.tablename));
    const missing = expected.filter(t => !tables.has(t));
    if (missing.length) throw Error('Tabel hilang: ' + missing.join(', '));
    const result = (await db.query(readFileSync(join(__dirname,'check-dev.sql'),'utf8'))).rows[0];
    console.table({ tabel: tables.size, ...result });
    if (result.fk !== 158 || result.fk_invalid || result.coa !== 272 || result.induk_hilang ||
        result.roles !== 10 || result.jurnal_bermasalah || result.debit !== 193 || result.kredit !== 79)
      throw Error('Hasil berbeda dari acuan migrasi 001–012. Tinjau sebelum melanjutkan.');
    console.log('Pemeriksaan struktur dan saldo jurnal lulus.');
    if (!result.owner || !result.item || !result.tarif || !result.pengaturan)
      console.log('Data awal belum lengkap. Tinjau konfigurasi sebelum db:seed.');
  } finally {
    await db.end();
  }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
