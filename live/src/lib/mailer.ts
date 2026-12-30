/**
 * Pengiriman email via SMTP (nodemailer). Jika SMTP belum dikonfigurasi,
 * fungsi mengembalikan { ok:false, skipped:true } dan mencatat ke email_log
 * sehingga UI dapat memberi tahu pengguna untuk melengkapi .env.
 */
import nodemailer, { type Transporter } from 'nodemailer';
import { query } from './db';
import { getSettings, appUrl } from './config';
import { log } from './logger';

export interface MailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
  referenceType?: string;
  referenceId?: string;
  sentBy?: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}

export interface MailResult {
  ok: boolean;
  skipped?: boolean;
  uncertain?: boolean;
  error?: string;
}

let transporter: Transporter | null = null;

export function smtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransport(): Transporter {
  if (transporter) return transporter;
  const port = Number(process.env.SMTP_PORT ?? 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return transporter;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export async function sendMail(input: MailInput): Promise<MailResult> {
  const from = process.env.MAIL_FROM ?? process.env.SMTP_USER;
  const replyTo = process.env.MAIL_REPLY_TO ?? undefined;
  const preview = input.text.replace(/\s+/g, ' ').slice(0, 500);

  if (!smtpConfigured()) {
    await query(
      `INSERT INTO email_log (to_email, subject, body_preview, status, error, reference_type, reference_id, sent_by)
       VALUES ($1,$2,$3,'skipped','SMTP belum dikonfigurasi di .env',$4,$5,$6)`,
      [input.to, input.subject, preview, input.referenceType ?? null, input.referenceId ?? null, input.sentBy ?? null]
    ).catch(() => undefined);
    return { ok: false, skipped: true, error: 'SMTP belum dikonfigurasi. Isi SMTP_HOST, SMTP_USER, SMTP_PASS di .env lalu restart server.' };
  }

  let submitted = false;
  try {
    const result = await getTransport().sendMail({
      from,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html ?? (await emailHtml(input.subject, input.text)),
      replyTo,
      attachments: input.attachments,
    });
    submitted = true;
    await query(
      `INSERT INTO email_log (to_email, subject, body_preview, status, reference_type, reference_id, sent_by, message_id)
       VALUES ($1,$2,$3,'sent',$4,$5,$6,$7)`,
      [input.to, input.subject, preview, input.referenceType ?? null, input.referenceId ?? null, input.sentBy ?? null, result.messageId ?? null]
    );
    return { ok: true };
  } catch (err) {
    if (submitted) {
      log.error('SMTP menerima pesan, tetapi bukti pengiriman gagal disimpan.');
      return {ok:false,uncertain:true,error:'Periksa folder terkirim sebelum mencoba kembali.'};
    }
    const message = err instanceof Error ? err.message : String(err);
    log.error('email gagal', { to: input.to, subject: input.subject, error: message });
    await query(
      `INSERT INTO email_log (to_email, subject, body_preview, status, error, reference_type, reference_id, sent_by)
       VALUES ($1,$2,$3,'failed',$4,$5,$6,$7)`,
      [input.to, input.subject, preview, message, input.referenceType ?? null, input.referenceId ?? null, input.sentBy ?? null]
    ).catch(() => undefined);
    return { ok: false, error: message };
  }
}

export async function emailHtml(title: string, bodyText: string): Promise<string> {
  const s = await getSettings();
  const paragraphs = bodyText
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 12px;line-height:1.55">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const url = escapeHtml(appUrl());
  return `<!doctype html><html lang="id"><body style="margin:0;background:#f3f1ea;font-family:Arial,Helvetica,sans-serif;color:#1f2118">
  <div style="max-width:640px;margin:0 auto;padding:24px">
    <div style="background:#15160f;color:#fff;padding:18px 22px">
      <div style="font-size:18px;font-weight:700;letter-spacing:.5px">${escapeHtml(s.companyName)}</div>
      <div style="font-size:12px;color:#c9c6b8;margin-top:2px">${escapeHtml(s.tagline)}</div>
    </div>
    <div style="background:#fff;padding:22px;border:1px solid #ddd8c9">
      <h2 style="margin:0 0 14px;font-size:17px">${escapeHtml(title)}</h2>
      ${paragraphs}
    </div>
    <div style="padding:14px 4px;font-size:11px;color:#777">
      ${escapeHtml(s.address)}<br>WA ${escapeHtml(s.phone)} · ${escapeHtml(s.email)} · <a href="${url}">${url}</a>
    </div>
  </div></body></html>`;
}
