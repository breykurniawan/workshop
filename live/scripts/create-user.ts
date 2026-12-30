/**
 * Tambah akun pengguna baru.
 *
 *   npm run user:create -- <username> "<Nama Lengkap>" <email> <role[,role...]> [password]
 *
 * Contoh:
 *   npm run user:create -- dewi "Dewi Lestari" dewi@workshopsakira.com finance
 *   npm run user:create -- budi "Budi Santoso" budi@workshopsakira.com sales,estimator
 *
 * Bila password dikosongkan, sistem membuat password acak dan menampilkannya sekali.
 * Pengguna wajib mengganti password saat login pertama.
 */
import 'dotenv/config';
import { Pool } from 'pg';
import { hashPassword, generatePassword, validatePasswordStrength } from '../src/lib/password';
import { requireDatabaseUrl } from './_lib';

async function main() {
  const [usernameRaw, fullName, emailRaw, rolesRaw, passwordArg] = process.argv.slice(2);
  if (!usernameRaw || !fullName || !emailRaw || !rolesRaw) {
    console.error('Pemakaian: npm run user:create -- <username> "<Nama Lengkap>" <email> <role[,role...]> [password]');
    process.exit(1);
  }
  const username = usernameRaw.trim().toLowerCase();
  const email = emailRaw.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new Error('Username 3–32 karakter: huruf kecil, angka, titik, minus, garis bawah.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Format email tidak valid.');
  const requestedRoles = rolesRaw.split(',').map((r) => r.trim().toLowerCase()).filter(Boolean);

  const pool = new Pool({ connectionString: requireDatabaseUrl() });
  try {
    const roles = await pool.query<{ id: string; code: string }>(`SELECT id, code FROM roles`);
    const roleMap = new Map(roles.rows.map((r) => [r.code, r.id]));
    for (const r of requestedRoles) if (!roleMap.has(r)) throw new Error(`Role tidak dikenal: ${r}. Pilihan: ${[...roleMap.keys()].join(', ')}`);

    const password = passwordArg || generatePassword(14);
    const weak = validatePasswordStrength(password);
    if (weak) throw new Error(weak);

    const ins = await pool.query<{ id: string }>(
      `INSERT INTO users (username, full_name, email, password_hash, must_change_password) VALUES ($1,$2,$3,$4,true) RETURNING id`,
      [username, fullName.trim(), email, hashPassword(password)]
    );
    for (const code of requestedRoles) {
      await pool.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [ins.rows[0].id, roleMap.get(code)]);
    }
    console.log(`Pengguna "${username}" dibuat dengan role: ${requestedRoles.join(', ')}.`);
    if (!passwordArg) {
      console.log('');
      console.log('  PASSWORD AWAL (tampil sekali — catat & segera ganti):');
      console.log(`  ${password}`);
      console.log('');
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Gagal membuat pengguna:', err instanceof Error ? err.message : err);
  process.exit(1);
});
