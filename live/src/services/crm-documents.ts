/**
 * Dokumen PDF penawaran dan invoice untuk lampiran email. Isi hanya memuat
 * data yang memang ditujukan kepada pelanggan; HPP, margin dan catatan internal
 * tidak pernah dimasukkan. Dokumen dibuat ulang di server tepat sebelum kirim.
 */
import { query } from '../lib/db';
import { getSettings, type CompanySettings } from '../lib/config';
import { invoiceBankSettings } from '../lib/company-banks';
import { makePdf } from '../lib/pdf';
import type { Queryable } from './crm-reminders';

function rupiahValue(value: unknown): string {
  const n = Math.round(Number(value) || 0);
  return (n < 0 ? '-Rp ' : 'Rp ') + Math.abs(n).toLocaleString('id-ID');
}

function qtyText(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? '');
  return n.toLocaleString('id-ID', { maximumFractionDigits: 3 });
}

function dateText(value: unknown): string {
  if (!value) return '-';
  const raw = typeof value === 'string' ? value : value instanceof Date ? value.toISOString() : String(value);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw.slice(0, 10)) && !raw.includes('T')
    ? new Date(`${raw.slice(0, 10)}T12:00:00+07:00`)
    : new Date(raw);
  if (!Number.isFinite(d.getTime())) return raw.slice(0, 10);
  return d.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric' });
}

function fileName(prefix: string, number: unknown): string {
  const clean = String(number ?? 'dokumen').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80);
  return `${prefix}-${clean}.pdf`;
}

function companyLines(s: CompanySettings): string[] {
  return [s.companyName, s.address, `WA ${s.phone} · ${s.email}${s.npwp ? ` · NPWP ${s.npwp}` : ''}`];
}

export interface PdfDocument {
  filename: string;
  buffer: Buffer;
  contentBase64: string;
}

export async function buildQuotePdf(quoteId: string, db?: Queryable): Promise<PdfDocument & { quote: any }> {
  const exec = (sql: string, args?: unknown[]) => (db ? db.query(sql, args) : query(sql, args));
  const q: any = (
    await exec(
      `SELECT q.*, p.project_code, p.name AS project_name, p.location, p.description AS project_description,
              p.customer_id, p.lead_id,
              cu.company_name, cu.contact_person AS customer_contact, cu.address AS customer_address,
              cu.phone AS customer_phone, cu.email AS customer_email,
              l.contact_person AS lead_contact
         FROM quotes q JOIN projects p ON p.id = q.project_id
         LEFT JOIN customers cu ON cu.id = p.customer_id
         LEFT JOIN leads l ON l.id = p.lead_id
        WHERE q.id = $1`,
      [quoteId]
    )
  ).rows[0];
  if (!q) throw new Error('Penawaran tidak ditemukan.');
  const items = (await exec(`SELECT * FROM quote_items WHERE quote_id = $1 ORDER BY sort_order, id`, [quoteId])).rows as any[];
  const settings = await getSettings();
  const dpp = Number(q.subtotal) - Number(q.discount_amount);
  const lines: string[] = [
    ...companyLines(settings),
    '',
    `Kepada: ${q.company_name ?? q.lead_contact ?? 'Pelanggan'}`,
    ...(q.customer_contact ? [`U.p. ${q.customer_contact}`] : []),
    ...(q.customer_address ? [q.customer_address] : []),
    `${q.customer_phone ? `Telp ${q.customer_phone}` : ''}${q.customer_phone && q.customer_email ? ' · ' : ''}${q.customer_email ? `Email ${q.customer_email}` : ''}`,
    '',
    `Nomor       : ${q.quote_number}`,
    `Tanggal     : ${dateText(q.created_at)}`,
    `Berlaku s.d.: ${dateText(q.valid_until)}`,
    `Proyek      : ${q.project_code} — ${q.project_name}`,
    ...(q.location ? [`Lokasi      : ${q.location}`] : []),
    '',
    'Dengan hormat, berikut penawaran harga kami:',
    '',
  ];
  const maxItems = 14;
  items.slice(0, maxItems).forEach((it, idx) => {
    lines.push(`${idx + 1}. ${it.description}${it.spec ? ` — ${it.spec}` : ''}`);
    lines.push(`   ${qtyText(it.quantity)} ${it.unit} x ${rupiahValue(it.unit_price)} = ${rupiahValue(it.total_price)}`);
  });
  if (items.length > maxItems) lines.push(`   ... dan ${items.length - maxItems} item lainnya (lihat dokumen cetak)`);
  if (!items.length) lines.push('   (tidak ada item)');
  lines.push('');
  lines.push(`Subtotal                 : ${rupiahValue(q.subtotal)}`);
  if (Number(q.discount_amount) > 0) lines.push(`Diskon (${q.discount_percent}%)         : - ${rupiahValue(q.discount_amount)}`);
  lines.push(`DPP                      : ${rupiahValue(dpp)}`);
  lines.push(`PPN ${q.ppn_rate}%                 : ${rupiahValue(q.ppn)}`);
  if (Number(q.pph) > 0) lines.push(`PPh 23 dipotong (${q.pph_rate}%)   : - ${rupiahValue(q.pph)}`);
  lines.push(`TOTAL PENAWARAN          : ${rupiahValue(q.total)}`);
  lines.push('');
  for (const term of settings.defaultTerms.split('·').map((t) => t.trim()).filter(Boolean)) lines.push(`- ${term}`);
  if (q.exclusions) lines.push(`- Pengecualian: ${q.exclusions}`);
  if (q.notes) lines.push(`- Catatan: ${q.notes}`);
  lines.push(`- Harga berlaku ${Number(q.validity_days ?? 14)} hari sejak tanggal penawaran.`);
  const buffer = makePdf(`PENAWARAN HARGA ${q.quote_number}`, lines);
  return { filename: fileName('Penawaran', q.quote_number), buffer, contentBase64: buffer.toString('base64'), quote: q };
}

export async function buildInvoicePdf(invoiceId: string, db?: Queryable): Promise<PdfDocument & { invoice: any }> {
  const exec = (sql: string, args?: unknown[]) => (db ? db.query(sql, args) : query(sql, args));
  const inv: any = (
    await exec(
      `SELECT i.*, p.project_code, p.name AS project_name, p.location, p.contract_number,
              COALESCE(p.customer_id, l.customer_id) AS doc_customer_id, p.lead_id,
              t.label AS termin_name,
              COALESCE(cu.company_name, l.contact_person, 'Pelanggan') AS customer_name,
              cu.contact_person AS cu_contact, cu.address AS cu_address, cu.phone AS cu_phone,
              cu.email AS cu_email, cu.tax_id AS cu_tax_id,
              l.contact_person AS lead_contact, l.phone AS lead_phone
         FROM invoices i JOIN projects p ON p.id = i.project_id
         LEFT JOIN leads l ON l.id = p.lead_id
         LEFT JOIN customers cu ON cu.id = COALESCE(p.customer_id, l.customer_id)
         LEFT JOIN project_termins t ON t.id = i.termin_id
        WHERE i.id = $1`,
      [invoiceId]
    )
  ).rows[0];
  if (!inv) throw new Error('Invoice tidak ditemukan.');
  const settingsRaw = await getSettings();
  const settings = invoiceBankSettings(settingsRaw, inv);
  const typeLabel: Record<string, string> = {
    dp: 'Uang Muka (DP)',
    termin_ii: 'Termin II',
    termin_iii: 'Termin III',
    retensi: 'Retensi',
    lainnya: 'Tagihan lainnya',
  };
  const termin = inv.termin_name || typeLabel[inv.type] || inv.type;
  const total = Number(inv.total);
  const paid = Number(inv.paid_amount);
  const outstanding = total - paid;
  const statusLabel = inv.status === 'paid' ? 'LUNAS' : inv.status === 'partial' ? 'DIBAYAR SEBAGIAN' : 'BELUM DIBAYAR';
  const lines: string[] = [
    ...companyLines(settings),
    '',
    'Ditagihkan kepada:',
    inv.customer_name,
    `${inv.cu_contact ?? inv.lead_contact ?? ''}${inv.cu_contact || inv.lead_contact ? '' : ''}`,
    ...(inv.cu_address ? [inv.cu_address] : []),
    `${inv.cu_phone ?? inv.lead_phone ?? ''}${inv.cu_email ? ` · ${inv.cu_email}` : ''}`,
    ...(inv.cu_tax_id ? [`NPWP: ${inv.cu_tax_id}`] : []),
    '',
    `No. Invoice : ${inv.invoice_number}`,
    `Tanggal     : ${dateText(inv.created_at)}`,
    `Jatuh tempo : ${dateText(inv.due_date)}`,
    `Proyek      : ${inv.project_code} — ${inv.project_name}`,
    `Termin      : ${termin}${inv.percent != null ? ` (${Number(inv.percent)}% DPP)` : ''}`,
    '',
    `Uraian: Pembayaran ${termin} — ${inv.project_name}`,
    `Subtotal                 : ${rupiahValue(inv.subtotal)}`,
  ];
  if (Number(inv.discount) > 0) lines.push(`Diskon                   : - ${rupiahValue(inv.discount)}`);
  lines.push(`PPN ${inv.ppn_rate}%                 : ${rupiahValue(inv.ppn)}`);
  if (Number(inv.pph) > 0) lines.push(`PPh 23 dipotong (${inv.pph_rate}%)   : - ${rupiahValue(inv.pph)}`);
  lines.push(`TOTAL TAGIHAN            : ${rupiahValue(total)}`);
  if (paid > 0) {
    lines.push(`Sudah dibayar            : ${rupiahValue(paid)}`);
    lines.push(`SISA TAGIHAN             : ${rupiahValue(outstanding)}`);
  }
  lines.push(`Status                   : ${statusLabel}`);
  lines.push('');
  if (settings.bankAccount) {
    lines.push('Instruksi pembayaran:');
    lines.push(`${settings.bankName} No. ${settings.bankAccount} a.n. ${settings.bankAccountName}`);
    lines.push(`Cantumkan nomor invoice ${inv.invoice_number} pada berita transfer.`);
  } else {
    lines.push('Rekening pembayaran belum ditetapkan. Hubungi perusahaan sebelum transfer.');
  }
  if (inv.notes) lines.push(`Catatan: ${inv.notes}`);
  lines.push(`Konfirmasi pembayaran: WA ${settings.phone} atau ${settings.email}`);
  const buffer = makePdf(`INVOICE ${inv.invoice_number}`, lines);
  return { filename: fileName('Invoice', inv.invoice_number), buffer, contentBase64: buffer.toString('base64'), invoice: inv };
}
