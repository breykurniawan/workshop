/**
 * Seed data awal versi LIVE:
 *  - pengaturan perusahaan (DEFAULT_SETTINGS) bila belum ada
 *  - akun owner dari environment (ADMIN_USERNAME / ADMIN_EMAIL / ADMIN_PASSWORD).
 *    Bila ADMIN_PASSWORD kosong, password acak dibuat dan ditampilkan SEKALI di layar.
 *    Tidak ada akun demo / password default.
 *  - tarif upah harian + master item hasil impor Excel (scripts/data/master-items.json)
 *
 * Idempoten — aman dijalankan berulang kali. Password owner yang sudah ada TIDAK diubah
 * (gunakan `npm run user:reset-password -- <username>` untuk mereset).
 *
 *   npm run db:seed
 */
import 'dotenv/config';
import { Pool } from 'pg';
import { hashPassword, generatePassword, validatePasswordStrength } from '../src/lib/password';
import { DEFAULT_SETTINGS } from '../src/lib/config';
import { LABOR_RATES, importMasterItems, requireDatabaseUrl } from './_lib';

async function main() {
  const pool = new Pool({ connectionString: requireDatabaseUrl() });
  try {
    const exists = await pool.query<{ t: string | null }>(`SELECT to_regclass('public.users')::text AS t`);
    if (!exists.rows[0]?.t) {
      throw new Error('Skema belum diterapkan. Jalankan `npm run db:migrate` terlebih dahulu.');
    }

    // 1. Pengaturan perusahaan (hanya bila belum ada; perubahan dari UI tidak ditimpa)
    const settingsRes = await pool.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ('company', $1::jsonb, now())
       ON CONFLICT (key) DO NOTHING`,
      [JSON.stringify(DEFAULT_SETTINGS)]
    );
    const settingsInserted = settingsRes.rowCount ?? 0;

    // 2. Gudang utama (jaring pengaman bila seed dijalankan ulang)
    await pool.query(
      `INSERT INTO warehouses (code, name, location) VALUES ('GDG-UTAMA', 'Gudang Utama Workshop', 'Sukahati, Cibinong')
       ON CONFLICT (code) DO NOTHING`
    );

    // 3. Akun owner
    const username = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
    const fullName = (process.env.ADMIN_FULLNAME || 'Owner / Administrator Workshop Sakira').trim();
    const email = (process.env.ADMIN_EMAIL || 'admin@workshopsakira.com').trim().toLowerCase();
    const existing = await pool.query<{ id: string; username: string }>(`SELECT id, username FROM users WHERE username = $1`, [username]);

    let created = false;
    let generatedPassword: string | null = null;
    let ownerId: string;
    if (existing.rows[0]) {
      ownerId = existing.rows[0].id;
      console.log(`Akun owner "${username}" sudah ada — password tidak diubah.`);
    } else {
      const envPass = process.env.ADMIN_PASSWORD ?? '';
      generatedPassword = envPass || generatePassword(14);
      const weak = validatePasswordStrength(generatedPassword);
      if (weak) throw new Error(`ADMIN_PASSWORD tidak memenuhi syarat: ${weak}`);
      const hash = hashPassword(generatedPassword);
      const ins = await pool.query<{ id: string }>(
        `INSERT INTO users (username, full_name, email, password_hash, must_change_password)
         VALUES ($1,$2,$3,$4,true) RETURNING id`,
        [username, fullName, email, hash]
      );
      ownerId = ins.rows[0].id;
      created = true;
      if (envPass) generatedPassword = null; // berasal dari env, tidak perlu ditampilkan ulang
    }
    await pool.query(
      `INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'owner' ON CONFLICT DO NOTHING`,
      [ownerId]
    );

    // 4. Tarif upah harian (ANALISA BIAYA)
    let laborAdded = 0;
    for (const lr of LABOR_RATES) {
      const r = await pool.query(
        `INSERT INTO labor_rates (role_name, rate_per_day, notes) VALUES ($1,$2,$3) ON CONFLICT (role_name) DO NOTHING`,
        [lr.roleName, lr.ratePerDay, lr.notes]
      );
      laborAdded += r.rowCount ?? 0;
    }

    // 5. Master item dari Excel
    const items = await importMasterItems(pool);

    // 6. Ringkasan
    console.log('');
    console.log('Seed selesai:');
    console.log(`  · Pengaturan perusahaan : ${settingsInserted ? 'diisi dari DEFAULT_SETTINGS' : 'sudah ada (dipertahankan)'}`);
    console.log(`  · Tarif upah harian     : ${laborAdded} ditambahkan, total ${LABOR_RATES.length} acuan`);
    console.log(`  · Master item (Excel)   : ${items.total} item (${items.inserted} baru, ${items.updated} diperbarui)`);
    console.log(`  · Akun owner            : ${username} <${email}> ${created ? '(BARU)' : '(sudah ada)'}`);
    if (created && generatedPassword) {
      console.log('');
      console.log('  ============================================================');
      console.log(`   PASSWORD AWAL OWNER (tampil sekali — catat & segera ganti):`);
      console.log(`   ${generatedPassword}`);
      console.log('  ============================================================');
      console.log('   Login di /login. Sistem akan meminta ganti password saat pertama masuk.');
    } else if (created) {
      console.log('  · Password owner diambil dari ADMIN_PASSWORD di .env (wajib diganti saat login pertama).');
    } else {
      console.log('  · Lupa password? jalankan: npm run user:reset-password -- ' + username);
    }
    console.log('');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Seed gagal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
