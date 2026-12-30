/**
 * Impor / sinkronisasi master item dari data Excel yang sudah diekstrak ke
 * scripts/data/master-items.json (profil baja, harga contoh, jasa, consumable, kode BOM).
 *
 *   npm run db:import
 */
import 'dotenv/config';
import { Pool } from 'pg';
import { importMasterItems, requireDatabaseUrl } from './_lib';

async function main() {
  const pool = new Pool({ connectionString: requireDatabaseUrl() });
  try {
    const out = await importMasterItems(pool);
    const cat = await pool.query<{ category: string; n: string }>(`SELECT category, count(*)::text AS n FROM items GROUP BY category ORDER BY category`);
    console.log(`Impor master item selesai: ${out.total} baris (${out.inserted} baru, ${out.updated} diperbarui).`);
    for (const c of cat.rows) console.log(`  · ${c.category}: ${c.n}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Impor gagal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
