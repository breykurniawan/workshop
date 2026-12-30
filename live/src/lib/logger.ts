/**
 * Logger sederhana: console + file JSON-lines (logs/app.log).
 * Tidak memakai dependensi eksternal.
 */
import fs from 'node:fs';
import path from 'node:path';

type Level = 'debug' | 'info' | 'warn' | 'error';

const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const MIN = ORDER[(process.env.LOG_LEVEL as Level) ?? 'info'] ?? 20;
const LOG_DIR = process.env.LOG_DIR ?? path.join(process.cwd(), 'logs');
let stream: fs.WriteStream | null = null;

function ensureStream(): fs.WriteStream | null {
  if (stream) return stream;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    stream = fs.createWriteStream(path.join(LOG_DIR, 'app.log'), { flags: 'a' });
    return stream;
  } catch {
    return null;
  }
}

function write(level: Level, msg: string, meta?: Record<string, unknown>): void {
  if (ORDER[level] < MIN) return;
  const rec = { ts: new Date().toISOString(), level, msg, ...(meta ?? {}) };
  const line = JSON.stringify(rec).replace(/(\/webhooks\/(?:evolution|waha)\/)[^"\s?]+/g, '$1[redacted]');
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
  const s = ensureStream();
  if (s) s.write(line + '\n');
}

export const log = {
  debug: (msg: string, meta?: Record<string, unknown>) => write('debug', msg, meta),
  info: (msg: string, meta?: Record<string, unknown>) => write('info', msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => write('warn', msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => write('error', msg, meta),
};
