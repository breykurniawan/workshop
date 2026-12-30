/**
 * Skenario integrasi tahap 03 (dipanggil hanya di database sementara test-crm):
 * draf per petugas/kanal, templat, pengiriman PDF penawaran/invoice dengan SMTP
 * lokal tiruan, janji & pengalihan, balasan masuk WA/IMAP, permintaan berhenti,
 * penjadwal ganda, kegagalan kirim, kalender kerja, dan konversi + versi baru.
 */
import assert from 'node:assert/strict';
import { query } from '../src/lib/db';
import { crmRoutes } from '../src/server/modules/crm';
import { salesRoutes } from '../src/server/modules/sales';
import { procurementRoutes } from '../src/server/modules/procurement';
import { billingRoutes } from '../src/server/modules/billing';
import { syncFolder } from '../src/services/imap';
import { ingestWahaMessage } from '../src/services/wa-inbound';
import { addWorkingDays, runDueReminders } from '../src/services/crm-reminders';
import type { Ctx } from '../src/server/ctx';
import { startFakeSmtp, pdfAttachmentOf } from './fake-smtp';

const routes = [...crmRoutes, ...salesRoutes, ...billingRoutes, ...procurementRoutes];

function route(method: string, path: string) {
  const found = routes.find((r) => r.method === method && r.path === path);
  if (!found) throw new Error(`Route uji tidak ditemukan: ${method} ${path}`);
  return found;
}

interface TestUser {
  id: string;
  username: string;
  fullName: string;
  email: string;
  roles: string[];
}

function makeCtx(
  user: TestUser,
  params: Record<string, string> = {},
  body: Record<string, string> = {},
  queryParams: Record<string, string> = {}
) {
  const res: any = {
    statusCode: 0,
    location: '',
    html: '',
    setHeader() {},
    writeHead(status: number, headers?: Record<string, string>) {
      this.statusCode = status;
      if (headers?.Location) this.location = headers.Location;
    },
    end(value?: unknown) {
      if (typeof value === 'string') this.html = value;
    },
  };
  const c = {
    csrf: 'test-token',
    query: new URLSearchParams(queryParams),
    user: { ...user, roles: [...user.roles], mustChangePassword: false },
    params,
    body: new URLSearchParams(body),
    ip: '127.0.0.1',
    ua: 'inbox-cases',
    url: new URL('http://127.0.0.1/'),
    session: { id: 'test-session', csrfToken: 'test-token' },
    flash: null,
    back: (fallback = '/dashboard') => fallback,
    res,
  } as unknown as Ctx;
  return { c, res };
}

async function call(
  method: string,
  path: string,
  user: TestUser,
  params: Record<string, string> = {},
  body: Record<string, string> = {},
  queryParams: Record<string, string> = {}
) {
  const { c, res } = makeCtx(user, params, body, queryParams);
  await route(method, path).handler(c);
  return { location: String(res.location), html: String(res.html), status: Number(res.statusCode) };
}

function flash(location: string) {
  const url = new URL(location, 'http://localhost');
  return {
    pathname: url.pathname,
    type: url.searchParams.get('flash'),
    msg: url.searchParams.get('msg') ?? '',
  };
}

export async function inboxCases() {
  const one = async (sql: string, args: unknown[] = []) => (await query(sql, args)).rows[0];
  const all = async (sql: string, args: unknown[] = []) => (await query(sql, args)).rows;
  const ownerRow = await one("SELECT id,username,full_name,email FROM users WHERE username='owner'");
  const salesRow = await one("SELECT id,username,full_name,email FROM users WHERE username='sales'");
  const owner: TestUser = {
    id: ownerRow.id,
    username: ownerRow.username,
    fullName: ownerRow.full_name,
    email: ownerRow.email,
    roles: ['owner'],
  };
  const sales: TestUser = {
    id: salesRow.id,
    username: salesRow.username,
    fullName: salesRow.full_name,
    email: salesRow.email,
    roles: ['sales'],
  };

  const verifyCustomer = async (customerId: string) => {
    await query(
      `INSERT INTO crm_verified_addresses(customer_id,channel,address,verified_by)
       SELECT customer_id,channel,address,$2 FROM crm_master_addresses WHERE customer_id=$1
       ON CONFLICT (customer_id,channel) DO UPDATE SET address=EXCLUDED.address,
         verified_by=EXCLUDED.verified_by, verified_at=now()`,
      [customerId, owner.id]
    );
  };

  const makeLead = async (label: string, phone: string, email: string) => {
    const customer = await one(
      `INSERT INTO customers(company_name,contact_person,phone,email)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [`Uji ${label}`, `Rina ${label}`, phone, email]
    );
    await verifyCustomer(customer.id);
    const waAddress = (await one('SELECT crm_phone($1) AS phone', [phone])).phone;
    const lead = await one(
      `INSERT INTO leads(lead_number,source,customer_id,contact_person,phone,inquiry_text,status)
       VALUES ($1,'whatsapp',$2,$3,$4,$5,'qualified') RETURNING id`,
      [`INBOX-${label}`, customer.id, `Rina ${label}`, phone, `Kanopi inbox ${label}`]
    );
    await query(
      `UPDATE crm_followups SET assigned_to=$2, due_at=now()+interval '1 day' WHERE lead_id=$1`,
      [lead.id, sales.id]
    );
    return { label, customerId: customer.id, leadId: lead.id, phone, waAddress, email };
  };

  const smtp = await startFakeSmtp();
  const envBackup = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    SMTP_SECURE: process.env.SMTP_SECURE,
    MAIL_FROM: process.env.MAIL_FROM,
  };
  process.env.SMTP_HOST = smtp.host;
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_USER = 'uji@localhost.test';
  process.env.SMTP_PASS = 'rahasia-uji';
  process.env.SMTP_SECURE = 'false';
  process.env.MAIL_FROM = 'Sakira Uji <uji@localhost.test>';

  try {
    const A = await makeLead('A', '081200000101', 'inbox-a@example.invalid');
    const B = await makeLead('B', '081200000102', 'inbox-b@example.invalid');
    const C = await makeLead('C', '081200000103', 'inbox-c@example.invalid');

    /* ================= K04: draf per petugas, kasus dan kanal ================= */
    const openDraft = await call('GET', '/crm/:id/draft', sales, { id: A.leadId }, {}, { channel: 'wa' });
    assert.match(openDraft.html, /Draf WhatsApp/);
    assert.match(openDraft.html, /disimpan per petugas, kasus dan kanal/);
    assert.equal(
      (await one('SELECT count(*)::int n FROM crm_drafts WHERE case_id=$1', [A.leadId])).n,
      0,
      'Membuka halaman draf tidak boleh membuat baris kosong.'
    );

    await call('POST', '/crm/:id/draft/save', sales, { id: A.leadId }, {
      channel: 'wa', recipient: A.waAddress, body: 'Halo WA awal',
    });
    await call('POST', '/crm/:id/draft/save', sales, { id: A.leadId }, {
      channel: 'email', recipient: A.email, subject: 'Subjek A', body: 'Halo Email awal',
    });
    const drafts = await all('SELECT * FROM crm_drafts WHERE case_id=$1 AND staff_id=$2 ORDER BY channel', [A.leadId, sales.id]);
    assert.equal(drafts.length, 2);
    const waDraft0 = drafts.find((d) => d.channel === 'wa')!;
    const emailDraft0 = drafts.find((d) => d.channel === 'email')!;
    assert.equal(waDraft0.recipient, A.waAddress);
    assert.equal(waDraft0.subject, '');
    assert.equal(emailDraft0.recipient, A.email);
    assert.equal(emailDraft0.subject, 'Subjek A');
    assert.equal(waDraft0.body, 'Halo WA awal');
    assert.equal(emailDraft0.body, 'Halo Email awal');
    const emailPage = await call('GET', '/crm/:id/draft', sales, { id: A.leadId }, {}, { channel: 'email' });
    assert.match(emailPage.html, /Halo Email awal/);
    assert.doesNotMatch(emailPage.html, /Halo WA awal/);
    const waPage = await call('GET', '/crm/:id/draft', sales, { id: A.leadId }, {}, { channel: 'wa' });
    assert.match(waPage.html, /Halo WA awal/);
    assert.doesNotMatch(waPage.html, /Halo Email awal/);

    /* ================= K05: templat dapat diedit dan kolom wajib ================= */
    const originalTemplate = await one("SELECT * FROM crm_templates WHERE code='size_request'");
    await assert.rejects(
      call('POST', '/crm/templates/:code', sales, { code: 'size_request' }, {
        name: 'Ditolak', subject: '', body: 'Halo {{nama}}', required_vars: 'nama', active: '1',
      }),
      /Hanya owner/
    );
    const newBody = 'Halo {{nama}}, mohon ukuran {{proyek}} ({{ukuran}}). Terima kasih.';
    const savedTemplate = await call('POST', '/crm/templates/:code', owner, { code: 'size_request' }, {
      name: 'Permintaan ukuran', subject: '', body: newBody, required_vars: 'nama, proyek, ukuran', active: '1',
    });
    assert.equal(flash(savedTemplate.location).type, 'ok');
    const updatedTemplate = await one("SELECT * FROM crm_templates WHERE code='size_request'");
    assert.equal(updatedTemplate.body, newBody);
    assert.deepEqual(updatedTemplate.required_vars, ['nama', 'proyek', 'ukuran']);
    await assert.rejects(
      call('POST', '/crm/:id/draft/template', sales, { id: A.leadId }, {
        channel: 'wa', template_code: 'size_request', var_nama: 'Rina', var_proyek: 'Kanopi',
      }),
      /Kolom wajib templat belum diisi: ukuran/
    );
    const applied = await call('POST', '/crm/:id/draft/template', sales, { id: A.leadId }, {
      channel: 'wa', template_code: 'size_request', var_nama: 'Rina', var_proyek: 'Kanopi', var_ukuran: '4 x 6 m',
    });
    assert.equal(flash(applied.location).type, 'ok');
    const waDraftTpl = await one("SELECT * FROM crm_drafts WHERE case_id=$1 AND staff_id=$2 AND channel='wa'", [A.leadId, sales.id]);
    assert.match(waDraftTpl.body, /Halo Rina, mohon ukuran Kanopi \(4 x 6 m\)/);
    assert.doesNotMatch(waDraftTpl.body, /\{\{/);
    assert.equal(waDraftTpl.template_code, 'size_request');
    assert.equal(waDraftTpl.recipient, A.waAddress);
    // Kembalikan templat ke isi semula.
    const restoredTemplate = await call('POST', '/crm/templates/:code', owner, { code: 'size_request' }, {
      name: originalTemplate.name,
      subject: originalTemplate.subject,
      body: originalTemplate.body,
      required_vars: (originalTemplate.required_vars ?? []).join(', '),
      active: originalTemplate.active ? '1' : '',
    });
    assert.equal(flash(restoredTemplate.location).type, 'ok');
    // Placeholder tersisa memblokir pengiriman.
    await call('POST', '/crm/:id/draft/save', sales, { id: A.leadId }, {
      channel: 'email', recipient: A.email, subject: 'Subjek A', body: 'Halo {{nama}}',
    });
    await assert.rejects(
      call('POST', '/crm/:id/draft/send', sales, { id: A.leadId }, { channel: 'email' }),
      /kolom templat yang belum diisi/
    );
    await call('POST', '/crm/:id/draft/save', sales, { id: A.leadId }, {
      channel: 'email', recipient: A.email, subject: 'Subjek A', body: 'Halo Email awal',
    });

    /* ================= K04: peringatan pesan baru dan konfirmasi basi ================= */
    const contactA = await one(
      `INSERT INTO wa_contacts(phone,contact_type,customer_id) VALUES ($1,'customer',$2)
       ON CONFLICT(phone) DO UPDATE SET customer_id=EXCLUDED.customer_id RETURNING id`,
      [A.waAddress, A.customerId]
    );
    const convA = await one(
      `INSERT INTO wa_conversations(contact_id,phone,ai_enabled) VALUES ($1,$2,false)
       ON CONFLICT DO NOTHING RETURNING id`,
      [contactA.id, A.waAddress]
    );
    const convAId =
      convA?.id ?? (await one('SELECT id FROM wa_conversations WHERE contact_id=$1 ORDER BY created_at LIMIT 1', [contactA.id])).id;
    await query("UPDATE wa_conversations SET ai_enabled=false WHERE id=$1", [convAId]);
    await query(
      `INSERT INTO wa_messages(conversation_id,direction,from_phone,body,created_at)
       VALUES ($1,'in',$2,'Saya sudah mengirim ukuran baru',now()+interval '1 minute')`,
      [convAId, A.waAddress]
    );
    const warningPage = await call('GET', '/crm/:id/draft', sales, { id: A.leadId }, {}, { channel: 'email' });
    assert.match(warningPage.html, /Pesan baru masuk sejak draf ini dibuat/);
    assert.match(warningPage.html, /name="seen_inbound"/);
    const lastInbound = new Date((await one('SELECT crm_case_last_inbound($1) AS at', [A.leadId])).at);
    await assert.rejects(
      call('POST', '/crm/:id/draft/send', sales, { id: A.leadId }, { channel: 'email' }),
      /Ada pesan baru masuk/
    );
    await assert.rejects(
      call('POST', '/crm/:id/draft/send', sales, { id: A.leadId }, {
        channel: 'email', ack_new: '1', seen_inbound: new Date(lastInbound.getTime() - 1000).toISOString(),
      }),
      /setelah halaman dimuat/
    );
    // Penerima milik pelanggan lain tidak boleh dipakai.
    await call('POST', '/crm/:id/draft/save', sales, { id: A.leadId }, {
      channel: 'email', recipient: B.email, subject: 'Subjek A', body: 'Halo Email awal',
    });
    await assert.rejects(
      call('POST', '/crm/:id/draft/send', sales, { id: A.leadId }, {
        channel: 'email', ack_new: '1', seen_inbound: lastInbound.toISOString(),
      }),
      /belum terverifikasi/
    );
    // Kembalikan penerima lalu kirim dengan konfirmasi yang benar.
    await call('POST', '/crm/:id/draft/save', sales, { id: A.leadId }, {
      channel: 'email', recipient: A.email, subject: 'Subjek A', body: 'Halo Email awal',
    });
    const emailDraftBeforeSend = await one(
      "SELECT * FROM crm_drafts WHERE case_id=$1 AND staff_id=$2 AND channel='email'",
      [A.leadId, sales.id]
    );
    const mailsBeforeDraft = smtp.mails.length;
    const sentEmailDraft = await call('POST', '/crm/:id/draft/send', sales, { id: A.leadId }, {
      channel: 'email', ack_new: '1', seen_inbound: lastInbound.toISOString(),
    });
    const sentEmailFlash = flash(sentEmailDraft.location);
    assert.equal(sentEmailFlash.type, 'ok');
    assert.match(sentEmailFlash.msg, /email terkirim/);
    assert.equal(smtp.mails.length, mailsBeforeDraft + 1);
    const draftEmailLog = await one(
      "SELECT * FROM email_log WHERE reference_type='lead' AND reference_id=$1 ORDER BY created_at DESC LIMIT 1",
      [A.leadId]
    );
    assert.equal(draftEmailLog.status, 'sent');
    assert.equal(draftEmailLog.to_email, A.email);
    const retainedDraft = await one('SELECT * FROM crm_drafts WHERE id=$1', [emailDraftBeforeSend.id]);
    assert.equal(retainedDraft.body, 'Halo Email awal');
    assert.equal(Number(retainedDraft.revision), Number(emailDraftBeforeSend.revision) + 1);
    assert.ok(new Date(retainedDraft.baseline_at).getTime() > new Date(emailDraftBeforeSend.baseline_at).getTime());
    const draftReq = await one("SELECT * FROM crm_send_requests WHERE dedupe_key=$1", [
      `draft:${emailDraftBeforeSend.id}:${emailDraftBeforeSend.revision}`,
    ]);
    assert.equal(draftReq.status, 'sent');
    // Kanal WA tanpa gateway harus dilewati dan tidak menandai sukses.
    const waDraftNow = await one("SELECT * FROM crm_drafts WHERE case_id=$1 AND staff_id=$2 AND channel='wa'", [A.leadId, sales.id]);
    const skippedWa = await call('POST', '/crm/:id/draft/send', sales, { id: A.leadId }, {
      channel: 'wa', ack_new: '1', seen_inbound: lastInbound.toISOString(),
    });
    const skippedWaFlash = flash(skippedWa.location);
    assert.equal(skippedWaFlash.type, 'warn');
    assert.match(skippedWaFlash.msg, /dilewati/);
    const waReq = await one("SELECT * FROM crm_send_requests WHERE dedupe_key=$1", [
      `draft:${waDraftNow.id}:${waDraftNow.revision}`,
    ]);
    assert.equal(waReq.status, 'skipped');

    /* ================= K04: berbagi dan salin draf eksplisit ================= */
    const shareWa = await call('POST', '/crm/:id/draft/share', sales, { id: A.leadId }, { channel: 'wa' });
    assert.equal(flash(shareWa.location).type, 'ok');
    const sharedFlags = await all('SELECT channel,shared FROM crm_drafts WHERE case_id=$1 AND staff_id=$2 ORDER BY channel', [A.leadId, sales.id]);
    assert.deepEqual(sharedFlags, [{ channel: 'email', shared: false }, { channel: 'wa', shared: true }]);
    const ownerEmailView = await call('GET', '/crm/:id/draft', owner, { id: A.leadId }, {}, { channel: 'email' });
    assert.doesNotMatch(ownerEmailView.html, /Draf tim yang dibagikan/);
    const ownerWaView = await call('GET', '/crm/:id/draft', owner, { id: A.leadId }, {}, { channel: 'wa' });
    assert.match(ownerWaView.html, /Draf tim yang dibagikan/);
    assert.match(ownerWaView.html, /Halo Rina, mohon ukuran Kanopi/);
    assert.equal(
      (await one('SELECT count(*)::int n FROM crm_drafts WHERE case_id=$1 AND staff_id=$2', [A.leadId, owner.id])).n,
      0,
      'Melihat draf tim tidak boleh membuat draf kosong.'
    );
    const adopted = await call('POST', '/crm/:id/draft/adopt', owner, { id: A.leadId }, { draft_id: waDraftNow.id });
    assert.equal(flash(adopted.location).type, 'ok');
    const ownerDraft = await one("SELECT * FROM crm_drafts WHERE case_id=$1 AND staff_id=$2 AND channel='wa'", [A.leadId, owner.id]);
    assert.equal(ownerDraft.body, waDraftNow.body);
    assert.equal(ownerDraft.recipient, A.waAddress);
    assert.equal(ownerDraft.shared, false);
    await assert.rejects(
      call('POST', '/crm/:id/draft/adopt', owner, { id: A.leadId }, { draft_id: waDraftNow.id }),
      /sudah memiliki draf/
    );

    /* ================= K08 & K18: tunda, janji pelanggan, pengalihan ================= */
    const reminderA = await one(
      `INSERT INTO crm_reminders(case_id,channel,kind,stage,due_at,since_at,status,recipient,assignee)
       VALUES ($1,'email','evaluation',0,now()+interval '1 hour',now(),'scheduled',$2,$3) RETURNING id`,
      [A.leadId, A.email, sales.id]
    );
    const leadARow = await one('SELECT revision,assigned_to FROM crm_followups WHERE lead_id=$1', [A.leadId]);
    const promiseDue = '2099-12-28T09:00';
    const deferredA = await call('POST', '/crm/:id/defer', sales, { id: A.leadId }, {
      revision: String(leadARow.revision), due: promiseDue, note: 'Pelanggan minta dihubungi Senin',
    });
    assert.equal(flash(deferredA.location).type, 'ok');
    const waitingA = await one(
      'SELECT task_state,waiting_until,due_at,promise_note,revision FROM crm_followups WHERE lead_id=$1',
      [A.leadId]
    );
    assert.equal(waitingA.task_state, 'waiting');
    assert.equal(waitingA.promise_note, 'Pelanggan minta dihubungi Senin');
    assert.equal(new Date(waitingA.waiting_until).toISOString(), '2099-12-28T02:00:00.000Z');
    assert.equal(new Date(waitingA.due_at).toISOString(), new Date(waitingA.waiting_until).toISOString());
    const shiftedReminder = await one('SELECT * FROM crm_reminders WHERE id=$1', [reminderA.id]);
    assert.equal(new Date(shiftedReminder.due_at).toISOString(), new Date(waitingA.waiting_until).toISOString());
    assert.equal(shiftedReminder.status, 'scheduled');
    const waitingPage = await call('GET', '/crm', sales, {}, {}, { filter: 'waiting' });
    assert.match(waitingPage.html, /Menunggu pelanggan/);
    assert.match(waitingPage.html, /Janji: Pelanggan minta dihubungi Senin/);
    assert.match(waitingPage.html, /Aktifkan sekarang/);
    // Pengingat yang jatuh tempo saat janji belum tiba tidak boleh dibuatkan draf.
    await query("UPDATE crm_reminders SET due_at=now()-interval '1 minute' WHERE id=$1", [reminderA.id]);
    await runDueReminders(new Date());
    assert.equal((await one('SELECT status FROM crm_reminders WHERE id=$1', [reminderA.id])).status, 'scheduled');
    await query('DELETE FROM crm_reminders WHERE id=$1', [reminderA.id]);

    // Pengalihan membawa janji dan membagikan draf secara eksplisit.
    await query('UPDATE crm_drafts SET shared=false WHERE case_id=$1 AND staff_id=$2', [A.leadId, sales.id]);
    const revForAssign = Number((await one('SELECT revision FROM crm_followups WHERE lead_id=$1', [A.leadId])).revision);
    const assigned = await call('POST', '/crm/:id/assign', owner, { id: A.leadId }, {
      revision: String(revForAssign), staff: owner.id, share_draft: '1',
    });
    assert.equal(flash(assigned.location).type, 'ok');
    const afterAssign = await one(
      'SELECT assigned_to,task_state,waiting_until,promise_note,revision FROM crm_followups WHERE lead_id=$1',
      [A.leadId]
    );
    assert.equal(afterAssign.assigned_to, owner.id);
    assert.equal(afterAssign.task_state, 'waiting');
    assert.equal(afterAssign.promise_note, 'Pelanggan minta dihubungi Senin');
    assert.equal(new Date(afterAssign.waiting_until).toISOString(), new Date(waitingA.waiting_until).toISOString());
    const sharedSalesDrafts = await all(
      'SELECT shared FROM crm_drafts WHERE case_id=$1 AND staff_id=$2 ORDER BY channel',
      [A.leadId, sales.id]
    );
    assert.deepEqual(sharedSalesDrafts, [{ shared: true }, { shared: true }]);
    const ownerDraftAfterAssign = await one(
      "SELECT shared FROM crm_drafts WHERE case_id=$1 AND staff_id=$2 AND channel='wa'",
      [A.leadId, owner.id]
    );
    assert.equal(ownerDraftAfterAssign.shared, false);
    const assignAudit = await one(
      "SELECT new_values FROM audit_log WHERE action='assign_followup' AND entity_id=$1 ORDER BY created_at DESC LIMIT 1",
      [A.leadId]
    );
    assert.equal(Number(assignAudit.new_values.shared_drafts), 2);
    // Sales meminta pengalihan kepada owner.
    const transferReq = await call('POST', '/crm/:id/request-transfer', sales, { id: A.leadId }, {
      revision: String(afterAssign.revision),
    });
    assert.equal(flash(transferReq.location).type, 'ok');
    const ownerQueue = await call('GET', '/crm', owner, {}, {}, { filter: 'all' });
    assert.match(ownerQueue.html, /Diminta dialihkan/);
    // Kembalikan penugasan ke sales dengan tenggat dan janji tetap.
    const revAfterTransfer = Number((await one('SELECT revision FROM crm_followups WHERE lead_id=$1', [A.leadId])).revision);
    await call('POST', '/crm/:id/assign', owner, { id: A.leadId }, {
      revision: String(revAfterTransfer), staff: sales.id,
    });
    const afterReturn = await one(
      'SELECT assigned_to,task_state,waiting_until,promise_note FROM crm_followups WHERE lead_id=$1',
      [A.leadId]
    );
    assert.equal(afterReturn.assigned_to, sales.id);
    assert.equal(afterReturn.task_state, 'waiting');
    assert.equal(afterReturn.promise_note, 'Pelanggan minta dihubungi Senin');

    // Tugas kembali saat jatuh tempo melalui penjadwal (bukan lewat balasan).
    const wakeAt = new Date(new Date(waitingA.waiting_until).getTime() + 1000);
    const woke = await runDueReminders(wakeAt);
    assert.ok(woke.woken >= 1);
    const afterWake = await one('SELECT task_state,waiting_until FROM crm_followups WHERE lead_id=$1', [A.leadId]);
    assert.equal(afterWake.task_state, 'open');
    assert.equal(afterWake.waiting_until, null);
    assert.equal((await one('SELECT count(*)::int n FROM crm_followups WHERE lead_id=$1', [A.leadId])).n, 1);

    /* ================= K17: balasan WA dan IMAP membatalkan pengingat ================= */
    const currentRev = async (leadId: string) =>
      Number((await one('SELECT revision FROM crm_followups WHERE lead_id=$1', [leadId])).revision);
    await call('POST', '/crm/:id/defer', sales, { id: A.leadId }, {
      revision: String(await currentRev(A.leadId)), due: '2099-12-29T09:00', note: 'Menunggu balasan pelanggan',
    });
    const reminderWaReply = await one(
      `INSERT INTO crm_reminders(case_id,channel,kind,stage,due_at,since_at,status,recipient,assignee)
       VALUES ($1,'wa','evaluation',0,now()-interval '1 minute',now()-interval '1 minute','scheduled',$2,$3) RETURNING id`,
      [A.leadId, A.waAddress, sales.id]
    );
    const waReply = await ingestWahaMessage({
      waMessageId: 'inbox-wa-reply-1',
      phone: A.waAddress,
      fromJid: `${A.waAddress}@c.us`,
      body: 'Baik, saya konfirmasi jadwalnya',
      msgType: 'chat',
      pushName: 'Rina A',
      timestamp: new Date(),
      raw: {},
    });
    assert.equal(waReply.ok, true);
    assert.equal((await one('SELECT status,reason FROM crm_reminders WHERE id=$1', [reminderWaReply.id])).status, 'cancelled');
    assert.equal((await one('SELECT reason FROM crm_reminders WHERE id=$1', [reminderWaReply.id])).reason, 'Pelanggan membalas');
    const afterWaReply = await one('SELECT task_state,waiting_until FROM crm_followups WHERE lead_id=$1', [A.leadId]);
    assert.equal(afterWaReply.task_state, 'open');
    assert.equal(afterWaReply.waiting_until, null);
    assert.ok(
      (await one(
        "SELECT count(*)::int n FROM audit_log WHERE action='crm_inbound_reply' AND entity_id=$1 AND new_values->>'channel'='wa'",
        [A.leadId]
      )).n >= 1
    );
    const afterWaReplyRun = await runDueReminders(new Date());
    assert.equal(afterWaReplyRun.drafted, 0);

    await call('POST', '/crm/:id/defer', sales, { id: A.leadId }, {
      revision: String(await currentRev(A.leadId)), due: '2099-12-30T09:00', note: 'Menunggu balasan email',
    });
    const reminderEmailReply = await one(
      `INSERT INTO crm_reminders(case_id,channel,kind,stage,due_at,since_at,status,recipient,assignee)
       VALUES ($1,'email','evaluation',0,now()-interval '1 minute',now()-interval '1 minute','scheduled',$2,$3) RETURNING id`,
      [A.leadId, A.email, sales.id]
    );
    const mailboxA = 'inbox-a@example.invalid';
    await syncFolder(mailboxA, 'INBOX', async () => ({
      validity: 1,
      more: false,
      messages: [
        {
          uid: 1,
          kind: 'reply',
          address: A.email,
          messageId: '<inbox-imap-reply-a@test>',
          parent: null,
          refs: [],
          text: 'Saya setuju, silakan lanjutkan',
          subject: 'Balasan email A',
          date: new Date().toISOString(),
          partial: false,
        },
      ],
    }));
    assert.equal((await one('SELECT status FROM crm_reminders WHERE id=$1', [reminderEmailReply.id])).status, 'cancelled');
    assert.equal((await one('SELECT reason FROM crm_reminders WHERE id=$1', [reminderEmailReply.id])).reason, 'Pelanggan membalas');
    assert.equal((await one('SELECT task_state FROM crm_followups WHERE lead_id=$1', [A.leadId])).task_state, 'open');
    assert.ok(
      (await one(
        "SELECT count(*)::int n FROM audit_log WHERE action='crm_inbound_reply' AND entity_id=$1 AND new_values->>'channel'='email'",
        [A.leadId]
      )).n >= 1
    );
    assert.ok(
      (await one("SELECT count(*)::int n FROM crm_mail WHERE mailbox=$1 AND kind='reply'", [mailboxA])).n >= 1
    );

    // Permintaan berhenti dihubungi lewat WA memblokir semua kanal.
    await call('POST', '/crm/:id/defer', sales, { id: C.leadId }, {
      revision: String(await currentRev(C.leadId)), due: '2099-12-31T09:00', note: 'Jangan dihubungi lagi',
    });
    const reminderCWa = await one(
      `INSERT INTO crm_reminders(case_id,channel,kind,stage,due_at,since_at,status,recipient,assignee)
       VALUES ($1,'wa','evaluation',0,now()+interval '1 hour',now(),'scheduled',$2,$3) RETURNING id`,
      [C.leadId, C.waAddress, sales.id]
    );
    const reminderCEmail = await one(
      `INSERT INTO crm_reminders(case_id,channel,kind,stage,due_at,since_at,status,recipient,assignee)
       VALUES ($1,'email','evaluation',1,now()+interval '1 hour',now(),'scheduled',$2,$3) RETURNING id`,
      [C.leadId, C.email, sales.id]
    );
    const contactC = await one(
      `INSERT INTO wa_contacts(phone,contact_type,customer_id) VALUES ($1,'customer',$2)
       ON CONFLICT(phone) DO UPDATE SET customer_id=EXCLUDED.customer_id RETURNING id`,
      [C.waAddress, C.customerId]
    );
    const convC = await one(
      `INSERT INTO wa_conversations(contact_id,phone,ai_enabled) VALUES ($1,$2,false)
       ON CONFLICT DO NOTHING RETURNING id`,
      [contactC.id, C.waAddress]
    );
    const convCId =
      convC?.id ?? (await one('SELECT id FROM wa_conversations WHERE contact_id=$1 ORDER BY created_at LIMIT 1', [contactC.id])).id;
    await query("UPDATE wa_conversations SET ai_enabled=false WHERE id=$1", [convCId]);
    const stopRes = await ingestWahaMessage({
      waMessageId: 'inbox-wa-stop-1',
      phone: C.waAddress,
      fromJid: `${C.waAddress}@c.us`,
      body: 'STOP',
      msgType: 'chat',
      pushName: 'Rina C',
      timestamp: new Date(),
      raw: {},
    });
    assert.equal(stopRes.ok, true);
    const stopProfile = await one(
      'SELECT p.consent FROM crm_followups f JOIN crm_profiles p ON p.id=f.profile_id WHERE f.lead_id=$1',
      [C.leadId]
    );
    assert.equal(stopProfile.consent, 'stopped');
    const blockedC = await one("SELECT crm_blocked($1,'wa') AS wa, crm_blocked($1,'email') AS email, crm_stopped($1) AS stopped", [C.leadId]);
    assert.deepEqual(blockedC, { wa: true, email: true, stopped: true });
    for (const id of [reminderCWa.id, reminderCEmail.id]) {
      const row = await one('SELECT status,reason FROM crm_reminders WHERE id=$1', [id]);
      assert.equal(row.status, 'cancelled');
      assert.equal(row.reason, 'Kontak berhenti dihubungi');
    }
    const afterStopTask = await one('SELECT task_state,waiting_until FROM crm_followups WHERE lead_id=$1', [C.leadId]);
    assert.equal(afterStopTask.task_state, 'open');
    assert.equal(afterStopTask.waiting_until, null);
    assert.ok(
      (await one("SELECT count(*)::int n FROM audit_log WHERE action='crm_stop_request' AND entity_id=$1", [C.leadId])).n >= 1
    );
    await query(
      `INSERT INTO crm_drafts(case_id,staff_id,channel,recipient,body,baseline_at)
       VALUES ($1,$2,'wa',$3,'Halo lagi',now())`,
      [C.leadId, sales.id, C.waAddress]
    );
    await assert.rejects(
      call('POST', '/crm/:id/draft/send', sales, { id: C.leadId }, { channel: 'wa' }),
      /berhenti dihubungi/
    );

    /* ================= K19: konversi membawa janji dan menghentikan pengingat ================= */
    await call('POST', '/crm/:id/defer', sales, { id: B.leadId }, {
      revision: String(await currentRev(B.leadId)), due: '2099-12-28T10:15', note: 'Pelanggan minta survei Senin',
    });
    const promiseB = await one('SELECT waiting_until,promise_note FROM crm_followups WHERE lead_id=$1', [B.leadId]);
    const preConvertReminder = await one(
      `INSERT INTO crm_reminders(case_id,channel,kind,stage,due_at,since_at,status,recipient,assignee)
       VALUES ($1,'email','evaluation',0,now()+interval '1 hour',now(),'scheduled',$2,$3) RETURNING id`,
      [B.leadId, B.email, sales.id]
    );
    const customerCountBefore = (await one('SELECT count(*)::int n FROM customers')).n;
    await call('POST', '/leads/:id/survey', owner, { id: B.leadId }, {
      location: 'Bogor', structure_type: 'kanopi', width_m: '4', length_m: '5', height_m: '3',
    });
    const survey = await one('SELECT id,area_m2 FROM surveys WHERE lead_id=$1', [B.leadId]);
    assert.equal(Number(survey.area_m2), 20);
    await call('POST', '/surveys/:id/approve', owner, { id: survey.id });
    const convertB = await call('POST', '/leads/:id/convert', sales, { id: B.leadId }, {
      project_name: 'Proyek Inbox B', location: 'Bogor', survey_id: survey.id,
    });
    const convertFlash = flash(convertB.location);
    assert.equal(convertFlash.type, 'ok');
    assert.match(convertFlash.pathname, /^\/projects\//);
    const projectB = await one("SELECT * FROM projects WHERE lead_id=$1", [B.leadId]);
    assert.ok(projectB);
    const projectBId = projectB.id;
    assert.equal(convertFlash.pathname, `/projects/${projectBId}`);
    assert.equal(projectB.promise_note, promiseB.promise_note);
    assert.equal(new Date(projectB.promise_at).toISOString(), new Date(promiseB.waiting_until).toISOString());
    assert.equal((await one('SELECT status FROM leads WHERE id=$1', [B.leadId])).status, 'converted');
    assert.equal((await one('SELECT count(*)::int n FROM customers')).n, customerCountBefore);
    const preReminderAfter = await one('SELECT status,reason FROM crm_reminders WHERE id=$1', [preConvertReminder.id]);
    assert.equal(preReminderAfter.status, 'cancelled');
    assert.equal(preReminderAfter.reason, 'Lead ditutup');
    const convertAgain = await call('POST', '/leads/:id/convert', sales, { id: B.leadId }, {
      project_name: 'Nama lain', location: 'Bogor',
    });
    assert.equal(flash(convertAgain.location).pathname, `/projects/${projectBId}`);
    assert.equal((await one('SELECT count(*)::int n FROM projects WHERE lead_id=$1', [B.leadId])).n, 1);
    const convertAudit = await one(
      "SELECT new_values FROM audit_log WHERE action='convert_lead' AND entity_id=$1 ORDER BY created_at DESC LIMIT 1",
      [projectBId]
    );
    assert.equal(convertAudit.new_values.promise_note, 'Pelanggan minta survei Senin');

    /* ================= K06 & K18: penawaran PDF, validasi ulang, tahap & kegagalan ================= */
    await query("UPDATE projects SET description='RAHASIA_INTERNAL_PROYEK' WHERE id=$1", [projectBId]);

    const insertQuote = async (
      number: string,
      options: { status?: string; createdHoursAgo?: number; validDays?: number; total?: number } = {}
    ) => {
      const row = await one(
        `INSERT INTO quotes(quote_number,project_id,validity_days,subtotal,discount_percent,discount_amount,
            ppn_rate,ppn,pph_rate,pph,total,margin_percent,hpp,exclusions,notes,status,valid_until,created_by,created_at)
         VALUES ($1,$2,14,1000000,0,0,11,$3,2,$4,$5,77.77,987654,'Tidak termasuk pondasi',
            'Catatan penawaran pelanggan',$6,
            (now() AT TIME ZONE 'Asia/Jakarta')::date + $7::int,$8,
            now() - ($9::text || ' hours')::interval)
         RETURNING *`,
        [
          number,
          projectBId,
          options.total === 1000000 ? 0 : 110000,
          options.total === 1000000 ? 0 : 20000,
          options.total ?? 1090000,
          options.status ?? 'approved',
          options.validDays ?? 14,
          owner.id,
          options.createdHoursAgo ?? 1,
        ]
      );
      return row;
    };
    const expiredQuote = await insertQuote('Q-INBOX-EXP', { createdHoursAgo: 4, validDays: -1 });
    const oldQuote = await insertQuote('Q-INBOX-OLD', { createdHoursAgo: 2 });
    const quoteV1 = await insertQuote('Q-INBOX-V1', { createdHoursAgo: 1 });
    await query(
      `INSERT INTO quote_items(quote_id,description,spec,quantity,unit,unit_price,total_price,sort_order)
       VALUES ($1,'Kanopi uji K06','Atap spandek',2,'unit',500000,1000000,1)`,
      [quoteV1.id]
    );
    await assert.rejects(
      call('POST', '/quotes/:id/send', owner, { id: expiredQuote.id }),
      /Masa berlaku penawaran sudah berakhir/
    );
    assert.equal((await one('SELECT email_started_at FROM quotes WHERE id=$1', [expiredQuote.id])).email_started_at, null);
    assert.equal(
      (await one("SELECT count(*)::int n FROM crm_send_requests WHERE dedupe_key LIKE $1", [`quote:${expiredQuote.id}:%`])).n,
      0
    );
    await assert.rejects(
      call('POST', '/quotes/:id/send', owner, { id: oldQuote.id }),
      /versi penawaran lebih baru/
    );
    assert.equal(
      (await one("SELECT count(*)::int n FROM crm_send_requests WHERE dedupe_key LIKE $1", [`quote:${oldQuote.id}:%`])).n,
      0
    );

    const mailsBeforeQuoteV1 = smtp.mails.length;
    const sendV1 = await call('POST', '/quotes/:id/send', owner, { id: quoteV1.id });
    const sendV1Flash = flash(sendV1.location);
    assert.equal(sendV1Flash.type, 'ok');
    assert.match(sendV1Flash.msg, /PDF terlampir/);
    assert.equal(sendV1Flash.pathname, `/quotes/${quoteV1.id}`);
    const quoteV1After = await one('SELECT status,sent_at,email_started_at FROM quotes WHERE id=$1', [quoteV1.id]);
    assert.equal(quoteV1After.status, 'sent');
    assert.ok(quoteV1After.sent_at);
    assert.equal(quoteV1After.email_started_at, null);
    const quoteV1Log = await one(
      "SELECT * FROM email_log WHERE reference_type='quote' AND reference_id=$1 AND status='sent' ORDER BY created_at DESC LIMIT 1",
      [quoteV1.id]
    );
    assert.ok(quoteV1Log?.message_id);
    const sendReqV1 = await one('SELECT * FROM crm_send_requests WHERE dedupe_key LIKE $1', [`quote:${quoteV1.id}:%`]);
    assert.equal(sendReqV1.status, 'sent');
    assert.equal(
      (await one('SELECT count(*)::int n FROM crm_send_attempts WHERE request_id=$1', [sendReqV1.id])).n,
      1
    );
    assert.equal(smtp.mails.length, mailsBeforeQuoteV1 + 1);
    const mailV1 = smtp.mails[smtp.mails.length - 1];
    assert.match(mailV1.raw, /Penawaran-Q-INBOX-V1\.pdf/i);
    const pdfV1 = pdfAttachmentOf(mailV1.raw);
    assert.ok(pdfV1, 'Lampiran PDF penawaran harus ada pada email.');
    assert.equal(pdfV1!.subarray(0, 5).toString('latin1'), '%PDF-');
    const pdfV1Text = pdfV1!.toString('latin1');
    assert.match(pdfV1Text, /PENAWARAN HARGA Q-INBOX-V1/);
    assert.match(pdfV1Text, /Kanopi uji K06/);
    assert.match(pdfV1Text, /Rp 1\.090\.000/);
    assert.doesNotMatch(pdfV1Text, /987\.654|77,77|RAHASIA_INTERNAL_PROYEK/);

    const v1Reminders = await all("SELECT * FROM crm_reminders WHERE quote_id=$1 ORDER BY stage", [quoteV1.id]);
    assert.equal(v1Reminders.length, 1);
    assert.equal(v1Reminders[0].kind, 'quote_followup');
    assert.equal(v1Reminders[0].channel, 'email');
    assert.equal(v1Reminders[0].recipient, B.email);
    assert.equal(v1Reminders[0].status, 'scheduled');
    const quoteV1SentAt = new Date(quoteV1After.sent_at);
    assert.equal(new Date(v1Reminders[0].due_at).toISOString(), addWorkingDays(quoteV1SentAt, 2).toISOString());

    // Janji K19 tetap menahan pengingat meski penawaran sudah dikirim.
    await query("UPDATE crm_reminders SET due_at=now()-interval '1 minute' WHERE id=$1", [v1Reminders[0].id]);
    await runDueReminders(new Date());
    assert.equal((await one('SELECT status FROM crm_reminders WHERE id=$1', [v1Reminders[0].id])).status, 'scheduled');

    // Simulasikan berakhirnya janji hanya untuk kasus B. Penjadwal membuka tugas.
    await query("UPDATE crm_followups SET waiting_until=now()-interval '1 minute' WHERE lead_id=$1", [B.leadId]);
    const [runA, runB] = await Promise.all([runDueReminders(new Date()), runDueReminders(new Date())]);
    assert.equal(runA.drafted + runB.drafted, 1);
    const stage0Draft = await one('SELECT status,subject,body FROM crm_reminders WHERE id=$1', [v1Reminders[0].id]);
    assert.equal(stage0Draft.status, 'draft');
    assert.match(stage0Draft.subject, /Tindak lanjut penawaran Q-INBOX-V1/);
    assert.match(stage0Draft.body, /Q-INBOX-V1/);
    assert.equal((await runDueReminders(new Date())).drafted, 0);

    // Kegagalan kirim tidak menaikkan tahap.
    smtp.mode = 'reject';
    const failedReminder = await call('POST', '/crm/reminders/:id/send', owner, { id: v1Reminders[0].id });
    const failedReminderFlash = flash(failedReminder.location);
    assert.equal(failedReminderFlash.type, 'err');
    assert.match(failedReminderFlash.msg, /Tahap tidak naik/);
    const stage0Failed = await one('SELECT * FROM crm_reminders WHERE id=$1', [v1Reminders[0].id]);
    assert.equal(stage0Failed.status, 'draft');
    assert.match(stage0Failed.reason, /Pengiriman failed/);
    assert.equal((await one('SELECT count(*)::int n FROM crm_reminders WHERE quote_id=$1', [quoteV1.id])).n, 1);
    const reminderReq = await one('SELECT * FROM crm_send_requests WHERE dedupe_key=$1', [`reminder:${v1Reminders[0].id}`]);
    assert.equal(reminderReq.status, 'failed');
    assert.equal(
      (await one('SELECT count(*)::int n FROM crm_send_attempts WHERE request_id=$1', [reminderReq.id])).n,
      1
    );
    assert.equal((await one('SELECT status FROM quotes WHERE id=$1', [quoteV1.id])).status, 'sent');

    // Percobaan ulang berhasil menaikkan tahap dan menjadwalkan H+5 dari pengiriman pertama.
    smtp.mode = 'accept';
    const sentStage0 = await call('POST', '/crm/reminders/:id/send', owner, { id: v1Reminders[0].id });
    assert.equal(flash(sentStage0.location).type, 'ok');
    assert.equal((await one('SELECT status FROM crm_reminders WHERE id=$1', [v1Reminders[0].id])).status, 'sent');
    const v1Stage1 = await one("SELECT * FROM crm_reminders WHERE quote_id=$1 AND stage=1", [quoteV1.id]);
    assert.ok(v1Stage1);
    assert.equal(v1Stage1.status, 'scheduled');
    assert.equal(new Date(v1Stage1.due_at).toISOString(), addWorkingDays(quoteV1SentAt, 5).toISOString());
    assert.equal((await one('SELECT status FROM crm_send_requests WHERE id=$1', [reminderReq.id])).status, 'sent');
    assert.equal(
      (await one('SELECT count(*)::int n FROM crm_send_attempts WHERE request_id=$1', [reminderReq.id])).n,
      2
    );
    const reminderLog = await one(
      "SELECT * FROM email_log WHERE reference_type='quote' AND reference_id=$1 AND subject LIKE 'Tindak lanjut%' ORDER BY created_at DESC LIMIT 1",
      [quoteV1.id]
    );
    assert.equal(reminderLog.status, 'sent');

    // Versi baru membatalkan pengingat versi lama dan belum dijadwalkan sebelum bukti kirim.
    const quoteV2 = await insertQuote('Q-INBOX-V2', { status: 'pending_approval', createdHoursAgo: 0 });
    await query(
      `INSERT INTO quote_items(quote_id,description,spec,quantity,unit,unit_price,total_price,sort_order)
       VALUES ($1,'Kanopi revisi K06','Atap spandek tebal',2,'unit',525000,1050000,1)`,
      [quoteV2.id]
    );
    const v1Stage1Cancelled = await one('SELECT status,reason FROM crm_reminders WHERE id=$1', [v1Stage1.id]);
    assert.equal(v1Stage1Cancelled.status, 'cancelled');
    assert.equal(v1Stage1Cancelled.reason, 'Versi penawaran baru');
    assert.equal((await one('SELECT count(*)::int n FROM crm_reminders WHERE quote_id=$1', [quoteV2.id])).n, 0);
    const approvedV2 = await call('POST', '/quotes/:id/approve', owner, { id: quoteV2.id });
    assert.equal(flash(approvedV2.location).type, 'ok');
    assert.equal((await one('SELECT status FROM quotes WHERE id=$1', [quoteV2.id])).status, 'approved');
    smtp.mode = 'reject';
    const failedV2 = await call('POST', '/quotes/:id/send', owner, { id: quoteV2.id });
    const failedV2Flash = flash(failedV2.location);
    assert.equal(failedV2Flash.type, 'warn');
    assert.match(failedV2Flash.msg, /Pengiriman gagal/);
    const v2AfterFail = await one('SELECT status,sent_at,email_started_at FROM quotes WHERE id=$1', [quoteV2.id]);
    assert.equal(v2AfterFail.status, 'approved');
    assert.equal(v2AfterFail.sent_at, null);
    assert.equal(v2AfterFail.email_started_at, null);
    assert.equal((await one('SELECT count(*)::int n FROM crm_reminders WHERE quote_id=$1', [quoteV2.id])).n, 0);
    assert.equal(
      (await one("SELECT count(*)::int n FROM email_log WHERE reference_type='quote' AND reference_id=$1 AND status='failed'", [quoteV2.id])).n,
      1
    );
    smtp.mode = 'accept';
    const sentV2 = await call('POST', '/quotes/:id/send', owner, { id: quoteV2.id });
    assert.equal(flash(sentV2.location).type, 'ok');
    const quoteV2After = await one('SELECT status,sent_at FROM quotes WHERE id=$1', [quoteV2.id]);
    assert.equal(quoteV2After.status, 'sent');
    const v2Reminders = await all("SELECT * FROM crm_reminders WHERE quote_id=$1 ORDER BY stage", [quoteV2.id]);
    assert.equal(v2Reminders.length, 1);
    assert.equal(v2Reminders[0].stage, 0);
    assert.equal(new Date(v2Reminders[0].due_at).toISOString(), addWorkingDays(new Date(quoteV2After.sent_at), 2).toISOString());

    // Tahap H+5, H+10, lalu evaluasi menghentikan pengingat rutin.
    const sendStage = async (stage: number, expectNextStage: number | null) => {
      const row = await one('SELECT * FROM crm_reminders WHERE quote_id=$1 AND stage=$2', [quoteV2.id, stage]);
      await query("UPDATE crm_reminders SET due_at=now()-interval '1 minute' WHERE id=$1", [row.id]);
      await runDueReminders(new Date());
      const drafted = await one('SELECT * FROM crm_reminders WHERE id=$1', [row.id]);
      assert.equal(drafted.status, 'draft');
      const sent = await call('POST', '/crm/reminders/:id/send', owner, { id: row.id });
      assert.equal(flash(sent.location).type, 'ok');
      if (expectNextStage !== null) {
        const next = await one('SELECT * FROM crm_reminders WHERE quote_id=$1 AND stage=$2', [quoteV2.id, expectNextStage]);
        assert.ok(next);
        assert.equal(next.status, 'scheduled');
        const expectedDays = expectNextStage === 1 ? 5 : 10;
        assert.equal(
          new Date(next.due_at).toISOString(),
          addWorkingDays(new Date(quoteV2After.sent_at), expectedDays).toISOString()
        );
      }
    };
    await sendStage(0, 1);
    await sendStage(1, 2);
    await sendStage(2, null);
    const v2Evaluations = await all(
      "SELECT * FROM crm_reminders WHERE quote_id=$1 AND kind='evaluation' ORDER BY created_at",
      [quoteV2.id]
    );
    assert.equal(v2Evaluations.length, 1);
    assert.equal(v2Evaluations[0].status, 'scheduled');
    assert.equal(new Date(v2Evaluations[0].due_at).toISOString(), addWorkingDays(new Date(), 1).toISOString());
    await query("UPDATE crm_reminders SET due_at=now()-interval '1 minute' WHERE id=$1", [v2Evaluations[0].id]);
    await runDueReminders(new Date());
    const evaluationDraft = await one('SELECT * FROM crm_reminders WHERE id=$1', [v2Evaluations[0].id]);
    assert.equal(evaluationDraft.status, 'draft');
    assert.match(evaluationDraft.subject, /Evaluasi penawaran Q-INBOX-V2/);
    assert.match(evaluationDraft.body, /tentukan lanjut, tunda, atau batalkan/i);
    await runDueReminders(new Date());
    assert.equal(
      (await one("SELECT count(*)::int n FROM crm_reminders WHERE quote_id=$1 AND kind='evaluation'", [quoteV2.id])).n,
      1
    );
    const finishEval = await call('POST', '/crm/reminders/:id/result', owner, { id: v2Evaluations[0].id }, { outcome: 'sent' });
    assert.equal(flash(finishEval.location).type, 'ok');
    assert.equal((await one('SELECT status FROM crm_reminders WHERE id=$1', [v2Evaluations[0].id])).status, 'sent');
    assert.equal(
      (await one("SELECT count(*)::int n FROM crm_reminders WHERE quote_id=$1 AND status IN ('scheduled','draft')", [quoteV2.id])).n,
      0
    );

    /* ================= K06: pengiriman PDF invoice terbit ================= */
    const invoiceMain = await one(
      `INSERT INTO invoices(invoice_number,project_id,type,percent,subtotal,discount,ppn_rate,ppn,pph_rate,pph,total,
          due_date,status,paid_amount,sent_at,payment_bank_name,payment_account_number,payment_account_name,notes,created_by,created_at)
       VALUES ('INV-INBOX-1',$1,'dp',40,500000,0,11,55000,2,10000,545000,
          (now() AT TIME ZONE 'Asia/Jakarta')::date + 14,'sent',0,now(),
          'Bank Uji','1234567890','PT Uji Inbox','Catatan pelanggan invoice',$2,now())
       RETURNING *`,
      [projectBId, owner.id]
    );
    const invoiceDraft = await one(
      `INSERT INTO invoices(invoice_number,project_id,type,total,due_date,status,created_by)
       VALUES ('INV-INBOX-DRAFT',$1,'termin_ii',120000,(now() AT TIME ZONE 'Asia/Jakarta')::date + 14,'draft',$2) RETURNING id`,
      [projectBId, owner.id]
    );
    const invoicePaid = await one(
      `INSERT INTO invoices(invoice_number,project_id,type,subtotal,ppn,pph,total,due_date,status,paid_amount,created_by)
       VALUES ('INV-INBOX-PAID',$1,'termin_iii',100000,11000,2000,109000,
          (now() AT TIME ZONE 'Asia/Jakarta')::date + 14,'paid',109000,$2) RETURNING id`,
      [projectBId, owner.id]
    );
    await assert.rejects(
      call('POST', '/invoices/:id/send-email', owner, { id: invoiceDraft.id }),
      /Terbitkan invoice terlebih dahulu/
    );
    await assert.rejects(
      call('POST', '/invoices/:id/send-email', owner, { id: invoicePaid.id }),
      /lunas atau dibatalkan/
    );
    await query('UPDATE invoices SET email_started_at=now() WHERE id=$1', [invoiceMain.id]);
    await assert.rejects(
      call('POST', '/invoices/:id/send-email', owner, { id: invoiceMain.id }),
      /masih berjalan/
    );
    const hangingPage = await call('GET', '/invoices/:id', owner, { id: invoiceMain.id });
    assert.match(hangingPage.html, /Pengiriman email menggantung/);
    const draftPage = await call('GET', '/invoices/:id', owner, { id: invoiceDraft.id });
    assert.doesNotMatch(draftPage.html, new RegExp(`/invoices/${invoiceDraft.id}/send-email`));
    assert.match(draftPage.html, /tidak dapat dikirim lewat email/);
    const paidPage = await call('GET', '/invoices/:id', owner, { id: invoicePaid.id });
    assert.doesNotMatch(paidPage.html, new RegExp(`/invoices/${invoicePaid.id}/send-email`));
    await query('UPDATE invoices SET email_started_at=NULL WHERE id=$1', [invoiceMain.id]);
    const readyPage = await call('GET', '/invoices/:id', owner, { id: invoiceMain.id });
    assert.match(readyPage.html, new RegExp(`/invoices/${invoiceMain.id}/send-email`));

    const mailsBeforeInvoice = smtp.mails.length;
    const sentInvoice = await call('POST', '/invoices/:id/send-email', owner, { id: invoiceMain.id });
    const sentInvoiceFlash = flash(sentInvoice.location);
    assert.equal(sentInvoiceFlash.type, 'ok');
    assert.match(sentInvoiceFlash.msg, /PDF terlampir/);
    assert.equal((await one('SELECT email_started_at FROM invoices WHERE id=$1', [invoiceMain.id])).email_started_at, null);
    const invoiceLog = await one(
      "SELECT * FROM email_log WHERE reference_type='invoice' AND reference_id=$1 AND status='sent' ORDER BY created_at DESC LIMIT 1",
      [invoiceMain.id]
    );
    assert.ok(invoiceLog);
    assert.equal(invoiceLog.to_email, B.email);
    const invoiceReq = await one('SELECT * FROM crm_send_requests WHERE dedupe_key LIKE $1', [`invoice:${invoiceMain.id}:%`]);
    assert.equal(invoiceReq.status, 'sent');
    assert.equal(
      (await one("SELECT count(*)::int n FROM audit_log WHERE action='send_invoice_email' AND entity_id=$1 AND new_values->>'ok'='true'", [invoiceMain.id])).n,
      1
    );
    assert.equal(smtp.mails.length, mailsBeforeInvoice + 1);
    const invoiceMail = smtp.mails[smtp.mails.length - 1];
    assert.match(invoiceMail.raw, /Invoice-INV-INBOX-1\.pdf/i);
    const pdfInvoice = pdfAttachmentOf(invoiceMail.raw);
    assert.ok(pdfInvoice, 'Lampiran PDF invoice harus ada pada email.');
    assert.equal(pdfInvoice!.subarray(0, 5).toString('latin1'), '%PDF-');
    const pdfInvoiceText = pdfInvoice!.toString('latin1');
    assert.match(pdfInvoiceText, /INVOICE INV-INBOX-1/);
    assert.match(pdfInvoiceText, /Uji B/);
    assert.match(pdfInvoiceText, /Rp 545\.000/);
    assert.match(pdfInvoiceText, /Bank Uji/);
    assert.doesNotMatch(pdfInvoiceText, /RAHASIA_INTERNAL_PROYEK|margin|HPP/i);

    /* ================= Pesan proyek: email draf, quote, invoice, dedupe crm_mail ================= */
    await call('POST', '/crm/:id/draft/save', sales, { id: B.leadId }, {
      channel: 'email', recipient: B.email, subject: 'Draf proyek B', body: 'Halo dari proyek B',
    });
    const mailsBeforeProjectDraft = smtp.mails.length;
    const sentProjectDraft = await call('POST', '/crm/:id/draft/send', sales, { id: B.leadId }, { channel: 'email' });
    assert.equal(flash(sentProjectDraft.location).type, 'ok');
    assert.equal(smtp.mails.length, mailsBeforeProjectDraft + 1);
    const projectDraftLog = await one(
      "SELECT * FROM email_log WHERE reference_type='project' AND reference_id=$1 ORDER BY created_at DESC LIMIT 1",
      [projectBId]
    );
    assert.equal(projectDraftLog.status, 'sent');
    assert.equal(projectDraftLog.subject, 'Draf proyek B');
    const messagesPage = await call('GET', '/crm/:id/messages', owner, { id: B.leadId });
    assert.match(messagesPage.html, /Draf proyek B/);
    assert.match(messagesPage.html, /Penawaran Harga Q-INBOX-V1/);
    assert.match(messagesPage.html, /Penawaran Harga Q-INBOX-V2/);
    assert.match(messagesPage.html, /Invoice INV-INBOX-1/);
    // Email yang sama muncul di crm_mail sent tidak boleh menggandakan riwayat.
    await query(
      `INSERT INTO crm_mail(mailbox,folder,validity,uid,message_id,parent_id,refs,address,subject,body,partial,kind,project_id,received_at)
       VALUES ('inbox-b@example.invalid','Sent',1,900,$1,NULL,'{}',$2,$3,'Duplikat crm_mail',false,'sent',$4,now())`,
      [quoteV1Log.message_id, B.email, 'Penawaran Harga Q-INBOX-V1 — Proyek Inbox B', projectBId]
    );
    const dedupPage = await call('GET', '/crm/:id/messages', owner, { id: B.leadId });
    const subjectOccurrences = (dedupPage.html.match(/Penawaran Harga Q-INBOX-V1/g) ?? []).length;
    assert.equal(subjectOccurrences, 1, 'Email quote yang sama tidak boleh tampil ganda.');
    assert.match(dedupPage.html, /Duplikat crm_mail/);

    await transactionCases(owner, projectBId);

    return {
      projectBId,
      quoteV1Id: quoteV1.id,
      quoteV2Id: quoteV2.id,
      invoiceId: invoiceMain.id,
      leadIds: { A: A.leadId, B: B.leadId, C: C.leadId },
    };
  } finally {
    await smtp.close();
    for (const [key, value] of Object.entries(envBackup)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function transactionCases(owner: TestUser, projectId: string) {
  const one = async (sql: string, args: unknown[] = []) => (await query(sql, args)).rows[0];
  const project = { id: projectId };
  await call('POST', '/projects/:id/bom/generate', owner, project);
  const bom = (await query('SELECT id, quantity FROM bom_items WHERE project_id=$1', [projectId])).rows;
  assert.ok(bom.length > 0);
  await call('POST', '/projects/:id/bom/approve', owner, project);
  await assert.rejects(call('POST', '/bom-lines/:id/delete', owner, { id: bom[0].id }), /sudah disetujui/);
  const prices: Record<string,string> = {};
  for (const row of bom) {
    prices['bom_qty_' + row.id] = String(row.quantity);
    prices['bom_cost_' + row.id] = '10000';
  }
  await call('POST', '/projects/:id/estimates', owner, project, prices);
  const estimate = await one('SELECT id,price FROM estimates WHERE project_id=$1', [projectId]);
  const convert = () => call('POST', '/estimates/:id/quote', owner, { id: estimate.id });
  const attempts = await Promise.allSettled([convert(), convert()]);
  const errors = attempts.filter(r => r.status === 'rejected');
  assert.equal(errors.length, 1, errors.map(r => String(r.reason)).join(', '));
  assert.match(String(errors[0].reason), /sudah dikonversi/);
  const quotes = (await query('SELECT id,subtotal FROM quotes WHERE estimate_id=$1', [estimate.id])).rows;
  assert.equal(quotes.length, 1);
  assert.equal(Number(quotes[0].subtotal), Number(estimate.price));
  await call('POST', '/quotes/:id/approve', owner, { id: quotes[0].id });
  await call('POST', '/quotes/:id/accept', owner, { id: quotes[0].id });
  const activate = (number: string) => call('POST', '/projects/:id/contract', owner, { id: projectId }, {
    contract_number: number, value_dpp: '1000000', payment_terms: 'DP dan pelunasan',
    percent_dp: '40', percent_termin_ii: '60',
  });
  const results = await Promise.allSettled([activate('TEST-01'), activate('TEST-02')]);
  const failed = results.filter(r => r.status === 'rejected');
  assert.equal(failed.length, 1, failed.map(r => String(r.reason)).join(', '));
  assert.match(String(failed[0].reason), /sudah diaktifkan/);
  assert.equal((await one("SELECT count(*)::int n FROM audit_log WHERE entity_id=$1 AND action='activate_contract'", [projectId])).n, 1);
  assert.equal((await one('SELECT count(*)::int n FROM project_termins WHERE project_id=$1', [projectId])).n, 2);

  const supplier = await one("INSERT INTO suppliers(company_name) VALUES ('Supplier uji GR') RETURNING id");
  const item = await one("INSERT INTO items(code,name,unit) VALUES ('GR-TEST','Besi uji','btg') RETURNING id");
  const po = await one("INSERT INTO purchase_orders(po_number,supplier_id,status) VALUES ('PO-TEST-GR',$1,'approved') RETURNING id", [supplier.id]);
  const line = await one(`INSERT INTO purchase_order_items(po_id,item_id,description,quantity,unit,unit_price,total_price)
    VALUES ($1,$2,'Besi uji',10,'btg',10000,100000) RETURNING id`, [po.id,item.id]);
  const draft = async (qty: string) => {
    const result = await call('POST', '/procurement/gr', owner, {}, { po_id: po.id, ['qty_' + line.id]: qty });
    return flash(result.location).pathname.split('/').pop()!;
  };
  const post = (id: string) => call('POST', '/procurement/gr/:id/post', owner, { id });
  const first = await draft('6');
  const stale = await draft('6');
  await post(first);
  await assert.rejects(post(stale), /melebihi sisa pesanan/);
  await assert.rejects(post(first), /sudah diposting/);
  assert.equal((await one('SELECT status FROM goods_receipts WHERE id=$1', [stale])).status, 'draft');
  await post(await draft('4'));
  assert.equal((await one('SELECT status FROM purchase_orders WHERE id=$1', [po.id])).status, 'received');
  assert.equal((await one('SELECT sum(quantity)::int qty FROM stock_moves WHERE item_id=$1', [item.id])).qty, 10);
  const balances = await one(`SELECT sum(l.debit)::int debit,sum(l.credit)::int credit
    FROM journal_lines l JOIN journal_entries j ON j.id=l.entry_id
    JOIN goods_receipts g ON g.id=j.reference_id WHERE g.po_id=$1`, [po.id]);
  assert.deepEqual(balances, { debit: 100000, credit: 100000 });
}
