import { query, withTx } from '../../lib/db';
import { humanAudit, recordAudit } from '../../lib/audit';
import { sendMail } from '../../lib/mailer';
import { hasRole } from '../auth';
import { inputTrim, type Ctx, type Route } from '../ctx';
import { esc, flashRedirect, sendHtml } from '../http';
import { card, csrfInput, field, page, postButton, table } from '../ui';
import {
  adoptSharedDraft,
  applyTemplateToDraft,
  assertCaseStaff,
  findDraft,
  listSharedDrafts,
  listTemplates,
  loadCaseScope,
  saveDraft,
  sendCaseDraft,
  setDraftShared,
  updateTemplate,
  verifiedRecipients,
  type DraftChannel,
} from '../../services/crm-inbox';
import { lastInboundAt, recordReminderResult, type Queryable } from '../../services/crm-reminders';
import { claimSendRequest, finishSendRequest } from '../../services/crm-send';
import { sendToPhone } from '../../services/wa-store';

function channelOf(v: string | null | undefined): DraftChannel {
  return v === 'email' ? 'email' : 'wa';
}

function fmt(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isFinite(d.getTime())
    ? esc(d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }))
    : '—';
}

/* ============================== templat ============================== */

async function templatesPage(c: Ctx) {
  const rows = await listTemplates();
  const owner = hasRole(c.user, 'owner');
  const body =
    (owner
      ? '<div class="callout callout-info">Ubah isi templat dan kolom wajib. Placeholder ditulis <code>{{nama}}</code>. Pengiriman diblokir bila kolom wajib kosong.</div>'
      : '<div class="callout callout-warn">Hanya owner yang dapat mengubah templat. Anda dapat melihat isinya.</div>') +
    rows
      .map((t) => {
        const placeholders = [...new Set([...(t.body.match(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g) ?? []), ...(t.subject.match(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g) ?? [])])]
          .map((x) => x.replace(/[{}\s]/g, ''))
          .join(', ');
        if (!owner) {
          return card(`${t.name} (${t.code})`, `<p class="small muted">Kanal: ${t.channel === 'wa' ? 'WhatsApp' : 'Email'} · ${t.active ? 'Aktif' : 'Nonaktif'}</p>
            ${t.subject ? `<p><strong>Subjek:</strong> ${esc(t.subject)}</p>` : ''}
            <div class="quote-text" style="white-space:pre-wrap">${esc(t.body)}</div>
            <p class="small muted">Kolom wajib: ${esc((t.required_vars ?? []).join(', ') || '—')} · Placeholder: ${esc(placeholders || '—')}</p>`);
        }
        return card(
          `${t.name} (${t.code})`,
          `<form method="post" action="/crm/templates/${esc(t.code)}" class="stack">
            ${csrfInput(c)}
            <div class="grid-2">
              ${field('Nama', `<input name="name" value="${esc(t.name)}" maxlength="120" required>`)}
              ${field('Kolom wajib (pisahkan koma)', `<input name="required_vars" value="${esc((t.required_vars ?? []).join(', '))}">`, `Placeholder tersedia: ${placeholders || '—'}`)}
            </div>
            ${field('Subjek email (kosongkan untuk WhatsApp)', `<input name="subject" value="${esc(t.subject)}" maxlength="300">`)}
            ${field('Isi templat', `<textarea name="body" rows="5" required maxlength="6000">${esc(t.body)}</textarea>`)}
            <label style="display:flex;gap:6px;align-items:center;font-weight:500"><input type="checkbox" name="active" value="1"${t.active ? ' checked' : ''}> Aktif</label>
            <div class="form-actions"><button class="btn btn-primary">Simpan templat</button></div>
          </form>`
        );
      })
      .join('') +
    '<a href="/crm">Kembali ke CRM</a>';
  sendHtml(c.res, await page(c, { active: 'crm-templates', title: 'Templat Pesan CRM', subtitle: 'Permintaan ukuran, konfirmasi survei, pengantar penawaran, pengingat tagihan.', body }));
}

async function templateSave(c: Ctx) {
  if (!hasRole(c.user, 'owner')) throw new Error('Hanya owner yang dapat mengubah templat.');
  const code = c.params.code;
  await updateTemplate(
    code,
    {
      name: inputTrim(c, 'name'),
      subject: inputTrim(c, 'subject'),
      body: inputTrim(c, 'body'),
      required_vars: inputTrim(c, 'required_vars'),
      active: c.body.get('active') === '1',
    },
    c.user.id
  );
  flashRedirect(c.res, '/crm/templates', `Templat ${code} disimpan.`, 'ok');
}

/* ============================== draf kasus ============================== */

async function draftPage(c: Ctx) {
  const caseId = c.params.id;
  const channel = channelOf(c.query.get('channel'));
  const owner = hasRole(c.user, 'owner');
  const scope = await loadCaseScope(caseId);
  assertCaseStaff(scope, c.user.id, owner);
  const found = await findDraft(caseId, c.user.id, channel);
  const draft = found ?? {
    id: '',
    case_id: caseId,
    staff_id: c.user.id,
    channel,
    recipient: '',
    subject: '',
    body: '',
    template_code: null,
    baseline_at: new Date(),
    revision: 0,
    shared: false,
    updated_at: new Date(),
  };
  const [shared, templates, recipients, last] = await Promise.all([
    listSharedDrafts(caseId, channel, c.user.id),
    listTemplates(),
    verifiedRecipients(scope, channel),
    lastInboundAt(caseId),
  ]);
  const warning = Boolean(last && last.getTime() > new Date(draft.baseline_at).getTime());
  const activeTemplates = templates.filter((t) => t.active && t.channel === channel);
  const recipientOptions = `<option value="">Pilih penerima terverifikasi…</option>` +
    recipients
      .map((addr) => `<option value="${esc(addr)}"${draft.recipient === addr ? ' selected' : ''}>${esc(addr)}</option>`)
      .join('');
  const savedRecipientMissing = draft.recipient && !recipients.includes(draft.recipient);
  const newWarning = warning
    ? `<div class="callout callout-warn"><strong>Pesan baru masuk sejak draf ini dibuat (${fmt(last)}).</strong> Baca pesan terbaru sebelum mengirim. Draf lama tidak dikirim otomatis.
       <label style="display:flex;gap:6px;align-items:center;margin-top:6px"><input type="checkbox" name="ack_new" value="1" form="send-draft-form"> Saya sudah membaca pesan baru dan tetap ingin mengirim teks ini</label></div>`
    : '';
  const templateForms = activeTemplates
    .map((t) => {
      const vars = (t.required_vars ?? [])
        .map((v) => field(`{{${v}}} *`, `<input name="var_${esc(v)}" required maxlength="300">`))
        .join('');
      return `<details style="margin-top:8px"><summary class="btn btn-sm">Pakai templat: ${esc(t.name)}</summary>
        <form method="post" action="/crm/${esc(caseId)}/draft/template" class="stack" style="margin-top:8px">
          ${csrfInput(c)}<input type="hidden" name="channel" value="${channel}">
          <input type="hidden" name="template_code" value="${esc(t.code)}">
          ${vars || '<p class="small muted">Templat ini tidak memerlukan kolom isian.</p>'}
          <button class="btn btn-sm">Terapkan templat ke draf</button>
        </form></details>`;
    })
    .join('');
  const sharedHtml = shared.length
    ? card(
        'Draf tim yang dibagikan',
        shared
          .map(
            (d) => `<div class="subcard"><div class="subcard-head"><strong>Dibagikan oleh ${esc(d.staff_name || 'petugas lain')}</strong><span class="small muted">${fmt(d.updated_at)}</span></div>
              <p class="small">Penerima: ${esc(d.recipient || '—')}${d.subject ? ` · Subjek: ${esc(d.subject)}` : ''}</p>
              <div class="quote-text" style="white-space:pre-wrap">${esc(d.body)}</div>
              <form method="post" action="/crm/${esc(caseId)}/draft/adopt" style="margin-top:8px">${csrfInput(c)}
                <input type="hidden" name="draft_id" value="${esc(d.id)}"><button class="btn btn-sm">Salin ke draf saya (kanal sama)</button></form></div>`
          )
          .join(''),
        { flush: true }
      )
    : '';
  const body = `
    <p class="crumbs"><a href="/crm">← Kembali ke CRM</a></p>
    <section class="card">
      <h2>Draf ${channel === 'wa' ? 'WhatsApp' : 'Email'} · ${esc(scope.lead_number)}</h2>
      <p class="small muted">${esc(scope.contact_person || scope.contact_email || scope.phone || 'Kontak')} · ${esc(scope.company_name || 'Belum tertaut pelanggan')}
      · Draf disimpan per petugas, kasus dan kanal. Pindah kanal tidak menyalin isi atau penerima.</p>
      <div class="form-actions">
        <a class="btn btn-sm${channel === 'wa' ? ' btn-primary' : ''}" href="/crm/${esc(caseId)}/draft?channel=wa">Kanal WhatsApp</a>
        <a class="btn btn-sm${channel === 'email' ? ' btn-primary' : ''}" href="/crm/${esc(caseId)}/draft?channel=email">Kanal Email</a>
      </div>
      ${newWarning}
      ${!recipients.length ? `<div class="callout callout-warn">Belum ada alamat ${channel === 'wa' ? 'WhatsApp' : 'email'} terverifikasi di master pelanggan. Verifikasi melalui <a href="/crm/${esc(caseId)}/identity">Identitas &amp; izin</a>.</div>` : ''}
      ${savedRecipientMissing ? `<div class="callout callout-warn">Penerima tersimpan <code>${esc(draft.recipient)}</code> tidak lagi terverifikasi. Pilih alamat terverifikasi sebelum mengirim.</div>` : ''}
      <form method="post" action="/crm/${esc(caseId)}/draft/save" class="stack">
        ${csrfInput(c)}<input type="hidden" name="channel" value="${channel}">
        ${field('Penerima terverifikasi *', `<select name="recipient" required>${recipientOptions}</select>`)}
        ${channel === 'email' ? field('Subjek *', `<input name="subject" value="${esc(draft.subject)}" maxlength="300" required>`) : ''}
        ${field('Isi pesan *', `<textarea name="body" rows="8" maxlength="8000" required>${esc(draft.body)}</textarea>`)}
        <div class="form-actions"><button class="btn btn-primary">Simpan draf</button>
        <span class="small muted">Revisi ${draft.revision} · diperbarui ${fmt(draft.updated_at)}</span></div>
      </form>
      ${!draft.id ? '<p class="small muted">Simpan draf terlebih dahulu sebelum membagikannya atau menerapkan templat.</p>' : draft.shared ? '<p class="small muted">Draf ini sudah dibagikan ke tim untuk kanal ini.</p>' : postButton(c, `/crm/${esc(caseId)}/draft/share`, 'Bagikan draf ini ke tim', { fields: { channel } })}
      ${templateForms ? `<details style="margin-top:12px"><summary class="btn btn-sm">Terapkan templat</summary>${templateForms}</details>` : ''}
      <form id="send-draft-form" method="post" action="/crm/${esc(caseId)}/draft/send" class="stack" style="margin-top:12px" data-confirm="Kirim ${channel === 'wa' ? 'WhatsApp' : 'email'} ke penerima terverifikasi?">
        ${csrfInput(c)}<input type="hidden" name="channel" value="${channel}">
        ${last ? `<input type="hidden" name="seen_inbound" value="${esc(last.toISOString())}">` : ''}
        <button class="btn btn-primary">Kirim ${channel === 'wa' ? 'WhatsApp' : 'email'}${draft.recipient ? ` ke ${esc(draft.recipient)}` : ''}</button>
        <span class="small muted">Simpan perubahan terlebih dahulu. Server memeriksa ulang izin, penerima, status prospek dan pesan masuk terbaru.</span>
      </form>
    </section>
    ${sharedHtml}`;
  sendHtml(c.res, await page(c, { active: 'crm', title: `Draf ${channel === 'wa' ? 'WhatsApp' : 'Email'}`, subtitle: `${scope.lead_number} · ${scope.contact_person ?? ''}`, body }));
}

async function draftSave(c: Ctx) {
  const caseId = c.params.id;
  const owner = hasRole(c.user, 'owner');
  const scope = await loadCaseScope(caseId);
  assertCaseStaff(scope, c.user.id, owner);
  const channel = channelOf(inputTrim(c, 'channel'));
  const saved = await saveDraft({
    caseId,
    staffId: c.user.id,
    channel,
    recipient: inputTrim(c, 'recipient'),
    subject: inputTrim(c, 'subject'),
    body: inputTrim(c, 'body'),
  });
  await recordAudit(humanAudit(c.user, 'save_case_draft', 'lead', caseId, {
    newValues: { channel, recipient: saved.recipient, revision: saved.revision }, ipAddress: c.ip, userAgent: c.ua,
  }));
  flashRedirect(c.res, `/crm/${caseId}/draft?channel=${channel}`, 'Draf disimpan.', 'ok');
}

async function draftTemplate(c: Ctx) {
  const caseId = c.params.id;
  const owner = hasRole(c.user, 'owner');
  const scope = await loadCaseScope(caseId);
  assertCaseStaff(scope, c.user.id, owner);
  const channel = channelOf(inputTrim(c, 'channel'));
  const values: Record<string, string> = {};
  for (const [key, value] of c.body.entries()) {
    if (key.startsWith('var_')) values[key.slice(4)] = value;
  }
  const saved = await applyTemplateToDraft({
    caseId,
    staffId: c.user.id,
    channel,
    templateCode: inputTrim(c, 'template_code'),
    values,
  });
  await recordAudit(humanAudit(c.user, 'apply_case_template', 'lead', caseId, {
    newValues: { channel, template_code: saved.template_code, revision: saved.revision }, ipAddress: c.ip, userAgent: c.ua,
  }));
  flashRedirect(c.res, `/crm/${caseId}/draft?channel=${channel}`, 'Templat diterapkan ke draf. Periksa sebelum mengirim.', 'ok');
}

async function draftShare(c: Ctx) {
  const caseId = c.params.id;
  const owner = hasRole(c.user, 'owner');
  const scope = await loadCaseScope(caseId);
  assertCaseStaff(scope, c.user.id, owner);
  const channel = channelOf(inputTrim(c, 'channel'));
  const count = await setDraftShared(caseId, c.user.id, true, channel);
  if (!count) throw new Error('Draf belum ada.');
  await recordAudit(humanAudit(c.user, 'share_case_draft', 'lead', caseId, {
    newValues: { channel, shared: true }, ipAddress: c.ip, userAgent: c.ua,
  }));
  flashRedirect(c.res, `/crm/${caseId}/draft?channel=${channel}`, 'Draf dibagikan ke tim pada kanal ini.', 'ok');
}

async function draftAdopt(c: Ctx) {
  const caseId = c.params.id;
  const owner = hasRole(c.user, 'owner');
  const scope = await loadCaseScope(caseId);
  assertCaseStaff(scope, c.user.id, owner);
  const src = (await query('SELECT case_id,channel FROM crm_drafts WHERE id=$1 AND shared', [inputTrim(c, 'draft_id')])).rows[0];
  if (!src || src.case_id !== caseId) throw new Error('Draf bersama tidak ditemukan.');
  const adopted = await adoptSharedDraft(inputTrim(c, 'draft_id'), c.user.id);
  await recordAudit(humanAudit(c.user, 'adopt_shared_draft', 'lead', caseId, {
    newValues: { channel: adopted.channel, source_draft_id: inputTrim(c, 'draft_id') }, ipAddress: c.ip, userAgent: c.ua,
  }));
  flashRedirect(c.res, `/crm/${caseId}/draft?channel=${adopted.channel}`, 'Draf tim disalin ke draf Anda. Periksa isi sebelum mengirim.', 'ok');
}

async function draftSend(c: Ctx) {
  const caseId = c.params.id;
  const owner = hasRole(c.user, 'owner');
  const scope = await loadCaseScope(caseId);
  assertCaseStaff(scope, c.user.id, owner);
  const channel = channelOf(inputTrim(c, 'channel'));
  const draft = await findDraft(caseId, c.user.id, channel);
  if (!draft) throw new Error('Simpan draf terlebih dahulu sebelum mengirim.');
  const result = await sendCaseDraft({
    draftId: draft.id,
    userId: c.user.id,
    roles: c.user.roles,
    ackNew: c.body.get('ack_new') === '1',
    ackLastInbound: c.body.get('seen_inbound') || undefined,
  });
  if (result.ok) {
    flashRedirect(c.res, '/crm?filter=mine', `Pesan ${channel === 'wa' ? 'WhatsApp' : 'email'} terkirim ke ${draft.recipient}.`, 'ok');
    return;
  }
  const reason = result.skipped
    ? channel === 'email'
      ? 'SMTP belum dikonfigurasi; pengiriman email dilewati.'
      : 'Gateway WhatsApp belum aktif; pengiriman dilewati.'
    : result.uncertain
      ? 'Hasil pengiriman belum pasti. Periksa bukti penyedia sebelum mengirim ulang.'
      : `Pengiriman gagal: ${result.error ?? 'kesalahan tidak diketahui'}`;
  flashRedirect(c.res, `/crm/${caseId}/draft?channel=${channel}`, reason, result.skipped || result.uncertain ? 'warn' : 'err');
}

/* ============================== pengingat ============================== */

export async function sendReminderNow(reminderId: string, userId: string, owner: boolean) {
  const claim = await withTx(async (db) => {
    const r = (await db.query('SELECT * FROM crm_reminders WHERE id=$1 FOR UPDATE', [reminderId])).rows[0];
    if (!r) throw new Error('Pengingat tidak ditemukan.');
    if (r.status !== 'draft') throw new Error('Pengingat tidak dalam status siap dikirim.');
    if (!owner && r.assignee !== userId) throw new Error('Hanya petugas terkait atau owner.');
    const lead = (
      await db.query(
        `SELECT l.id,l.status,l.contact_person,l.lead_number,p.consent,crm_stopped(l.id) AS stopped,crm_blocked(l.id,$2) AS blocked,
                f.task_state,f.waiting_until
           FROM leads l JOIN crm_followups f ON f.lead_id=l.id JOIN crm_profiles p ON p.id=f.profile_id WHERE l.id=$1`,
        [r.case_id, r.channel]
      )
    ).rows[0];
    if (!lead) throw new Error('Kasus CRM tidak ditemukan.');
    if (lead.stopped || lead.consent === 'stopped') throw new Error('Pelanggan meminta berhenti dihubungi.');
    if (r.kind === 'evaluation') {
      await db.query(
        `UPDATE crm_reminders SET status='sent', sent_at=now(), reason='Evaluasi ditandai selesai', updated_at=now() WHERE id=$1`,
        [r.id]
      );
      return { evaluation: true as const, id: String(r.id) };
    }
    if (lead.task_state === 'waiting' && lead.waiting_until && new Date(lead.waiting_until).getTime() > Date.now()) {
      throw new Error('Pelanggan meminta dihubungi pada waktu yang dijanjikan. Pengingat rutin ditunda sampai waktu tersebut.');
    }
    if (lead.status === 'lost') throw new Error('Prospek sudah dibatalkan.');
    if (lead.blocked) throw new Error('Kontak diblokir untuk kanal ini.');
    if (!r.recipient) throw new Error('Penerima pengingat belum tersedia.');
    let refType: 'quote' | 'invoice' | 'lead' = 'lead';
    let refId: string = r.case_id;
    let customerId: string | null = null;
    if (r.kind === 'quote_followup') {
      if (!r.quote_id) throw new Error('Pengingat tidak terhubung ke penawaran.');
      const q = (
        await db.query(
          `SELECT q.id,q.status,q.created_at,q.quote_number,p.id AS project_id,p.contract_number,p.name AS project_name,
                  p.lead_id,COALESCE(p.customer_id,l.customer_id) AS customer_id,
                  (SELECT count(*)::int FROM quotes q2 WHERE q2.project_id=q.project_id AND q2.id<>q.id AND q2.created_at>q.created_at) AS newer,
                  crm_case_last_inbound(p.lead_id) AS last_inbound
             FROM quotes q JOIN projects p ON p.id=q.project_id LEFT JOIN leads l ON l.id=p.lead_id WHERE q.id=$1`,
          [r.quote_id]
        )
      ).rows[0];
      if (!q) throw new Error('Penawaran tidak ditemukan.');
      if (q.status !== 'sent') throw new Error('Penawaran tidak lagi berstatus terkirim.');
      if (q.contract_number) throw new Error('Kontrak proyek sudah aktif.');
      if (q.newer > 0) throw new Error('Ada versi penawaran lebih baru.');
      customerId = q.customer_id ?? null;
      refType = 'quote';
      refId = String(q.id);
      const since = r.since_at ? new Date(r.since_at) : new Date(r.created_at);
      const last = q.last_inbound ? new Date(q.last_inbound) : null;
      if (last && last.getTime() > since.getTime()) throw new Error('Pelanggan sudah membalas. Pengingat dibatalkan.');
    } else if (r.kind === 'collection') {
      if (!r.invoice_id) throw new Error('Pengingat tidak terhubung ke invoice.');
      const inv = (
        await db.query(
          `SELECT i.id,i.status,i.total,i.paid_amount,i.invoice_number,COALESCE(p.customer_id,l.customer_id) AS customer_id,
                  crm_blocked(p.lead_id,$2) AS blocked,crm_case_last_inbound(p.lead_id) AS last_inbound
             FROM invoices i JOIN projects p ON p.id=i.project_id LEFT JOIN leads l ON l.id=p.lead_id WHERE i.id=$1`,
          [r.invoice_id, r.channel]
        )
      ).rows[0];
      if (!inv) throw new Error('Invoice tidak ditemukan.');
      if (!['sent', 'partial'].includes(inv.status)) throw new Error('Invoice tidak lagi dapat ditagihkan.');
      if (Number(inv.total) - Number(inv.paid_amount) <= 0) throw new Error('Invoice sudah lunas.');
      if (inv.blocked) throw new Error('Kontak diblokir untuk kanal ini.');
      customerId = inv.customer_id ?? null;
      refType = 'invoice';
      refId = String(inv.id);
      const since = r.since_at ? new Date(r.since_at) : new Date(r.created_at);
      const last = inv.last_inbound ? new Date(inv.last_inbound) : null;
      if (last && last.getTime() > since.getTime()) throw new Error('Pelanggan sudah membalas. Pengingat dibatalkan.');
    }
    if (customerId) {
      const verified = await db.query(
        `SELECT 1 FROM crm_master_addresses a WHERE a.customer_id=$1 AND a.channel=$2 AND a.address=$3 AND a.verified_at IS NOT NULL`,
        [customerId, r.channel, r.recipient]
      );
      if (!verified.rowCount) throw new Error('Penerima tidak lagi terverifikasi untuk kanal ini.');
    }
    const request = await claimSendRequest(db, {
      dedupeKey: `reminder:${r.id}`,
      caseId: r.case_id,
      channel: r.channel,
      recipient: r.recipient,
      subject: r.subject,
      bodyPreview: r.body,
      userId,
    });
    return {
      evaluation: false as const,
      id: String(r.id),
      channel: r.channel as DraftChannel,
      recipient: r.recipient as string,
      subject: r.subject as string,
      body: r.body as string,
      requestId: request.id,
      refType,
      refId,
    };
  });
  if (claim.evaluation) return { ok: true, status: 'done', advanced: false };
  let outcome: { ok: boolean; skipped?: boolean; uncertain?: boolean; error?: string; providerId?: string | null };
  if (claim.channel === 'wa') {
    const res = await sendToPhone(claim.recipient, claim.body, { sentBy: userId, purpose: 'reminder' });
    outcome = { ok: res.ok, skipped: res.skipped, error: res.error, providerId: res.messageId ?? null };
  } else {
    const res = await sendMail({
      to: claim.recipient,
      subject: claim.subject,
      text: claim.body,
      referenceType: claim.refType,
      referenceId: claim.refId,
      sentBy: userId,
    });
    outcome = { ok: res.ok, skipped: res.skipped, uncertain: res.uncertain, error: res.error };
  }
  const status = await finishSendRequest(claim.requestId, outcome);
  const res = await recordReminderResult(claim.id, status, { error: outcome.error ?? null });
  return { ok: outcome.ok, skipped: outcome.skipped, uncertain: outcome.uncertain, error: outcome.error, status, advanced: res.advanced };
}

async function remindersPage(c: Ctx) {
  const owner = hasRole(c.user, 'owner');
  const rows = (
    await query(
      `SELECT r.*,l.lead_number,l.contact_person,l.status AS lead_status
         FROM crm_reminders r JOIN leads l ON l.id=r.case_id
        WHERE ($1 OR r.assignee=$2) AND r.status IN ('scheduled','draft','failed')
        ORDER BY CASE r.status WHEN 'draft' THEN 0 ELSE 1 END, r.due_at, r.id LIMIT 200`,
      [owner, c.user.id]
    )
  ).rows;
  const statusLabel: Record<string, string> = { scheduled: 'Terjadwal', draft: 'Siap diperiksa', failed: 'Gagal', sent: 'Terkirim', cancelled: 'Dibatalkan' };
  const tableRows = rows.map((r) => {
    const actions =
      r.status === 'draft'
        ? r.kind === 'evaluation'
          ? postButton(c, `/crm/reminders/${r.id}/result`, 'Tandai evaluasi selesai', { fields: { outcome: 'sent' } })
          : postButton(c, `/crm/reminders/${r.id}/send`, r.channel === 'wa' ? 'Kirim WhatsApp' : 'Kirim email', { cls: 'btn-primary' })
        : r.status === 'failed'
          ? `<span class="small muted">${esc(r.reason || 'Gagal')}</span>`
          : '—';
    return [
      fmt(r.due_at),
      `${esc(r.kind)} · tahap ${Number(r.stage) + 1}`,
      r.channel === 'wa' ? 'WhatsApp' : 'Email',
      `${esc(r.lead_number)}<br><span class="small muted">${esc(r.contact_person || '—')}</span>`,
      esc(r.recipient || '—'),
      `${esc(statusLabel[r.status] || r.status)}${r.reason ? `<br><span class="small muted">${esc(r.reason)}</span>` : ''}`,
      r.status === 'draft' ? `<div class="quote-text" style="white-space:pre-wrap;max-width:360px">${r.subject ? `<strong>${esc(r.subject)}</strong><br>` : ''}${esc(r.body)}</div>` : '',
      actions,
    ];
  });
  const body = `<div class="callout callout-info">Pengingat hanya menyiapkan draf; tidak ada yang dikirim otomatis. Pengiriman lewat tombol di halaman ini dicatat sebagai bukti dan memeriksa ulang balasan terbaru, izin kontak, status prospek dan versi penawaran.</div>
    ${card('Pengingat & Tindak Lanjut', table(['Tenggat WIB', 'Tujuan', 'Kanal', 'Kasus', 'Penerima', 'Status', 'Draf pesan', 'Tindakan'], tableRows, 'Belum ada pengingat aktif'), { flush: true })}
    <a href="/crm">Kembali ke CRM</a>`;
  sendHtml(c.res, await page(c, { active: 'crm-reminders', title: 'Pengingat CRM', subtitle: 'Penawaran H+2, H+5, H+10, evaluasi dan tindak lanjut prospek.', body }));
}

async function reminderSendRoute(c: Ctx) {
  const owner = hasRole(c.user, 'owner');
  const res = await sendReminderNow(c.params.id, c.user.id, owner);
  if (res.ok) flashRedirect(c.res, '/crm/reminders', 'Pengingat dikirim dan bukti dicatat.', 'ok');
  else if (res.skipped) flashRedirect(c.res, '/crm/reminders', 'Pengingat dicatat, tetapi kanal belum dikonfigurasi (dilewati). Tahap tidak naik.', 'warn');
  else if (res.uncertain) flashRedirect(c.res, '/crm/reminders', 'Hasil pengiriman pengingat belum pasti. Periksa bukti penyedia. Tahap tidak naik.', 'warn');
  else flashRedirect(c.res, '/crm/reminders', `Pengiriman pengingat gagal: ${res.error ?? 'kesalahan tidak diketahui'}. Tahap tidak naik.`, 'err');
}

async function reminderResultRoute(c: Ctx) {
  const owner = hasRole(c.user, 'owner');
  const r = (await query('SELECT * FROM crm_reminders WHERE id=$1', [c.params.id])).rows[0];
  if (!r) throw new Error('Pengingat tidak ditemukan.');
  if (!owner && r.assignee !== c.user.id) throw new Error('Hanya petugas terkait atau owner.');
  const outcome = inputTrim(c, 'outcome') === 'failed' ? 'failed' : 'sent';
  await recordReminderResult(c.params.id, outcome);
  flashRedirect(c.res, '/crm/reminders', outcome === 'sent' ? 'Hasil pengingat dicatat.' : 'Kegagalan pengingat dicatat; tahap tidak naik.', outcome === 'sent' ? 'ok' : 'warn');
}

export const crmInboxRoutes: Route[] = [
  { method: 'GET', path: '/crm/templates', perm: 'lead:manage', handler: templatesPage },
  { method: 'POST', path: '/crm/templates/:code', perm: 'lead:manage', handler: templateSave },
  { method: 'GET', path: '/crm/reminders', perm: 'lead:manage', handler: remindersPage },
  { method: 'POST', path: '/crm/reminders/:id/send', perm: 'lead:manage', handler: reminderSendRoute },
  { method: 'POST', path: '/crm/reminders/:id/result', perm: 'lead:manage', handler: reminderResultRoute },
  { method: 'GET', path: '/crm/:id/draft', perm: 'lead:manage', handler: draftPage },
  { method: 'POST', path: '/crm/:id/draft/save', perm: 'lead:manage', handler: draftSave },
  { method: 'POST', path: '/crm/:id/draft/template', perm: 'lead:manage', handler: draftTemplate },
  { method: 'POST', path: '/crm/:id/draft/share', perm: 'lead:manage', handler: draftShare },
  { method: 'POST', path: '/crm/:id/draft/adopt', perm: 'lead:manage', handler: draftAdopt },
  { method: 'POST', path: '/crm/:id/draft/send', perm: 'lead:manage', handler: draftSend },
];

export type { Queryable };
