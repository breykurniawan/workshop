/**
 * Penjadwal laporan WhatsApp in-process (TZ Asia/Jakarta).
 * Berjalan tiap menit selama server hidup; aman dijalankan berulang karena
 * wa_schedules.last_run_date mencegah laporan terkirim dua kali pada hari yang sama.
 */
import { query } from '../lib/db';
import { normalizePhone } from '../lib/wa';
import { log } from '../lib/logger';
import { sendToPhone } from './wa-store';
import { buildWaReportText } from './wa-reports';

export interface WaScheduleRow {
  id: string;
  code: string;
  name: string;
  report_type: string;
  time_of_day: string;
  days: string;
  recipients: unknown;
  enabled: boolean;
  last_run_date: string | null;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
}

export interface RunScheduleResult {
  status: 'sent' | 'partial' | 'skipped' | 'failed';
  recipients: string[];
  ok: number;
  skipped: number;
  failed: number;
  error: string | null;
  message: string;
  runDate: string;
}

/** Tanggal, jam (HH:MM), dan hari (0=Minggu .. 6=Sabtu) di zona Asia/Jakarta. */
export function jakartaParts(d: Date = new Date()): { date: string; time: string; weekday: number } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(d)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  let hour = parts.hour ?? '00';
  if (hour === '24') hour = '00';
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${hour}:${parts.minute ?? '00'}`,
    weekday: map[parts.weekday ?? ''] ?? 0,
  };
}

/** Daftar nomor penerima bisa berupa array JSON atau teks dipisah koma/baris baru. */
export function parseRecipients(raw: unknown): string[] {
  let items: string[] = [];
  if (Array.isArray(raw)) items = raw.map((v) => String(v ?? ''));
  else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) items = parsed.map((v) => String(v ?? ''));
      } catch {
        // perlakukan sebagai teks biasa
      }
    }
    if (!items.length) items = trimmed.split(/[\n,;]+/);
  }
  const out: string[] = [];
  for (const rawItem of items) {
    const n = normalizePhone(rawItem.replace(/[^\d+\s-]/g, ''));
    if (n && n.length >= 8 && !out.includes(n)) out.push(n);
  }
  return out;
}

export function normalizeTimeOfDay(raw: unknown): string {
  const m = String(raw ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return '08:00';
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function isScheduleDue(
  s: Pick<WaScheduleRow, 'enabled' | 'last_run_date' | 'time_of_day' | 'days'>,
  now: Date = new Date()
): boolean {
  if (!s.enabled) return false;
  const { date, time, weekday } = jakartaParts(now);
  if (s.last_run_date === date) return false;
  if (normalizeTimeOfDay(s.time_of_day) > time) return false;
  if (s.days === 'weekdays' && (weekday === 0 || weekday === 6)) return false;
  return true;
}

/** Jalankan satu jadwal laporan sekarang (manual atau oleh penjadwal). */
export async function runSchedule(
  schedule: WaScheduleRow,
  opts: { trigger: 'scheduler' | 'manual'; userId?: string | null; runDate?: string }
): Promise<RunScheduleResult> {
  const now = new Date();
  const jkt = jakartaParts(now);
  const runDate = opts.runDate ?? jkt.date;
  const recipients = parseRecipients(schedule.recipients);
  const isScheduler = opts.trigger === 'scheduler';

  let message = '';
  let status: RunScheduleResult['status'] = 'failed';
  let error: string | null = null;
  let ok = 0;
  let skipped = 0;
  let failed = 0;

  const record = async () => {
    await query(
      `INSERT INTO wa_schedule_runs (schedule_id, schedule_code, run_date, trigger, status, recipients, message, error, created_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)`,
      [schedule.id, schedule.code, runDate, opts.trigger, status, JSON.stringify(recipients), message, error, opts.userId ?? null]
    );
    await query(
      `UPDATE wa_schedules SET last_run_at = now(), last_status = $2, last_error = $3,
              last_run_date = CASE WHEN $4 THEN $5 ELSE last_run_date END
       WHERE id = $1`,
      [schedule.id, status, error, isScheduler, runDate]
    );
  };

  if (!recipients.length) {
    status = 'skipped';
    error = 'Belum ada nomor penerima. Isi daftar penerima di menu WhatsApp → Laporan.';
    await record();
    return { status, recipients, ok, skipped, failed, error, message, runDate };
  }

  try {
    message = await buildWaReportText(schedule.report_type);
  } catch (err) {
    status = 'failed';
    error = `Gagal menyusun laporan: ${err instanceof Error ? err.message : String(err)}`;
    await record();
    return { status, recipients, ok, skipped, failed, error, message, runDate };
  }

  const errors: string[] = [];
  for (const phone of recipients) {
    try {
      const r = await sendToPhone(phone, message, {
        sentBy: opts.userId ?? null,
        purpose: `report:${schedule.code}`,
        createInternalContact: true,
      });
      if (r.ok) ok++;
      else if (r.skipped) skipped++;
      else {
        failed++;
        if (r.error) errors.push(`${phone}: ${r.error}`);
      }
    } catch (err) {
      failed++;
      errors.push(`${phone}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (ok === recipients.length) {
    status = 'sent';
  } else if (ok > 0) {
    status = 'partial';
  } else if (skipped === recipients.length) {
    status = 'skipped';
  } else {
    status = 'failed';
  }

  if (status === 'skipped') {
    error = 'Gateway WhatsApp (WAHA) belum dikonfigurasi/aktif — laporan belum terkirim. Atur WAHA_URL di .env lalu restart server.';
  } else if (status !== 'sent') {
    error = errors.join(' | ').slice(0, 1000) || 'Sebagian pesan gagal dikirim.';
  }

  await record();
  return { status, recipients, ok, skipped, failed, error, message, runDate };
}

/** Jalankan semua jadwal yang jatuh tempo pada menit ini. */
export async function runDueSchedules(now: Date = new Date()): Promise<Array<{ code: string; status: string }>> {
  const rows = (await query<WaScheduleRow>(`SELECT * FROM wa_schedules WHERE enabled = true ORDER BY time_of_day`)).rows;
  const out: Array<{ code: string; status: string }> = [];
  for (const s of rows) {
    if (!isScheduleDue(s, now)) continue;
    try {
      const res = await runSchedule(s, { trigger: 'scheduler', runDate: jakartaParts(now).date });
      log.info('laporan WA terjadwal diproses', { code: s.code, status: res.status, ok: res.ok, skipped: res.skipped, failed: res.failed });
      out.push({ code: s.code, status: res.status });
    } catch (err) {
      log.error('laporan WA terjadwal gagal', { code: s.code, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}

export async function runScheduleById(
  scheduleId: string,
  opts: { trigger: 'scheduler' | 'manual'; userId?: string | null; runDate?: string }
): Promise<RunScheduleResult> {
  const s = (await query<WaScheduleRow>(`SELECT * FROM wa_schedules WHERE id = $1`, [scheduleId])).rows[0];
  if (!s) throw new Error('Jadwal laporan tidak ditemukan.');
  return runSchedule(s, opts);
}

let interval: NodeJS.Timeout | null = null;

/** Mulai penjadwal in-process (tiap 60 detik). Mengembalikan fungsi penghenti. */
export function startWaScheduler(): () => void {
  if (process.env.WA_SCHEDULER_ENABLED === 'false') {
    log.info('penjadwal laporan WhatsApp nonaktif (WA_SCHEDULER_ENABLED=false)');
    return () => undefined;
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runDueSchedules();
    } catch (err) {
      log.warn('penjadwal laporan WhatsApp: tick gagal', { error: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void tick(), 5_000);
  first.unref();
  interval = setInterval(() => void tick(), 60_000);
  interval.unref();
  log.info('penjadwal laporan WhatsApp aktif (cek tiap 60 detik, zona Asia/Jakarta)');
  return () => {
    if (interval) clearInterval(interval);
    interval = null;
    clearTimeout(first);
  };
}
