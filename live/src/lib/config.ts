/**
 * Konfigurasi aplikasi: environment + pengaturan perusahaan di tabel settings.
 */
import { query } from './db';
import { getDefaultBankAccount } from './company-banks';

export interface CompanySettings {
  companyName: string;
  legalName: string;
  tagline: string;
  address: string;
  phone: string;
  waNumber: string;
  waStaffRelayEnabled: boolean;
  email: string;
  npwp: string;
  bankName: string;
  bankAccount: string;
  bankAccountName: string;
  workingHours: string;
  ppnRate: number;
  pphRate: number;
  retentionPercent: number;
  quoteValidityDays: number;
  invoiceDueDays: number;
  defaultMarginPercent: number;
  overheadPercent: number;
  defaultTerms: string;
  quoteExclusions: string;
  signerName: string;
  signerTitle: string;
}

export const DEFAULT_SETTINGS: CompanySettings = {
  companyName: 'CV. Satria Kirana',
  legalName: 'CV. Satria Kirana',
  tagline: 'Workshop Sakira · Bengkel Las & Konstruksi Baja',
  address: 'Jl. Raya Sukahati No.18a, Sukahati, Kec. Cibinong, Kabupaten Bogor, Jawa Barat 16913',
  phone: '+62 859-4400-0054',
  waNumber: '6285944000054',
  waStaffRelayEnabled: false,
  email: 'admin@workshopsakira.com',
  npwp: '',
  // Must be entered in Admin → Pengaturan before issuing payment documents.
  bankName: '',
  bankAccount: '',
  bankAccountName: '',
  workingHours: 'Senin–Jumat 08.00–17.00 · Sabtu 08.00–15.00',
  ppnRate: 11,
  pphRate: 2,
  retentionPercent: 5,
  quoteValidityDays: 14,
  invoiceDueDays: 14,
  defaultMarginPercent: 18,
  overheadPercent: 5,
  defaultTerms: 'DP 40% saat kontrak/SPK diterima · Termin II 40% setelah material sebagian besar terpasang · Termin III 15% setelah pekerjaan selesai (BAST) · Retensi 5% dibayarkan setelah masa pemeliharaan',
  quoteExclusions: 'Pondasi/sipil, instalasi listrik & penerangan, perizinan, crane lebih dari 1 hari',
  signerName: 'CV. Satria Kirana',
  signerTitle: 'Direktur',
};

let cache: { value: CompanySettings; at: number } | null = null;
const TTL_MS = 15_000;

export async function getSettings(force = false): Promise<CompanySettings> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.value;
  // A database outage must not silently replace bank/tax/company data on documents.
  const res = await query<{ value: Partial<CompanySettings> }>(`SELECT value FROM settings WHERE key = 'company'`);
  const stored = res.rows[0]?.value ?? {};
  const bank = await getDefaultBankAccount();
  const merged = {
    ...DEFAULT_SETTINGS, ...stored,
    bankName: bank?.bank_name ?? '',
    bankAccount: bank?.account_number ?? '',
    bankAccountName: bank?.account_name ?? '',
  };
  cache = { value: merged, at: Date.now() };
  return merged;
}

export async function saveSettings(patch: Partial<CompanySettings>): Promise<CompanySettings> {
  const current = await getSettings(true);
  const merged = { ...current, ...patch } as Record<string, unknown>;
  delete merged.bankName;
  delete merged.bankAccount;
  delete merged.bankAccountName;
  const sql = `INSERT INTO settings (key, value, updated_at) VALUES ('company', $1::jsonb, now())
               ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
  await query(sql, [JSON.stringify(merged)]);
  cache = null;
  return getSettings(true);
}

export function invalidateSettingsCache(): void {
  cache = null;
}

export function appUrl(): string {
  return (process.env.APP_URL ?? `http://${process.env.HOST ?? '127.0.0.1'}:${process.env.PORT ?? 3000}`).replace(/\/+$/, '');
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function cookieSecure(): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  return appUrl().startsWith('https://');
}
