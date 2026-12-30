import { describe, expect, it } from 'vitest';
import { invoiceBankSettings, validateBankAccount } from './company-banks';
import { DEFAULT_SETTINGS } from './config';

describe('validateBankAccount', () => {
  it('normalizes account numbers without changing digits', () => {
    expect(validateBankAccount(' Bank B ', '0012-345 678', ' CV Sakira ')).toEqual({
      bank_name: 'Bank B', account_number: '0012345678', account_name: 'CV Sakira',
    });
  });
  it('rejects incomplete, invalid and excessive account details', () => {
    expect(() => validateBankAccount('', '0012345678', 'CV')).toThrow();
    expect(() => validateBankAccount('Bank', '0012x45678', 'CV')).toThrow();
    expect(() => validateBankAccount('Bank', '1234', 'CV')).toThrow();
    expect(() => validateBankAccount('Bank', '0012345678', '')).toThrow();
  });
});

describe('invoiceBankSettings', () => {
  const current = { ...DEFAULT_SETTINGS, bankName: 'Bank Baru', bankAccount: '999999', bankAccountName: 'Perusahaan' };
  it('retains the issued invoice bank when the default changes', () => {
    const issued = invoiceBankSettings(current, { status: 'sent', payment_bank_name: 'Bank Lama', payment_account_number: '00123456', payment_account_name: 'CV Lama' });
    expect(issued.bankAccount).toBe('00123456');
    expect(issued.bankName).toBe('Bank Lama');
    expect(current.bankAccount).toBe('999999');
  });
  it('does not substitute a new default on older invoices missing a bank snapshot', () => {
    expect(invoiceBankSettings(current, { status: 'paid' }).bankAccount).toBe('');
    expect(invoiceBankSettings(current, { status: 'draft' }).bankAccount).toBe('999999');
  });
});
