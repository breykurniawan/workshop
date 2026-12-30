import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getSession } from './auth';
import { canOpen } from './menu-access';
import {
  applySecurityHeaders,
  flashRedirect,
  parseFlash,
  readBody,
  redirect,
  sendHtml,
  sendJson,
  sendText,
} from './http';
import { errorPage } from './ui';
import type { Ctx, Route } from './ctx';
import { allRoutes } from './routes/index';
import { log } from '../lib/logger';
import { query } from '../lib/db';

interface CompiledRoute extends Route {
  regex: RegExp;
  keys: string[];
}

function compile(routes: Route[]): CompiledRoute[] {
  return routes.map((r) => {
    const keys: string[] = [];
    const pattern = r.path
      .split('/')
      .map((seg) => {
        if (seg.startsWith(':')) {
          keys.push(seg.slice(1));
          return '([^/]+)';
        }
        return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/');
    return { ...r, regex: new RegExp(`^${pattern}/?$`), keys };
  });
}

function clientIp(req: IncomingMessage): string {
  // Percayai X-Forwarded-For hanya jika TRUST_PROXY=true (mis. di belakang nginx).
  const trustProxy = process.env.TRUST_PROXY === 'true';
  const fwd = req.headers['x-forwarded-for'];
  if (trustProxy && typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket.remoteAddress ?? '';
}

export function validCsrfToken(token: string, expected: string): boolean {
  const supplied = Buffer.from(token, 'utf8');
  const stored = Buffer.from(expected, 'utf8');
  return supplied.length === stored.length && timingSafeEqual(supplied, stored);
}

export function logPath(pathname: string): string {
  return pathname.replace(/^(\/webhooks\/).*/is, '$1***');
}

function validOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    return ['https:', 'http:'].includes(url.protocol) && url.host === req.headers.host;
  } catch {
    return false;
  }
}

function refererPath(req: IncomingMessage, fallback: string): string {
  const ref = req.headers.referer;
  if (!ref) return fallback;
  try {
    const u = new URL(ref);
    if (u.host === req.headers.host) {
      const params = new URLSearchParams(u.search);
      params.delete('flash');
      params.delete('msg');
      const qs = params.toString();
      return `${u.pathname}${qs ? `?${qs}` : ''}`;
    }
  } catch {
    // abaikan
  }
  return fallback;
}

const STATIC_DIR = path.resolve(__dirname, '../../public');
const STATIC_FILES = new Set(['playground.css', 'playground.js', 'inbox.css', 'inbox.js', 'app.css', 'app.js', 'sakira-logo.webp']);

export function createAppServer(): http.Server {
  const compiled = compile(allRoutes);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = Date.now();
    let requestPath = '[invalid]';
    res.on('finish', () => {
      if (!requestPath.startsWith('/static/')) {
        log.info('request', { method: req.method, path: requestPath, status: res.statusCode, ms: Date.now() - started });
      }
    });
    applySecurityHeaders(res);
    const method = (req.method ?? 'GET').toUpperCase();
    let url: URL;
    let pathname: string;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
      pathname = decodeURIComponent(url.pathname);
      requestPath = logPath(pathname);
    } catch {
      sendText(res, 'URL tidak valid.', 400);
      return;
    }

    // ---------- berkas statis ----------
    if (method === 'GET' && pathname.startsWith('/static/')) {
      const name = pathname.slice('/static/'.length);
      if (!STATIC_FILES.has(name)) {
        sendText(res, 'Not found', 404);
        return;
      }
      try {
        const body = readFileSync(path.join(STATIC_DIR, name));
        const type = name.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : name.endsWith('.webp')
            ? 'image/webp'
            : 'application/javascript; charset=utf-8';
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
        res.end(body);
      } catch {
        sendText(res, 'Not found', 404);
      }
      return;
    }
    if (pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (pathname === '/healthz') {
      try {
        await query('SELECT 1');
        sendJson(res, { ok: true, time: new Date().toISOString() });
      } catch {
        sendJson(res, { ok: false }, 503);
      }
      return;
    }

    // ---------- sesi ----------
    const session = await getSession(req);
    const ip = clientIp(req);

    // ---------- cari route ----------
    let matched: { route: CompiledRoute; params: Record<string, string> } | null = null;
    for (const route of compiled) {
      if (route.method !== method) continue;
      const m = route.regex.exec(pathname);
      if (!m) continue;
      const params: Record<string, string> = {};
      route.keys.forEach((k, i) => {
        params[k] = m[i + 1];
      });
      matched = { route, params };
      break;
    }

    if (!matched) {
      const html = await errorPage(session?.user ?? null, 'Halaman yang Anda cari tidak tersedia.', 404);
      sendHtml(res, html, 404);
      return;
    }
    const { route, params } = matched;
    const isPublic = route.auth === false;

    if (!isPublic && !session) {
      if (method === 'GET') redirect(res, `/login?next=${encodeURIComponent(pathname + url.search)}`);
      else redirect(res, '/login');
      return;
    }

    // ---------- body & CSRF ----------
    let body = new URLSearchParams();
    if (method === 'POST') {
      try {
        body = await readBody(req);
      } catch {
        sendHtml(res, await errorPage(session?.user ?? null, 'Data yang dikirim terlalu besar.', 413), 413);
        return;
      }
      const requiresOriginCheck = !isPublic || route.path === '/login';
      const tokenOk = isPublic || validCsrfToken(body.get('_csrf') ?? '', session!.session.csrfToken);
      if (!tokenOk || (requiresOriginCheck && !validOrigin(req))) {
        log.warn('csrf ditolak', { path: requestPath, ip });
        sendHtml(res, await errorPage(session?.user ?? null, 'Sesi formulir tidak valid atau sudah kedaluwarsa. Muat ulang halaman lalu coba lagi.', 403), 403);
        return;
      }
    }

    const user = session?.user ?? null;
    if (!isPublic && user && user.mustChangePassword && !route.allowPasswordPending) {
      if (method === 'GET') {
        flashRedirect(res, '/account', 'Anda wajib mengganti password sementara sebelum melanjutkan.', 'warn');
      } else {
        redirect(res, '/account');
      }
      return;
    }

    if (!isPublic && user) {
      if (!canOpen(user, route.path, route.perm)) {
        sendHtml(res, await errorPage(user, 'Peran Anda tidak memiliki hak akses untuk aksi ini. Hubungi Owner bila memerlukan akses.', 403), 403);
        return;
      }
    }

    const ctx: Ctx = {
      req,
      res,
      url,
      params,
      query: url.searchParams,
      body,
      user: user as Ctx['user'],
      session: session?.session ?? { id: '', csrfToken: '' },
      csrf: session?.session.csrfToken ?? '',
      ip,
      ua: String(req.headers['user-agent'] ?? '').slice(0, 300),
      flash: parseFlash(url),
      back: (fallback = '/dashboard') => refererPath(req, fallback),
    };

    try {
      await route.handler(ctx);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Terjadi kesalahan tak terduga.';
      log.error('handler error', { path: requestPath, method, error: message, stack: err instanceof Error ? err.stack?.split('\n').slice(0, 4).join(' | ') : undefined });
      // Database errors may include SQL text, identifiers or connection details.
      const safeMessage = err && typeof err === 'object' && 'code' in err
        ? 'Terjadi kesalahan saat memproses data. Silakan coba lagi atau hubungi administrator.'
        : message;
      if (res.headersSent) {
        res.end();
        return;
      }
      if (method === 'POST' && user) {
        flashRedirect(res, ctx.back(), safeMessage, 'err');
      } else {
        sendHtml(res, await errorPage(user, safeMessage, 400), 400);
      }
    }
  }

  return http.createServer((req, res) => {
    void handle(req, res).catch((err) => {
      log.error('unhandled', { error: err instanceof Error ? err.message : String(err) });
      if (!res.headersSent) sendText(res, 'Terjadi kesalahan server.', 500);
      else res.end();
    });
  });
}

/** Token acak untuk kebutuhan umum (mis. password sementara). */
export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString('hex');
}
