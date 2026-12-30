import { query } from '../../lib/db';
import { imapSettings, syncMailbox } from '../../services/imap';
import { hasRole } from '../auth';
import type { Ctx } from '../ctx';
import { esc, flashRedirect, sendHtml } from '../http';
import { card, page, postButton, table } from '../ui';

const labels:Record<string,string>={reply:'Masuk',auto:'Otomatis',bounce:'Gagal kirim',sent:'Keluar'};
const date=(d:Date|null)=>d?esc(d.toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})):'Belum pernah';

export async function mailbox(c:Ctx) {
  if (!hasRole(c.user,'owner')) throw Error('Hanya owner dapat membuka mailbox bersama.');
  const config=imapSettings();
  if (!config) {
    sendHtml(c.res,await page(c,{active:'crm-mail',title:'Email CRM',body:card('IMAP belum aktif',
      '<p>Atur IMAP_HOST, IMAP_USER dan IMAP_PASS di .env server, kemudian mulai ulang aplikasi.</p>')}));
    return;
  }
  const states=(await query('SELECT * FROM crm_mail_sync WHERE mailbox=$1',[config.mailbox])).rows;
  const filter=c.query.get('filter') || 'all';
  const offset=Math.max(0,Math.min(1000000,Number.parseInt(c.query.get('start') || '0',10)||0));
  const rows=(await query(`SELECT m.*,p.lead_id,p.project_code FROM crm_mail m
    LEFT JOIN projects p ON p.id=m.project_id WHERE m.mailbox=$1
    AND ($2='all' OR ($2='review' AND m.project_id IS NULL AND m.kind='reply') OR m.kind=$2)
    ORDER BY m.received_at DESC,m.id LIMIT 51 OFFSET $3`,[config.mailbox,filter,offset])).rows;
  const link=(key:string,start=0)=>esc('/crm/mail?'+new URLSearchParams({filter:key,start:String(start)}));
  const body=card('Sinkronisasi IMAP',table(['Folder','Berhasil terakhir · WIB','Status'],config.folders.map(folder=>{
    const state=states.find(s=>s.folder===folder);
    return [esc(folder),date(state?.last_success),state?.failed_at?'Koneksi atau impor gagal':state?.more?'Masih ada pesan':state?'Selesai':'Menunggu'];
  }))+postButton(c,'/crm/mail/sync','Sinkronkan sekarang')+' <a href="/crm">Kembali ke CRM</a>')+
  card('Email bersama',Object.entries({all:'Semua',review:'Perlu pemeriksaan',...labels}).map(([k,v])=>
    `<a class="btn btn-sm" href="${link(k)}">${v}</a>`).join(' ')+
    table(['Waktu WIB','Jenis','Kontak','Pesan teks','Proyek'],rows.slice(0,50).map(m=>[
      date(m.received_at),labels[m.kind],esc(m.address||'Tidak tunggal'),
      `<details><summary>${esc(m.subject||'Tanpa subjek')}</summary>${m.partial?'<strong>Isi terbatas. Periksa mailbox asli.</strong>':''}<p style="white-space:pre-wrap">${esc(m.body)}</p></details>`,
      m.lead_id?`<a href="/crm/${esc(m.lead_id)}/messages">${esc(m.project_code)}</a>`:'—'
    ]),'Belum ada email untuk filter ini.')+
    (offset?`<a href="${link(filter,offset-50)}">Sebelumnya</a> `:'')+
    (rows.length>50?`<a href="${link(filter,offset+50)}">Berikutnya</a>`:''));
  sendHtml(c.res,await page(c,{active:'crm-mail',title:'Email CRM',body}));
}

export async function sync(c:Ctx) {
  if (!hasRole(c.user,'owner')) throw Error('Hanya owner dapat menyinkronkan email.');
  const count=await syncMailbox();
  flashRedirect(c.res,'/crm/mail',count+' email baru disimpan.','ok');
}
