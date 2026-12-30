import { canOpen } from '../menu-access';
import { query, withTx } from '../../lib/db';
import { humanAudit, recordAudit } from '../../lib/audit';
import { can, type Permission } from '../auth';
import { inputTrim, type Ctx, type Route } from '../ctx';
import { esc, flashRedirect, formatDate, rupiah, sendJson, sendHtml } from '../http';
import { card, field, page, table } from '../ui';

function search(c: Ctx) {
  return `<form class="form-actions" method="get"><label class="field"><input type="search" name="q" aria-label="Cari" placeholder="Cari kode atau nama" value="${esc(c.query.get('q'))}"></label><button class="btn">Cari</button><a class="btn" href="${esc(c.url.pathname)}">Reset</a></form>`;
}

interface Register {
  key: string;
  title: string;
  noun: string;
  fields: string[];
  states: string[];
  write: Permission;
}
const registers: Register[] = [
  { key:'hr', title:'SDM & HR', noun:'Karyawan', fields:['NIK internal','Nama dan jabatan','Tanggal masuk'], states:['Aktif','Cuti','Nonaktif'], write:'user:manage' },
  { key:'assets', title:'Aset & Upah', noun:'Aset', fields:['Kode aset','Nama aset','Tanggal perolehan','Harga perolehan'], states:['Aktif','Perbaikan','Dilepas'], write:'journal:create' },
  { key:'tax', title:'Pajak & SPT', noun:'SPT', fields:['Referensi dan masa pajak','Jenis pajak','Jatuh tempo','Nilai pajak'], states:['Draf','Siap lapor','Dilaporkan'], write:'journal:create' },
  { key:'pbb', title:'SPPT PBB', noun:'SPPT', fields:['NOP dan tahun','Alamat objek','Jatuh tempo','PBB terutang'], states:['Belum dibayar','Lunas'], write:'journal:create' },
];

function registerRoutes(r: Register): Route[] {
  const path = '/' + r.key;
  const perm = r.key === 'hr' ? r.write : 'report:view';
  return [
    { method:'GET', path, perm, async handler(c) {
      const edit = c.query.get('edit');
      const writable = can(c.user,r.write);
      const { rows } = await query(`SELECT *,event_date::text AS day FROM workshop_records
        WHERE kind=$1 AND (reference ILIKE $2 OR label ILIKE $2 OR id::text=$3) ORDER BY event_date DESC, reference`,
        [r.key, '%' + (c.query.get('q') || '') + '%', edit]);
      const record = rows.find(row => row.id === edit);
      if (edit && !record) throw new Error('Data tidak ditemukan.');
      const form = writable ? card(record ? 'Ubah data' : 'Tambah ' + r.noun, `
        <form method="post" action="${path}">
          ${record ? `<input type="hidden" name="id" value="${esc(record.id)}"><input type="hidden" name="revision" value="${record.revision}">` : ''}
          <div class="grid-2">${r.fields.map((label,i) => {
            const key = ['reference','label','day','amount'][i];
            const attrs = i === 2 ? 'type="date"' : i === 3 ? 'type="number" min="0" step="1"' : 'maxlength="160"';
            return field(label,`<input required ${attrs} name="${key}" value="${esc(record?.[key] ?? '')}">`);
          }).join('')}
          ${field('Status',`<select name="state">${r.states.map(state => `<option${record?.state === state ? ' selected' : ''}>${state}</option>`).join('')}</select>`)}</div>
          <button class="btn btn-primary">Simpan</button> <a class="btn" href="${path}">Batal</a>
        </form>`,{id:'form'}) : '';
      const list = table([...r.fields,'Status',...(writable ? ['Tindakan'] : [])], rows.map(row => [
        esc(row.reference),esc(row.label),formatDate(row.event_date),...(r.fields.length === 4 ? [rupiah(row.amount)] : []),
        esc(row.state),...(writable ? [`<a href="${path}?edit=${row.id}#form">Ubah</a>`] : [])
      ]));
      sendHtml(c.res,await page(c,{ active:r.key,title:r.title,
        subtitle:r.key === 'hr' ? 'Data karyawan dan status kerja' : 'Pencatatan internal tanpa posting jurnal atau pelaporan otomatis.',
        actions:writable ? `<a class="btn btn-primary" href="${path}?new=1#form">+ ${r.noun}</a>` : '',
        body:(edit || c.query.has('new') ? form : '') + card('Daftar ' + r.noun,search(c) + list) }));
    }},
    { method:'POST', path, perm:r.write, async handler(c) {
      const [id,reference,label,day,amount,state] = ['id','reference','label','day','amount','state'].map(k => inputTrim(c,k));
      if (!reference || !label || Math.max(reference.length,label.length)>160 || !/^\d{4}-\d\d-\d\d$/.test(day)
        || !r.states.includes(state) || (r.fields.length === 4 && !/^\d{1,15}$/.test(amount))) throw new Error('Periksa kembali data yang diisi.');
      const values = [r.key,reference,label,day,r.fields.length === 4 ? amount : null,state,c.user.id];
      await withTx(async db => {
        const result = id ? await db.query(`UPDATE workshop_records SET reference=$2,label=$3,event_date=$4,amount=$5,
          state=$6,updated_by=$7,revision=revision+1 WHERE kind=$1 AND id=$8 AND revision=$9 RETURNING id`,
          [...values,id,inputTrim(c,'revision')]) :
          await db.query(`INSERT INTO workshop_records(kind,reference,label,event_date,amount,state,updated_by)
            VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,values);
        if (!result.rowCount) throw new Error(id ? 'Data sudah berubah. Muat ulang halaman.' : 'Referensi sudah digunakan.');
        await recordAudit(humanAudit(c.user,id ? 'update' : 'create',r.key,result.rows[0].id),db);
      });
      flashRedirect(c.res,path,'Data tersimpan.');
    }},
  ];
}

export const workshopRoutes: Route[] = [
  ...registers.flatMap(registerRoutes),
  { method:'GET', path:'/search/documents', async handler(c) {
    const term = (c.query.get('q') || '').trim().slice(0,100);
    if (term.length < 2) return sendJson(c.res, []);
    const allowed = ['/projects','/invoices','/quotes','/procurement/po'].filter(path=>canOpen(c.user,path));
    const {rows} = await query(`SELECT * FROM (
      SELECT '/projects/' || id AS href, project_code || ' · ' || name AS label, 'Proyek' AS category FROM projects
      UNION ALL SELECT '/invoices/' || id, invoice_number, 'Invoice' FROM invoices
      UNION ALL SELECT '/quotes/' || id, quote_number, 'Penawaran' FROM quotes
      UNION ALL SELECT '/procurement/po/' || id, po_number, 'Purchase Order' FROM purchase_orders
    ) AS docs WHERE strpos(lower(label),lower($1))>0 AND href LIKE ANY($2::text[]) ORDER BY label LIMIT 12`,[term,allowed.map(path=>path+'/%')]);
    sendJson(c.res,rows);
  }},
  { method:'GET', path:'/coa', perm:'report:view', async handler(c) {
    const {rows} = await query('SELECT * FROM accounts WHERE code ILIKE $1 OR name ILIKE $1 ORDER BY code',['%'+(c.query.get('q') || '')+'%']);
    sendHtml(c.res,await page(c,{active:'coa',title:'Bagan akun',subtitle:rows.length+' akun',
      body:card('Daftar akun',search(c)+table(['Kode','Nama','Induk','Jenis','Saldo normal','Status'],rows.map(a => [
        esc(a.code),esc(a.name),esc(a.parent_code || '—'),esc(a.type),esc(a.normal_balance),!a.is_active ? 'Nonaktif' : a.is_postable ? 'Aktif' : 'Induk'
      ]))) }));
  }},
  { method:'GET', path:'/sites', async handler(c) {
    const {rows} = await query(`SELECT p.id,p.project_code,p.name,p.location,s.* FROM projects p
      LEFT JOIN LATERAL (SELECT report_date,progress_percent,workers_count,work_done FROM site_reports
      WHERE project_id=p.id ORDER BY report_date DESC,created_at DESC LIMIT 1) s ON true
      WHERE p.work_mode IN ('lapangan','bengkel_lapangan') AND
      (p.project_code ILIKE $1 OR p.name ILIKE $1 OR p.location ILIKE $1) ORDER BY p.project_code DESC`,['%'+(c.query.get('q') || '')+'%']);
    sendHtml(c.res,await page(c,{active:'sites',title:'Proyek onsite',subtitle:'Lokasi dan laporan lapangan terakhir',
      actions:'<a class="btn btn-primary" href="/site-reports">Laporan harian</a>',
      body:card('Lokasi proyek',search(c)+table(['Proyek','Lokasi','Tanggal','Tenaga kerja','Progres','Pekerjaan'],rows.map(p => [
        `<a href="/projects/${p.id}">${esc(p.project_code)} · ${esc(p.name)}</a>`,esc(p.location || '—'),p.report_date ? formatDate(p.report_date) : '—',
        esc(p.workers_count ?? '—'),p.progress_percent == null ? '—' : Number(p.progress_percent)+'%',esc(p.work_done || '—')
      ]))) }));
  }},
];
