import { canOpen } from './menu-access';
import { aiLocalConfigured } from '../lib/ai-local';
import { esc, rupiah, formatQty } from './http';
import { primaryRole, roleLabel, type Permission, type SessionUser } from './auth';
import type { Ctx } from './ctx';
import { getSettings } from '../lib/config';

export interface LayoutOptions {
  active: string;
  title: string;
  subtitle?: string;
  actions?: string;
  body: string;
  flash?: { msg: string; type: 'ok' | 'err' | 'warn' } | null;
}

const STATUS: Record<string, { label: string; tone: string }> = {
  open: { label: 'Baru', tone: 'info' },
  qualified: { label: 'Terkualifikasi', tone: 'ok' },
  converted: { label: 'Jadi Proyek', tone: 'ok' },
  lost: { label: 'Batal', tone: 'muted' },
  draft: { label: 'Draft', tone: 'muted' },
  pending_approval: { label: 'Menunggu Persetujuan', tone: 'warn' },
  submitted: { label: 'Diajukan', tone: 'warn' },
  in_progress: { label: 'Berjalan', tone: 'info' },
  approved: { label: 'Disetujui', tone: 'ok' },
  rejected: { label: 'Ditolak', tone: 'err' },
  sent: { label: 'Terkirim', tone: 'info' },
  accepted: { label: 'Diterima', tone: 'ok' },
  expired: { label: 'Kedaluwarsa', tone: 'muted' },
  active: { label: 'Aktif', tone: 'ok' },
  on_hold: { label: 'Ditahan', tone: 'warn' },
  completed: { label: 'Selesai', tone: 'ok' },
  done: { label: 'Selesai', tone: 'ok' },
  cancelled: { label: 'Dibatalkan', tone: 'muted' },
  closed: { label: 'Ditutup', tone: 'muted' },
  paid: { label: 'Lunas', tone: 'ok' },
  partial: { label: 'Sebagian', tone: 'warn' },
  overdue: { label: 'Jatuh Tempo', tone: 'err' },
  posted: { label: 'Terposting', tone: 'ok' },
  void: { label: 'Batal', tone: 'muted' },
  matched: { label: 'Cocok', tone: 'ok' },
  variance: { label: 'Ada Selisih', tone: 'warn' },
  disputed: { label: 'Disengketakan', tone: 'err' },
  partially_received: { label: 'Diterima Sebagian', tone: 'warn' },
  received: { label: 'Diterima', tone: 'ok' },
  released: { label: 'Dirilis', tone: 'info' },
  in_progress_wo: { label: 'Berjalan', tone: 'info' },
  pending: { label: 'Menunggu', tone: 'muted' },
  passed: { label: 'Lulus', tone: 'ok' },
  failed: { label: 'Gagal', tone: 'err' },
  signed: { label: 'Ditandatangani', tone: 'ok' },
  skipped: { label: 'Dilewati', tone: 'muted' },
  failed_email: { label: 'Gagal', tone: 'err' },
  low: { label: 'Rendah', tone: 'muted' },
  medium: { label: 'Sedang', tone: 'warn' },
  high: { label: 'Tinggi', tone: 'err' },
  '111002': { label: 'Kas', tone: 'muted' },
};

export function badge(status: string): string {
  const s = STATUS[status] ?? { label: status, tone: 'muted' };
  return `<span class="badge badge-${s.tone}">${esc(s.label)}</span>`;
}

export function pill(text: string, tone = 'muted'): string {
  return `<span class="badge badge-${esc(tone)}">${esc(text)}</span>`;
}

export function emptyState(title: string, desc: string, cta = ''): string {
  return `<div class="empty"><div class="empty-title">${esc(title)}</div>
    <div class="empty-desc">${esc(desc)}</div>${cta ? `<div class="empty-cta">${cta}</div>` : ''}</div>`;
}

export function infoList(rows: Array<[string, string | null | undefined]>): string {
  return `<dl class="kv">${rows
    .map(([k, v]) => `<div class="kv-row"><dt>${esc(k)}</dt><dd>${v ?? '—'}</dd></div>`)
    .join('')}</dl>`;
}

/** Tabel data: headers berisi label (awalan "#" berarti kolom angka/rata kanan). */
export function table(headers: string[], rows: string[][], empty?: string): string {
  if (!rows.length) return emptyState(empty ?? 'Belum ada data', 'Data akan muncul di sini setelah dibuat.');
  const th = headers
    .map((h) => (h.startsWith('#') ? `<th class="num">${esc(h.slice(1))}</th>` : `<th>${esc(h)}</th>`))
    .join('');
  const body = rows.map((r) => `<tr>${r.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('');
  return `<div class="table-wrap"><table class="table"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></div>`;
}

export function card(title: string, body: string, opts: { actions?: string; flush?: boolean; id?: string } = {}): string {
  const head = title
    ? `<div class="card-head" ${opts.flush ? 'style="padding:14px 18px 0;margin-bottom:8px"' : ''}><h2>${esc(title)}</h2>${opts.actions ? `<div class="btn-row">${opts.actions}</div>` : ''}</div>`
    : '';
  return `<section class="card${opts.flush ? ' card-flush' : ''}"${opts.id ? ` id="${esc(opts.id)}"` : ''}>${head}${body}</section>`;
}

export function field(label: string, control: string, hint?: string): string {
  return `<label class="field"><span>${esc(label)}</span>${control}${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</label>`;
}

export function csrfInput(c: Ctx): string {
  return `<input type="hidden" name="_csrf" value="${esc(c.csrf)}">`;
}

/** Tombol aksi POST ringkas (satu tombol). */
export function postButton(c: Ctx, action: string, label: string, opts: { cls?: string; confirm?: string; fields?: Record<string, string> } = {}): string {
  const hidden = Object.entries(opts.fields ?? {})
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join('');
  return `<form method="post" action="${esc(action)}" class="inline"${opts.confirm ? ` data-confirm="${esc(opts.confirm)}"` : ''}>${csrfInput(c)}${hidden}<button class="btn btn-sm ${opts.cls ?? ''}" type="submit">${esc(label)}</button></form>`;
}

export function moneyCell(value: unknown): string {
  return `<span class="num">${rupiah(value)}</span>`;
}

export function qtyCell(value: unknown, unit?: string | null): string {
  return `${formatQty(value)}${unit ? ` ${esc(unit)}` : ''}`;
}

interface NavItem {
  key: string;
  href: string;
  label: string;
  perm?: Permission | Permission[];
}

const NAV: Array<{ group: string; heading?: string; icon: string; items: NavItem[] }> = [
  { heading: 'Ringkasan', group: 'Beranda', icon: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z', items: [
    { key: 'dashboard', href: '/dashboard', label: 'Beranda' },
  ] },
  { group: 'Kotak masuk', icon: 'M4 4h16v13H9l-5 4z M8 9h8 M8 13h5', items: [
    { key: 'wa-inbox', href: '/whatsapp', label: 'WhatsApp', perm: 'wa:inbox' },
    { key: 'crm-mail', href: '/crm/mail', label: 'Email CRM', perm: 'lead:manage' },
    { key: 'wa-drafts', href: '/whatsapp/drafts', label: 'Draf WhatsApp', perm: 'wa:inbox' },
    { key: 'wa-contacts', href: '/whatsapp/kontak', label: 'Kontak WhatsApp', perm: 'wa:inbox' },
    { key: 'wa-reports', href: '/whatsapp/laporan', label: 'Laporan Terjadwal', perm: 'wa:manage' },
  ] },
  { group: 'CRM & Follow-up', icon: 'M3 20v-2q0-4 6-4t6 4v2 M5 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M16 4q6 3 0 7 M17 14q5 1 4 6', items: [
    { key: 'crm', href: '/crm', label: 'CRM & Follow-up', perm: 'lead:manage' },
    { key: 'leads', href: '/leads', label: 'Lead & Inquiry' },
    { key: 'crm-reminders', href: '/crm/reminders', label: 'Pengingat CRM', perm: 'lead:manage' },
    { key: 'crm-templates', href: '/crm/templates', label: 'Templat pesan', perm: 'lead:manage' },
  ] },
  { heading: 'Operasional', group: 'Proyek & RAB', icon: 'M3 6h7l2 2h9v12H3z M7 12h9', items: [
    { key: 'projects', href: '/projects', label: 'Proyek' },
    { key: 'quotes', href: '/quotes', label: 'Penawaran' },
  ] },
  { group: 'Proyek onsite', icon: 'M2 20h20 M5 20V4l7-2v18 M12 8h7v12 M8 8v1 M8 13v1 M15 12h1 M15 16h1', items: [
    { key: 'sites', href: '/sites', label: 'Proyek onsite' },
  ] },
  { group: 'Pembelian', icon: 'M2 4h3l3 12h11l2-9H6 M9 20h1 M18 20h1', items: [
    { key: 'pr', href: '/procurement/pr', label: 'Purchase Request' },
    { key: 'po', href: '/procurement/po', label: 'Purchase Order' },
    { key: 'gr', href: '/procurement/gr', label: 'Penerimaan Barang' },
    { key: 'si', href: '/procurement/supplier-invoices', label: 'Faktur Supplier' },
  ] },
  { group: 'Inventori', icon: 'M3 8l9-5 9 5v9l-9 5-9-5z M3 8l9 5 9-5 M12 13v9 M8 5l9 5', items: [
    { key: 'inventory', href: '/inventory', label: 'Persediaan' },
    { key: 'stock-moves', href: '/inventory/moves', label: 'Mutasi Stok' },
    { key: 'items', href: '/items', label: 'Item & Material' },
    { key: 'warehouses', href: '/warehouses', label: 'Gudang' },
  ] },
  { group: 'Produksi & QC', icon: 'M3 21V9l6 4V9l6 4V4h5l1 17z M7 17h2 M14 17h2', items: [
    { key: 'work-orders', href: '/work-orders', label: 'Work Order' },
    { key: 'qc', href: '/qc', label: 'Inspeksi QC' },
    { key: 'ncr', href: '/qc/ncr', label: 'NCR' },
  ] },
  { group: 'Lapangan', icon: 'M12 22S4 14 4 9a8 8 0 1 1 16 0q0 5-8 13 M9 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0', items: [
    { key: 'site-reports', href: '/site-reports', label: 'Laporan Harian' },
    { key: 'bast', href: '/bast', label: 'BAST' },
  ] },
  { group: 'SDM & HR', icon: 'M2 20v-2q0-4 6-4t6 4v2 M4 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M15 10l2 2 5-6', items: [
    { key: 'hr', href: '/hr', label: 'SDM & HR', perm: 'user:manage' },
  ] },
  { heading: 'Finansial', group: 'Keuangan', icon: 'M3 7h18v13H3z M3 7V5l14-2v4 M21 12h-6v4h6', items: [
    { key: 'invoices', href: '/invoices', label: 'Invoice & AR' },
    { key: 'ar', href: '/finance/ar', label: 'Piutang & Aging' },
    { key: 'payments', href: '/finance/payments', label: 'Pembayaran Masuk' },
    { key: 'ap', href: '/finance/ap', label: 'Utang & Aging' },
    { key: 'supplier-payments', href: '/finance/supplier-payments', label: 'Pembayaran Supplier' },
    { key: 'journals', href: '/accounting/journals', label: 'Jurnal Umum' },
    { key: 'periods', href: '/accounting/periods', label: 'Tutup Buku', perm: 'period:close' },
  ] },
  { group: 'Bagan akun', icon: 'M4 3h16v18H4z M8 3v18 M12 8h5 M12 12h5', items: [
    { key: 'coa', href: '/coa', label: 'Bagan akun', perm: 'report:view' },
  ] },
  { group: 'Pajak & SPT', icon: 'M5 3h14v18l-3-2-4 2-4-2-3 2z M9 15l6-8 M9 8h.5 M15 14h.5', items: [
    { key: 'tax', href: '/tax', label: 'Pajak & SPT', perm: 'report:view' },
  ] },
  { group: 'SPPT PBB', icon: 'M3 21h18 M5 21V4h10v17 M15 10h5v11 M8 8h3 M8 12h3 M8 16h3', items: [
    { key: 'pbb', href: '/pbb', label: 'SPPT PBB', perm: 'report:view' },
  ] },
  { group: 'Aset & Upah', icon: 'M3 7h18v13H3z M8 7V4h8v3 M3 12h18 M10 12v2h4v-2', items: [
    { key: 'assets', href: '/assets', label: 'Aset & Upah', perm: 'report:view' },
    { key: 'labor-rates', href: '/labor-rates', label: 'Upah Tenaga Kerja' },
  ] },
  { group: 'Laporan', icon: 'M3 3v18h18 M8 16v-4 M13 16V5 M18 16V9', items: [
    { key: 'trial-balance', href: '/accounting/trial-balance', label: 'Neraca Saldo', perm: 'report:view' },
    { key: 'income-statement', href: '/accounting/income-statement', label: 'Laba Rugi', perm: 'report:view' },
    { key: 'cashflow', href: '/accounting/cashflow', label: 'Arus Kas', perm: 'report:view' },
    { key: 'report-projects', href: '/reports/projects', label: 'Profitabilitas Proyek', perm: 'report:view' },
    { key: 'report-digest', href: '/reports/digest', label: 'Digest Manajemen', perm: 'report:view' },
  ] },
  { heading: 'Sistem', group: 'Master & AI', icon: 'M3 6h7m4 0h7 M3 12h12m4 0h2 M3 18h2m4 0h12 M10 4h4v4h-4z M15 10h4v4h-4z M5 16h4v4H5z', items: [
    { key: 'customers', href: '/customers', label: 'Pelanggan' },
    { key: 'suppliers', href: '/suppliers', label: 'Supplier' },
    { key: 'playground', href: '/ai/playground', label: 'AI Playground', perm: 'settings:manage' },
    { key: 'wa-gateway', href: '/whatsapp/gateway', label: 'Gateway & AI', perm: 'wa:manage' },
    { key: 'users', href: '/admin/users', label: 'Pengguna', perm: 'user:manage' },
    { key: 'settings', href: '/admin/settings', label: 'Pengaturan', perm: 'settings:manage' },
    { key: 'email-log', href: '/admin/email-log', label: 'Log Email', perm: 'settings:manage' },
    { key: 'account', href: '/account', label: 'Akun Saya' },
  ] },
  { group: 'Jejak audit', icon: 'M3 12a9 9 0 1 0 3-7L3 8m0-5v5h5 M12 7v5l4 2', items: [
    { key: 'audit', href: '/audit', label: 'Jejak Audit', perm: 'audit:view' },
  ] },
];

export function menuFor(user: SessionUser) {
  return NAV.map(section => ({
    ...section, items: section.items.filter(it => canOpen(user, it.href, it.perm)),
  })).filter(section => section.items.length);
}

export function moduleIcon(key: string): string {
  const mod = NAV.find(m => m.items.some(i => i.key === key));
  return mod ? `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${mod.icon}"/></svg>` : '';
}

export async function layout(user: SessionUser, opts: LayoutOptions): Promise<string> {
  const role = primaryRole(user);
  const settings = await getSettings();
  const initials = user.fullName
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  const isItemActive = (key: string) =>
    opts.active === key || (opts.active.startsWith(`${key}:`) && key !== 'dashboard');

  let crumb = opts.title;
  let tabs = '';
  let catalog = '';
  let heading = '';
  const nav = NAV.map((section) => {
    if (section.heading) heading = section.heading;
    const visible = section.items.filter(it => canOpen(user, it.href, it.perm));
    if (!visible.length) return '';
    const caption = heading ? `<div class="nav-group-title">${heading}</div>` : '';
    heading = '';
    const active = visible.some(it => isItemActive(it.key));
    const items = (cls: string) => visible.map(it => {
      const current = isItemActive(it.key);
      return `<a class="${cls}${current ? ' active' : ''}" href="${it.href}"${current ? ' aria-current="page"' : ''} data-group="${esc(section.group)}">${esc(it.label)}</a>`;
    }).join('');
    catalog += items('nav-link');
    if (active) {
      crumb = section.group;
      if (visible.length > 1) tabs = `<nav class="module-tabs" aria-label="Submenu">${items('tab-link')}</nav>`;
    }
    return `${caption}<a class="module-link${active ? ' active' : ''}" href="${visible[0].href}"${active ? ' aria-current="true"' : ''}>${moduleIcon(visible[0].key)}${esc(section.group)}</a>`;
  }).join('');

  const flashHtml = opts.flash
    ? `<div class="flash flash-${opts.flash.type}" role="status">${esc(opts.flash.msg)}</div>`
    : '';

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csrf-token" content="${esc('')}">
  <title>${esc(opts.title)} · SIM ${esc(settings.companyName)}</title>
  <link rel="icon" type="image/webp" href="/static/sakira-logo.webp">
  <link rel="stylesheet" href="/static/app.css">
  <script src="/static/app.js" defer></script>
  ${opts.active==='playground'?'<link rel="stylesheet" href="/static/playground.css"><script src="/static/playground.js" defer></script>':''}
  ${opts.active==='wa-inbox' ?'<link rel="stylesheet" href="/static/inbox.css"><script src="/static/inbox.js" defer></script>':''}
</head>
<body class="workshop">
  <div class="shell">
    <aside class="sidebar" id="side-menu">
      <a class="brand" href="/dashboard"><svg class="sak-logo" aria-hidden="true" viewBox="0 0 40 40" fill="currentColor"><path d="M2 4H37L29 13H10L19 22H7L2 17ZM38 36H3L11 27H30L21 18H33L38 23Z"/></svg><span class="brand-name">SAKIRA<span class="brand-sub">WORKSHOP ERP</span></span></a>
      <nav class="nav" aria-label="Menu utama">${nav}</nav>
      <div class="sidebar-foot">
        <div class="user-card">
          <span class="avatar">${esc(initials || 'U')}</span>
          <span class="user-meta">
            <span class="user-name">${esc(user.fullName)}</span>
            <span class="user-role">${esc(roleLabel(role))}</span>
          </span>
        </div>
        <form method="post" action="/logout"><button class="btn btn-ghost btn-block" type="submit">Keluar</button></form>
      </div>
    </aside>

    <button class="veil" aria-label="Tutup navigasi"></button>
    <main class="main">
      <div class="workbar">
        <button class="btn mobile-menu" aria-label="Buka navigasi" aria-controls="side-menu" aria-expanded="false">☰</button>
        <div class="work-crumb"><span>Workshop &nbsp; / &nbsp;</span>${esc(crumb)}</div>
        <button type="button" class="menu-search" aria-haspopup="dialog">Cari menu atau dokumen <kbd>⌘ K</kbd></button>
        <span class="ai-state">${aiLocalConfigured() ? '✦ AI lokal' : 'Mode manual'}</span>
        <a class="role-link" href="/account">${esc(roleLabel(role))}</a>
      </div>
      <template id="menu-catalog">${catalog}</template>
      <dialog id="menu-dialog" aria-labelledby="search-heading">
        <div class="card-head"><h2 id="search-heading">Cari menu atau dokumen</h2><button type="button" class="btn" aria-label="Tutup pencarian">×</button></div>
        <input type="search" autofocus aria-label="Pencarian menu" placeholder="Menu, nama proyek, nomor dokumen…">
        <div class="search-results" aria-live="polite"></div>
      </dialog>
      <header class="page-head">
        <div>
          <h1>${esc(opts.title)}</h1>
          ${opts.subtitle ? `<p class="page-sub">${esc(opts.subtitle)}</p>` : ''}
        </div>
        ${opts.actions ? `<div class="page-actions">${opts.actions}</div>` : ''}
      </header>
      ${tabs}
      ${flashHtml}
      ${opts.active.startsWith('wa-') && opts.active !== 'wa-inbox' ? '<p><a href="/whatsapp">← Kotak masuk WhatsApp</a></p>' : ''}
      ${opts.body}
      <footer class="foot">${esc(settings.companyName)} · Sakira Workshop ERP</footer>
    </main>
  </div>
</body>
</html>`;
}

/** Render halaman penuh dengan layout dan token CSRF disuntikkan ke form. */
export async function page(c: Ctx, opts: Omit<LayoutOptions, 'flash'>): Promise<string> {
  const html = await layout(c.user, { ...opts, flash: c.flash });
  // Semua form POST di halaman kecuali form yang sudah memiliki _csrf disisipkan token.
  return injectCsrf(html, c.csrf);
}

function injectCsrf(html: string, csrf: string): string {
  // Hanya form method="post" yang belum memiliki input _csrf.
  return html.replace(/<form\b[^>]*>[\s\S]*?<\/form>/gi, (form) => {
    const open = form.match(/^<form\b[^>]*>/i)?.[0] ?? '';
    if (!/method\s*=\s*["']?post/i.test(open)) return form;
    if (form.includes('name="_csrf"')) return form;
    return form.replace(open, `${open}<input type="hidden" name="_csrf" value="${esc(csrf)}">`);
  });
}

export function loginPage(error?: string): string {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Masuk · SIM CV. Satria Kirana (Workshop Sakira)</title>
  <link rel="icon" type="image/webp" href="/static/sakira-logo.webp">
  <link rel="stylesheet" href="/static/app.css">
</head>
<body class="login-body">
  <div class="login-wrap">
    <div class="login-brand">
      <svg class="sak-logo" aria-hidden="true" viewBox="0 0 40 40" fill="currentColor"><path d="M2 4H37L29 13H10L19 22H7L2 17ZM38 36H3L11 27H30L21 18H33L38 23Z"/></svg>
      <div>
        <div class="login-title">Workshop Sakira</div>
        <div class="login-sub">CV. Satria Kirana · Bengkel Las &amp; Konstruksi Baja</div>
      </div>
    </div>
    <div class="card login-card">
      <h1>Masuk ke sistem</h1>
      <p class="muted">Gunakan akun internal yang diberikan Owner/Admin.</p>
      ${error ? `<div class="flash flash-err">${esc(error)}</div>` : ''}
      <form method="post" action="/login" class="stack">
        <label class="field"><span>Username</span>
          <input type="text" name="username" autocomplete="username" required autofocus placeholder="contoh: admin">
        </label>
        <label class="field"><span>Password</span>
          <input type="password" name="password" autocomplete="current-password" required placeholder="••••••••">
        </label>
        <button class="btn btn-primary btn-block" type="submit">Masuk</button>
      </form>
      <p class="small muted" style="margin-top:14px">Lupa password? Hubungi Owner untuk mengatur ulang password melalui menu Pengguna.</p>
    </div>
    <p class="small muted" style="text-align:center;margin-top:12px">Jl. Raya Sukahati No.18a, Cibinong, Bogor · WA +62 859-4400-0054</p>
  </div>
</body>
</html>`;
}

export async function errorPage(user: SessionUser | null, message: string, status = 400): Promise<string> {
  if (!user) {
    return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Galat ${status}</title><link rel="stylesheet" href="/static/app.css"></head>
    <body class="login-body"><div class="card login-card"><h1>${status === 403 ? 'Akses ditolak' : status === 404 ? 'Halaman tidak ditemukan' : 'Terjadi kesalahan'}</h1><p>${esc(message)}</p><p><a href="/login">Kembali ke halaman masuk</a></p></div></body></html>`;
  }
  return layout(user, {
    active: '',
    title: status === 403 ? 'Akses ditolak' : status === 404 ? 'Halaman tidak ditemukan' : 'Terjadi kesalahan',
    body: `<div class="card"><p>${esc(message)}</p><p><a class="btn" href="/dashboard">Kembali ke Dashboard</a></p></div>`,
  });
}

/** Halaman cetak dokumen (penawaran, invoice, PO, BAST) tanpa sidebar. */
export function docPage(title: string, body: string, opts: { backUrl?: string; extraToolbar?: string } = {}): string {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <link rel="icon" type="image/webp" href="/static/sakira-logo.webp">
  <link rel="stylesheet" href="/static/app.css">
  <script src="/static/app.js" defer></script>
</head>
<body class="doc-body">
  <div class="doc-toolbar">
    <div class="note">${opts.backUrl ? `<a href="${esc(opts.backUrl)}">← Kembali</a> · ` : ''}Gunakan tombol cetak untuk menyimpan sebagai PDF.</div>
    <div class="btn-row">${opts.extraToolbar ?? ''}<button class="btn btn-primary" type="button" data-print>Cetak / Simpan PDF</button></div>
  </div>
  ${body}
</body>
</html>`;
}
