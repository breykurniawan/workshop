import { query, withTx } from '../../lib/db';
import { humanAudit, recordAudit } from '../../lib/audit';
import { hasRole } from '../auth';
import { inputTrim, type Ctx } from '../ctx';
import { esc, flashRedirect, sendHtml } from '../http';
import { card, csrfInput, field, page, table } from '../ui';

const labels = {wa_only:'Hanya WhatsApp', email_only:'Hanya email', unknown:'Belum tercatat', allowed:'Diizinkan', stopped:'Berhenti dihubungi'};
const details = `SELECT f.*,l.lead_number,l.customer_id,l.contact_person,l.phone,l.status,
 p.consent,c.company_name FROM leads l JOIN crm_followups f ON f.lead_id=l.id
 JOIN crm_profiles p ON p.id=f.profile_id LEFT JOIN customers c ON c.id=l.customer_id
 WHERE l.id=$1`;

export async function identity(c: Ctx) {
  const id = c.params.id;
  const r = (await query(details,[id])).rows[0];
  const owner = hasRole(c.user,'owner');
  if (!r || (!owner && r.assigned_to !== c.user.id)) throw Error('Hanya petugas terkait atau owner.');
  const active = ['open','qualified'].includes(r.status);
  const options = owner && active && !r.customer_id ? (await query(
    `SELECT id,company_name,phone,email,is_active FROM customers WHERE id IN (SELECT crm_candidates($1)) ORDER BY company_name,id`,[id])).rows : [];
  const addresses = owner && r.customer_id ? (await query(
    'SELECT * FROM crm_master_addresses WHERE customer_id=$1 ORDER BY channel',[r.customer_id])).rows : [];
  const actions = [
    ...addresses.map(a=>`<option value="${a.verified_at?'revoke':'verify'}_${a.channel}">${a.verified_at?'Cabut verifikasi':'Verifikasi'} ${a.channel==='wa'?'WhatsApp':'email'} master</option>`),
    owner && active && r.customer_id && !r.reviewed ? '<option value="confirm_link">Konfirmasi tautan pelanggan lama</option>' : '',
    owner && active && r.customer_id && !r.original_profile ? '<option value="detach">Pisahkan dari pelanggan lama</option>' : '',
    '<option value="stop">Hentikan kontak penjualan semua kanal</option>',
    owner ? '<option value="allow">Catat izin kontak semua kanal</option>' : '',
    owner ? '<option value="wa_only">Izin hanya WhatsApp</option><option value="email_only">Izin hanya email</option>' : '',
    active && !r.customer_id ? '<option value="email">Simpan email untuk pencocokan</option>' : '',
    owner && active && r.original_profile ? '<option value="undo">Batalkan tautan</option>' : '',
    owner && active && !r.customer_id ? '<option value="new">Konfirmasi pelanggan berbeda / baru</option>' : '',
    ...options.filter(o=>o.is_active).map(o=>`<option value="${esc(o.id)}">Tautkan ke ${esc(o.company_name)} · ${esc(o.id)}</option>`)
  ];
  const body = card('Identitas · '+esc(r.lead_number),`
    <p>${esc(r.contact_person)} · ${esc(r.phone)} · ${esc(r.contact_email || 'Tanpa email prospek')}</p>
    <p>Master pelanggan · ${esc(r.company_name || 'Belum tertaut')} · ${r.reviewed?'Diverifikasi':'Belum diverifikasi'}</p>
    <p>Kontak penjualan seluruh profil · <strong>${esc(labels[r.consent as keyof typeof labels])}</strong></p>
    ${owner && active && !r.customer_id ? table(['Kandidat','Telepon','Email','ID master'],options.map(o=>[esc(o.company_name),esc(o.phone),esc(o.email),esc(o.id)]),'Belum ada kecocokan nomor atau email') : ''}
    ${options.length>1 ? '<p>Beberapa pelanggan cocok. Periksa nomor bersama dan bukti lain sebelum menautkan.</p>' : ''}
    ${owner && r.customer_id ? table(['Kanal master','Alamat','Status'],addresses.map(a=>[
      a.channel==='wa'?'WhatsApp':'Email',esc(a.address),a.verified_at?'Terverifikasi':'Perlu verifikasi'
    ]),'Tidak ada alamat master yang dapat diverifikasi') : ''}
    <form method="post" class="stack">
    ${addresses.map(a=>`<input type="hidden" name="address_${a.channel}" value="${esc(a.address)}"><input type="hidden" name="verified_${a.channel}" value="${a.verified_at?.toISOString() || ''}">`).join('')}${csrfInput(c)}
    <input type="hidden" name="revision" value="${r.revision}">
    <input type="hidden" name="consent" value="${esc(r.consent)}">
    ${field('Keputusan','<select required name="decision"><option value="">Pilih tindakan</option>'+actions.join('')+'</select>')}
    ${active && !r.customer_id ? field('Email baru untuk pencocokan','<input type="email" name="email" maxlength="254">') : ''}
    ${field('Bukti atau alasan (misalnya referensi konfirmasi pelanggan). Nama atau nomor bersama saja tidak cukup.','<textarea name="proof" required maxlength="500"></textarea>')}
    <button class="btn btn-primary">Simpan keputusan</button><a href="/crm">Kembali ke CRM</a></form>`);
  sendHtml(c.res,await page(c,{active:'crm',title:'Verifikasi kontak',body}));
}

export async function decide(c: Ctx) {
  const id = c.params.id;
  const decision = inputTrim(c,'decision');
  const proof = inputTrim(c,'proof');
  const owner = hasRole(c.user,'owner');
  if (!proof || proof.length>500) throw Error('Bukti atau alasan wajib diisi.');
  await withTx(async db=>{
    const r = (await db.query(details+' FOR UPDATE OF l,f,p',[id])).rows[0];
    if (!r || String(r.revision)!==inputTrim(c,'revision') || r.consent!==inputTrim(c,'consent')) throw Error('Muat ulang identitas.');
    if (!owner && (r.assigned_to!==c.user.id || !['stop','email'].includes(decision))) throw Error('Akses ditolak.');
    const addressAction = /^(verify|revoke)_(wa|email)$/.exec(decision);
    if (addressAction) {
      const [,action,channel] = addressAction;
      const customer = await db.query('SELECT id FROM customers WHERE id=$1 AND is_active FOR UPDATE',[r.customer_id]);
      const current = (await db.query('SELECT * FROM crm_master_addresses WHERE customer_id=$1 AND channel=$2',[r.customer_id,channel])).rows[0];
      if (!customer.rowCount || !current || current.address!==inputTrim(c,'address_'+channel) ||
          (current.verified_at?.toISOString() || '')!==inputTrim(c,'verified_'+channel) ||
          Boolean(current.verified_at)!==(action==='revoke')) throw Error('Alamat atau status berubah. Muat ulang identitas.');
      if (action==='verify') {
        if (channel==='email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(current.address)) throw Error('Perbaiki alamat email master.');
        await db.query('INSERT INTO crm_verified_addresses(customer_id,channel,address,verified_by) VALUES ($1,$2,$3,$4)',
          [r.customer_id,channel,current.address,c.user.id]);
      } else {
        await db.query('DELETE FROM crm_verified_addresses WHERE customer_id=$1 AND channel=$2',[r.customer_id,channel]);
      }
    } else if (['stop','allow','wa_only','email_only'].includes(decision)) {
      await db.query('UPDATE crm_profiles SET consent=$2 WHERE id=$1',[r.profile_id,decision==='stop'?'stopped':decision==='allow'?'allowed':decision]);
    } else {
      if (!['open','qualified'].includes(r.status)) throw Error('Lead sudah ditutup.');
      if (decision==='confirm_link' && r.customer_id && !r.reviewed) {
        await db.query('UPDATE crm_followups SET reviewed=true WHERE lead_id=$1',[id]);
      } else if (decision==='detach' && r.customer_id && !r.original_profile) {
        const separate = await db.query(`INSERT INTO crm_profiles(contact_name,phone,consent)
          VALUES ($1,$2,CASE WHEN $3::text IN ('stopped','wa_only','email_only') THEN 'stopped' ELSE 'unknown' END) RETURNING id`,
          [r.contact_person,r.phone,r.consent]);
        await db.query('UPDATE crm_followups SET profile_id=$2,reviewed=false WHERE lead_id=$1',[id,separate.rows[0].id]);
        await db.query('UPDATE leads SET customer_id=NULL WHERE id=$1',[id]);
      } else if (decision==='undo' && r.original_profile) {
        await db.query('UPDATE crm_followups SET profile_id=original_profile,original_profile=NULL,reviewed=false WHERE lead_id=$1',[id]);
        await db.query('UPDATE leads SET customer_id=NULL WHERE id=$1',[id]);
        if (['stopped','wa_only','email_only'].includes(r.consent)) await db.query("UPDATE crm_profiles SET consent='stopped' WHERE id=$1",[r.original_profile]);
      } else if (r.customer_id) {
        throw Error('Sudah terhubung ke master.');
      } else if (decision==='email') {
        const email = inputTrim(c,'email').toLowerCase();
        if (email.length>254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw Error('Periksa email.');
        await db.query('UPDATE crm_followups SET contact_email=$2,reviewed=false WHERE lead_id=$1',[id,email]);
      } else if (decision==='new') {
        await db.query('UPDATE crm_followups SET reviewed=true WHERE lead_id=$1',[id]);
      } else {
        const target = (await db.query(`INSERT INTO crm_profiles(customer_id,contact_name,phone,consent)
          SELECT id,contact_person,phone,CASE WHEN $3::text IN ('stopped','wa_only','email_only') THEN $3 ELSE 'unknown' END
          FROM customers WHERE id=$2 AND is_active AND id IN (SELECT crm_candidates($1))
          ON CONFLICT(customer_id) DO UPDATE SET consent=CASE
            WHEN excluded.consent='unknown' THEN crm_profiles.consent
            WHEN crm_profiles.consent IN ('unknown','allowed',excluded.consent) THEN excluded.consent
            ELSE 'stopped' END
          RETURNING id`,[id,decision,r.consent])).rows[0];
        if (!target) throw Error('Tidak ada kecocokan aktif.');
        await db.query('UPDATE crm_followups SET original_profile=profile_id,profile_id=$2,reviewed=true WHERE lead_id=$1',[id,target.id]);
        await db.query('UPDATE leads SET customer_id=$2 WHERE id=$1',[id,decision]);
      }
    }
    await db.query('UPDATE crm_followups SET revision=revision+1 WHERE lead_id=$1',[id]);
    const after = (await db.query(details,[id])).rows[0];
    const state = (x: typeof r)=>({profile_id:x.profile_id,customer_id:x.customer_id,consent:x.consent,reviewed:x.reviewed});
    await recordAudit(humanAudit(c.user,'crm_identity','lead',id,{oldValues:state(r),newValues:{...state(after),decision,proof},ipAddress:c.ip,userAgent:c.ua}),db);
  });
  flashRedirect(c.res,'/crm/'+id+'/identity','Keputusan disimpan.','ok');
}
