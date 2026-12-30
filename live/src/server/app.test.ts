import { describe, expect, it } from 'vitest';
import { logPath, validCsrfToken } from './app';

describe('CSRF verification', () => {
  it('rejects different byte lengths without throwing on multi-byte input', () => {
    const expected = 'a'.repeat(48);
    expect(validCsrfToken(expected, expected)).toBe(true);
    expect(validCsrfToken('é'.repeat(48), expected)).toBe(false);
    expect(validCsrfToken('b'.repeat(48), expected)).toBe(false);
  });
});

it('redacts webhook paths and preserves ordinary request paths', () => {
  expect(logPath('/webhooks/evolution/private')).toBe('/webhooks/***');
  expect(logPath('/webhooks/waha/private/')).toBe('/webhooks/***');
  expect(logPath('/crm')).toBe('/crm');
});
