import { can } from '../auth';
/** Modul master data: pelanggan, supplier, item/material, upah, gudang. */
import type { Route, Ctx } from '../ctx';
import { inputMoney, inputNum, inputTrim } from '../ctx';
import { query } from '../../lib/db';
import { recordAudit, humanAudit } from '../../lib/audit';
import { waLink } from '../../lib/wa';
import { toCsv } from '../../lib/csv';
import { badge, card, field, page, pill, table } from '../ui';
import { esc, flashRedirect, formatQty, rupiah, sendCsv, sendHtml, todayIso } from '../http';

const CATEGORY_LABEL: Record<string, string> = {
  material: 'Material',
  jasa: 'Jasa / Pekerjaan',
  upah: 'Upah',
  consumable: 'Consumable',
  lainnya: 'Lainnya',
};

function catLabel(cat: string): string {
  return CATEGORY_LABEL[cat] ?? cat;
}

/* ============================== PELANGGAN ============================== */

async function customersPage(c: Ctx, editId?: string): Promise<void> {
  const q = (c.query.get('q') ?? '').trim();
  const params: unknown[] = [];
  let where = '';
  if (q) {
    params.push(`%${q}%`);
    where = `WHERE c.company_name ILIKE $1 OR c.contact_person ILIKE $1 OR c.phone ILIKE $1 OR c.email ILIKE $1`;
  }
  const list = await query(
    `SELECT c.*, (SELECT count(*) FROM projects p WHERE p.customer_id = c.id) AS project_count,
            (SELECT count(*) FROM invoices i JOIN projects p ON p.id = i.project_id WHERE p.customer_id = c.id) AS invoice_count
     FROM customers c ${where} ORDER BY c.is_active DESC, c.company_name LIMIT 200`,
    params
  );
  let editing: Record<string, unknown> | null = null;
  if (editId) {
    const r = await query(`SELECT * FROM customers WHERE id = $1`, [editId]);
    editing = r.rows[0] ?? null;
    if (!editing) throw new Error('Pelanggan tidak ditemukan.');
  }
  const e = (k: string) => esc(editing?.[k] ?? '');

  const form = editing
    ? `<form method="post" action="/customers/${esc(editId)}" class="stack">
        ${field('Nama perusahaan / pelanggan *', `<input type="text" name="company_name" required value="${e('company_name')}">`)}
        <div class="grid-2">${field('Kontak (nama)', `<input type="text" name="contact_person" value="${e('contact_person')}">`)}${field('Telepon / WhatsApp', `<input type="text" name="phone" value="${e('phone')}" placeholder="0812xxxxxxxx">`)}</div>
        <div class="grid-2">${field('Email', `<input type="email" name="email" value="${e('email')}">`)}${field('NPWP', `<input type="text" name="tax_id" value="${e('tax_id')}">`)}</div>
        ${field('Alamat', `<textarea name="address" rows="2">${e('address')}</textarea>`)}
        ${field('Catatan', `<textarea name="notes" rows="2">${e('notes')}</textarea>`)}
        <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Perubahan</button><a class="btn" href="/customers">Batal</a></div>
      </form>`
    : '';

  const rows = list.rows.map((r) => [
    editing && editId === r.id
      ? `<strong>${esc(r.company_name)}</strong>`
      : `<a href="/customers/${esc(r.id)}"><strong>${esc(r.company_name)}</strong></a>`,
    `${esc(r.contact_person ?? '—')}<br><span class="small muted">${esc(r.phone ?? '')}</span>`,
    `<span class="small">${esc(r.email ?? '—')}</span>`,
    `<span class="small">${Number(r.project_count)} proyek · ${Number(r.invoice_count)} invoice</span>`,
    r.is_active ? badge('active') : badge('cancelled'),
    `<span class="btn-row"><a class="btn btn-sm" href="/customers/${esc(r.id)}">${can(c.user,'master:manage')?'Edit':'Detail'}</a>${r.phone ? `<a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(waLink(r.phone, `Halo ${r.contact_person ?? r.company_name}, kami dari CV. Satria Kirana (Workshop Sakira).`))}">WA</a>` : ''}</span>`,
  ]);

  const addForm = `<details${editId ? '' : ' open'}><summary><strong>+ Tambah Pelanggan Baru</strong></summary>
    <form method="post" action="/customers" class="stack" style="margin-top:12px">
      ${field('Nama perusahaan / pelanggan *', '<input type="text" name="company_name" required placeholder="PT Contoh Jaya">')}
      <div class="grid-3">${field('Kontak', '<input type="text" name="contact_person" placeholder="Bpk. ...">')}${field('Telepon / WA', '<input type="text" name="phone" placeholder="0812xxxxxxxx">')}${field('Email', '<input type="email" name="email">')}</div>
      <div class="grid-2">${field('NPWP', '<input type="text" name="tax_id">')}${field('Alamat', '<input type="text" name="address">')}</div>
      <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Pelanggan</button></div>
    </form></details>`;

  let related = '';
  if (editing) {
    const projects = await query(
      `SELECT p.id, p.project_code, p.name, p.status, p.contract_value_total,
              (SELECT count(*) FROM invoices i WHERE i.project_id = p.id) AS invoice_count
       FROM projects p WHERE p.customer_id = $1 ORDER BY p.created_at DESC`,
      [editId]
    );
    const projRows = projects.rows.map((p) => [
      `<a href="/projects/${esc(p.id)}">${esc(p.project_code)} — ${esc(p.name)}</a>`,
      badge(p.status),
      `<span class="num">${rupiah(p.contract_value_total)}</span>`,
      String(p.invoice_count),
    ]);
    related = card(`Proyek Pelanggan`, table(['Proyek', 'Status', '#Nilai Kontrak', '#Invoice'], projRows, 'Belum ada proyek untuk pelanggan ini.'), { flush: true });
  }

  const body = `
    <div class="card-head">
      <form method="get" action="/customers" class="convert-form"><input type="search" name="q" value="${esc(q)}" placeholder="Cari nama, kontak, telepon, email…"><button class="btn" type="submit">Cari</button></form>
      <a class="btn btn-sm" href="/customers?export=csv">Ekspor CSV</a>
    </div>
    ${can(c.user,'master:manage') ? card('', `${addForm}${editId ? `<hr style="border:none;border-top:1px solid var(--line);margin:16px 0"><h3>Edit: ${esc(editing?.company_name)}</h3>${form}` : ''}`) : ''}
    ${related}
    ${card('Daftar Pelanggan', table(['Pelanggan', 'Kontak', 'Email', 'Relasi', 'Status', 'Aksi'], rows, 'Belum ada pelanggan'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'customers', title: 'Pelanggan', subtitle: 'Master data pelanggan CV. Satria Kirana.', body }));
}

/* ============================== SUPPLIER ============================== */

async function suppliersPage(c: Ctx, editId?: string): Promise<void> {
  const list = await query(
    `SELECT s.*, (SELECT count(*) FROM purchase_orders po WHERE po.supplier_id = s.id) AS po_count,
            (SELECT count(*) FROM supplier_invoices si WHERE si.supplier_id = s.id) AS si_count
     FROM suppliers s ORDER BY s.is_active DESC, s.company_name`
  );
  let editing: Record<string, unknown> | null = null;
  if (editId) {
    const r = await query(`SELECT * FROM suppliers WHERE id = $1`, [editId]);
    editing = r.rows[0] ?? null;
    if (!editing) throw new Error('Supplier tidak ditemukan.');
  }
  const e = (k: string) => esc(editing?.[k] ?? '');

  const rows = list.rows.map((r) => [
    `<a href="/suppliers/${esc(r.id)}"><strong>${esc(r.company_name)}</strong></a>`,
    `${esc(r.contact_person ?? '—')}<br><span class="small muted">${esc(r.phone ?? '')}</span>`,
    `<span class="small">${esc(r.email ?? '—')}</span>`,
    `<span class="small">${Number(r.po_count)} PO · ${Number(r.si_count)} faktur</span>`,
    r.is_active ? badge('active') : badge('cancelled'),
    `<span class="btn-row"><a class="btn btn-sm" href="/suppliers/${esc(r.id)}">${can(c.user,'master:manage')?'Edit':'Detail'}</a>${r.phone ? `<a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(waLink(r.phone, 'Halo, kami dari CV. Satria Kirana (Workshop Sakira).'))}">WA</a>` : ''}</span>`,
  ]);

  const form = editing
    ? `<form method="post" action="/suppliers/${esc(editId)}" class="stack">
        ${field('Nama supplier *', `<input type="text" name="company_name" required value="${e('company_name')}">`)}
        <div class="grid-2">${field('Kontak', `<input type="text" name="contact_person" value="${e('contact_person')}">`)}${field('Telepon / WA', `<input type="text" name="phone" value="${e('phone')}">`)}</div>
        <div class="grid-2">${field('Email', `<input type="email" name="email" value="${e('email')}">`)}${field('NPWP', `<input type="text" name="tax_id" value="${e('tax_id')}">`)}</div>
        <div class="grid-2">${field('Nama bank', `<input type="text" name="bank_name" value="${e('bank_name')}">`)}${field('No. rekening', `<input type="text" name="bank_account" value="${e('bank_account')}">`)}</div>
        ${field('Alamat', `<textarea name="address" rows="2">${e('address')}</textarea>`)}
        ${field('Catatan', `<textarea name="notes" rows="2">${e('notes')}</textarea>`)}
        <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Perubahan</button><a class="btn" href="/suppliers">Batal</a></div>
      </form>`
    : '';

  const addForm = `<details${editId ? '' : ' open'}><summary><strong>+ Tambah Supplier Baru</strong></summary>
    <form method="post" action="/suppliers" class="stack" style="margin-top:12px">
      ${field('Nama supplier *', '<input type="text" name="company_name" required placeholder="PT Baja ...">')}
      <div class="grid-3">${field('Kontak', '<input type="text" name="contact_person">')}${field('Telepon / WA', '<input type="text" name="phone">')}${field('Email', '<input type="email" name="email">')}</div>
      <div class="grid-3">${field('Nama bank', '<input type="text" name="bank_name">')}${field('No. rekening', '<input type="text" name="bank_account">')}${field('NPWP', '<input type="text" name="tax_id">')}</div>
      ${field('Alamat', '<input type="text" name="address">')}
      <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Supplier</button></div>
    </form></details>`;

  const body = `
    ${can(c.user,'master:manage') ? card('', `${addForm}${editId ? `<hr style="border:none;border-top:1px solid var(--line);margin:16px 0"><h3>Edit: ${esc(editing?.company_name)}</h3>${form}` : ''}`) : ''}
    ${card('Daftar Supplier', table(['Supplier', 'Kontak', 'Email', 'Relasi', 'Status', 'Aksi'], rows, 'Belum ada supplier'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'suppliers', title: 'Supplier', subtitle: 'Master data pemasok material & jasa.', body }));
}

/* ============================== ITEM / MATERIAL ============================== */

async function itemsPage(c: Ctx, editId?: string): Promise<void> {
  const q = (c.query.get('q') ?? '').trim();
  const cat = c.query.get('cat') ?? '';
  const params: unknown[] = [];
  const conds: string[] = [];
  if (q) {
    params.push(`%${q}%`);
    conds.push(`(code ILIKE $${params.length} OR name ILIKE $${params.length})`);
  }
  if (cat) {
    params.push(cat);
    conds.push(`category = $${params.length}`);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const list = await query(`SELECT * FROM items ${where} ORDER BY is_active DESC, category, code LIMIT 500`, params);

  if (c.query.get('export') === 'csv') {
    const canSeeCost = c.user.roles.some(role => ['owner','estimator','finance','akuntan'].includes(role));
    const canSeeSellingPrice = c.user.roles.some(role => ['owner','sales','estimator','finance','akuntan'].includes(role));
    const headers = ['Kode', 'Nama', 'Kategori', 'Satuan', 'Berat (kg)', ...(canSeeCost ? ['Harga Pokok'] : []), ...(canSeeSellingPrice ? ['Harga Standar'] : []), 'Min Stok', 'Aktif'];
    const csv = toCsv(
      headers,
      list.rows.map((r) => [r.code, r.name, catLabel(r.category), r.unit, r.weight_kg ?? '', ...(canSeeCost ? [r.cost_price ?? ''] : []), ...(canSeeSellingPrice ? [r.standard_price ?? ''] : []), r.min_stock, r.is_active ? 'Ya' : 'Tidak'])
    );
    sendCsv(c.res, `master-item-${todayIso()}.csv`, csv);
    return;
  }

  let editing: Record<string, unknown> | null = null;
  if (editId) {
    const r = await query(`SELECT * FROM items WHERE id = $1`, [editId]);
    editing = r.rows[0] ?? null;
    if (!editing) throw new Error('Item tidak ditemukan.');
  }
  const e = (k: string) => esc(editing?.[k] ?? '');

  const catOptions = (selected: string) =>
    Object.entries(CATEGORY_LABEL)
      .map(([k, v]) => `<option value="${k}"${k === selected ? ' selected' : ''}>${esc(v)}</option>`)
      .join('');

  const canSeeCost = c.user.roles.some(role => ['owner','estimator','finance','akuntan'].includes(role));
  const canSeeSellingPrice = c.user.roles.some(role => ['owner','sales','estimator','finance','akuntan'].includes(role));

  const rows = list.rows.map((r) => [
    `<code>${esc(r.code)}</code>`,
    `<a href="/items/${esc(r.id)}">${esc(r.name)}</a>${r.notes ? `<br><span class="small muted">${esc(String(r.notes).slice(0, 80))}</span>` : ''}`,
    `<span class="small">${esc(catLabel(r.category))}</span>`,
    esc(r.unit),
    r.weight_kg != null ? `<span class="num">${formatQty(r.weight_kg)}</span>` : '—',
    ...(canSeeCost ? [r.cost_price != null ? `<span class="num">${rupiah(r.cost_price)}</span>` : '—'] : []),
    ...(canSeeSellingPrice ? [r.standard_price != null ? `<span class="num">${rupiah(r.standard_price)}</span>` : '—'] : []),
    r.is_active ? badge('active') : badge('cancelled'),
  ]);

  const editForm = editing
    ? `<form method="post" action="/items/${esc(editId)}" class="stack">
        <div class="grid-2">${field('Kode *', `<input type="text" name="code" required value="${e('code')}">`)}${field('Nama *', `<input type="text" name="name" required value="${e('name')}">`)}</div>
        <div class="grid-3">${field('Kategori', `<select name="category">${catOptions(String(editing.category ?? 'material'))}</select>`)}${field('Satuan *', `<input type="text" name="unit" required value="${e('unit')}">`)}${field('Berat (kg/unit)', `<input type="number" name="weight_kg" step="0.01" min="0" value="${e('weight_kg')}">`)}</div>
        ${canSeeCost || canSeeSellingPrice ? `<div class="grid-3">${canSeeCost ? field('Harga pokok standar (Rp)', `<input type="number" name="cost_price" min="0" step="1" value="${e('cost_price')}">`) : ''}${canSeeSellingPrice ? field('Harga jual / acuan (Rp)', `<input type="number" name="standard_price" min="0" step="1" value="${e('standard_price')}">`) : ''}${field('Stok minimum', `<input type="number" name="min_stock" min="0" step="0.001" value="${e('min_stock')}">`)}</div>` : field('Stok minimum', `<input type="number" name="min_stock" min="0" step="0.001" value="${e('min_stock')}">`)}
        ${field('Catatan / spesifikasi', `<textarea name="notes" rows="2">${e('notes')}</textarea>`)}
        <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Perubahan</button><a class="btn" href="/items">Batal</a>${editing.is_active ? '' : ''}</div>
      </form>`
    : '';

  const addForm = `<details${editId ? '' : ' open'}><summary><strong>+ Tambah Item Baru</strong></summary>
    <form method="post" action="/items" class="stack" style="margin-top:12px">
      <div class="grid-2">${field('Kode *', '<input type="text" name="code" required placeholder="mis. CNP12523">')}${field('Nama *', '<input type="text" name="name" required placeholder="CNP 125x50x20x2,3">')}</div>
      <div class="grid-3">${field('Kategori', `<select name="category">${catOptions('material')}</select>`)}${field('Satuan *', '<input type="text" name="unit" required placeholder="kg / btg / m2 / titik">')}${field('Berat (kg/unit)', '<input type="number" name="weight_kg" step="0.01" min="0">')}</div>
      ${canSeeCost || canSeeSellingPrice ? `<div class="grid-3">${canSeeCost ? field('Harga pokok standar (Rp)', '<input type="number" name="cost_price" min="0" step="1">') : ''}${canSeeSellingPrice ? field('Harga jual / acuan (Rp)', '<input type="number" name="standard_price" min="0" step="1">') : ''}${field('Stok minimum', '<input type="number" name="min_stock" min="0" step="0.001">')}</div>` : field('Stok minimum', '<input type="number" name="min_stock" min="0" step="0.001">')}
      ${field('Catatan / spesifikasi', '<input type="text" name="notes">')}
      <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Item</button></div>
    </form></details>`;

  const catFilter = `<form method="get" action="/items" class="convert-form">
      <input type="search" name="q" value="${esc(q)}" placeholder="Cari kode atau nama item…">
      <select name="cat"><option value="">Semua kategori</option>${Object.entries(CATEGORY_LABEL).map(([k, v]) => `<option value="${k}"${k === cat ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>
      <button class="btn" type="submit">Filter</button>
      <a class="btn btn-sm" href="/items?export=csv">Ekspor CSV</a>
    </form>`;

  const body = `
    ${can(c.user,'master:manage') ? card('', `${addForm}${editId ? `<hr style="border:none;border-top:1px solid var(--line);margin:16px 0"><h3>Edit Item: ${esc(editing?.code)}</h3>${editForm}` : ''}`) : ''}
    <div class="card-head">${catFilter}<span class="small muted">${list.rowCount} item</span></div>
    ${card('Daftar Item & Material', table(['Kode', 'Nama', 'Kategori', 'Satuan', '#Berat', ...(canSeeCost ? ['#Harga Pokok'] : []), ...(canSeeSellingPrice ? ['#Harga Standar'] : []), 'Status'], rows, 'Belum ada item'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'items', title: 'Item & Material', subtitle: 'Master material, jasa, upah, dan consumable. Harga pokok dipakai untuk estimasi & pengadaan.', body }));
}

/* ============================== UPAH ============================== */

async function laborRatesPage(c: Ctx, editId?: string): Promise<void> {
  const list = await query(`SELECT * FROM labor_rates ORDER BY is_active DESC, role_name`);
  let editing: Record<string, unknown> | null = null;
  if (editId) {
    const r = await query(`SELECT * FROM labor_rates WHERE id = $1`, [editId]);
    editing = r.rows[0] ?? null;
    if (!editing) throw new Error('Data upah tidak ditemukan.');
  }
  const rows = list.rows.map((r) => [
    `<a href="/labor-rates/${esc(r.id)}"><strong>${esc(r.role_name)}</strong></a>`,
    `<span class="num">${rupiah(r.rate_per_day)}</span>`,
    `<span class="small">${esc(r.notes ?? '—')}</span>`,
    r.is_active ? badge('active') : badge('cancelled'),
  ]);
  const form = editing
    ? `<form method="post" action="/labor-rates/${esc(editId)}" class="stack">
        ${field('Nama peran / jabatan *', `<input type="text" name="role_name" required value="${esc(editing.role_name)}">`)}
        ${field('Upah per hari (Rp) *', `<input type="number" name="rate_per_day" required min="0" value="${esc(editing.rate_per_day)}">`)}
        ${field('Catatan', `<input type="text" name="notes" value="${esc(editing.notes ?? '')}">`)}
        <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Perubahan</button><a class="btn" href="/labor-rates">Batal</a></div>
      </form>`
    : '';
  const body = `
    ${can(c.user,'master:manage') ? `    <div class="grid-2">
      <section class="card"><h2>+ Tambah Peran Tenaga Kerja</h2>
        <form method="post" action="/labor-rates" class="stack">
          ${field('Nama peran *', '<input type="text" name="role_name" required placeholder="Fitter / Welder / Helper / Rigger">')}
          ${field('Upah per hari (Rp) *', '<input type="number" name="rate_per_day" required min="0" step="1" placeholder="250000">')}
          ${field('Catatan', '<input type="text" name="notes">')}
          <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan</button></div>
        </form>
      </section>
      ${editing ? `<section class="card"><h2>Edit: ${esc(editing.role_name)}</h2>${form}</section>` : `<section class="card"><h2>Catatan</h2><p class="small muted">Tarif upah per hari (OH) dipakai pada estimasi (cost build-up) dan saat mencatat log tenaga kerja aktual di work order. Setiap perubahan tercatat di jejak audit.</p></section>`}
    </div>
` : ''}
    ${card('Tarif Upah', table(['Peran', '#Upah / Hari', 'Catatan', 'Status'], rows, 'Belum ada tarif upah'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'labor-rates', title: 'Upah Tenaga Kerja', subtitle: 'Tarif harian per peran untuk estimasi dan biaya aktual proyek.', body }));
}

/* ============================== GUDANG ============================== */

async function warehousesPage(c: Ctx): Promise<void> {
  const list = await query(
    `SELECT w.*, (SELECT count(*) FROM stock_moves sm WHERE sm.warehouse_id = w.id) AS move_count FROM warehouses w ORDER BY w.is_active DESC, w.code`
  );
  const rows = list.rows.map((r) => [
    `<code>${esc(r.code)}</code>`,
    `<strong>${esc(r.name)}</strong>`,
    esc(r.location ?? '—'),
    r.is_site ? 'Lokasi proyek' : 'Gudang',
    String(r.move_count),
    r.is_active ? badge('active') : badge('cancelled'),
  ]);
  const body = `
    ${can(c.user,'master:manage') ? `    <section class="card"><h2>+ Tambah Gudang</h2>
      <form method="post" action="/warehouses" class="stack">
        <div class="grid-3">${field('Kode *', '<input type="text" name="code" required placeholder="GDG-2">')}${field('Nama *', '<input type="text" name="name" required placeholder="Gudang Material Site">')}${field('Lokasi', '<input type="text" name="location">')}</div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Gudang</button></div>
      </form>
    </section>
` : ''}
    ${card('Daftar Gudang', table(['Kode', 'Nama', 'Lokasi', '#Mutasi', 'Status'], rows, 'Belum ada gudang'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'warehouses', title: 'Gudang', subtitle: 'Lokasi penyimpanan persediaan material.', body }));
}

/* ============================== ROUTES ============================== */

async function auditMaster(c: Ctx, action: string, entityType: string, entityId: string, newValues: Record<string, unknown>): Promise<void> {
  await recordAudit(humanAudit(c.user, action, entityType, entityId, { newValues, ipAddress: c.ip, userAgent: c.ua }));
}

export const masterRoutes: Route[] = [
  // --- Pelanggan ---
  { method: 'GET', path: '/customers', handler: async (c) => {
      if (c.query.get('export') === 'csv') {
        const r = await query(`SELECT * FROM customers ORDER BY company_name`);
        sendCsv(c.res, `pelanggan-${todayIso()}.csv`, toCsv(['Nama', 'Kontak', 'Telepon', 'Email', 'NPWP', 'Alamat', 'Aktif'], r.rows.map((x) => [x.company_name, x.contact_person, x.phone, x.email, x.tax_id, x.address, x.is_active ? 'Ya' : 'Tidak'])));
        return;
      }
      await customersPage(c);
    } },
  { method: 'GET', path: '/customers/:id', handler: (c) => customersPage(c, c.params.id) },
  { method: 'POST', path: '/customers', perm: 'master:manage', handler: async (c) => {
      const name = inputTrim(c, 'company_name');
      if (!name) throw new Error('Nama pelanggan wajib diisi.');
      const r = await query(
        `INSERT INTO customers (company_name, contact_person, phone, email, address, tax_id, notes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [name, inputTrim(c, 'contact_person') || null, inputTrim(c, 'phone') || null, inputTrim(c, 'email') || null, inputTrim(c, 'address') || null, inputTrim(c, 'tax_id') || null, inputTrim(c, 'notes') || null]
      );
      await auditMaster(c, 'create_customer', 'customer', r.rows[0].id, { company_name: name });
      flashRedirect(c.res, `/customers/${r.rows[0].id}`, 'Pelanggan berhasil ditambahkan.', 'ok');
    } },
  { method: 'POST', path: '/customers/:id', perm: 'master:manage', handler: async (c) => {
      const name = inputTrim(c, 'company_name');
      if (!name) throw new Error('Nama pelanggan wajib diisi.');
      await query(
        `UPDATE customers SET company_name=$2, contact_person=$3, phone=$4, email=$5, address=$6, tax_id=$7, notes=$8 WHERE id=$1`,
        [c.params.id, name, inputTrim(c, 'contact_person') || null, inputTrim(c, 'phone') || null, inputTrim(c, 'email') || null, inputTrim(c, 'address') || null, inputTrim(c, 'tax_id') || null, inputTrim(c, 'notes') || null]
      );
      await auditMaster(c, 'update_customer', 'customer', c.params.id, { company_name: name });
      flashRedirect(c.res, `/customers/${c.params.id}`, 'Data pelanggan diperbarui.', 'ok');
    } },

  // --- Supplier ---
  { method: 'GET', path: '/suppliers', handler: (c) => suppliersPage(c) },
  { method: 'GET', path: '/suppliers/:id', handler: (c) => suppliersPage(c, c.params.id) },
  { method: 'POST', path: '/suppliers', perm: 'master:manage', handler: async (c) => {
      const name = inputTrim(c, 'company_name');
      if (!name) throw new Error('Nama supplier wajib diisi.');
      const r = await query(
        `INSERT INTO suppliers (company_name, contact_person, phone, email, address, tax_id, bank_name, bank_account, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [name, inputTrim(c, 'contact_person') || null, inputTrim(c, 'phone') || null, inputTrim(c, 'email') || null, inputTrim(c, 'address') || null, inputTrim(c, 'tax_id') || null, inputTrim(c, 'bank_name') || null, inputTrim(c, 'bank_account') || null, inputTrim(c, 'notes') || null]
      );
      await auditMaster(c, 'create_supplier', 'supplier', r.rows[0].id, { company_name: name });
      flashRedirect(c.res, `/suppliers/${r.rows[0].id}`, 'Supplier berhasil ditambahkan.', 'ok');
    } },
  { method: 'POST', path: '/suppliers/:id', perm: 'master:manage', handler: async (c) => {
      const name = inputTrim(c, 'company_name');
      if (!name) throw new Error('Nama supplier wajib diisi.');
      await query(
        `UPDATE suppliers SET company_name=$2, contact_person=$3, phone=$4, email=$5, address=$6, tax_id=$7, bank_name=$8, bank_account=$9, notes=$10 WHERE id=$1`,
        [c.params.id, name, inputTrim(c, 'contact_person') || null, inputTrim(c, 'phone') || null, inputTrim(c, 'email') || null, inputTrim(c, 'address') || null, inputTrim(c, 'tax_id') || null, inputTrim(c, 'bank_name') || null, inputTrim(c, 'bank_account') || null, inputTrim(c, 'notes') || null]
      );
      await auditMaster(c, 'update_supplier', 'supplier', c.params.id, { company_name: name });
      flashRedirect(c.res, `/suppliers/${c.params.id}`, 'Data supplier diperbarui.', 'ok');
    } },

  // --- Item ---
  { method: 'GET', path: '/items', handler: (c) => itemsPage(c) },
  { method: 'GET', path: '/items/:id', handler: (c) => itemsPage(c, c.params.id) },
  { method: 'POST', path: '/items', perm: 'master:manage', handler: async (c) => {
      const code = inputTrim(c, 'code').toUpperCase();
      const name = inputTrim(c, 'name');
      const unit = inputTrim(c, 'unit');
      if (!code || !name || !unit) throw new Error('Kode, nama, dan satuan wajib diisi.');
      const dup = await query(`SELECT id FROM items WHERE upper(code) = $1`, [code]);
      if (dup.rows[0]) throw new Error(`Kode item ${code} sudah terdaftar.`);
      const category = inputTrim(c, 'category', 'material');
      const r = await query(
        `INSERT INTO items (code, name, unit, category, standard_price, cost_price, weight_kg, min_stock, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [code, name, unit, category, inputMoney(c, 'standard_price') || null, inputMoney(c, 'cost_price') || null, inputNum(c, 'weight_kg') || null, inputNum(c, 'min_stock'), inputTrim(c, 'notes') || null]
      );
      await auditMaster(c, 'create_item', 'item', r.rows[0].id, { code, name });
      flashRedirect(c.res, `/items/${r.rows[0].id}`, `Item ${code} ditambahkan.`, 'ok');
    } },
  { method: 'POST', path: '/items/:id', perm: 'master:manage', handler: async (c) => {
      const code = inputTrim(c, 'code').toUpperCase();
      const name = inputTrim(c, 'name');
      const unit = inputTrim(c, 'unit');
      if (!code || !name || !unit) throw new Error('Kode, nama, dan satuan wajib diisi.');
      const dup = await query(`SELECT id FROM items WHERE upper(code) = $1 AND id <> $2`, [code, c.params.id]);
      if (dup.rows[0]) throw new Error(`Kode item ${code} sudah dipakai item lain.`);
      const canSeeCost = c.user.roles.some(role => ['owner','estimator','finance','akuntan'].includes(role));
      const canSeeSellingPrice = c.user.roles.some(role => ['owner','sales','estimator','finance','akuntan'].includes(role));
      await query(
        `UPDATE items SET code=$2, name=$3, unit=$4, category=$5,
          standard_price=CASE WHEN $11 THEN $6 ELSE standard_price END,
          cost_price=CASE WHEN $12 THEN $7 ELSE cost_price END,
          weight_kg=$8, min_stock=$9, notes=$10 WHERE id=$1`,
        [c.params.id, code, name, unit, inputTrim(c, 'category', 'material'), inputMoney(c, 'standard_price') || null, inputMoney(c, 'cost_price') || null, inputNum(c, 'weight_kg') || null, inputNum(c, 'min_stock'), inputTrim(c, 'notes') || null, canSeeSellingPrice, canSeeCost]
      );
      await auditMaster(c, 'update_item', 'item', c.params.id, { code, name });
      flashRedirect(c.res, `/items/${c.params.id}`, 'Item diperbarui.', 'ok');
    } },
  { method: 'POST', path: '/items/:id/toggle', perm: 'master:manage', handler: async (c) => {
      const r = await query(`UPDATE items SET is_active = NOT is_active WHERE id = $1 RETURNING is_active`, [c.params.id]);
      if (!r.rows[0]) throw new Error('Item tidak ditemukan.');
      await auditMaster(c, 'toggle_item', 'item', c.params.id, { is_active: r.rows[0].is_active });
      flashRedirect(c.res, `/items/${c.params.id}`, r.rows[0].is_active ? 'Item diaktifkan.' : 'Item dinonaktifkan.', 'ok');
    } },

  // --- Upah ---
  { method: 'GET', path: '/labor-rates', handler: (c) => laborRatesPage(c) },
  { method: 'GET', path: '/labor-rates/:id', handler: (c) => laborRatesPage(c, c.params.id) },
  { method: 'POST', path: '/labor-rates', perm: 'master:manage', handler: async (c) => {
      const role = inputTrim(c, 'role_name');
      const rate = inputMoney(c, 'rate_per_day');
      if (!role) throw new Error('Nama peran wajib diisi.');
      if (rate <= 0) throw new Error('Upah per hari harus lebih dari 0.');
      const dup = await query(`SELECT id FROM labor_rates WHERE lower(role_name) = lower($1)`, [role]);
      if (dup.rows[0]) throw new Error(`Peran ${role} sudah ada.`);
      const r = await query(`INSERT INTO labor_rates (role_name, rate_per_day, notes) VALUES ($1,$2,$3) RETURNING id`, [role, rate, inputTrim(c, 'notes') || null]);
      await auditMaster(c, 'create_labor_rate', 'labor_rate', r.rows[0].id, { role_name: role, rate_per_day: rate });
      flashRedirect(c.res, '/labor-rates', `Tarif upah ${role} ditambahkan.`, 'ok');
    } },
  { method: 'POST', path: '/labor-rates/:id', perm: 'master:manage', handler: async (c) => {
      const role = inputTrim(c, 'role_name');
      const rate = inputMoney(c, 'rate_per_day');
      if (!role) throw new Error('Nama peran wajib diisi.');
      if (rate <= 0) throw new Error('Upah per hari harus lebih dari 0.');
      await query(`UPDATE labor_rates SET role_name=$2, rate_per_day=$3, notes=$4 WHERE id=$1`, [c.params.id, role, rate, inputTrim(c, 'notes') || null]);
      await auditMaster(c, 'update_labor_rate', 'labor_rate', c.params.id, { role_name: role, rate_per_day: rate });
      flashRedirect(c.res, '/labor-rates', 'Tarif upah diperbarui.', 'ok');
    } },

  // --- Gudang ---
  { method: 'GET', path: '/warehouses', handler: (c) => warehousesPage(c) },
  { method: 'POST', path: '/warehouses', perm: 'master:manage', handler: async (c) => {
      const code = inputTrim(c, 'code').toUpperCase();
      const name = inputTrim(c, 'name');
      if (!code || !name) throw new Error('Kode dan nama gudang wajib diisi.');
      const dup = await query(`SELECT id FROM warehouses WHERE upper(code) = $1`, [code]);
      if (dup.rows[0]) throw new Error(`Kode gudang ${code} sudah ada.`);
      const r = await query(`INSERT INTO warehouses (code, name, location) VALUES ($1,$2,$3) RETURNING id`, [code, name, inputTrim(c, 'location') || null]);
      await auditMaster(c, 'create_warehouse', 'warehouse', r.rows[0].id, { code, name });
      flashRedirect(c.res, '/warehouses', 'Gudang ditambahkan.', 'ok');
    } },
];

export { pill };
