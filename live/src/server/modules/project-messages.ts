import { query, withTx } from '../../lib/db';
import { humanAudit, recordAudit } from '../../lib/audit';
import { hasRole } from '../auth';
import { type Ctx, inputTrim } from '../ctx';
import { esc, flashRedirect, sendHtml } from '../http';
import { card, page, postButton, table } from '../ui';

const scope = `SELECT p.id,p.project_code,p.name FROM projects p
  JOIN leads l ON l.id=p.lead_id AND l.customer_id=p.customer_id
  JOIN crm_followups f ON f.lead_id=l.id
  WHERE l.id=$1 AND ($2 OR f.assigned_to=$3)`;

function time(d: Date) {
  return esc(d.toLocaleString('id-ID',{timeZone:'Asia/Jakarta'}));
}

function pageOffset(value: string | null, size: number) {
  const n = Number.parseInt(value || '', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(1_000_000, Math.floor(n / size) * size) : 0;
}

export async function messages(c: Ctx) {
  const owner=hasRole(c.user,'owner');
  const project=(await query(scope,[c.params.id,owner,c.user.id])).rows[0];
  if (!project) throw Error('Proyek tidak tersedia untuk petugas ini.');
  const url='/crm/'+c.params.id+'/messages';
  const hOffset=pageOffset(c.query.get('start'),100);
  const pOffset=pageOffset(c.query.get('pstart'),50);
  const history=await query(`
    SELECT m.message_id AS id,m.created_at,'wa' AS channel,m.direction,m.status,m.body
      FROM crm_project_wa m JOIN crm_project_messages x USING(project_id,message_id)
      WHERE m.project_id=$1
    UNION ALL
    SELECT e.id,e.created_at,'email','out',e.status,e.subject||' · Cuplikan: '||coalesce(e.body_preview,'—')
      FROM projects p JOIN quotes q ON q.project_id=p.id
      JOIN email_log e ON e.reference_type='quote' AND e.reference_id=q.id
      JOIN crm_master_addresses a ON a.customer_id=p.customer_id AND a.channel='email'
        AND a.verified_at IS NOT NULL AND a.address=lower(trim(e.to_email))
      WHERE p.id=$1 AND NOT EXISTS (SELECT FROM crm_mail s WHERE s.message_id=e.message_id AND s.project_id=p.id AND s.kind='sent')
    UNION ALL
    SELECT e.id,e.created_at,'email','out',e.status,e.subject||' · Cuplikan: '||coalesce(e.body_preview,'—')
      FROM projects p LEFT JOIN leads l ON l.id=p.lead_id
      JOIN email_log e ON e.reference_type='project' AND e.reference_id=p.id
      JOIN crm_master_addresses a ON a.customer_id=COALESCE(p.customer_id,l.customer_id) AND a.channel='email'
        AND a.verified_at IS NOT NULL AND a.address=lower(trim(e.to_email))
      WHERE p.id=$1 AND NOT EXISTS (SELECT FROM crm_mail s WHERE s.message_id=e.message_id AND s.project_id=p.id AND s.kind='sent')
    UNION ALL
    SELECT e.id,e.created_at,'email','out',e.status,e.subject||' · Cuplikan: '||coalesce(e.body_preview,'—')
      FROM projects p LEFT JOIN leads l ON l.id=p.lead_id
      JOIN invoices i ON i.project_id=p.id
      JOIN email_log e ON e.reference_type='invoice' AND e.reference_id=i.id
      JOIN crm_master_addresses a ON a.customer_id=COALESCE(p.customer_id,l.customer_id) AND a.channel='email'
        AND a.verified_at IS NOT NULL AND a.address=lower(trim(e.to_email))
      WHERE p.id=$1 AND NOT EXISTS (SELECT FROM crm_mail s WHERE s.message_id=e.message_id AND s.project_id=p.id AND s.kind='sent')
    UNION ALL
    SELECT m.id,m.received_at,'email',CASE WHEN m.kind='sent' THEN 'out' ELSE 'in' END,
      CASE WHEN m.kind='sent' THEN 'sent' ELSE 'received' END,
      m.subject||CASE WHEN m.partial THEN ' · Isi terbatas: ' ELSE ' · ' END||m.body
      FROM crm_mail m JOIN projects p ON p.id=m.project_id
      JOIN crm_master_addresses a ON a.customer_id=p.customer_id AND a.channel='email'
        AND a.verified_at IS NOT NULL AND a.address=m.address
      WHERE p.id=$1 AND m.kind IN ('reply','sent')
    ORDER BY created_at DESC,id LIMIT 101 OFFSET $2`,[project.id,hOffset]);
  const historyRows=history.rows.slice(0,100);
  const pending=owner ? (await query(`SELECT * FROM crm_project_wa m WHERE project_id=$1
    AND NOT EXISTS(SELECT FROM crm_project_messages x WHERE x.message_id=m.message_id)
    ORDER BY created_at DESC,message_id LIMIT 51 OFFSET $2`,[project.id,pOffset])).rows : [];
  const pendingRows=pending.slice(0,50);
  const href=(h:number,p:number)=>{
    const q=new URLSearchParams();
    if(h>0) q.set('start',String(h));
    if(p>0) q.set('pstart',String(p));
    const tail=q.toString();
    return esc(url+(tail?'?'+tail:''));
  };
  const nav=(prev:[number,number]|null,next:[number,number]|null)=>{
    if(!prev && !next) return '';
    return `<div class="btn-row">${prev?`<a class="btn" href="${href(prev[0],prev[1])}">Sebelumnya</a>`:''}`+
      `${next?`<a class="btn" href="${href(next[0],next[1])}">Berikutnya</a>`:''}</div>`;
  };
  const historyNav=nav(hOffset>0?[hOffset-100,pOffset]:null,history.rows.length>100?[hOffset+100,pOffset]:null);
  const pendingNav=nav(pOffset>0?[hOffset,pOffset-50]:null,pending.length>50?[hOffset,pOffset+50]:null);
  const button=(id:string,action:string,label:string)=>postButton(c,url,label,{
    fields:{message:id,action,project:project.id},confirm:label+' · '+project.project_code+'?'
  });
  const body=card('Riwayat · '+project.project_code,`
    <p>${esc(project.name)} · 100 pesan per halaman. Status terkirim berarti diterima layanan pengirim, belum tentu dibaca pelanggan.</p>
    ${table(['Waktu WIB','Kanal','Arah','Status','Isi',''],historyRows.map(m=>[
      time(m.created_at),m.channel==='wa'?'WhatsApp':'Email',m.direction==='in'?'Masuk':'Keluar',
      esc(({sent:'Terkirim',failed:'Gagal',skipped:'Dilewati',received:'Diterima'} as Record<string,string>)[m.status] || m.status),
      esc(m.body),owner && m.channel==='wa'?button(m.id,'unlink','Lepas tautan'):''
    ]),'Belum ada pesan tertaut. Periksa verifikasi alamat master di Identitas & izin.')}${historyNav}`)+
    (owner ? card('WhatsApp belum tertaut',`<p>50 pesan per halaman. Periksa referensi pekerjaan sebelum memilih proyek.</p>`+
      table(['Waktu WIB','Arah','Isi','Proyek tujuan'],pendingRows.map(m=>[
        time(m.created_at),m.direction==='in'?'Masuk':'Keluar',esc(m.body),button(m.message_id,'link','Tautkan ke '+project.project_code)
      ]),'Tidak ada pesan untuk ditinjau'))+pendingNav : '')+'<a href="/crm?filter=history">Kembali ke CRM</a>';
  sendHtml(c.res,await page(c,{active:'crm',title:'Pesan proyek',body}));
}

export async function linkMessage(c: Ctx) {
  if (!hasRole(c.user,'owner')) throw Error('Hanya owner dapat mengubah tautan pesan.');
  const action=inputTrim(c,'action');
  if (!['link','unlink'].includes(action)) throw Error('Tindakan tidak valid.');
  const id=inputTrim(c,'message');
  const project=inputTrim(c,'project');
  await withTx(async db=>{
    const visible=await db.query(scope+' AND p.id=$4 FOR SHARE',[c.params.id,true,c.user.id,project]);
    if (!visible.rowCount) throw Error('Proyek berubah.');
    const result=action==='link'
      ? await db.query(`INSERT INTO crm_project_messages(message_id,project_id,linked_by)
          SELECT message_id,project_id,$3 FROM crm_project_wa WHERE message_id=$1 AND project_id=$2
          ON CONFLICT DO NOTHING`,[id,project,c.user.id])
      : await db.query('DELETE FROM crm_project_messages WHERE message_id=$1 AND project_id=$2',[id,project]);
    if (!result.rowCount) throw Error('Pesan tidak tersedia atau tautan berubah. Muat ulang.');
    await recordAudit(humanAudit(c.user,action+'_wa','project',project,{
      [action==='link'?'newValues':'oldValues']:{message_id:id},ipAddress:c.ip,userAgent:c.ua
    }),db);
  });
  flashRedirect(c.res,'/crm/'+c.params.id+'/messages','Tautan pesan diperbarui.','ok');
}
