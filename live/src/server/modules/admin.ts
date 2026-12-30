/** Modul administrasi: pengguna & peran, pengaturan perusahaan, log email, jejak audit. */
import type { Route, Ctx } from '../ctx';
import { input, inputNum, inputTrim } from '../ctx';
import { query, withTx } from '../../lib/db';
import { hashPassword, validatePasswordStrength, generatePassword } from '../../lib/password';
import { recordAudit, humanAudit } from '../../lib/audit';
import { getSettings, saveSettings, invalidateSettingsCache, appUrl, type CompanySettings } from '../../lib/config';
import { smtpConfigured } from '../../lib/mailer';
import { listBankAccounts, validateBankAccount } from '../../lib/company-banks';
import { ALL_PERMISSIONS, PERMISSIONS, primaryRole, roleLabel, type Permission } from '../auth';
import { menuFor, badge, card, field, infoList, page, postButton, table } from '../ui';
import { esc, flashRedirect, formatDateTime, sendHtml } from '../http';

async function revealPassword(c: Ctx, title: string, username: string, password: string, note: string): Promise<void> {
  const body = `
    <section class="card">
      <h2>${esc(title)}</h2>
      <div class="callout callout-warn">Password ini hanya ditampilkan SATU KALI. Salin dan serahkan kepada pemilik akun melalui jalur aman. Pengguna wajib menggantinya saat pertama kali masuk.</div>
      ${infoList([
        ['Username', `<code>${esc(username)}</code>`],
        ['Password sementara', `<code style="font-size:1.05rem"><strong>${esc(password)}</strong></code>`],
      ])}
      <p class="small muted" style="margin-top:10px">${esc(note)}</p>
      <div class="form-actions"><a class="btn btn-primary" href="/admin/users">Kembali ke Daftar Pengguna</a></div>
    </section>`;
  sendHtml(c.res, await page(c, { active: 'users', title: 'Akun Pengguna', body }));
}

async function usersListPage(c: Ctx): Promise<void> {
  const users = await query(
    `SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.must_change_password, u.last_login_at, u.locked_until,
            COALESCE(array_agg(r.code ORDER BY r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles
     FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id LEFT JOIN roles r ON r.id = ur.role_id
     GROUP BY u.id ORDER BY u.is_active DESC, u.username`
  );
  const roleOptions = (await query<{ code: string; name: string }>(`SELECT code, name FROM roles ORDER BY name`)).rows;
  const rows = users.rows.map((u) => [
    `<a href="/admin/users/${esc(u.id)}"><strong>${esc(u.username)}</strong></a><br><span class="small muted">${esc(u.email)}</span>`,
    esc(u.full_name),
    (u.roles as string[]).map((r) => `<span class="badge badge-muted">${esc(roleLabel(r))}</span>`).join(' '),
    u.is_active ? badge('active') : badge('cancelled'),
    u.must_change_password ? badge('pending_approval') : '—',
    `<span class="small muted">${u.last_login_at ? formatDateTime(u.last_login_at) : 'Belum pernah'}</span>`,
  ]);
  const body = `
    <section class="card">
      <h2>+ Tambah Pengguna</h2>
      <form method="post" action="/admin/users" class="stack">
        <div class="grid-3">
          ${field('Username *', '<input type="text" name="username" required pattern="[a-zA-Z0-9._-]{3,40}" placeholder="mis. budi.sales">')}
          ${field('Nama lengkap *', '<input type="text" name="full_name" required>')}
          ${field('Email *', '<input type="email" name="email" required>')}
        </div>
        <div class="grid-2">
          ${field('Peran *', `<select name="role" required>${roleOptions.map((r) => `<option value="${esc(r.code)}">${esc(r.name)} (${esc(r.code)})</option>`).join('')}</select>`)}
          ${field('Password (opsional)', '<input type="text" name="password" autocomplete="off" placeholder="Kosongkan agar sistem membuat password acak">', 'Jika diisi: minimal 8 karakter, huruf & angka.')}
        </div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Buat Akun</button></div>
      </form>
      <p class="small muted" style="margin-bottom:0">Satu pengguna dapat memiliki beberapa peran; atur peran tambahan di halaman edit pengguna. Akun baru wajib mengganti password saat pertama masuk.</p>
    </section>
    ${card('Daftar Pengguna', table(['Username / Email', 'Nama', 'Peran', 'Status', 'Password', 'Terakhir Masuk'], rows, 'Belum ada pengguna'), { flush: true })}
    ${card('Akses menu per level', table(['Level','Menu yang dapat dibuka'], roleOptions.map(r => [
      esc(roleLabel(r.code)), menuFor({...c.user, roles:[r.code]}).map(s=>s.items.map(i=>esc(i.label)).join(' · ')).join('<br>')
    ])), {flush:true})}
    <section class="card"><h2>Matriks Hak Akses (RBAC)</h2>
      <div class="table-wrap"><table class="table"><thead><tr><th>Izin</th><th>Peran yang diizinkan</th></tr></thead><tbody>
      ${ALL_PERMISSIONS.map((p: Permission) => `<tr><td><code>${esc(p)}</code></td><td>${PERMISSIONS[p].map((r) => `<span class="badge badge-muted">${esc(roleLabel(r))}</span>`).join(' ')}</td></tr>`).join('')}
      </tbody></table></div></section>`;
  sendHtml(c.res, await page(c, { active: 'users', title: 'Pengguna & Hak Akses', subtitle: 'Kelola akun internal dan peran. Red line (persetujuan harga, PO, pembayaran) hanya untuk peran tertentu.', body }));
}

async function userEditPage(c: Ctx): Promise<void> {
  const r = await query(
    `SELECT u.*, COALESCE(array_agg(r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles
     FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id LEFT JOIN roles r ON r.id = ur.role_id
     WHERE u.id = $1 GROUP BY u.id`,
    [c.params.id]
  );
  const u = r.rows[0];
  if (!u) throw new Error('Pengguna tidak ditemukan.');
  const roles = (await query<{ code: string; name: string }>(`SELECT code, name FROM roles ORDER BY name`)).rows;
  const isSelf = u.id === c.user.id;
  const checks = roles
    .map(
      (role) =>
        `<label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" name="roles" value="${esc(role.code)}" ${(u.roles as string[]).includes(role.code) ? 'checked' : ''} ${isSelf ? 'disabled' : ''}> ${esc(role.name)} <code>${esc(role.code)}</code></label>`
    )
    .join('');
  const body = `
    <p class="crumbs"><a href="/admin/users">← Daftar Pengguna</a></p>
    <div class="grid-2">
      <section class="card">
        <h2>Edit Pengguna: ${esc(u.username)}</h2>
        <form method="post" action="/admin/users/${esc(u.id)}" class="stack">
          <div class="grid-2">${field('Nama lengkap *', `<input type="text" name="full_name" required value="${esc(u.full_name)}">`)}${field('Email *', `<input type="email" name="email" required value="${esc(u.email)}">`)}</div>
          <div class="field"><span>Peran</span><div class="stack" style="gap:6px">${checks}</div>${isSelf ? '<small class="muted">Anda tidak dapat mengubah peran akun sendiri.</small>' : ''}</div>
          <label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" name="is_active" value="1" ${u.is_active ? 'checked' : ''} ${isSelf ? 'disabled' : ''}> Akun aktif</label>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Perubahan</button></div>
        </form>
      </section>
      <section class="card">
        <h2>Keamanan Akun</h2>
        ${infoList([
          ['Username', `<code>${esc(u.username)}</code>`],
          ['Status', u.is_active ? badge('active') : badge('cancelled')],
          ['Wajib ganti password', u.must_change_password ? 'Ya' : 'Tidak'],
          ['Terakhir masuk', u.last_login_at ? formatDateTime(u.last_login_at) : 'Belum pernah'],
          ['Terkunci sampai', u.locked_until && new Date(u.locked_until) > new Date() ? formatDateTime(u.locked_until) : 'Tidak terkunci'],
          ['Dibuat', formatDateTime(u.created_at)],
        ])}
        <form method="post" action="/admin/users/${esc(u.id)}/reset-password" data-confirm="Buat password sementara baru? Sesi aktif pengguna ini akan diakhiri.">
          <div class="form-actions"><button class="btn" type="submit">Reset Password (acak)</button></div>
        </form>
        <p class="small muted">Reset password akan membuat password acak baru yang ditampilkan satu kali, mengakhiri semua sesi pengguna, dan mewajibkan ganti password saat masuk berikutnya.</p>
      </section>
    </div>`;
  sendHtml(c.res, await page(c, { active: 'users', title: `Pengguna: ${u.username}`, body }));
}

async function settingsPage(c: Ctx): Promise<void> {
  const [s, accounts] = await Promise.all([getSettings(true), listBankAccounts()]);
  const v = (k: keyof CompanySettings) => esc(s[k] ?? '');
  const accountRows = accounts.map((a) => [
    `<strong>${esc(a.bank_name)}</strong>${a.is_default ? ' <span class="badge badge-ok">Utama</span>' : ''}${!a.is_active ? ' <span class="badge badge-muted">Nonaktif</span>' : ''}`,
    `<code>${esc(a.account_number)}</code>`,
    esc(a.account_name),
    a.is_active ? `<form method="post" action="/admin/bank-accounts/${esc(a.id)}/update" class="stack">
      <div class="grid-3"><input name="bank_name" aria-label="Nama bank" maxlength="100" required value="${esc(a.bank_name)}">
      <input name="account_number" aria-label="Nomor rekening" maxlength="50" required value="${esc(a.account_number)}">
      <input name="account_name" aria-label="Atas nama" maxlength="120" required value="${esc(a.account_name)}"></div>
      <button class="btn btn-sm" type="submit">Simpan perubahan</button></form>
      <div class="btn-row">
      ${a.is_default ? '' : postButton(c, `/admin/bank-accounts/${a.id}/default`, 'Jadikan utama', { confirm: 'Ganti rekening utama untuk dokumen dan tagihan berikutnya?' })}
      ${postButton(c, `/admin/bank-accounts/${a.id}/delete`, 'Nonaktifkan', { confirm: 'Nonaktifkan rekening ini? Invoice yang telah diterbitkan tetap menggunakan detail rekening aslinya.' })}
      </div>` : 'Riwayat tersimpan',
  ]);
  const body = `
    <form method="post" action="/admin/settings" class="stack-lg">
      <section class="card"><h2>Identitas Perusahaan (tercetak di penawaran, invoice, PO, BAST)</h2>
        <div class="grid-2">
          ${field('Nama perusahaan *', `<input type="text" name="companyName" required value="${v('companyName')}">`)}
          ${field('Nama legal', `<input type="text" name="legalName" value="${v('legalName')}">`)}
          ${field('Tagline', `<input type="text" name="tagline" value="${v('tagline')}">`)}
          ${field('NPWP', `<input type="text" name="npwp" value="${v('npwp')}">`)}
          ${field('Telepon', `<input type="text" name="phone" value="${v('phone')}">`)}
          ${field('Nomor WhatsApp (format 62…)', `<input type="text" name="waNumber" value="${v('waNumber')}">`)}
          ${field('Email', `<input type="email" name="email" value="${v('email')}">`)}
          ${field('Penandatangan', `<input type="text" name="signerName" value="${v('signerName')}">`)}
          ${field('Jabatan penandatangan', `<input type="text" name="signerTitle" value="${v('signerTitle')}">`)}
          ${field('Jam operasional', `<input type="text" name="workingHours" value="${v('workingHours')}">`)}
        </div>
        <div style="margin-top:12px">${field('Alamat', `<textarea name="address" rows="2">${v('address')}</textarea>`)}</div>
      </section>
      <section class="card"><h2>Sub-channel WhatsApp staf</h2>
        <p class="small muted">Pelanggan tetap menerima pesan dari nomor bisnis. Staf dapat membalas dari Kotak Masuk aplikasi atau WhatsApp pribadi yang sudah dipetakan sebagai kontak Internal dan ditautkan ke akun pengguna aktif. Hanya percakapan yang ditugaskan dapat dibalas lewat WhatsApp pribadi.</p>
        <label class="field"><span>Izinkan balasan staf melalui WhatsApp pribadi</span>
          <input type="checkbox" name="waStaffRelayEnabled" value="1" ${s.waStaffRelayEnabled ? 'checked' : ''}></label>
        <p class="small muted">Nonaktif secara default. Sebelum mengaktifkan, tautkan nomor staf di WhatsApp → Kontak ke akun pengguna yang memiliki izin Kotak Masuk.</p>
      </section>
      <section class="card"><h2>Pembayaran & Pajak</h2>
        <div class="grid-3">
          ${field('PPN (%)', `<input type="number" name="ppnRate" step="0.01" min="0" max="100" value="${v('ppnRate')}">`)}
          ${field('PPh 23 dipotong (%)', `<input type="number" name="pphRate" step="0.01" min="0" max="100" value="${v('pphRate')}">`)}
          ${field('Retensi (%)', `<input type="number" name="retentionPercent" step="0.01" min="0" max="100" value="${v('retentionPercent')}">`)}
          ${field('Masa berlaku penawaran (hari)', `<input type="number" name="quoteValidityDays" min="1" max="365" value="${v('quoteValidityDays')}">`)}
          ${field('Tempo pembayaran invoice (hari)', `<input type="number" name="invoiceDueDays" min="0" max="365" value="${v('invoiceDueDays')}">`)}
          ${field('Margin default (%)', `<input type="number" name="defaultMarginPercent" step="0.1" min="0" max="99" value="${v('defaultMarginPercent')}">`)}
          ${field('Overhead default (%)', `<input type="number" name="overheadPercent" step="0.1" min="0" max="100" value="${v('overheadPercent')}">`)}
        </div>
        <div style="margin-top:12px" class="stack">
          ${field('Syarat pembayaran default', `<textarea name="defaultTerms" rows="2">${v('defaultTerms')}</textarea>`)}
          ${field('Pengecualian default penawaran', `<textarea name="quoteExclusions" rows="2">${v('quoteExclusions')}</textarea>`)}
        </div>
      </section>
      <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Pengaturan</button></div>
    </form>
    <section class="card" style="margin-top:18px"><h2>Rekening Perusahaan</h2>
      <p class="small muted">Hanya Owner yang dapat mengubah rekening. Rekening utama digunakan pada dokumen baru; invoice yang telah diterbitkan menyimpan detail rekening saat penerbitan. Nonaktifkan rekening lama untuk menjaga jejak audit.</p>
      ${!accounts.some((a) => a.is_default && a.is_active) ? '<div class="callout callout-warn">Belum ada rekening utama. Tambahkan rekening sebelum menerbitkan invoice.</div>' : ''}
      ${table(['Bank', 'Nomor rekening', 'Atas nama', 'Kontrol'], accountRows, 'Belum ada rekening perusahaan.')}
      <h3>Tambah rekening</h3>
      <form method="post" action="/admin/bank-accounts" class="stack">
        <div class="grid-3">
          ${field('Nama bank *', '<input name="bank_name" required maxlength="100">')}
          ${field('Nomor rekening *', '<input name="account_number" required maxlength="50" inputmode="numeric">')}
          ${field('Atas nama *', '<input name="account_name" required maxlength="120">')}
        </div>
        <button class="btn btn-primary" type="submit">Tambah Rekening</button>
      </form>
    </section>
    <section class="card" style="margin-top:18px"><h2>Konfigurasi Lingkungan (.env)</h2>
      ${infoList([
        ['URL aplikasi (APP_URL)', `<code>${esc(appUrl())}</code>`],
        ['SMTP email', smtpConfigured() ? '<span class="badge badge-ok">Terkonfigurasi</span>' : '<span class="badge badge-warn">Belum dikonfigurasi</span>'],
        ['Pengirim email (MAIL_FROM)', `<code>${esc(process.env.MAIL_FROM ?? '(belum diatur)')}</code>`],
        ['Cookie aman (HTTPS)', process.env.COOKIE_SECURE === 'true' ? 'Ya' : 'Tidak (HTTP LAN)'],
      ])}
      <p class="small muted" style="margin-bottom:0">Pengaturan SMTP dan rahasia aplikasi hanya dapat diubah melalui berkas <code>.env</code> di server, lalu restart layanan. Lihat <code>DEPLOY.md</code> untuk panduan lengkap.</p>
    </section>`;
  sendHtml(c.res, await page(c, { active: 'settings', title: 'Pengaturan', subtitle: 'Identitas perusahaan, pajak, termin, dan konfigurasi default dokumen.', body }));
}

async function emailLogPage(c: Ctx): Promise<void> {
  const r = await query(`SELECT * FROM email_log ORDER BY created_at DESC LIMIT 100`);
  const rows = r.rows.map((e) => [
    `<span class="small muted">${formatDateTime(e.created_at)}</span>`,
    esc(e.to_email),
    `${esc(e.subject)}<details class="history"><summary>Pratinjau</summary><div class="small muted">${esc(e.body_preview ?? '')}</div></details>`,
    e.status === 'sent' ? '<span class="badge badge-ok">Terkirim</span>' : e.status === 'skipped' ? '<span class="badge badge-warn">Dilewati</span>' : '<span class="badge badge-err">Gagal</span>',
    `<span class="small">${esc(e.error ?? '—')}</span>`,
  ]);
  const body = `
    ${!smtpConfigured() ? `<div class="callout callout-warn"><strong>SMTP belum dikonfigurasi.</strong> Email (penawaran, invoice, digest) akan dicatat sebagai <em>dilewati</em>. Isi <code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code>, <code>SMTP_PASS</code>, dan <code>MAIL_FROM</code> di berkas <code>.env</code> server lalu restart aplikasi.</div>` : ''}
    ${card('Email Terakhir (100)', table(['Waktu', 'Tujuan', 'Subjek', 'Status', 'Keterangan'], rows, 'Belum ada email tercatat'), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'email-log', title: 'Log Email', subtitle: 'Riwayat pengiriman email sistem melalui SMTP.', body }));
}

async function auditPage(c: Ctx): Promise<void> {
  const entity = (c.query.get('entity') ?? '').trim();
  const actor = (c.query.get('actor') ?? '').trim();
  const params: unknown[] = [];
  const conds: string[] = [];
  if (entity) {
    params.push(entity);
    conds.push(`a.entity_type = $${params.length}`);
  }
  if (actor) {
    params.push(actor);
    conds.push(`a.actor_type = $${params.length}`);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const r = await query(
    `SELECT a.*, u.full_name AS actor_name FROM audit_log a LEFT JOIN users u ON a.actor_type = 'human' AND u.id::text = a.actor_id
     ${where} ORDER BY a.created_at DESC LIMIT 300`,
    params
  );
  const entityOptions = ['', 'user', 'lead', 'survey', 'project', 'estimate', 'quote', 'purchase_request', 'purchase_order', 'goods_receipt', 'supplier_invoice', 'work_order', 'inspection', 'ncr', 'site_report', 'bast', 'invoice', 'payment', 'journal_entry', 'direct_cost', 'item', 'customer', 'supplier', 'settings'];
  const rows = r.rows.map((a) => [
    `<span class="small nowrap muted">${formatDateTime(a.created_at)}</span>`,
    `<span class="badge ${a.actor_type === 'agent' ? 'badge-info' : a.actor_type === 'human' ? 'badge-warn' : 'badge-muted'}">${esc(a.actor_type)}</span><br><span class="small">${esc(a.actor_name ?? a.actor_id ?? '—')}</span>`,
    `<code>${esc(a.action)}</code><br><span class="small muted">${esc(a.entity_type)} · ${esc(String(a.entity_id).slice(0, 8))}…</span>`,
    a.policy_check === 'RED_LINE' ? '<span class="badge badge-err">RED LINE</span>' : a.policy_check === 'SKIPPED' ? '<span class="badge badge-muted">Dilewati</span>' : '<span class="badge badge-ok">PASS</span>',
    a.skill_version ? `<span class="small">${esc(a.skill_version)}</span>` : '—',
    `<details class="history"><summary>Detail</summary><code class="code-block">${esc(JSON.stringify({ old: a.old_values, new: a.new_values, citations: a.source_citations, ip: a.ip_address }, null, 1))}</code></details>`,
  ]);
  const body = `
    <div class="card-head">
      <form method="get" action="/audit" class="convert-form">
        <select name="entity">${entityOptions.map((o) => `<option value="${o}"${o === entity ? ' selected' : ''}>${o || 'Semua entitas'}</option>`).join('')}</select>
        <select name="actor">${['', 'agent', 'human', 'system'].map((o) => `<option value="${o}"${o === actor ? ' selected' : ''}>${o || 'Semua aktor'}</option>`).join('')}</select>
        <button class="btn" type="submit">Filter</button>
      </form>
      <span class="small muted">Audit log bersifat append-only (tidak dapat diubah/dihapus). Menampilkan maks. 300 entri terbaru.</span>
    </div>
    ${card('Jejak Audit', table(['Waktu', 'Aktor', 'Aksi & Entitas', 'Pemeriksaan', 'Versi', 'Rincian'], rows), { flush: true })}`;
  sendHtml(c.res, await page(c, { active: 'audit', title: 'Jejak Audit', subtitle: 'Catatan semua aksi agent, manusia, dan sistem.', body }));
}

export const adminRoutes: Route[] = [
  // --- Pengguna ---
  { method: 'GET', path: '/admin/users', perm: 'user:manage', handler: (c) => usersListPage(c) },
  { method: 'POST', path: '/admin/users', perm: 'user:manage', handler: async (c) => {
      const username = inputTrim(c, 'username').toLowerCase();
      const fullName = inputTrim(c, 'full_name');
      const email = inputTrim(c, 'email').toLowerCase();
      const role = inputTrim(c, 'role');
      if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new Error('Username 3–40 karakter, hanya huruf kecil, angka, titik, garis bawah, atau tanda hubung.');
      if (!fullName || !email) throw new Error('Nama lengkap dan email wajib diisi.');
      const dup = await query(`SELECT id FROM users WHERE username = $1 OR lower(email) = $2`, [username, email]);
      if (dup.rows[0]) throw new Error('Username atau email sudah terdaftar.');
      const roleRow = await query(`SELECT id FROM roles WHERE code = $1`, [role]);
      if (!roleRow.rows[0]) throw new Error('Peran tidak valid.');
      let password = input(c, 'password').trim();
      let generated = false;
      if (password) {
        const weak = validatePasswordStrength(password);
        if (weak) throw new Error(weak);
      } else {
        password = generatePassword(14);
        generated = true;
      }
      const r = await query(
        `INSERT INTO users (username, full_name, email, password_hash, must_change_password) VALUES ($1,$2,$3,$4,true) RETURNING id`,
        [username, fullName, email, hashPassword(password)]
      );
      await query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [r.rows[0].id, roleRow.rows[0].id]);
      await recordAudit(humanAudit(c.user, 'create_user', 'user', r.rows[0].id, { newValues: { username, email, role }, ipAddress: c.ip, userAgent: c.ua }));
      await revealPassword(c, 'Akun Pengguna Berhasil Dibuat', username, password, generated ? 'Password dibuat otomatis oleh sistem.' : 'Password sesuai yang Anda isi.');
    } },
  { method: 'GET', path: '/admin/users/:id', perm: 'user:manage', handler: (c) => userEditPage(c) },
  { method: 'POST', path: '/admin/users/:id', perm: 'user:manage', handler: async (c) => {
      const target = await query(`SELECT id, username FROM users WHERE id = $1`, [c.params.id]);
      if (!target.rows[0]) throw new Error('Pengguna tidak ditemukan.');
      const isSelf = c.params.id === c.user.id;
      const fullName = inputTrim(c, 'full_name');
      const email = inputTrim(c, 'email').toLowerCase();
      if (!fullName || !email) throw new Error('Nama lengkap dan email wajib diisi.');
      const active = input(c, 'is_active') === '1';
      if (isSelf && !active) throw new Error('Anda tidak dapat menonaktifkan akun sendiri.');
      const desiredRoles = isSelf ? c.user.roles : c.body.getAll('roles').filter(Boolean);
      if (!desiredRoles.length) throw new Error('Pengguna harus memiliki minimal satu peran.');
      const dup = await query(`SELECT id FROM users WHERE lower(email) = $1 AND id <> $2`, [email, c.params.id]);
      if (dup.rows[0]) throw new Error('Email sudah dipakai pengguna lain.');
      // Jangan sampai Owner aktif terakhir hilang.
      const owners = await query(
        `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
         WHERE r.code = 'owner' AND u.is_active = true AND u.id <> $1`,
        [c.params.id]
      );
      if (owners.rowCount === 0 && !desiredRoles.includes('owner')) {
        throw new Error('Harus ada minimal satu Owner aktif. Tetapkan peran Owner pada pengguna ini atau pengguna lain terlebih dahulu.');
      }
      await query(`UPDATE users SET full_name = $2, email = $3, is_active = $4 WHERE id = $1`, [c.params.id, fullName, email, active]);
      if (!isSelf) {
        await query(`DELETE FROM user_roles WHERE user_id = $1`, [c.params.id]);
        for (const code of desiredRoles) {
          await query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2 ON CONFLICT DO NOTHING`, [c.params.id, code]);
        }
      }
      if (!active) await query(`DELETE FROM sessions WHERE user_id = $1`, [c.params.id]);
      await recordAudit(humanAudit(c.user, 'update_user', 'user', c.params.id, { newValues: { full_name: fullName, email, is_active: active, roles: desiredRoles }, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, `/admin/users/${c.params.id}`, 'Data pengguna diperbarui.', 'ok');
    } },
  { method: 'POST', path: '/admin/users/:id/reset-password', perm: 'user:manage', handler: async (c) => {
      const target = await query(`SELECT id, username FROM users WHERE id = $1`, [c.params.id]);
      if (!target.rows[0]) throw new Error('Pengguna tidak ditemukan.');
      const password = generatePassword(14);
      await query(`UPDATE users SET password_hash = $2, must_change_password = true, failed_attempts = 0, locked_until = NULL WHERE id = $1`, [c.params.id, hashPassword(password)]);
      await query(`DELETE FROM sessions WHERE user_id = $1`, [c.params.id]);
      await recordAudit(humanAudit(c.user, 'reset_password', 'user', c.params.id, { ipAddress: c.ip, userAgent: c.ua }));
      await revealPassword(c, 'Password Berhasil Direset', target.rows[0].username, password, 'Semua sesi aktif pengguna telah diakhiri.');
    } },

  // --- Pengaturan ---
  { method: 'GET', path: '/admin/settings', perm: 'settings:manage', handler: (c) => settingsPage(c) },
  { method: 'POST', path: '/admin/settings', perm: 'settings:manage', handler: async (c) => {
      const numField = (k: string, fallback: number, min: number, max: number) => Math.min(max, Math.max(min, inputNum(c, k, fallback)));
      const patch: Partial<CompanySettings> = {
        companyName: inputTrim(c, 'companyName') || 'CV. Satria Kirana',
        legalName: inputTrim(c, 'legalName') || inputTrim(c, 'companyName') || 'CV. Satria Kirana',
        tagline: inputTrim(c, 'tagline'),
        address: inputTrim(c, 'address'),
        phone: inputTrim(c, 'phone'),
        waNumber: inputTrim(c, 'waNumber').replace(/[^\d]/g, ''),
        waStaffRelayEnabled: input(c, 'waStaffRelayEnabled') === '1',
        email: inputTrim(c, 'email'),
        npwp: inputTrim(c, 'npwp'),
        workingHours: inputTrim(c, 'workingHours'),
        signerName: inputTrim(c, 'signerName'),
        signerTitle: inputTrim(c, 'signerTitle'),
        ppnRate: numField('ppnRate', 11, 0, 100),
        pphRate: numField('pphRate', 2, 0, 100),
        retentionPercent: numField('retentionPercent', 5, 0, 100),
        quoteValidityDays: Math.round(numField('quoteValidityDays', 14, 1, 365)),
        invoiceDueDays: Math.round(numField('invoiceDueDays', 14, 0, 365)),
        defaultMarginPercent: numField('defaultMarginPercent', 18, 0, 99),
        overheadPercent: numField('overheadPercent', 5, 0, 100),
        defaultTerms: inputTrim(c, 'defaultTerms'),
        quoteExclusions: inputTrim(c, 'quoteExclusions'),
      };
      await saveSettings(patch);
      invalidateSettingsCache();
      await recordAudit(humanAudit(c.user, 'update_settings', 'settings', '00000000-0000-0000-0000-000000000000', { newValues: patch as Record<string, unknown>, ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, '/admin/settings', 'Pengaturan perusahaan disimpan.', 'ok');
    } },
  { method: 'POST', path: '/admin/bank-accounts', perm: 'settings:manage', handler: async (c) => {
      const values = validateBankAccount(inputTrim(c, 'bank_name'), inputTrim(c, 'account_number'), inputTrim(c, 'account_name'));
      await withTx(async (db) => {
        await db.query('LOCK TABLE company_bank_accounts IN SHARE ROW EXCLUSIVE MODE');
        const dup = await query(`SELECT id FROM company_bank_accounts WHERE is_active AND lower(bank_name) = lower($1) AND account_number = $2`, [values.bank_name, values.account_number], db);
        if (dup.rows[0]) throw new Error('Rekening tersebut sudah terdaftar.');
        const hasDefault = await query(`SELECT id FROM company_bank_accounts WHERE is_default = true`, [], db);
        const added = await query<{ id: string }>(
          `INSERT INTO company_bank_accounts (bank_name, account_number, account_name, is_default, created_by)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [values.bank_name, values.account_number, values.account_name, !hasDefault.rows.length, c.user.id], db
        );
        await recordAudit(humanAudit(c.user, 'create_bank_account', 'company_bank_account', added.rows[0].id,
          { newValues: { ...values, is_default: !hasDefault.rows.length }, ipAddress: c.ip, userAgent: c.ua, policyCheck: 'RED_LINE' }), db);
      });
      invalidateSettingsCache();
      flashRedirect(c.res, '/admin/settings', 'Rekening perusahaan ditambahkan.', 'ok');
    } },
  { method: 'POST', path: '/admin/bank-accounts/:id/update', perm: 'settings:manage', handler: async (c) => {
      const values = validateBankAccount(inputTrim(c, 'bank_name'), inputTrim(c, 'account_number'), inputTrim(c, 'account_name'));
      await withTx(async (db) => {
        await db.query('LOCK TABLE company_bank_accounts IN SHARE ROW EXCLUSIVE MODE');
        const old = await query(`SELECT * FROM company_bank_accounts WHERE id = $1 AND is_active = true`, [c.params.id], db);
        if (!old.rows[0]) throw new Error('Rekening aktif tidak ditemukan.');
        const dup = await query(`SELECT id FROM company_bank_accounts WHERE is_active AND lower(bank_name) = lower($1) AND account_number = $2 AND id <> $3`,
          [values.bank_name, values.account_number, c.params.id], db);
        if (dup.rows[0]) throw new Error('Rekening tersebut sudah terdaftar.');
        await query(`UPDATE company_bank_accounts SET bank_name=$2, account_number=$3, account_name=$4 WHERE id=$1`,
          [c.params.id, values.bank_name, values.account_number, values.account_name], db);
        await recordAudit(humanAudit(c.user, 'update_bank_account', 'company_bank_account', c.params.id,
          { oldValues: { bank_name: old.rows[0].bank_name, account_number: old.rows[0].account_number, account_name: old.rows[0].account_name },
            newValues: values, ipAddress: c.ip, userAgent: c.ua, policyCheck: 'RED_LINE' }), db);
      });
      invalidateSettingsCache();
      flashRedirect(c.res, '/admin/settings', 'Rekening diperbarui. Invoice terbit tidak berubah.', 'ok');
    } },
  { method: 'POST', path: '/admin/bank-accounts/:id/default', perm: 'settings:manage', handler: async (c) => {
      await withTx(async (db) => {
        await db.query('LOCK TABLE company_bank_accounts IN SHARE ROW EXCLUSIVE MODE');
        const target = await query(`SELECT id FROM company_bank_accounts WHERE id=$1 AND is_active=true`, [c.params.id], db);
        if (!target.rows[0]) throw new Error('Rekening aktif tidak ditemukan.');
        const old = await query(`SELECT id FROM company_bank_accounts WHERE is_default=true`, [], db);
        await query(`UPDATE company_bank_accounts SET is_default=false WHERE is_default=true`, [], db);
        await query(`UPDATE company_bank_accounts SET is_default=true WHERE id=$1`, [c.params.id], db);
        await recordAudit(humanAudit(c.user, 'set_default_bank_account', 'company_bank_account', c.params.id,
          { oldValues: { default_id: old.rows[0]?.id ?? null }, newValues: { default_id: c.params.id },
            ipAddress: c.ip, userAgent: c.ua, policyCheck: 'RED_LINE' }), db);
      });
      invalidateSettingsCache();
      flashRedirect(c.res, '/admin/settings', 'Rekening utama diperbarui.', 'ok');
    } },
  { method: 'POST', path: '/admin/bank-accounts/:id/delete', perm: 'settings:manage', handler: async (c) => {
      await withTx(async (db) => {
        await db.query('LOCK TABLE company_bank_accounts IN SHARE ROW EXCLUSIVE MODE');
        const old = await query(`SELECT * FROM company_bank_accounts WHERE id=$1 AND is_active=true`, [c.params.id], db);
        if (!old.rows[0]) throw new Error('Rekening aktif tidak ditemukan.');
        await query(`UPDATE company_bank_accounts SET is_active=false, is_default=false WHERE id=$1`, [c.params.id], db);
        if (old.rows[0].is_default) {
          await query(`UPDATE company_bank_accounts SET is_default=true WHERE id = (
            SELECT id FROM company_bank_accounts WHERE is_active=true ORDER BY created_at, id LIMIT 1)`, [], db);
        }
        await recordAudit(humanAudit(c.user, 'deactivate_bank_account', 'company_bank_account', c.params.id,
          { oldValues: { bank_name: old.rows[0].bank_name, account_number: old.rows[0].account_number, account_name: old.rows[0].account_name, is_default: old.rows[0].is_default },
            newValues: { is_active: false }, ipAddress: c.ip, userAgent: c.ua, policyCheck: 'RED_LINE' }), db);
      });
      invalidateSettingsCache();
      flashRedirect(c.res, '/admin/settings', 'Rekening dinonaktifkan. Riwayat invoice tetap tersimpan.', 'ok');
    } },

  // --- Log email & audit ---
  { method: 'GET', path: '/admin/email-log', perm: 'settings:manage', handler: (c) => emailLogPage(c) },
  { method: 'GET', path: '/audit', perm: 'audit:view', handler: (c) => auditPage(c) },
];

export { primaryRole };
