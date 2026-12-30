/**
 * Helper bersama untuk skrip operasional (migrasi, seed, import, user).
 * Skrip dijalankan dengan tsx dari folder live/:  npm run db:seed
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(__dirname, '..');

export interface MasterItem {
  code: string;
  name: string;
  unit: string;
  category: string;
  cost_price: number | null;
  standard_price: number | null;
  weight_kg: number | null;
  notes: string | null;
}

export function readMasterItems(): { generatedFrom: string[]; items: MasterItem[] } {
  const file = path.join(__dirname, 'data', 'master-items.json');
  const raw = JSON.parse(readFileSync(file, 'utf8')) as { generatedFrom?: string[]; items: MasterItem[] };
  return { generatedFrom: raw.generatedFrom ?? [], items: raw.items };
}

/** Tarif upah harian dari sheet ANALISA BIAYA (Template_Penawaran_RAB_SatriaKirana.xlsx). */
export const LABOR_RATES: Array<{ roleName: string; ratePerDay: number; notes: string }> = [
  { roleName: 'Fitter', ratePerDay: 300_000, notes: 'Tim fabrikasi (estimasi 26 hari kerja per proyek contoh).' },
  { roleName: 'Welder', ratePerDay: 250_000, notes: 'Tim fabrikasi (estimasi 26 hari kerja per proyek contoh).' },
  { roleName: 'Helper', ratePerDay: 180_000, notes: 'Tim fabrikasi (estimasi 26 hari kerja per proyek contoh).' },
  { roleName: 'Rigger (K3)', ratePerDay: 300_000, notes: 'Fase erection (estimasi 2 minggu per proyek contoh).' },
  { roleName: 'Tim Hilti (anchor chemical)', ratePerDay: 250_000, notes: 'Estimasi 3–4 hari per proyek contoh.' },
  { roleName: 'Tim Drilling (anchor hole)', ratePerDay: 250_000, notes: 'Estimasi 3–4 hari per proyek contoh.' },
];

/**
 * Impor / sinkronisasi master item dari scripts/data/master-items.json (hasil ekstraksi
 * Excel: analisa master.xlsx — List Barang; Template_Penawaran_RAB_SatriaKirana.xlsx —
 * MASTER HARGA, ANALISA BIAYA, CONTOH_SINERGI).
 * Idempoten: kode yang sudah ada diperbarui nama/satuan/kategori/berat/catatan;
 * harga hanya ditimpa bila file menyediakan angka (harga yang diisi manual tidak dihapus).
 */
export async function importMasterItems(pool: { query: Function }): Promise<{ inserted: number; updated: number; total: number }> {
  const { items } = readMasterItems();
  const before = await pool.query(`SELECT code FROM items`);
  const existing = new Set<string>((before.rows as Array<{ code: string }>).map((r) => r.code));
  let inserted = 0;
  let updated = 0;
  for (const it of items) {
    if (it.category === 'material') {
      await pool.query(
        `INSERT INTO items (code, name, unit, category, cost_price, standard_price, weight_kg, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           unit = EXCLUDED.unit,
           category = EXCLUDED.category,
           cost_price = COALESCE(EXCLUDED.cost_price, items.cost_price),
           standard_price = COALESCE(EXCLUDED.standard_price, items.standard_price),
           weight_kg = COALESCE(EXCLUDED.weight_kg, items.weight_kg),
           notes = COALESCE(EXCLUDED.notes, items.notes)`,
        [it.code, it.name, it.unit, it.category, it.cost_price, it.standard_price, it.weight_kg, it.notes]
      );
    } else if (it.category === 'consumable') {
      await pool.query(
        `INSERT INTO items (code, name, unit, category, cost_price, standard_price, weight_kg, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           unit = EXCLUDED.unit,
           category = EXCLUDED.category,
           cost_price = COALESCE(EXCLUDED.cost_price, items.cost_price),
           notes = COALESCE(EXCLUDED.notes, items.notes)`,
        [it.code, it.name, it.unit, it.category, it.cost_price, it.standard_price, it.weight_kg, it.notes]
      );
    } else {
      // jasa: harga jual acuan (standard_price)
      await pool.query(
        `INSERT INTO items (code, name, unit, category, cost_price, standard_price, weight_kg, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           unit = EXCLUDED.unit,
           category = EXCLUDED.category,
           standard_price = COALESCE(EXCLUDED.standard_price, items.standard_price),
           notes = COALESCE(EXCLUDED.notes, items.notes)`,
        [it.code, it.name, it.unit, it.category, it.cost_price, it.standard_price, it.weight_kg, it.notes]
      );
    }
    if (existing.has(it.code)) updated++;
    else inserted++;
  }
  return { inserted, updated, total: items.length };
}

export function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL belum diatur. Salin .env.example menjadi .env dan isi DATABASE_URL.');
  return url;
}
