import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { query } from '../lib/db';
import { verifyPassword } from '../lib/password';
import { cookieSecure } from '../lib/config';
import { parseCookies } from './http';

export const SESSION_COOKIE = 'las_sid';
export function sessionLifetimeSeconds(): number {
  const days = Number(process.env.SESSION_DAYS ?? 7);
  if (!Number.isFinite(days) || days <= 0 || days > 365) {
    throw new Error('SESSION_DAYS harus angka antara 0 dan 365.');
  }
  return Math.floor(days * 24 * 60 * 60);
}
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export interface SessionUser {
  id: string;
  username: string;
  fullName: string;
  email: string;
  roles: string[];
  mustChangePassword: boolean;
}

export interface SessionInfo {
  id: string;
  csrfToken: string;
}

export function sessionCookieHeader(sessionId: string, maxAgeSeconds: number): string {
  const secure = cookieSecure() ? '; Secure' : '';
  return `${SESSION_COOKIE}=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export function clearSessionCookieHeader(): string {
  return sessionCookieHeader('', 0);
}

export type LoginResult =
  | { ok: true; user: SessionUser; session: SessionInfo }
  | { ok: false; error: string };

export async function login(usernameRaw: string, password: string, ip?: string): Promise<LoginResult> {
  const username = usernameRaw.trim().toLowerCase();
  if (!username || !password) return { ok: false, error: 'Username dan password wajib diisi.' };

  const res = await query(
    `SELECT id, username, full_name, email, password_hash, is_active, must_change_password, failed_attempts, locked_until
     FROM users WHERE username = $1`,
    [username]
  );
  const row = res.rows[0];
  // Pesan seragam untuk mencegah enumerasi akun.
  const generic = 'Username atau password salah.';
  if (!row || !row.is_active) return { ok: false, error: generic };

  if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
    const mins = Math.ceil((new Date(row.locked_until).getTime() - Date.now()) / 60000);
    return { ok: false, error: `Akun terkunci sementara karena percobaan gagal berulang. Coba lagi dalam ${mins} menit atau hubungi Owner.` };
  }

  if (!verifyPassword(password, row.password_hash)) {
    const attempts = Number(row.failed_attempts ?? 0) + 1;
    if (attempts >= MAX_FAILED) {
      await query(
        `UPDATE users SET failed_attempts = 0, locked_until = now() + ($2 || ' minutes')::interval WHERE id = $1`,
        [row.id, String(LOCK_MINUTES)]
      );
    } else {
      await query(`UPDATE users SET failed_attempts = $2 WHERE id = $1`, [row.id, attempts]);
    }
    await query(
      `INSERT INTO audit_log (actor_type, actor_id, action, entity_type, entity_id, new_values, policy_check, ip_address)
       VALUES ('system', $1, 'login_failed', 'user', $2, $3::jsonb, 'PASS', $4)`,
      [username, row.id, JSON.stringify({ attempts, locked: attempts >= MAX_FAILED }), ip ?? null]
    ).catch(() => undefined);
    return { ok: false, error: generic };
  }

  const sessionId = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(24).toString('hex');
  await query(
    `INSERT INTO sessions (id, user_id, csrf_token, expires_at) VALUES ($1, $2, $3, now() + ($4 * interval '1 second'))`,
    [sessionId, row.id, csrfToken, sessionLifetimeSeconds()]
  );
  await query(`UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = $1`, [row.id]);
  // Bersihkan sesi kedaluwarsa secara berkala (murah).
  await query(`DELETE FROM sessions WHERE expires_at < now()`).catch(() => undefined);

  const user = await loadUserById(row.id);
  if (!user) return { ok: false, error: generic };
  await query(
    `INSERT INTO audit_log (actor_type, actor_id, action, entity_type, entity_id, new_values, policy_check, ip_address)
     VALUES ('human', $1, 'login', 'user', $1, '{}'::jsonb, 'PASS', $2)`,
    [row.id, ip ?? null]
  ).catch(() => undefined);
  return { ok: true, user, session: { id: sessionId, csrfToken } };
}

export async function logout(sessionId: string | undefined): Promise<void> {
  if (!sessionId) return;
  await query('DELETE FROM sessions WHERE id = $1', [sessionId]);
}

export async function loadUserById(userId: string): Promise<SessionUser | null> {
  const res = await query(
    `SELECT u.id, u.username, u.full_name, u.email, u.must_change_password,
            COALESCE(array_agg(r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles r ON r.id = ur.role_id
     WHERE u.id = $1 AND u.is_active = true
     GROUP BY u.id`,
    [userId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    email: row.email,
    roles: row.roles ?? [],
    mustChangePassword: Boolean(row.must_change_password),
  };
}

export function getSessionId(req: IncomingMessage): string | undefined {
  return parseCookies(req)[SESSION_COOKIE];
}

export async function getSession(
  req: IncomingMessage
): Promise<{ user: SessionUser; session: SessionInfo } | null> {
  const sid = getSessionId(req);
  if (!sid) return null;
  const res = await query(
    `SELECT s.id, s.csrf_token, u.id AS user_id
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > now() AND u.is_active = true`,
    [sid]
  );
  if (res.rowCount === 0) return null;
  const user = await loadUserById(res.rows[0].user_id);
  if (!user) return null;
  return { user, session: { id: res.rows[0].id, csrfToken: res.rows[0].csrf_token } };
}

/* ------------------------------ RBAC ------------------------------ */

export type Permission =
  | 'lead:create'
  | 'lead:manage'
  | 'survey:create'
  | 'survey:approve'
  | 'project:manage'
  | 'bom:generate'
  | 'bom:approve'
  | 'estimate:create'
  | 'quote:create'
  | 'quote:approve'
  | 'quote:send'
  | 'contract:activate'
  | 'pr:create'
  | 'pr:approve'
  | 'po:create'
  | 'po:approve'
  | 'po:send'
  | 'gr:create'
  | 'gr:post'
  | 'stock:manage'
  | 'si:create'
  | 'si:match'
  | 'si:approve'
  | 'ap:pay'
  | 'wo:manage'
  | 'production:report'
  | 'qc:manage'
  | 'site:manage'
  | 'bast:manage'
  | 'invoice:create'
  | 'invoice:manage'
  | 'payment:record'
  | 'collection:manage'
  | 'cost:create'
  | 'journal:create'
  | 'period:close'
  | 'report:view'
  | 'master:manage'
  | 'user:manage'
  | 'settings:manage'
  | 'audit:view'
  | 'wa:inbox'
  | 'wa:manage';

export const PERMISSIONS: Record<Permission, string[]> = {
  'lead:create': ['sales', 'owner'],
  'lead:manage': ['sales', 'owner'],
  'survey:create': ['sales', 'engineer', 'owner'],
  'survey:approve': ['sales', 'engineer', 'owner'],
  'project:manage': ['sales', 'engineer', 'supervisor', 'owner'],
  'bom:generate': ['engineer', 'owner'],
  'bom:approve': ['engineer', 'owner'],
  'estimate:create': ['estimator', 'owner'],
  'quote:create': ['estimator', 'owner'],
  'quote:approve': ['owner'],
  'quote:send': ['sales', 'owner'],
  'contract:activate': ['finance', 'owner'],
  'pr:create': ['purchasing', 'owner'],
  'pr:approve': ['owner'],
  'po:create': ['purchasing', 'owner'],
  'po:approve': ['owner'],
  'po:send': ['purchasing', 'owner'],
  'gr:create': ['gudang', 'purchasing', 'owner'],
  'gr:post': ['gudang', 'owner'],
  'stock:manage': ['gudang', 'owner'],
  'si:create': ['purchasing', 'finance', 'owner'],
  'si:match': ['finance', 'akuntan', 'owner'],
  'si:approve': ['finance', 'owner'],
  'ap:pay': ['finance', 'owner'],
  'wo:manage': ['supervisor', 'engineer', 'owner'],
  'production:report': ['supervisor', 'owner'],
  'qc:manage': ['qc', 'owner'],
  'site:manage': ['supervisor', 'owner'],
  'bast:manage': ['supervisor', 'owner'],
  'invoice:create': ['finance', 'owner'],
  'invoice:manage': ['finance', 'owner'],
  'payment:record': ['finance', 'owner'],
  'collection:manage': ['sales', 'finance', 'owner'],
  'cost:create': ['finance', 'supervisor', 'owner'],
  'journal:create': ['akuntan', 'owner'],
  'period:close': ['akuntan', 'owner'],
  'report:view': ['owner', 'finance', 'akuntan'],
  'master:manage': ['sales', 'purchasing', 'owner'],
  'user:manage': ['owner'],
  'settings:manage': ['owner'],
  'audit:view': ['owner', 'akuntan', 'finance'],
  'wa:inbox': ['owner', 'sales', 'finance'],
  'wa:manage': ['owner'],
};

export function can(user: SessionUser, permission: Permission): boolean {
  return user.roles.some((r) => PERMISSIONS[permission].includes(r));
}

export function canAny(user: SessionUser, permissions: Permission[]): boolean {
  return permissions.some((p) => can(user, p));
}

export function hasRole(user: SessionUser, ...roles: string[]): boolean {
  return user.roles.some((r) => roles.includes(r));
}

export function primaryRole(user: SessionUser): string {
  const order = ['owner', 'finance', 'akuntan', 'sales', 'estimator', 'engineer', 'purchasing', 'gudang', 'supervisor', 'qc'];
  for (const r of order) if (user.roles.includes(r)) return r;
  return user.roles[0] ?? 'user';
}

export function roleLabel(role: string): string {
  const labels: Record<string, string> = {
    owner: 'Owner / Manajemen',
    sales: 'Sales',
    estimator: 'Estimator',
    engineer: 'Engineer',
    purchasing: 'Purchasing',
    gudang: 'Gudang',
    supervisor: 'Supervisor Produksi',
    qc: 'QC Inspector',
    finance: 'Finance',
    akuntan: 'Akuntan',
  };
  return labels[role] ?? role;
}

/** Hak akses modul (dipakai untuk ringkasan di halaman pengguna). */
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];
