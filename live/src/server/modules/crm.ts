import { mailbox, sync } from './mailbox';
import { crmInboxRoutes } from './crm-inbox';
import { messages, linkMessage } from './project-messages';
import { identity, decide } from './identity';
import { humanAudit, recordAudit } from '../../lib/audit';
import { query, withTx } from '../../lib/db';
import { inputTrim, type Ctx, type Route } from '../ctx';
import { esc, flashRedirect, sendHtml } from '../http';
import { hasRole } from '../auth';
import { card, csrfInput, field, page, postButton, table } from '../ui';
import { normalizeWorkingTime } from '../../services/crm-reminders';

const filters = {
  all: 'Semua aktif',
  mine: 'Milik saya',
  free: 'Belum ditugaskan',
  late: 'Terlambat',
  today: 'Hari ini',
  review: 'Perlu verifikasi',
  waiting: 'Menunggu pelanggan',
  failed: 'Gagal kirim',
  stopped: 'Berhenti dihubungi',
  history: 'Batal & dikonversi',
};

export function parseDue(value: string, now = Date.now()): Date {
  const due = new Date(value + ':00+07:00');
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) || !Number.isFinite(due.getTime()) ||
      new Date(due.getTime() + 7 * 3600000).toISOString().slice(0, 16) !== value || due.getTime() <= now) {
    throw new Error('Pilih tanggal dan jam mendatang yang valid dalam WIB.');
  }
  // Tenggat di luar jam kerja (Senin–Jumat 08–17, Sabtu 08–15, Minggu libur)
  // bergeser ke jam kerja berikutnya.
  return normalizeWorkingTime(due);
}

function wib(value: Date): string {
  return value.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
}

const eligibleStaff = `SELECT u.id,u.full_name FROM users u
  WHERE u.is_active AND EXISTS (
    SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id
    WHERE ur.user_id=u.id AND r.code IN ('sales','owner')
  )`;

async function queue(c: Ctx) {
  const filter = c.query.get('filter') || 'all';
  const search = (c.query.get('q') ?? '').trim().slice(0, 120);
  const profile = c.query.get('profile') || '';
  const offset = Math.max(0, Math.min(1000000, parseInt(c.query.get('start') || '', 10) || 0));
  const rows = await query(
    `SELECT l.id,l.lead_number,l.contact_person,l.phone,l.inquiry_text,l.source,l.status,
            cp.consent,f.profile_id,f.assigned_to,f.note,f.due_at,f.revision,u.full_name,
            f.due_at < now() AS late,f.task_state,f.waiting_until,f.promise_note,
            EXISTS (SELECT 1 FROM audit_log a WHERE a.action='request_followup_transfer'
              AND a.entity_type='lead' AND a.entity_id=l.id AND a.created_at > now() - interval '7 days') AS transfer_requested,
            cu.company_name,p.id AS project_id
       FROM crm_followups f JOIN crm_profiles cp ON cp.id=f.profile_id JOIN leads l ON l.id=f.lead_id
       LEFT JOIN customers cu ON cu.id=l.customer_id
       LEFT JOIN users u ON u.id=f.assigned_to
       LEFT JOIN projects p ON p.lead_id=l.id
      WHERE ($1='' OR f.profile_id::text=$1)
        AND ($2='' OR concat_ws(' ',l.lead_number,l.contact_person,l.phone,l.inquiry_text,cu.company_name) ILIKE '%'||$2||'%')
        AND CASE WHEN $3='history' THEN l.status IN ('lost','converted')
                 WHEN $3='stopped' THEN crm_stopped(l.id)
                 ELSE l.status IN ('open','qualified') AND NOT crm_stopped(l.id) END
        AND ($3<>'review' OR NOT f.reviewed)
        AND CASE $3 WHEN 'mine' THEN f.assigned_to=$4
                    WHEN 'free' THEN f.assigned_to IS NULL
                    WHEN 'late' THEN f.due_at<now() AND f.task_state='open'
                    WHEN 'waiting' THEN f.task_state='waiting'
                    WHEN 'failed' THEN EXISTS (SELECT 1 FROM crm_send_requests s
                      WHERE s.case_id=l.id AND s.status IN ('failed','uncertain','skipped'))
                    WHEN 'today' THEN f.task_state='open'
                      AND (f.due_at AT TIME ZONE 'Asia/Jakarta')::date=(now() AT TIME ZONE 'Asia/Jakarta')::date
                    ELSE true END
      ORDER BY f.due_at,l.id LIMIT 51 OFFSET $5`,
    [profile, search, filter, c.user.id, offset]
  );
  const staff = hasRole(c.user, 'owner') && filter !== 'history'
    ? (await query(eligibleStaff + ' ORDER BY u.full_name')).rows : [];
  const items = rows.rows.slice(0, 50).map(r => {
    const url = '/crm/' + r.id;
    const rev = String(r.revision);
    const name = esc(r.contact_person || r.company_name || 'Kontak baru');
    const scope = r.consent==='wa_only' ? 'Hanya WhatsApp' : r.consent==='email_only' ? 'Hanya email' : '';
    const contact = `<a href="/crm?profile=${esc(r.profile_id)}">${name}</a><br>${esc(r.phone || '—')}<br>${esc(r.source)}<br><strong>${scope}</strong>`;
    const lead = `<a href="/leads/${esc(r.id)}">${esc(r.lead_number)}</a><br>${esc(r.inquiry_text.slice(0,160))}`;
    const closed = ['history','stopped'].includes(filter);
    const schedule = filter==='stopped' ? 'Kontak diblokir' : closed ? (r.project_id ? `<a href="/projects/${esc(r.project_id)}">Buka proyek</a>` : 'Batal')
      : r.task_state==='waiting'
        ? `<strong>Menunggu pelanggan</strong><br>hingga ${wib(r.waiting_until)}<br><span class="small">Janji: ${esc(r.promise_note || '—')}</span>`
        : (r.late ? '<strong>Terlambat</strong><br>' : '') + wib(r.due_at);
    let action = '';
    if (!closed && !r.assigned_to) {
      action = postButton(c, url + '/claim', 'Ambil tugas', { fields: { revision: rev } });
    } else if (!closed && r.assigned_to === c.user.id) {
      action = `<details><summary class="btn btn-sm">Jadwalkan ulang</summary>
        <form class="stack" method="post" action="${esc(url)}/schedule">
        ${csrfInput(c)}<input type="hidden" name="revision" value="${rev}">
        ${field('Tenggat (WIB)', '<input type="datetime-local" name="due" required>')}
        ${field('Hasil kontak atau alasan', '<textarea name="note" maxlength="500" required></textarea>')}
        <button class="btn btn-primary">Simpan</button></form></details>
        <details><summary class="btn btn-sm">Tunda / janji pelanggan</summary>
        <form class="stack" method="post" action="${esc(url)}/defer">
        ${csrfInput(c)}<input type="hidden" name="revision" value="${rev}">
        ${field('Hubungi lagi pada (WIB)', '<input type="datetime-local" name="due" required>')}
        ${field('Janji atau alasan penundaan', '<textarea name="note" maxlength="500" required></textarea>')}
        <button class="btn btn-primary">Tunda sampai waktu ini</button></form></details>`;
      if (r.task_state==='waiting') {
        action += postButton(c, url + '/wake', 'Aktifkan sekarang', { cls: 'btn-ghost', fields: { revision: rev } });
      }
    } else if (!closed && r.assigned_to && r.assigned_to !== c.user.id) {
      action = postButton(c, url + '/request-transfer', 'Minta pengalihan', { cls: 'btn-ghost', fields: { revision: rev } });
    }
    if (!closed && (hasRole(c.user,'owner') || r.assigned_to === c.user.id)) {
      action += `<a class="btn btn-sm" href="${esc(url)}/draft?channel=wa">Draf WA</a><a class="btn btn-sm" href="${esc(url)}/draft?channel=email">Draf email</a>`;
    }
    if (r.transfer_requested && !closed) action += ' <span class="badge badge-warn">Diminta dialihkan</span>';
    const candidates = staff.filter(u => u.id !== r.assigned_to);
    if (!closed && candidates.length) {
      action += `<details><summary class="btn btn-sm">Tugaskan</summary>
        <form class="stack" method="post" action="${esc(url)}/assign">
        ${csrfInput(c)}<input type="hidden" name="revision" value="${rev}">
        ${field('Petugas baru', '<select required name="staff">' + candidates.map(u =>
          `<option value="${esc(u.id)}">${esc(u.full_name)}</option>`).join('') + '</select>')}
        <label style="display:flex;gap:6px;align-items:center;font-weight:500"><input type="checkbox" name="share_draft" value="1"> Bagikan draf saya secara eksplisit</label>
        <button class="btn btn-primary">Tugaskan tanpa mengubah tenggat</button></form></details>`;
    }
    if (hasRole(c.user,'owner') || r.assigned_to===c.user.id) {
      action += `<a class="btn btn-sm" href="${esc(url)}/identity">Identitas & izin</a>`;
    }
    if (r.project_id && (hasRole(c.user,'owner') || r.assigned_to===c.user.id)) {
      action += `<a class="btn btn-sm" href="${esc(url)}/messages">Pesan proyek</a>`;
    }
    return [contact,lead,schedule,esc(r.full_name || 'Belum ditugaskan'),esc(r.note || '—'),action];
  });
  const url = (start: number) => esc('/crm?' + new URLSearchParams({filter,q:search,profile,start:String(start)}));
  const body = `<div class="card-head"><form method="get" class="convert-form">
    <input type="hidden" name="profile" value="${esc(profile)}">
    <input type="search" name="q" placeholder="Nama, nomor atau kebutuhan" value="${esc(search)}">
    <select name="filter">${Object.entries(filters).map(([k,v])=>`<option value="${k}" ${filter===k?'selected':''}>${v}</option>`).join('')}</select>
    <button class="btn">Tampilkan</button><a class="btn" href="/crm">Reset</a></form>
    <a class="btn" href="/crm/reminders">Pengingat</a>
    <a class="btn" href="/crm/templates">Templat</a>
    ${hasRole(c.user,'owner')?'<a class="btn" href="/crm/mail">Email CRM</a>':''}
    <a class="btn btn-primary" href="/leads">Catat lead</a></div>
    ${card(profile?'Kebutuhan pada profil ini':'Tindak lanjut prospek',table(
      ['Kontak','Kebutuhan','Tenggat WIB','Petugas','Catatan terakhir','Tindakan'],items,'Tidak ada tugas untuk filter ini'))}
    ${offset ? `<a class="btn" href="${url(offset-50)}">Sebelumnya</a>` : ''}
    ${rows.rows.length>50 ? `<a class="btn" href="${url(offset+50)}">Berikutnya</a>` : ''}`;
  sendHtml(c.res, await page(c, { active:'crm', title:'CRM & Follow-up',
    subtitle:'Pilih nama untuk melihat kebutuhan satu profil. Klik nomor lead untuk kualifikasi dan konversi. Pengingat tidak mengirim pesan.', body }));
}

type Action = 'claim' | 'schedule' | 'assign';

async function change(c: Ctx, action: Action) {
  const revision = inputTrim(c, 'revision');
  if (!/^\d{1,9}$/.test(revision)) throw new Error('Muat ulang daftar tugas.');
  const schedule = action === 'schedule';
  const due = schedule ? parseDue(inputTrim(c, 'due')) : null;
  const note = inputTrim(c, 'note');
  if (schedule && (!note || note.length > 500)) throw new Error('Isi catatan maksimal 500 karakter.');
  if (action === 'assign' && !hasRole(c.user, 'owner')) throw new Error('Hanya owner yang dapat mengalihkan tugas.');
  const assignee = action === 'assign' ? inputTrim(c, 'staff') : c.user.id;
  await withTx(async client => {
    const lead = await client.query("SELECT id FROM leads WHERE id=$1 AND status IN ('open','qualified') FOR UPDATE", [c.params.id]);
    if (!lead.rowCount) throw new Error('Lead tidak aktif.');
    const task = (await client.query(
      'SELECT assigned_to, due_at, note, revision FROM crm_followups WHERE lead_id=$1 AND revision=$2 FOR UPDATE',
      [c.params.id, revision]
    )).rows[0];
    if (!task || (action === 'claim' && task.assigned_to) || (schedule && task.assigned_to !== c.user.id)) {
      throw new Error('Tugas berubah atau sudah diambil. Muat ulang daftar.');
    }
    if ((await client.query('SELECT crm_stopped($1) AS blocked',[c.params.id])).rows[0].blocked) {
      throw Error('Pelanggan meminta berhenti dihubungi.');
    }
    if (action === 'assign') {
      const valid = await client.query(eligibleStaff + ' AND u.id::text=$1 FOR SHARE', [assignee]);
      if (!valid.rowCount || assignee === task.assigned_to) throw new Error('Pilih sales atau owner aktif lainnya.');
    }
    const result = await client.query(
      `UPDATE crm_followups SET assigned_to=$2, revision=revision+1,
         due_at=coalesce($3,due_at), note=coalesce($4,note)
       WHERE lead_id=$1 RETURNING assigned_to,due_at,note,revision`,
      [c.params.id, assignee, due, schedule ? note : null]
    );
    let sharedDrafts = 0;
    if (action === 'assign' && inputTrim(c, 'share_draft') === '1' && task.assigned_to) {
      const shared = await client.query(
        `UPDATE crm_drafts SET shared=true, updated_at=now() WHERE case_id=$1 AND staff_id=$2`,
        [c.params.id, task.assigned_to]
      );
      sharedDrafts = shared.rowCount ?? 0;
    }
    await recordAudit(humanAudit(c.user, action + '_followup', 'lead', c.params.id,
      { oldValues: task, newValues: { ...result.rows[0], shared_drafts: sharedDrafts }, ipAddress: c.ip, userAgent: c.ua }), client);
  });
  const messages = { claim: 'Tugas berhasil diambil.', schedule: 'Jadwal disimpan.', assign: 'Petugas diperbarui.' };
  flashRedirect(c.res, action === 'assign' ? '/crm' : '/crm?filter=mine', messages[action], 'ok');
}

async function deferTask(c: Ctx) {
  const revision = inputTrim(c, 'revision');
  if (!/^\d{1,9}$/.test(revision)) throw new Error('Muat ulang daftar tugas.');
  const until = parseDue(inputTrim(c, 'due'));
  const note = inputTrim(c, 'note');
  if (!note || note.length > 500) throw new Error('Isi janji atau alasan penundaan maksimal 500 karakter.');
  await withTx(async (client) => {
    const lead = await client.query("SELECT id FROM leads WHERE id=$1 AND status IN ('open','qualified') FOR UPDATE", [c.params.id]);
    if (!lead.rowCount) throw new Error('Lead tidak aktif.');
    const task = (await client.query(
      'SELECT assigned_to, due_at, task_state, waiting_until, promise_note, revision FROM crm_followups WHERE lead_id=$1 AND revision=$2 FOR UPDATE',
      [c.params.id, revision]
    )).rows[0];
    if (!task) throw new Error('Tugas berubah. Muat ulang daftar.');
    if (task.assigned_to !== c.user.id && !hasRole(c.user, 'owner')) throw new Error('Hanya petugas terkait atau owner.');
    if ((await client.query('SELECT crm_stopped($1) AS blocked', [c.params.id])).rows[0].blocked) {
      throw Error('Pelanggan meminta berhenti dihubungi.');
    }
    const result = await client.query(
      `UPDATE crm_followups SET task_state='waiting', waiting_until=$2, due_at=$2, promise_note=$3,
              note=$3, revision=revision+1
        WHERE lead_id=$1 RETURNING task_state,waiting_until,due_at,promise_note,revision`,
      [c.params.id, until, note]
    );
    // Janji eksplisit pelanggan mengalahkan jadwal standar: pengingat rutin yang
    // jatuh sebelum waktu janji ditunda dan draf yang belum terkirim dikembalikan
    // ke antrean terjadwal.
    const shifted = await client.query(
      `UPDATE crm_reminders SET due_at=greatest(due_at,$2),
              status=CASE WHEN status='draft' THEN 'scheduled' ELSE status END,
              reason=CASE WHEN status='draft' THEN 'Ditunda mengikuti janji pelanggan' ELSE reason END,
              updated_at=now()
        WHERE case_id=$1 AND status IN ('scheduled','draft') AND due_at < $2`,
      [c.params.id, until]
    );
    await recordAudit(humanAudit(c.user, 'defer_followup', 'lead', c.params.id, {
      oldValues: task, newValues: { ...result.rows[0], shifted_reminders: shifted.rowCount ?? 0 }, ipAddress: c.ip, userAgent: c.ua,
    }), client);
  });
  flashRedirect(c.res, '/crm?filter=waiting', `Tugas ditunda sampai ${wib(until)} WIB.`, 'ok');
}

async function wakeTask(c: Ctx) {
  const revision = inputTrim(c, 'revision');
  if (!/^\d{1,9}$/.test(revision)) throw new Error('Muat ulang daftar tugas.');
  await withTx(async (client) => {
    const task = (await client.query(
      'SELECT assigned_to, task_state, waiting_until, revision FROM crm_followups WHERE lead_id=$1 AND revision=$2 FOR UPDATE',
      [c.params.id, revision]
    )).rows[0];
    if (!task) throw new Error('Tugas berubah. Muat ulang daftar.');
    if (task.assigned_to !== c.user.id && !hasRole(c.user, 'owner')) throw new Error('Hanya petugas terkait atau owner.');
    const result = await client.query(
      `UPDATE crm_followups SET task_state='open', waiting_until=NULL, revision=revision+1
        WHERE lead_id=$1 RETURNING task_state,revision`,
      [c.params.id]
    );
    await recordAudit(humanAudit(c.user, 'wake_followup', 'lead', c.params.id, {
      oldValues: task, newValues: result.rows[0], ipAddress: c.ip, userAgent: c.ua,
    }), client);
  });
  flashRedirect(c.res, '/crm?filter=mine', 'Tugas diaktifkan kembali.', 'ok');
}

async function requestTransfer(c: Ctx) {
  const revision = inputTrim(c, 'revision');
  if (!/^\d{1,9}$/.test(revision)) throw new Error('Muat ulang daftar tugas.');
  const task = (await query(
    'SELECT f.assigned_to,f.revision,l.status FROM crm_followups f JOIN leads l ON l.id=f.lead_id WHERE f.lead_id=$1',
    [c.params.id]
  )).rows[0];
  if (!task || String(task.revision) !== revision) throw new Error('Tugas berubah. Muat ulang daftar.');
  if (!['open', 'qualified'].includes(task.status)) throw new Error('Lead tidak aktif.');
  if (!task.assigned_to) throw new Error('Tugas belum ditugaskan; ambil langsung dari antrean.');
  if (task.assigned_to === c.user.id) throw new Error('Tugas ini sudah menjadi tanggung jawab Anda.');
  await recordAudit(humanAudit(c.user, 'request_followup_transfer', 'lead', c.params.id, {
    newValues: { from_staff: task.assigned_to, revision: Number(revision) }, ipAddress: c.ip, userAgent: c.ua,
  }));
  flashRedirect(c.res, '/crm', 'Permintaan pengalihan tercatat untuk owner.', 'ok');
}

export const crmRoutes: Route[] = [
  { method: 'GET', path: '/crm/mail', perm: 'lead:manage', handler: mailbox },
  { method: 'POST', path: '/crm/mail/sync', perm: 'lead:manage', handler: sync },
  { method: 'GET', path: '/crm/:id/messages', perm: 'lead:manage', handler: messages },
  { method: 'POST', path: '/crm/:id/messages', perm: 'lead:manage', handler: linkMessage },
  { method: 'GET', path: '/crm/:id/identity', perm: 'lead:manage', handler: identity },
  { method: 'POST', path: '/crm/:id/defer', perm: 'lead:manage', handler: deferTask },
  { method: 'POST', path: '/crm/:id/wake', perm: 'lead:manage', handler: wakeTask },
  { method: 'POST', path: '/crm/:id/request-transfer', perm: 'lead:manage', handler: requestTransfer },
  { method: 'POST', path: '/crm/:id/identity', perm: 'lead:manage', handler: decide },
  { method: 'GET', path: '/crm', perm: 'lead:manage', handler: queue },
  { method: 'POST', path: '/crm/:id/claim', perm: 'lead:manage', handler: c => change(c, 'claim') },
  { method: 'POST', path: '/crm/:id/schedule', perm: 'lead:manage', handler: c => change(c, 'schedule') },
  { method: 'POST', path: '/crm/:id/assign', perm: 'lead:manage', handler: c => change(c, 'assign') },
  ...crmInboxRoutes,
];
