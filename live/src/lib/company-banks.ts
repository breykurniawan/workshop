import { query, type Queryable } from './db';
import type { CompanySettings } from './config';

export interface CompanyBankAccount {
  id: string;
  bank_name: string;
  account_number: string;
  account_name: string;
  is_active: boolean;
  is_default: boolean;
}

export function validateBankAccount(bankName: string, number: string, accountName: string) {
  const bank_name = bankName.trim();
  const account_number = number.replace(/[\s-]/g, '');
  const account_name = accountName.trim();
  if (!bank_name || bank_name.length > 100) throw new Error('Nama bank wajib diisi (maksimal 100 karakter).');
  if (!/^\d{5,34}$/.test(account_number)) throw new Error('Nomor rekening wajib 5–34 digit (spasi dan tanda hubung boleh digunakan).');
  if (!account_name || account_name.length > 120) throw new Error('Nama pemilik rekening wajib diisi (maksimal 120 karakter).');
  return { bank_name, account_number, account_name };
}

export async function getDefaultBankAccount(db?: Queryable): Promise<CompanyBankAccount | null> {
  const result = await query<CompanyBankAccount>(
    `SELECT id, bank_name, account_number, account_name, is_active, is_default
     FROM company_bank_accounts WHERE is_active = true AND is_default = true LIMIT 1${db ? ' FOR SHARE' : ''}`,
    [], db
  );
  return result.rows[0] ?? null;
}

export async function listBankAccounts(): Promise<CompanyBankAccount[]> {
  const result = await query<CompanyBankAccount>(
    `SELECT id, bank_name, account_number, account_name, is_active, is_default
     FROM company_bank_accounts ORDER BY is_active DESC, is_default DESC, created_at, id`
  );
  return result.rows;
}

/** Rekening invoice terbit tidak boleh berubah mengikuti rekening utama saat ini. */
export function invoiceBankSettings(settings: CompanySettings, invoice: {
  status?: string;
  payment_bank_name?: string | null;
  payment_account_number?: string | null;
  payment_account_name?: string | null;
}): CompanySettings {
  if (!invoice.payment_account_number) {
    return invoice.status && invoice.status !== 'draft'
      ? { ...settings, bankName: '', bankAccount: '', bankAccountName: '' }
      : settings;
  }
  return {
    ...settings,
    bankName: invoice.payment_bank_name ?? '',
    bankAccount: invoice.payment_account_number,
    bankAccountName: invoice.payment_account_name ?? '',
  };
}
