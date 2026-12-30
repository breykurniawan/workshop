/** Modul inti: login/logout, dashboard, akun pengguna. */
import type { Route, Ctx } from '../ctx';
import { input, inputTrim } from '../ctx';
import { query, withTx } from '../../lib/db';
import { hashPassword, validatePasswordStrength, verifyPassword } from '../../lib/password';
import { recordAudit, humanAudit } from '../../lib/audit';
import { getSettings } from '../../lib/config';
import { log } from '../../lib/logger';
import {
  menuFor,
  moduleIcon,
  badge,
  card,
  emptyState,
  errorPage,
  infoList,
  pill,
  loginPage,
  page,
  table,
} from '../ui';
import {
  esc,
  flashRedirect,
  formatDate,
  formatDateTime,
  redirect,
  rupiah,
  sendHtml,
  todayIso,
} from '../http';
import {
  can,
  type Permission,
  clearSessionCookieHeader,
  getSession,
  getSessionId,
  login,
  logout,
  primaryRole,
  roleLabel,
  sessionCookieHeader,
  sessionLifetimeSeconds,
} from '../auth';
import { getDashboardData, getArAging } from '../../services/reports';

function cashChart(values: number[]) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const y = (n: number) => high === low ? 92 : 160 - 136 * (n - low) / (high - low);
  const x = (i: number) => 72 + i * 36;
  const points = values.map((n,i) => `${x(i)},${y(n)}`).join(' ');
  const axis = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 });
  return `<div class="muted small">Saldo akhir minggu (Rp)</div>
    <svg class="cash-chart" viewBox="0 0 560 198" role="img" aria-label="Proyeksi saldo mingguan dalam rupiah">
      <defs><linearGradient id="cash-fill" x2="0" y2="1"><stop stop-color="#43b488" stop-opacity=".27"/><stop offset="1" stop-color="#43b488" stop-opacity=".02"/></linearGradient></defs>
      ${(high === low ? [0] : [high,(high+low)/2,low]).map(n => `<path d="M72 ${y(n)}h468" stroke="#dfe5df" stroke-dasharray="4 4"/><text x="65" y="${y(n)+4}" text-anchor="end">${axis.format(n)}</text>`).join('')}
      <polygon points="72,160 ${points} 540,160" fill="url(#cash-fill)"/>
      <polyline points="${points}" fill="none" stroke="currentColor" stroke-width="3"/>
      ${values.map((v,i) => `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="white" stroke="currentColor" stroke-width="2"><title>${i ? 'Minggu '+i : 'Kini'} · ${rupiah(v)}</title></circle>${!i || i%2 ? `<text x="${x(i)}" y="188" text-anchor="middle">${i ? 'M'+i : 'Kini'}</text>` : ''}`).join('')}
    </svg>
    <div class="cash-line">Saldo terendah<strong>${rupiah(Math.min(...values))}</strong></div>
    <small class="muted">Berdasarkan jatuh tempo piutang dan utang pemasok. Tagihan terlambat masuk minggu pertama.</small>`;
}

const attempts = new Map<string, { count: number; resetAt: number }>();

export const coreRoutes: Route[] = [
  {
    method: 'GET',
    path: '/',
    auth: false,
    allowPasswordPending: true,
    handler: (c) => {
      if (c.user) redirect(c.res, '/dashboard');
      else redirect(c.res, '/login');
    },
  },
  {
    method: 'GET',
    path: '/login',
    auth: false,
    handler: async (c) => {
      const existing = await getSession(c.req);
      if (existing) {
        redirect(c.res, '/dashboard');
        return;
      }
      sendHtml(c.res, loginPage());
    },
  },
  {
    method: 'POST',
    path: '/login',
    auth: false,
    handler: async (c) => {
      const ip = c.ip;
      const now = Date.now();
      const rec = attempts.get(ip);
      if (rec && rec.resetAt > now && rec.count >= 30) {
        sendHtml(c.res, loginPage('Terlalu banyak percobaan masuk dari jaringan ini. Coba lagi beberapa menit lagi.'), 429);
        return;
      }
      if (!rec || rec.resetAt <= now) attempts.set(ip, { count: 1, resetAt: now + 15 * 60_000 });
      else rec.count += 1;

      const username = inputTrim(c, 'username').toLowerCase();
      const password = input(c, 'password');
      const result = await login(username, password, ip);
      if (!result.ok) {
        log.warn('login gagal', { username, ip });
        sendHtml(c.res, loginPage(result.error), 401);
        return;
      }
      attempts.delete(ip);
      c.res.setHeader('Set-Cookie', sessionCookieHeader(result.session.id, sessionLifetimeSeconds()));
      redirect(c.res, result.user.mustChangePassword ? '/account' : '/dashboard');
    },
  },
  {
    method: 'POST',
    path: '/logout',
    allowPasswordPending: true,
    handler: async (c) => {
      await logout(getSessionId(c.req));
      c.res.setHeader('Set-Cookie', clearSessionCookieHeader());
      redirect(c.res, '/login');
    },
  },
  {
    method: 'GET',
    path: '/account',
    allowPasswordPending: true,
    handler: async (c) => {
      const body = `
        <div class="grid-2">
          <section class="card">
            <h2>Ganti Password</h2>
            ${c.user.mustChangePassword ? `<div class="callout callout-warn">Anda memakai password sementara. Wajib mengganti password sebelum melanjutkan.</div>` : ''}
            <form method="post" action="/account/password" class="stack">
              <label class="field"><span>Password saat ini</span><input type="password" name="current_password" autocomplete="current-password" required></label>
              <label class="field"><span>Password baru</span><input type="password" name="new_password" autocomplete="new-password" required minlength="8" placeholder="Minimal 8 karakter, huruf & angka"></label>
              <label class="field"><span>Ulangi password baru</span><input type="password" name="confirm_password" autocomplete="new-password" required minlength="8"></label>
              <div class="form-actions"><button class="btn btn-primary" type="submit">Simpan Password Baru</button></div>
            </form>
          </section>
          <section class="card">
            <h2>Profil</h2>
            ${infoList([
              ['Nama lengkap', esc(c.user.fullName)],
              ['Username', `<code>${esc(c.user.username)}</code>`],
              ['Email', esc(c.user.email)],
              ['Peran', esc(c.user.roles.map(roleLabel).join(', ') || '—')],
              ['Peran utama', esc(roleLabel(primaryRole(c.user)))],
            ])}
          </section>
        </div>`;
      sendHtml(c.res, await page(c, { active: 'account', title: 'Akun Saya', subtitle: 'Kelola password dan lihat profil akun Anda.', body }));
    },
  },
  {
    method: 'POST',
    path: '/account/password',
    allowPasswordPending: true,
    handler: async (c) => {
      const current = input(c, 'current_password');
      const next = input(c, 'new_password');
      const confirm = input(c, 'confirm_password');
      const res = await query<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id = $1`, [c.user.id]);
      if (!res.rows[0] || !verifyPassword(current, res.rows[0].password_hash)) {
        flashRedirect(c.res, '/account', 'Password saat ini salah.', 'err');
        return;
      }
      const weak = validatePasswordStrength(next);
      if (weak) {
        flashRedirect(c.res, '/account', weak, 'err');
        return;
      }
      if (next !== confirm) {
        flashRedirect(c.res, '/account', 'Konfirmasi password baru tidak sama.', 'err');
        return;
      }
      if (next === current) {
        flashRedirect(c.res, '/account', 'Password baru tidak boleh sama dengan password lama.', 'err');
        return;
      }
      await withTx(async (db) => {
        await query(`UPDATE users SET password_hash = $2, must_change_password = false, failed_attempts = 0, locked_until = NULL WHERE id = $1`, [
          c.user.id,
          hashPassword(next),
        ], db);
        // A stolen/forgotten session must not survive a password change.
        await query(`DELETE FROM sessions WHERE user_id = $1 AND id <> $2`, [c.user.id, c.session.id], db);
      });
      await recordAudit(humanAudit(c.user, 'change_password', 'user', c.user.id, { ipAddress: c.ip, userAgent: c.ua }));
      flashRedirect(c.res, '/dashboard', 'Password berhasil diganti.', 'ok');
    },
  },
  {
    method: 'GET',
    path: '/dashboard',
    handler: async (c) => {
      const today = todayIso();
      if (!can(c.user, 'report:view')) {
        const cards = menuFor(c.user).filter(s=>s.group!=='Beranda').map(s=>card(s.group,
          s.items.map(i=>`<a class="priority" href="${i.href}">${esc(i.label)} <strong>→</strong></a>`).join('')));
        sendHtml(c.res,await page(c,{active:'dashboard',title:'Beranda',subtitle:c.user.roles.map(roleLabel).join(' · '),
          body:`<div class="grid-2">${cards.join('')}</div>`}));
        return;
      }
      const [d, ar, settings, recentProjects, recentAudit] = await Promise.all([
        getDashboardData(),
        getArAging(today),
        getSettings(),
        query(
          `SELECT p.id, p.project_code, p.name, p.status, p.progress_percent, p.contract_value_total,
                  COALESCE(c.company_name, l.contact_person, '—') AS customer
           FROM projects p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN leads l ON l.id = p.lead_id
           ORDER BY p.created_at DESC LIMIT 8`
        ),
        query(
          `SELECT actor_type, actor_id, action, entity_type, created_at FROM audit_log ORDER BY created_at DESC LIMIT 8`
        ),
      ]);

      const metric = (key: string, title: string, value: string, hint: string, href: string) => {
        const content = `<div class="stat-label">${title}<span class="iconbox">${moduleIcon(key)}</span></div><div class="stat-value">${value}</div><div class="stat-hint">${hint}${href ? ' ↗' : ''}</div>`;
        return href ? `<a class="stat" href="${href}">${content}</a>` : `<div class="stat">${content}</div>`;
      };
      const reports = can(c.user, 'report:view');
      const kpis = `<div class="stats overview">
        ${metric('invoices', 'Kas &amp; bank', rupiah(d.cash.total), 'Saldo saat ini', reports ? '/accounting/cashflow' : '')}
        ${metric('projects', 'Proyek aktif', String(d.activeProjects), d.counts.woOpen+' work order berjalan', '/projects')}
        ${metric('ar', 'Piutang usaha', rupiah(d.arOutstanding), d.counts.invoicesOverdue+' lewat tempo · '+rupiah(d.arOverdue), '/finance/ar')}
        ${metric('income-statement', 'Pendapatan bulan ini', rupiah(d.revenueMtd), 'YTD '+rupiah(d.revenueYtd)+' · laba '+rupiah(d.netProfitYtd), reports ? '/accounting/income-statement' : '')}
      </div>`;

      const inbox: Array<[string, number, string, Permission]> = [
        ['Persetujuan harga penawaran', d.counts.quotesPending, '/quotes', 'quote:approve'],
        ['Survey draft perlu disetujui', d.counts.surveysPending, '/leads', 'survey:approve'],
        ['Purchase Request menunggu persetujuan', d.counts.prSubmitted, '/procurement/pr', 'pr:approve'],
        ['Purchase Order menunggu persetujuan', d.counts.poPending, '/procurement/po', 'po:approve'],
        ['Faktur supplier perlu verifikasi / persetujuan', d.counts.siVariance, '/procurement/supplier-invoices', 'si:approve'],
        ['Penerimaan barang (GR) draft belum diposting', d.counts.grDraft, '/procurement/gr', 'gr:post'],
        ['Invoice pelanggan lewat jatuh tempo', d.counts.invoicesOverdue, '/finance/ar', 'invoice:manage'],
        ['NCR belum ditutup', d.counts.ncrOpen, '/qc/ncr', 'qc:manage'],
        ['BAST draft belum ditandatangani', d.counts.bastDraft, '/bast', 'bast:manage'],
        ['Stok di bawah minimum', d.counts.lowStock, '/inventory', 'stock:manage'],
      ];
      const pending = inbox
        .filter(([, n,, permission]) => n > 0 && can(c.user, permission));
      const inboxRows = pending.map(([label, n, href]) => `<a class="priority" href="${href}">${esc(label)}<strong>${n}</strong> ›</a>`).join('');

      const projRows = recentProjects.rows.map((p) => [
        `<a href="/projects/${esc(p.id)}"><strong>${esc(p.project_code)}</strong><br><span class="muted small">${esc(p.name)}</span></a>`,
        esc(p.customer),
        badge(p.status),
        `<div class="small">${Number(p.progress_percent)}%</div><progress max="100" value="${Number(p.progress_percent)}"></progress>`,
        `<span class="num">${rupiah(p.contract_value_total)}</span>`,
      ]);

      const auditRows = recentAudit.rows.map((a) => [
        `<span class="small">${esc(a.action)}</span>`,
        `<span class="small muted">${esc(a.entity_type)}</span>`,
        `<span class="small muted nowrap">${formatDateTime(a.created_at)}</span>`,
      ]);

      const first = pending[0];
      const task = first ? `<div class="studio-row"><span class="eyebrow">${esc(roleLabel(primaryRole(c.user)))}</span>${pill(first[1]+' item','ok')}</div>
        <h3>${esc(first[0])}</h3>
        <p class="callout callout-info">Periksa dokumen dan bukti pendukung sebelum melanjutkan.</p>
        <a class="btn btn-primary" href="${first[2]}">Buka tugas →</a>`
        : `<p class="callout callout-info">Tidak ada tugas yang menunggu tindakan Anda.</p><a class="btn" href="/projects">Lihat proyek →</a>`;
      const current = recentProjects.rows.find(p => p.status === 'active') ?? recentProjects.rows[0];
      const context = current ? card(current.name, infoList([
        ['Proyek', esc(current.project_code)], ['Pelanggan', esc(current.customer)],
        ['Kontrak', rupiah(current.contract_value_total)], ['Status', badge(current.status)],
        ['Progres fisik', Number(current.progress_percent)+'%'],
      ])+`<progress max="100" value="${Number(current.progress_percent)}"></progress><a class="btn" href="/projects/${esc(current.id)}">Buka proyek →</a>`) :
        card('Proyek', '<p>Belum ada proyek.</p><a href="/projects">Lihat proyek →</a>');
      const flow = [
        ['Lead & Survey', d.counts.leadsOpen, '/leads'],
        ['Penawaran', d.counts.quotesPending + d.counts.quotesSent, '/quotes'],
        ['Pengadaan', d.counts.prSubmitted + d.counts.poPending + d.counts.poOpen, '/procurement/po'],
        ['Produksi', d.counts.woOpen, '/work-orders'],
        ['QC / NCR', d.counts.ncrOpen, '/qc/ncr'],
        ['Penagihan', d.counts.invoicesOverdue, '/finance/ar'],
      ];
      const stages = flow.filter(([, ,href])=>menuFor(c.user).some(s=>s.items.some(i=>i.href===href)))
        .map(
          ([label, n, href], i) =>
            `<a class="stage" href="${href}"><span class="stage-no">${String(i+1).padStart(2, "0")}</span><span class="stage-label">${esc(String(label))}</span><span class="stage-count">${Number(n)} →</span></a>`
        )
        .join('');

      const body = `
        ${kpis}
        <div class="studio-cols cash-grid">
          ${card('Proyeksi kas · 13 minggu', cashChart(d.weeklyCash))}
          ${card('Prioritas hari ini', inboxRows || '<p class="muted">Tidak ada tugas terbuka.</p>')}
        </div>
        ${card('Proyek Terbaru', table(['Proyek', 'Pelanggan', 'Status', 'Progres', '#Nilai Kontrak'], projRows, 'Belum ada proyek'), { actions: '<a class="btn btn-sm" href="/projects">Semua Proyek →</a>', flush: true })}
        <div class="studio-cols">
          <div>
            ${card('Tugas berikutnya', task)}
            ${card('Alur proyek', `<div class="studio-flow">${stages}</div>`, { id: 'alur' })}

          </div>
          <div class="studio-side">
            ${context}
            ${can(c.user,'audit:view') ? card('Jejak terakhir',recentAudit.rows.slice(0,3).map(a => `<div class="studio-line"><small>${formatDateTime(a.created_at)} · ${esc(a.entity_type)}</small><br>${esc(a.action)}</div>`).join('') || 'Belum ada aktivitas',{actions:'<a class="btn btn-sm" href="/audit">Lihat audit</a>'}) : ''}

          </div>
        </div>
        ${card('Stok perlu perhatian', d.counts.lowStock
          ? `<p class="small muted">${d.counts.lowStock} item berada pada atau di bawah stok minimum. <a href="/inventory">Lihat persediaan →</a></p>`
          : emptyState('Stok aman', 'Tidak ada material di bawah stok minimum.'))}
        <div class="grid-2">
          ${card('Invoice Jatuh Tempo', ar.rows.filter((r) => r.daysOverdue > 0 && r.outstanding > 0).length
            ? table(
                ['Invoice', 'Pelanggan', 'Jatuh tempo', '#Sisa'],
                ar.rows
                  .filter((r) => r.daysOverdue > 0 && r.outstanding > 0)
                  .slice(0, 6)
                  .map((r) => [
                    `<a href="/invoices/${esc(r.id)}">${esc(r.number)}</a>`,
                    esc(r.party),
                    `${formatDate(r.dueDate)} <span class="badge badge-err">${r.daysOverdue} hari</span>`,
                    `<span class="num">${rupiah(r.outstanding)}</span>`,
                  ])
              )
            : emptyState('Tidak ada invoice lewat jatuh tempo', 'Semua piutang masih dalam tenggat.'))}
          ${can(c.user,'audit:view') ? card('Aktivitas Terakhir', table(['Aksi', 'Entitas', 'Waktu'], auditRows, 'Belum ada aktivitas'), { flush: true }) : card('Utang usaha',rupiah(d.apOutstanding))}
        </div>`;
      sendHtml(c.res, await page(c, { active: 'dashboard', title: 'Ringkasan usaha',
        subtitle: `${formatDate(today)} · ${roleLabel(primaryRole(c.user))} · ${settings.companyName}`,
        actions: can(c.user, 'lead:create') ? '<a class="btn btn-primary" href="/leads#prospek-baru">+ Prospek</a>' : '', body }));
    },
  },
];

/** Halaman 403/404 untuk modul lain. */
export async function forbidden(c: Ctx, message = 'Anda tidak memiliki hak akses untuk aksi ini.'): Promise<void> {
  sendHtml(c.res, await errorPage(c.user, message, 403), 403);
}
