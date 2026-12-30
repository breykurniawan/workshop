import type { IncomingMessage, ServerResponse } from 'node:http';

export function esc(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie ?? '';
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export async function readBody(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > 2_000_000) throw new Error('Body terlalu besar');
    chunks.push(buf);
  }
  const ct = String(req.headers['content-type'] ?? '');
  const raw = Buffer.concat(chunks).toString('utf8');
  if (ct.includes('application/json')) {
    const params = new URLSearchParams();
    try {
      const obj = JSON.parse(raw || '{}') as Record<string, unknown>;
      for (const [k, v] of Object.entries(obj)) {
        if (v !== null && v !== undefined) params.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      }
    } catch {
      // biarkan kosong
    }
    // Simpan JSON mentah (termasuk objek bersarang) untuk route webhook.
    params.set('__json', raw);
    return params;
  }
  return new URLSearchParams(raw);
}

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'",
};

export function applySecurityHeaders(res: ServerResponse): void {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  if (process.env.COOKIE_SECURE === 'true') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

export function sendHtml(res: ServerResponse, html: string, status = 200, extraHeaders: Record<string, string> = {}): void {
  applySecurityHeaders(res);
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(html);
}

export function sendText(res: ServerResponse, text: string, status = 200, contentType = 'text/plain; charset=utf-8'): void {
  applySecurityHeaders(res);
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  res.end(text);
}

export function sendJson(res: ServerResponse, data: unknown, status = 200): void {
  applySecurityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

export function sendCsv(res: ServerResponse, filename: string, csv: string): void {
  applySecurityHeaders(res);
  const safeName = filename.replace(/[^A-Za-z0-9._-]/g, '_');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${safeName}"`,
    'Cache-Control': 'no-store',
  });
  res.end(csv);
}

export function localRedirect(location: string): string {
  if (!location.startsWith('/') || location.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(location)) {
    return '/dashboard';
  }
  return location;
}

export function redirect(res: ServerResponse, location: string, status = 303): void {
  applySecurityHeaders(res);
  const safe = localRedirect(location);
  res.writeHead(status, { Location: safe });
  res.end();
}

export interface Flash {
  msg: string;
  type: 'ok' | 'err' | 'warn';
}

export function flashPath(path: string, message: string, type: Flash['type'] = 'ok'): string {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}flash=${type}&msg=${encodeURIComponent(message)}`;
}

export function flashRedirect(res: ServerResponse, path: string, message: string, type: Flash['type'] = 'ok'): void {
  redirect(res, flashPath(path, message, type));
}

export function parseFlash(url: URL): Flash | null {
  const msg = url.searchParams.get('msg');
  if (!msg) return null;
  const t = url.searchParams.get('flash');
  return { msg, type: t === 'err' ? 'err' : t === 'warn' ? 'warn' : 'ok' };
}

/* ------------------------------ format ------------------------------ */

export function rupiah(value: unknown): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 'Rp 0';
  const neg = n < 0;
  const s = Math.abs(Math.round(n)).toLocaleString('id-ID');
  return `${neg ? '−' : ''}Rp ${s}`;
}

export function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function qty(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function formatQty(value: unknown): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('id-ID', { maximumFractionDigits: 3 });
}

export function formatPercent(value: unknown, digits = 2): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '0%';
  return `${n.toLocaleString('id-ID', { maximumFractionDigits: digits })}%`;
}

export function parseMoneyInput(raw: unknown): number {
  if (raw === null || raw === undefined) return 0;
  const cleaned = String(raw).replace(/[^\d-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export function parseNumInput(raw: unknown, fallback = 0): number {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const cleaned = String(raw).replace(/\s/g, '').replace(',', '.');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

export function parseIntInput(raw: unknown, fallback = 0): number {
  const s = String(raw ?? '').trim();
  if (!/^[+-]?\d+$/.test(s)) return fallback;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : fallback;
}

export function formatDate(value: unknown): string {
  if (!value) return '—';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(value: unknown): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Tanggal hari ini menurut zona waktu kantor (Asia/Jakarta). */
export function todayIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Normalisasi input tanggal dari form ke YYYY-MM-DD; kosong/tidak valid → fallback. */
export function dateInput(raw: unknown, fallback: string | null = todayIso()): string | null {
  const s = String(raw ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return fallback;
  const [year, month, day] = s.split('-').map(Number);
  const d = new Date(0);
  d.setFullYear(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return fallback;
  return s;
}

export function isoDate(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) {
    // pg date dikembalikan sebagai Date lokal; gunakan komponen lokal
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  return String(value).slice(0, 10);
}

export function maskPhone(phone: unknown): string {
  const s = String(phone ?? '');
  if (s.length < 6) return s;
  return `${s.slice(0, 4)}••••${s.slice(-3)}`;
}

export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

const ANGKA = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];

/** Ubah angka menjadi kata (bahasa Indonesia) untuk "terbilang" pada dokumen. */
export function terbilang(n: number): string {
  const x = Math.floor(Math.abs(n));
  if (x < 12) return ANGKA[x];
  if (x < 20) return `${terbilang(x - 10)} belas`;
  if (x < 100) return `${terbilang(Math.floor(x / 10))} puluh ${terbilang(x % 10)}`.trim();
  if (x < 200) return `seratus ${terbilang(x - 100)}`.trim();
  if (x < 1000) return `${terbilang(Math.floor(x / 100))} ratus ${terbilang(x % 100)}`.trim();
  if (x < 2000) return `seribu ${terbilang(x - 1000)}`.trim();
  if (x < 1_000_000) return `${terbilang(Math.floor(x / 1000))} ribu ${terbilang(x % 1000)}`.trim();
  if (x < 1_000_000_000) return `${terbilang(Math.floor(x / 1_000_000))} juta ${terbilang(x % 1_000_000)}`.trim();
  if (x < 1_000_000_000_000) return `${terbilang(Math.floor(x / 1_000_000_000))} miliar ${terbilang(x % 1_000_000_000)}`.trim();
  return `${terbilang(Math.floor(x / 1_000_000_000_000))} triliun ${terbilang(x % 1_000_000_000_000)}`.trim();
}

export function terbilangRupiah(n: number): string {
  const kata = terbilang(n);
  if (!kata) return 'Nol rupiah';
  return `${kata.charAt(0).toUpperCase()}${kata.slice(1)} rupiah`;
}
