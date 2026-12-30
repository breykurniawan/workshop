import { describe, expect, it } from 'vitest';
import { can, type SessionUser } from '../auth';
import { adminRoutes } from './admin';

const user = (roles: string[]): SessionUser => ({
  id: 'user-1', username: 'tester', fullName: 'Tester', email: 'test@example.com',
  roles, mustChangePassword: false,
});

describe('bank account access control', () => {
  it('requires an authenticated owner for every bank management action', () => {
    const routes = adminRoutes.filter((route) => route.path.startsWith('/admin/bank-accounts'));
    expect(routes).toHaveLength(4);
    for (const route of routes) {
      expect(route.method).toBe('POST');
      expect(route.auth).not.toBe(false);
      expect(route.perm).toBe('settings:manage');
      expect(can(user(['owner']), 'settings:manage')).toBe(true);
      expect(can(user(['finance']), 'settings:manage')).toBe(false);
    }
  });
});
