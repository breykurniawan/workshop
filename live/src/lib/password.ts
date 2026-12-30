/**
 * Hash & verifikasi password memakai scrypt bawaan Node (tanpa dependensi luar).
 * Format tersimpan: scrypt$<saltHex>$<hashHex>
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const KEY_LEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, KEY_LEN).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  try {
    const expected = Buffer.from(expectedHex, 'hex');
    const actual = scryptSync(password, salt, KEY_LEN);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** Password minimal 8 karakter, mengandung huruf dan angka. */
export function validatePasswordStrength(password: string): string | null {
  if (password.length < 8) return 'Password minimal 8 karakter.';
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'Password harus mengandung huruf dan angka.';
  return null;
}

/** Buat password acak yang mudah dibaca (tanpa karakter ambigu). */
export function generatePassword(length = 14): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const chars = letters + digits;
  const len = Math.max(8, length);
  const bytes = randomBytes(len);
  const out: string[] = [];
  for (let i = 0; i < len; i++) out.push(chars[bytes[i] % chars.length]);
  // Dijamin selalu memuat minimal satu huruf dan satu angka (syarat validatePasswordStrength).
  out[0] = letters[bytes[0] % letters.length];
  out[1] = digits[bytes[1] % digits.length];
  const shuffle = randomBytes(len);
  for (let i = out.length - 1; i > 0; i--) {
    const j = shuffle[i] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.join('');
}
