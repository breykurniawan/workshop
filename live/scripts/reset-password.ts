/**
 * Reset password pengguna (mis. owner lupa password) & buka kunci login.
 *
 *   npm run user:reset-password -- <username> [password]
 *
 * Bila password dikosongkan, sistem membuat password acak dan menampilkannya sekali.
 * Pengguna wajib mengganti password saat login berikutnya.
 */
import 'dotenv/config';
import { Pool } from 'pg';
import { hashPassword, generatePassword, validatePasswordStrength } from '../src/lib/password';
import { requireDatabaseUrl } from './_lib';

async function main() {
  const [usernameRaw, passwordArg] = process.argv.slice(2);
  if (!usernameRaw) {
    console.error('Pemakaian: npm run user:reset-password -- <username> [password]');
    process.exit(1);
  }
  const username = usernameRaw.trim().toLowerCase();
  const password = passwordArg || generatePassword(14);
  const weak = validatePasswordStrength(password);
  if (weak) throw new Error(weak);

  const pool = new Pool({ connectionString: requireDatabaseUrl() });
  try {
    const res = await pool.query<{ id: string; full_name: string }>(
      `UPDATE users SET password_hash = $2, must_change_password = true, failed_attempts = 0, locked_until = NULL, is_active = true
       WHERE username = $1 RETURNING id, full_name`,
      [username, hashPassword(password)]
    );
    if (!res.rows[0]) throw new Error(`Pengguna "${username}" tidak ditemukan.`);
    await pool.query(`DELETE FROM sessions WHERE user_id = $1`, [res.rows[0].id]);
    console.log(`Password untuk "${username}" (${res.rows[0].full_name}) telah direset. Semua sesi aktif dicabut.`);
    if (!passwordArg) {
      console.log('');
      console.log('  PASSWORD BARU (tampil sekali — catat & segera ganti):');
      console.log(`  ${password}`);
      console.log('');
    }
    await pool.query(
      `INSERT INTO audit_log (actor_type, action, entity_type, entity_id, new_values, ip_address)
       VALUES ('human', 'reset_password_cli', 'user', $1, $2::jsonb, 'cli')`,
      [res.rows[0].id, JSON.stringify({ username })]
    ).catch(() => undefined);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Gagal reset password:', err instanceof Error ? err.message : err);
  process.exit(1);
});
