/** Renderer dokumen cetak: Penawaran, Invoice, Purchase Order, BAST. */
import type { CompanySettings } from '../lib/config';
import { docPage } from './ui';
import { esc, formatDate, isoDate, qty as toNum, rupiah, terbilangRupiah, formatQty } from './http';

function letterhead(s: CompanySettings, titleMain: string, titleSub: string): string {
  return `<div class="doc-letterhead">
    <div class="doc-brand">
      <img class="doc-logo" src="/static/sakira-logo.webp" alt="Sakira">
      <div>
        <div class="doc-company">${esc(s.companyName)}</div>
        <div class="doc-tagline">${esc(s.tagline)}</div>
        <div class="doc-address">${esc(s.address)}<br>WA ${esc(s.phone)} · ${esc(s.email)}${s.npwp ? ` · NPWP ${esc(s.npwp)}` : ''}</div>
      </div>
    </div>
    <div class="doc-title">
      <div class="doc-title-main">${esc(titleMain)}</div>
      <div class="doc-title-sub">${esc(titleSub)}</div>
    </div>
  </div>`;
}

function docFoot(s: CompanySettings): string {
  return `<div class="doc-foot">${esc(s.companyName)} · ${esc(s.address)} · WA ${esc(s.phone)} · ${esc(s.email)}${s.workingHours ? ` · ${esc(s.workingHours)}` : ''}</div>`;
}

function signBlock(left: { title: string; name: string; sub?: string }, rightName: string, rightTitle: string): string {
  return `<div class="doc-sign">
    <div><div>${esc(left.title)}</div><div class="doc-sign-space"></div><div class="doc-sign-name">${esc(left.name)}</div>${left.sub ? `<div class="small">Status: ${esc(left.sub)}</div>` : ''}</div>
    <div><div>CV. Satria Kirana</div><div class="doc-sign-space"></div><div class="doc-sign-name">${esc(rightName)}</div><div class="small">${esc(rightTitle)}</div></div>
  </div>`;
}

/* ============================== PENAWARAN ============================== */

export interface QuotePrintInput {
  settings: CompanySettings;
  quote: {
    quote_number: string;
    created_at: string | Date;
    valid_until: string | Date | null;
    subtotal: number;
    discount_percent: number;
    discount_amount: number;
    ppn_rate: number;
    ppn: number;
    pph_rate: number;
    pph: number;
    total: number;
    status: string;
    exclusions: string | null;
    notes: string | null;
    validity_days: number;
  };
  project: { project_code: string; name: string; location: string | null; description: string | null };
  customer: { company_name: string; contact_person: string | null; address: string | null; phone: string | null; email: string | null } | null;
  contactPerson: string | null;
  items: Array<{ description: string; spec: string | null; quantity: string | number; unit: string; unit_price: string | number; total_price: string | number }>;
  terms: string[];
}

export function renderQuotePrint(d: QuotePrintInput): string {
  const s = d.settings;
  const q = d.quote;
  const itemRows = d.items
    .map((it, i) => `<tr>
      <td class="c">${i + 1}</td>
      <td><strong>${esc(it.description)}</strong>${it.spec ? `<br><span style="color:#57534e">${esc(it.spec)}</span>` : ''}</td>
      <td class="c">${formatQty(it.quantity)}</td>
      <td class="c">${esc(it.unit)}</td>
      <td class="r">${rupiah(it.unit_price)}</td>
      <td class="r">${rupiah(it.total_price)}</td>
    </tr>`)
    .join('');
  const dpp = toNum(q.subtotal) - toNum(q.discount_amount);
  const statusNote = q.status === 'accepted' ? 'Disetujui pelanggan' : q.status === 'rejected' ? 'Ditolak' : q.status === 'expired' ? 'Kedaluwarsa' : 'Menunggu persetujuan';
  const body = `<article class="doc">
    ${letterhead(s, 'PENAWARAN', 'Harga & Rencana Kerja')}
    <div class="doc-meta">
      <div>
        <div class="doc-label">Kepada</div>
        <div class="doc-customer">${esc(d.customer?.company_name ?? d.contactPerson ?? 'Pelanggan')}</div>
        <div>${esc(d.customer?.contact_person ?? d.contactPerson ?? '')}</div>
        <div>${esc(d.customer?.address ?? '')}</div>
        <div>${esc(d.customer?.phone ?? '')}${d.customer?.email ? ` · ${esc(d.customer.email)}` : ''}</div>
      </div>
      <div class="doc-meta-right">
        <table>
          <tr><td>Nomor</td><td><strong>${esc(q.quote_number)}</strong></td></tr>
          <tr><td>Tanggal</td><td>${formatDate(q.created_at)}</td></tr>
          <tr><td>Berlaku s.d.</td><td>${q.valid_until ? formatDate(isoDate(q.valid_until)) : '—'}</td></tr>
          <tr><td>Proyek</td><td>${esc(d.project.name)}</td></tr>
          <tr><td>Lokasi</td><td>${esc(d.project.location ?? '—')}</td></tr>
        </table>
      </div>
    </div>
    <div class="doc-intro">Dengan hormat, bersama ini kami sampaikan penawaran harga untuk pekerjaan <strong>${esc(d.project.name)}</strong>${d.project.location ? ` di ${esc(d.project.location)}` : ''} dengan rincian sebagai berikut:</div>
    <table class="doc-table">
      <thead><tr><th style="width:28px">No</th><th>Uraian Pekerjaan / Material</th><th style="width:60px">Qty</th><th style="width:46px">Satuan</th><th style="width:100px">Harga Satuan</th><th style="width:105px">Jumlah</th></tr></thead>
      <tbody>${itemRows || '<tr><td colspan="6" class="c">Tidak ada item</td></tr>'}</tbody>
    </table>
    <div class="doc-totals"><table>
      <tr><td>Subtotal</td><td>${rupiah(q.subtotal)}</td></tr>
      ${toNum(q.discount_amount) > 0 ? `<tr><td>Diskon (${esc(String(q.discount_percent))}%)</td><td>− ${rupiah(q.discount_amount)}</td></tr>` : ''}
      <tr><td>DPP</td><td>${rupiah(dpp)}</td></tr>
      <tr><td>PPN ${esc(String(q.ppn_rate))}%</td><td>${rupiah(q.ppn)}</td></tr>
      ${toNum(q.pph) > 0 ? `<tr><td>PPh 23 dipotong (${esc(String(q.pph_rate))}%)</td><td>− ${rupiah(q.pph)}</td></tr>` : ''}
      <tr class="grand"><td>Total Penawaran</td><td>${rupiah(q.total)}</td></tr>
    </table></div>
    <div class="doc-terbilang"><strong>Terbilang:</strong> ${esc(terbilangRupiah(q.total))}</div>
    <div class="doc-terms">
      <h3>Syarat &amp; Ketentuan</h3>
      <ol>
        ${d.terms.map((t) => `<li>${esc(t)}</li>`).join('')}
        <li>Harga penawaran berlaku ${esc(String(q.validity_days ?? 14))} hari sejak tanggal penawaran.</li>
        ${q.exclusions ? `<li>Pengecualian: ${esc(q.exclusions)}</li>` : ''}
        ${q.notes ? `<li>Catatan: ${esc(q.notes)}</li>` : ''}
        ${s.bankAccount ? `<li>Pembayaran ditransfer ke ${esc(s.bankName)} No. ${esc(s.bankAccount)} a.n. ${esc(s.bankAccountName)}.</li>` : '<li>Rekening pembayaran akan diinformasikan pada invoice resmi.</li>'}
      </ol>
    </div>
    <div style="margin-top:8px"><span class="doc-status ${q.status === 'accepted' ? 'doc-status-paid' : 'doc-status-neutral'}">${esc(statusNote)}</span></div>
    ${signBlock({ title: 'Hormat kami,', name: s.signerName, sub: s.signerTitle }, 'Menyetujui,', 'Nama & jabatan')}
    ${docFoot(s)}
  </article>`;
  return docPage(`Penawaran ${q.quote_number}`, body);
}

/* ============================== INVOICE ============================== */

export interface InvoicePrintInput {
  settings: CompanySettings;
  invoice: {
    invoice_number: string;
    created_at: string | Date;
    due_date: string | Date;
    type: string;
    percent: string | number | null;
    subtotal: number;
    discount: number;
    ppn_rate: string | number;
    ppn: number;
    pph_rate: string | number;
    pph: number;
    total: number;
    paid_amount: number;
    status: string;
    notes: string | null;
  };
  project: { project_code: string; name: string; location: string | null; contract_number: string | null };
  customer: { company_name: string; contact_person: string | null; address: string | null; phone: string | null; email: string | null; tax_id: string | null } | null;
  contactPerson: string | null;
  terminLabel: string;
}

const TYPE_TITLE: Record<string, string> = {
  dp: 'Uang Muka (DP)',
  termin_ii: 'Termin II',
  termin_iii: 'Termin III',
  retensi: 'Retensi',
  lainnya: 'Tagihan',
};

export function renderInvoicePrint(d: InvoicePrintInput): string {
  const s = d.settings;
  const inv = d.invoice;
  const outstanding = toNum(inv.total) - toNum(inv.paid_amount);
  const isOverdue = inv.status !== 'paid' && inv.status !== 'draft' && new Date(isoDate(inv.due_date)) < new Date(new Date().toDateString());
  const statusLabel = inv.status === 'paid' ? 'LUNAS' : inv.status === 'draft' ? 'DRAFT' : isOverdue ? 'JATUH TEMPO' : inv.status === 'partial' ? 'DIBAYAR SEBAGIAN' : 'BELUM DIBAYAR';
  const desc = `Pembayaran ${d.terminLabel} ${inv.percent != null ? `${Number(inv.percent)}% ` : ''}— ${d.project.name}`;
  const body = `<article class="doc">
    ${letterhead(s, 'INVOICE', 'Tagihan Pembayaran')}
    <div class="doc-meta">
      <div>
        <div class="doc-label">Ditagihkan kepada</div>
        <div class="doc-customer">${esc(d.customer?.company_name ?? d.contactPerson ?? 'Pelanggan')}</div>
        <div>${esc(d.customer?.contact_person ?? d.contactPerson ?? '')}</div>
        <div>${esc(d.customer?.address ?? '')}</div>
        <div>${esc(d.customer?.phone ?? '')}${d.customer?.email ? ` · ${esc(d.customer.email)}` : ''}</div>
        ${d.customer?.tax_id ? `<div>NPWP: ${esc(d.customer.tax_id)}</div>` : ''}
      </div>
      <div class="doc-meta-right">
        <table>
          <tr><td>No. Invoice</td><td><strong>${esc(inv.invoice_number)}</strong></td></tr>
          <tr><td>Tanggal</td><td>${formatDate(inv.created_at)}</td></tr>
          <tr><td>Jatuh tempo</td><td><strong>${formatDate(isoDate(inv.due_date))}</strong></td></tr>
          <tr><td>Proyek</td><td>${esc(d.project.name)}</td></tr>
          ${d.project.contract_number ? `<tr><td>No. Kontrak</td><td>${esc(d.project.contract_number)}</td></tr>` : ''}
        </table>
      </div>
    </div>
    <table class="doc-table">
      <thead><tr><th style="width:28px">No</th><th>Uraian</th><th style="width:105px">Jumlah (Rp)</th></tr></thead>
      <tbody>
        <tr><td class="c">1</td><td><strong>${esc(desc)}</strong><br><span style="color:#57534e">${esc(TYPE_TITLE[inv.type] ?? inv.type)} · Proyek ${esc(d.project.project_code)}${d.project.location ? ` · ${esc(d.project.location)}` : ''}</span></td><td class="r">${rupiah(inv.subtotal)}</td></tr>
      </tbody>
    </table>
    <div class="doc-totals"><table>
      <tr><td>Subtotal</td><td>${rupiah(inv.subtotal)}</td></tr>
      ${toNum(inv.discount) > 0 ? `<tr><td>Diskon</td><td>− ${rupiah(inv.discount)}</td></tr>` : ''}
      <tr><td>PPN ${esc(String(inv.ppn_rate))}%</td><td>${rupiah(inv.ppn)}</td></tr>
      ${toNum(inv.pph) > 0 ? `<tr><td>PPh 23 dipotong (${esc(String(inv.pph_rate))}%)</td><td>− ${rupiah(inv.pph)}</td></tr>` : ''}
      <tr class="grand"><td>Total Tagihan</td><td>${rupiah(inv.total)}</td></tr>
      ${toNum(inv.paid_amount) > 0 ? `<tr><td>Sudah dibayar</td><td>${rupiah(inv.paid_amount)}</td></tr><tr><td><strong>Sisa tagihan</strong></td><td><strong>${rupiah(outstanding)}</strong></td></tr>` : ''}
    </table></div>
    <div class="doc-terbilang"><strong>Terbilang:</strong> ${esc(terbilangRupiah(inv.total))}</div>
    <div class="doc-terms">
      <h3>Instruksi Pembayaran</h3>
      <ol>
        ${s.bankAccount ? `<li>Pembayaran ditransfer ke <strong>${esc(s.bankName)}</strong> No. Rek. <strong>${esc(s.bankAccount)}</strong> a.n. <strong>${esc(s.bankAccountName)}</strong>.</li>` : '<li>Rekening pembayaran belum ditetapkan. Hubungi perusahaan sebelum melakukan transfer.</li>'}
        <li>Cantumkan nomor invoice <strong>${esc(inv.invoice_number)}</strong> pada berita transfer dan kirimkan bukti transfer ke WA ${esc(s.phone)} atau ${esc(s.email)}.</li>
        <li>Invoice dianggap lunas setelah dana diterima dan tercatat di rekening perusahaan.</li>
        ${inv.notes ? `<li>Catatan: ${esc(inv.notes)}</li>` : ''}
        <li>PPh 23 (jasa) dipotong oleh pemberi kerja sesuai ketentuan perpajakan yang berlaku; bukti potong dikirimkan kepada kami.</li>
      </ol>
    </div>
    <div style="margin-top:8px"><span class="doc-status ${inv.status === 'paid' ? 'doc-status-paid' : isOverdue ? 'doc-status-wait' : 'doc-status-neutral'}">${esc(statusLabel)}</span></div>
    ${signBlock({ title: 'Penerima tagihan,', name: d.customer?.company_name ?? d.contactPerson ?? 'Pelanggan', sub: '' }, s.signerName, s.signerTitle)}
    ${docFoot(s)}
  </article>`;
  return docPage(`Invoice ${inv.invoice_number}`, body);
}

/* ============================== PURCHASE ORDER ============================== */

export interface PoPrintInput {
  settings: CompanySettings;
  po: {
    po_number: string;
    order_date: string | Date;
    expected_date: string | Date | null;
    subtotal: number;
    ppn_rate: string | number;
    ppn: number;
    total: number;
    terms: string | null;
    notes: string | null;
    status: string;
  };
  supplier: { company_name: string; contact_person: string | null; address: string | null; phone: string | null; email: string | null };
  project: { project_code: string; name: string } | null;
  items: Array<{ item_code: string | null; description: string; quantity: string | number; unit: string; unit_price: string | number; total_price: string | number }>;
}

export function renderPoPrint(d: PoPrintInput): string {
  const s = d.settings;
  const p = d.po;
  const rows = d.items
    .map(
      (it, i) => `<tr>
        <td class="c">${i + 1}</td>
        <td>${it.item_code ? `<code>${esc(it.item_code)}</code><br>` : ''}<strong>${esc(it.description)}</strong></td>
        <td class="c">${formatQty(it.quantity)}</td>
        <td class="c">${esc(it.unit)}</td>
        <td class="r">${rupiah(it.unit_price)}</td>
        <td class="r">${rupiah(it.total_price)}</td>
      </tr>`
    )
    .join('');
  const body = `<article class="doc">
    ${letterhead(s, 'PURCHASE ORDER', 'Pesanan Pembelian')}
    <div class="doc-meta">
      <div>
        <div class="doc-label">Kepada supplier</div>
        <div class="doc-customer">${esc(d.supplier.company_name)}</div>
        <div>${esc(d.supplier.contact_person ?? '')}</div>
        <div>${esc(d.supplier.address ?? '')}</div>
        <div>${esc(d.supplier.phone ?? '')}${d.supplier.email ? ` · ${esc(d.supplier.email)}` : ''}</div>
      </div>
      <div class="doc-meta-right">
        <table>
          <tr><td>No. PO</td><td><strong>${esc(p.po_number)}</strong></td></tr>
          <tr><td>Tanggal</td><td>${formatDate(p.order_date)}</td></tr>
          <tr><td>Estimasi kirim</td><td>${p.expected_date ? formatDate(isoDate(p.expected_date)) : '—'}</td></tr>
          ${d.project ? `<tr><td>Proyek</td><td>${esc(d.project.project_code)} — ${esc(d.project.name)}</td></tr>` : ''}
        </table>
      </div>
    </div>
    <div class="doc-intro">Mohon kirimkan barang/jasa berikut sesuai spesifikasi, jumlah, dan jadwal yang disepakati. Cantumkan nomor PO ini pada surat jalan dan faktur pajak.</div>
    <table class="doc-table">
      <thead><tr><th style="width:28px">No</th><th>Barang / Jasa</th><th style="width:64px">Qty</th><th style="width:46px">Satuan</th><th style="width:100px">Harga Satuan</th><th style="width:105px">Jumlah</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" class="c">Tidak ada item</td></tr>'}</tbody>
    </table>
    <div class="doc-totals"><table>
      <tr><td>Subtotal</td><td>${rupiah(p.subtotal)}</td></tr>
      <tr><td>PPN ${esc(String(p.ppn_rate))}%</td><td>${rupiah(p.ppn)}</td></tr>
      <tr class="grand"><td>Total PO</td><td>${rupiah(p.total)}</td></tr>
    </table></div>
    <div class="doc-terbilang"><strong>Terbilang:</strong> ${esc(terbilangRupiah(p.total))}</div>
    <div class="doc-terms">
      <h3>Syarat &amp; Ketentuan</h3>
      <ol>
        <li>${esc(p.terms ?? 'Pembayaran sesuai kesepakatan.')}</li>
        <li>Barang yang dikirim wajib sesuai spesifikasi dan jumlah; kelebihan/kekurangan harus dikonfirmasi tertulis sebelum pengiriman.</li>
        <li>Faktur pajak dan surat jalan dilampirkan saat penagihan; pembayaran diproses setelah verifikasi 3-way match (PO, penerimaan barang, faktur).</li>
        ${p.notes ? `<li>Catatan: ${esc(p.notes)}</li>` : ''}
      </ol>
    </div>
    ${signBlock({ title: 'Disetujui,', name: s.signerName, sub: s.signerTitle }, 'Pemasok,', 'Nama, tanda tangan & stempel')}
    ${docFoot(s)}
  </article>`;
  return docPage(`Purchase Order ${p.po_number}`, body);
}

/* ============================== BAST ============================== */

export interface BastPrintInput {
  settings: CompanySettings;
  bast: {
    bast_number: string;
    bast_date: string | Date;
    handover_type: string;
    work_description: string | null;
    progress_percent: number;
    notes: string | null;
    status: string;
    client_signer_name: string | null;
    client_signer_title: string | null;
    company_signer_name: string | null;
  };
  project: { project_code: string; name: string; location: string | null; contract_number: string | null; warranty_months: number | null };
  customer: { company_name: string; contact_person: string | null; address: string | null } | null;
  punchItems: Array<{ description: string; status: string; priority: string }>;
}

export function renderBastPrint(d: BastPrintInput): string {
  const s = d.settings;
  const b = d.bast;
  const punch = d.punchItems.length
    ? `<div class="doc-terms"><h3>Daftar Cacat / Pekerjaan Tersisa (Punch List)</h3><ol>${d.punchItems.map((p) => `<li>${esc(p.description)} — ${p.status === 'closed' ? 'selesai' : 'belum selesai'} (prioritas ${esc(p.priority)})</li>`).join('')}</ol></div>`
    : '';
  const body = `<article class="doc">
    ${letterhead(s, 'BERITA ACARA', 'Serah Terima Pekerjaan')}
    <h2 style="text-align:center;margin:18px 0 4px;letter-spacing:.06em">BERITA ACARA SERAH TERIMA PEKERJAAN</h2>
    <p style="text-align:center;margin:0 0 16px">Nomor: <strong>${esc(b.bast_number)}</strong></p>
    <p>Pada hari ini, <strong>${formatDate(b.bast_date)}</strong>, kami yang bertanda tangan di bawah ini:</p>
    <table class="doc-table" style="margin-bottom:10px">
      <tbody>
        <tr><td style="width:30%"><strong>PIHAK PERTAMA</strong><br>(Pelaksana)</td><td>Nama: <strong>${esc(b.company_signer_name ?? s.signerName)}</strong><br>Jabatan: ${esc(s.signerTitle)}<br>Perusahaan: ${esc(s.companyName)}<br>Alamat: ${esc(s.address)}</td></tr>
        <tr><td><strong>PIHAK KEDUA</strong><br>(Pemberi Tugas)</td><td>Nama: <strong>${esc(b.client_signer_name ?? '—')}</strong><br>Jabatan: ${esc(b.client_signer_title ?? '—')}<br>Perusahaan: ${esc(d.customer?.company_name ?? '—')}<br>Alamat: ${esc(d.customer?.address ?? '—')}</td></tr>
      </tbody>
    </table>
    <p>PIHAK PERTAMA telah menyelesaikan pekerjaan <strong>${esc(d.project.name)}</strong> (${esc(d.project.project_code)})${d.project.location ? ` di ${esc(d.project.location)}` : ''}${d.project.contract_number ? ` berdasarkan kontrak/SPK No. ${esc(d.project.contract_number)}` : ''}, dengan uraian sebagai berikut:</p>
    <table class="doc-table">
      <thead><tr><th>Uraian Pekerjaan</th><th style="width:120px">Progres</th></tr></thead>
      <tbody><tr><td>${esc(b.work_description ?? d.project.name)}</td><td class="c"><strong>${esc(String(b.progress_percent))}%</strong></td></tr></tbody>
    </table>
    <p style="margin-top:10px">Jenis serah terima: <strong>${b.handover_type === 'final' ? 'Serah terima akhir' : 'Serah terima sebagian'}</strong>. Masa pemeliharaan: <strong>${esc(String(d.project.warranty_months ?? 12))} bulan</strong> sejak tanggal berita acara ini.</p>
    ${b.notes ? `<p><strong>Catatan:</strong> ${esc(b.notes)}</p>` : ''}
    ${punch}
    <p>Demikian berita acara ini dibuat dengan sebenar-benarnya untuk dipergunakan sebagaimana mestinya.</p>
    <div class="doc-sign">
      <div><div>PIHAK KEDUA (Pemberi Tugas)</div><div class="doc-sign-space"></div><div class="doc-sign-name">${esc(b.client_signer_name ?? '—')}</div><div class="small">${esc(b.client_signer_title ?? '')} · ${esc(d.customer?.company_name ?? '')}</div></div>
      <div><div>PIHAK PERTAMA (Pelaksana)</div><div class="doc-sign-space"></div><div class="doc-sign-name">${esc(b.company_signer_name ?? s.signerName)}</div><div class="small">${esc(s.signerTitle)} · ${esc(s.companyName)}</div></div>
    </div>
    <div style="margin-top:8px"><span class="doc-status ${b.status === 'signed' ? 'doc-status-paid' : 'doc-status-neutral'}">${b.status === 'signed' ? 'DITANDATANGANI' : 'DRAFT'}</span></div>
    ${docFoot(s)}
  </article>`;
  return docPage(`BAST ${b.bast_number}`, body);
}
