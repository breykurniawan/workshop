import { describe, expect, it } from 'vitest';
import { dateInput, localRedirect, parseIntInput } from './http';

describe('input validation', () => {
  it('rejects impossible dates instead of silently rolling them into another month', () => {
    expect(dateInput('2026-02-29', null)).toBeNull();
    expect(dateInput('2024-02-29', null)).toBe('2024-02-29');
    expect(dateInput('2026-04-31', null)).toBeNull();
    expect(dateInput('2026-12-24', null)).toBe('2026-12-24');
  });

  it('rejects partial and unsafe integers', () => {
    expect(parseIntInput('12abc', -1)).toBe(-1);
    expect(parseIntInput('1.5', -1)).toBe(-1);
    expect(parseIntInput('9007199254740992', -1)).toBe(-1);
    expect(parseIntInput(' -12 ', -1)).toBe(-12);
  });
});

it('allows local redirects and rejects ambiguous or unsafe locations', () => {
  expect(localRedirect('/crm?q=a%20b')).toBe('/crm?q=a%20b');
  for (const location of ['//example.invalid', '/\\example.invalid', '/\t/example.invalid', '/crm\r\n', 'https://example.invalid']) {
    expect(localRedirect(location)).toBe('/dashboard');
  }
});
