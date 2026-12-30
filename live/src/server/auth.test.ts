import { afterEach, describe, expect, it } from 'vitest';
import { clearSessionCookieHeader, sessionCookieHeader, sessionLifetimeSeconds } from './auth';

const originalDays = process.env.SESSION_DAYS;
afterEach(() => {
  if (originalDays === undefined) delete process.env.SESSION_DAYS;
  else process.env.SESSION_DAYS = originalDays;
});

describe('session expiry', () => {
  it('uses the configured lifetime for the database and cookie', () => {
    process.env.SESSION_DAYS = '2';
    const seconds = sessionLifetimeSeconds();
    expect(seconds).toBe(172800);
    expect(sessionCookieHeader('abc', seconds)).toContain('Max-Age=172800');
  });

  it('rejects invalid lifetimes and clears cookies with consistent flags', () => {
    process.env.SESSION_DAYS = 'not a number';
    expect(sessionLifetimeSeconds).toThrow('SESSION_DAYS');
    expect(clearSessionCookieHeader()).toContain('Max-Age=0');
    expect(clearSessionCookieHeader()).toContain('HttpOnly');
  });
});
