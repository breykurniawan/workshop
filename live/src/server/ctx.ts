import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Permission, SessionInfo, SessionUser } from './auth';
import type { Flash } from './http';

/** Konteks per-permintaan yang diteruskan ke handler & fungsi render halaman. */
export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  query: URLSearchParams;
  body: URLSearchParams;
  user: SessionUser;
  session: SessionInfo;
  csrf: string;
  ip: string;
  ua: string;
  flash: Flash | null;
  /** Origin/referer aman untuk redirect setelah aksi POST. */
  back: (fallback?: string) => string;
}

export type Handler = (c: Ctx) => Promise<void> | void;

export interface Route {
  method: 'GET' | 'POST';
  path: string;
  handler: Handler;
  /** Wajib login (default true bila tidak diisi pada route terdaftar). */
  auth?: boolean;
  perm?: Permission | Permission[];
  /** Izinkan akses saat must_change_password = true (default false). */
  allowPasswordPending?: boolean;
}

export function input(c: Ctx, key: string, fallback = ''): string {
  const v = c.body.get(key);
  return v === null ? fallback : v;
}

export function inputTrim(c: Ctx, key: string, fallback = ''): string {
  return input(c, key, fallback).trim();
}

export function inputNum(c: Ctx, key: string, fallback = 0): number {
  const v = c.body.get(key);
  if (v === null || v.trim() === '') return fallback;
  const n = Number(v.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : fallback;
}

export function inputInt(c: Ctx, key: string, fallback = 0): number {
  const v = c.body.get(key);
  if (v === null || v.trim() === '') return fallback;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function inputMoney(c: Ctx, key: string, fallback = 0): number {
  const v = c.body.get(key);
  if (v === null || v.trim() === '') return fallback;
  const n = Number(v.replace(/[^\d-]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

export function inputDate(c: Ctx, key: string, fallback: string | null): string | null {
  const v = c.body.get(key);
  const s = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return fallback;
  return s;
}

/** Konteks agent (AG-xx) dari permintaan saat ini. */
export function agentCtx(c: Ctx): { userId: string; userRoles: string[]; ipAddress: string; userAgent: string } {
  return { userId: c.user.id, userRoles: c.user.roles, ipAddress: c.ip, userAgent: c.ua };
}
