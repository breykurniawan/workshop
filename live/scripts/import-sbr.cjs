// Impor historis termasuk jurnal pelunasan lokal. Tidak mengirim dokumen atau uang.
const {execFileSync}=require('node:child_process');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const customer='PT. Sinergi Bangun Ruang', spk='SPK/SIBARU/X/26/001', code='SBR-2026-001';
async function importSbr(db) {
  const source=JSON.parse(execFileSync('python3',[join(__dirname,'read-sbr.py')],{encoding:'utf8'}));
  const {lines,budget,invoices,figures}=source;
  const [subtotal,discount,dpp,ppn,,pph,total]=figures;
  assert.equal(lines.length,14);
  assert.equal(Math.round(lines.reduce((n,l)=>n+l.total_price,0)*100),subtotal*100);
  assert.ok(Math.abs(subtotal-discount-dpp)<.001 && Math.abs(dpp+ppn-pph-total)<.001);
  const cost=type=>budget.filter(l=>l.line_type===type).reduce((n,l)=>n+l.total_cost,0);
  const labor=cost('upah'),consumable=cost('consumable'),hpp=labor+consumable;
  assert.equal(hpp,48505000);
  for(const inv of invoices) assert.ok(Math.abs(inv.amounts[3]-total*inv.percent/100)<.01);
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  // Nama kolom hanya dari pemetaan internal skrip.
  async function insert(table,data){
    const keys=Object.keys(data);
    assert.ok(keys.every(k=>/^[a-z_]+$/.test(k)));
    return (await rows('INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+keys.map((_,i)=>'$'+(i+1)).join(',')+') RETURNING id',Object.values(data)))[0].id;
  }
  async function settle(projectId){
    const {invoiceJournal,paymentJournal}=require('../src/engine/journal.ts');
    const {postJournal}=require('../src/lib/ledger.ts');
    const [project]=await rows('SELECT * FROM projects WHERE id=$1 FOR UPDATE',[projectId]);
    const bills=invoices.map(inv=>({...inv,values:inv.amounts.map(Math.round)}));
    const base=[dpp,ppn,pph,total].map(Math.round);
    base[1]=base[3]-base[0]+base[2];
    assert.deepEqual(['dpp','ppn','pph','total'].map(k=>Number(project['contract_value_'+k])),base,'Nilai kontrak berubah.');
    const residual=base.map((value,index)=>value-bills.reduce((n,b)=>n+b.values[index],0));
    bills.push({date:invoices[2].date,percent:5,number:'INT-SBR-2026-001-05',values:residual});
    const terms=await rows('SELECT * FROM project_termins WHERE project_id=$1 ORDER BY seq FOR UPDATE',[projectId]);
    const done=await rows("SELECT 1 FROM audit_log WHERE entity_id=$1 AND action='sbr_transfer_paid'",[projectId]);
    const note='Lunas via transfer sesuai konfirmasi pengguna. Pelunasan 5% bersama termin III pada 07-12-2026, tanpa invoice pelanggan tambahan. Referensi internal, belum direkonsiliasi dengan mutasi bank.';
    if(!done.length){
      assert.deepEqual(terms.map(t=>[t.seq,+t.percent]),[[1,40],[2,40],[3,15]]);
      for (const table of ['invoices','payments','journal_entries']){
        const existing=await rows('SELECT 1 FROM '+table+' WHERE project_id=$1 LIMIT 1',[projectId]);
        assert.equal(existing.length,0,'Ada transaksi sebelumnya pada '+table+'. Periksa manual untuk mencegah duplikasi.');
      }
      const quotes=await rows('SELECT id FROM quotes WHERE project_id=$1 AND quote_number=$2',[projectId,source.ref]);
      assert.equal(quotes.length,1);
      const lastId=await insert('project_termins',{project_id:projectId,seq:4,invoice_type:'lainnya',label:'Pelunasan internal',
        percent:5,trigger_note:'Bersama termin III pada 07-12-2026. Tanpa invoice terpisah.'});
      terms.push({id:lastId,invoice_type:'lainnya'});
      for(const [i,bill] of bills.entries()){
        const [subtotal,ppn,pph,total]=bill.values;
        assert.equal(subtotal+ppn-pph,total);
        const reference='INT-SBR-TRF-'+bill.date;
        const stamp=bill.date+'T12:00:00+07:00';
        const notes=i===3?'Alokasi internal 5%, bukan invoice pelanggan. Satu transfer dengan termin III. Nilai pajak dihitung dari selisih kontrak.':
          'Impor invoice Excel. Lunas saat diterbitkan. Jatuh tempo teknis mengikuti tanggal bayar.';
        const amounts={subtotal,ppn,pph,total,discount:0,invoice_number:bill.number};
        const invoice_id=await insert('invoices',{project_id:projectId,quote_id:quotes[0].id,termin_id:terms[i].id,
          ...amounts,type:terms[i].invoice_type,percent:bill.percent,ppn_rate:11,pph_rate:2,due_date:bill.date,due_days:0,
          paid_amount:total,status:'paid',paid_at:bill.date,created_at:stamp,notes});
        if(i<3) await rows('UPDATE project_termins SET trigger_note=$1 WHERE id=$2',
          ['Lunas via transfer '+bill.date+(i===2?' bersama pelunasan 5%.':''),terms[i].id]);
        const payment={payment_number:'PAY-SBR-2026-00'+(i+1),amount:total,method:'transfer'};
        const paymentId=await insert('payments',{...payment,invoice_id,project_id:projectId,payment_date:bill.date,
          reference,created_at:stamp,notes:'Referensi internal. '+(i>=2?'Satu transfer untuk 15% dan 5%.':'Dikonfirmasi pengguna.')});
        const journal={entryDate:bill.date,projectId};
        await postJournal(db,{...journal,referenceType:'invoice',referenceId:invoice_id,
          description:(i===3?'Alokasi internal ':'Invoice ')+bill.number,lines:invoiceJournal(amounts)});
        await postJournal(db,{...journal,referenceType:'payment',referenceId:paymentId,
          description:'Transfer '+reference+' · '+bill.percent+'%',lines:paymentJournal(payment)});
      }
      await rows(`UPDATE projects SET contract_notes=replace(replace(contract_notes,
        'Sisa 5% belum diklasifikasikan.',''),'Jatuh tempo, pembayaran dan progres belum diverifikasi.',$1)
        WHERE id=$2`,[note+' Progres fisik belum diverifikasi.',projectId]);
      await rows("UPDATE quotes SET notes=$1 WHERE id=$2 AND notes LIKE 'Rincian deal berdasarkan SPK.%'",[note,quotes[0].id]);
      await insert('audit_log',{actor_type:'system',actor_id:'import-sbr',entity_type:'project',entity_id:projectId,
        action:'sbr_transfer_paid',new_values:JSON.stringify({note,bills,components:['DPP','PPN','PPh','neto']})});
    }
    const entries=await rows(`SELECT i.invoice_number,i.status,i.total,i.paid_amount,p.amount,p.method,
      to_char(p.payment_date,'YYYY-MM-DD') AS day,p.reference FROM invoices i JOIN payments p ON p.invoice_id=i.id
      WHERE i.project_id=$1 ORDER BY p.payment_number`,[projectId]);
    assert.equal(entries.length,4);
    entries.forEach((r,i)=>assert.deepEqual([r.invoice_number,r.status,+r.total,+r.paid_amount,+r.amount,r.method,r.day,r.reference],
      [bills[i].number,'paid',...Array(3).fill(bills[i].values[3]),'transfer',bills[i].date,'INT-SBR-TRF-'+bills[i].date]));
    const [balances]=await rows(`SELECT count(distinct j.id) n,sum(l.debit-l.credit) diff,
      sum(l.debit-l.credit) filter(where a.code='112001') bank,
      sum(l.debit-l.credit) filter(where a.code='113001') ar
      FROM journal_entries j JOIN journal_lines l ON l.entry_id=j.id JOIN accounts a ON a.id=l.account_id
      WHERE j.project_id=$1 AND j.status='posted' AND j.reference_type IN ('invoice','payment')`,[projectId]);
    assert.deepEqual([+balances.n,+balances.diff,+balances.bank,+balances.ar],[8,0,base[3],0]);
    return {status:'Lunas',bank:+balances.bank,piutang:+balances.ar,transfer:new Set(entries.map(r=>r.reference)).size};
  }
  await db.query('BEGIN');
  try{
    await rows('SELECT pg_advisory_xact_lock(hashtext($1))',[spk]);
    const existing=await rows('SELECT id,project_code,contract_number FROM projects WHERE project_code=$1 OR lower(trim(contract_number))=lower($2)',[code,spk]);
    if(existing.length){
      const old=existing[0];
      assert.ok(existing.length===1 && old.project_code===code && old.contract_number===spk &&
        (await rows("SELECT 1 FROM audit_log WHERE entity_id=$1 AND action='import_rab_sbr' AND new_values->>'hash'=$2",[old.id,source.hash])).length===1,
        'SPK atau kode proyek sudah digunakan. Data lama tidak ditimpa.');
      const paid=await settle(old.id);
      await db.query('COMMIT');
      return {code,id:old.id,...paid};
    }
    const matches=await rows("SELECT id FROM customers WHERE lower(regexp_replace(company_name,'[.[:space:]]','','g'))='ptsinergibangunruang'");
    assert.ok(matches.length<=1,'Pelanggan ganda. Periksa master pelanggan.');
    const customer_id=matches[0]?.id ?? await insert('customers',{company_name:customer,contact_person:source.contact});
    const notes='Impor RAB. Nilai deal cocok dengan tiga invoice. Nama invoice DP dikoreksi sesuai konfirmasi. Termin terdokumentasi 95%. Sisa 5% belum diklasifikasikan. Retensi, denda dan garansi bernilai 0 sementara karena tidak tercantum. Jatuh tempo, pembayaran dan progres belum diverifikasi. PPN disesuaikan Rp1 akibat pembulatan nilai neto.';
    // Kolom uang BIGINT. Pertahankan DPP dan neto terdekat serta rekonsiliasi komponen.
    const taxes={ppn_rate:11,pph_rate:2,ppn:Math.round(total)-Math.round(dpp)+Math.round(pph),pph:Math.round(pph),total:Math.round(total)};
    const project_id=await insert('projects',{project_code:code,customer_id,name:'Fabrikasi & Erection – PT. Sinergi Bangun Ruang',
      contract_number:spk,contract_date:'2026-10-01',contract_value_dpp:Math.round(dpp),contract_value_ppn:taxes.ppn,
      contract_value_pph:taxes.pph,contract_value_total:taxes.total,ppn_rate:11,pph_rate:2,contract_notes:notes,
      status:'draft',work_mode:'bengkel_lapangan',retention_percent:0,penalty_per_mille:0,penalty_cap_percent:0,warranty_months:0,
      hpp_planned:hpp,description:'Impor historis untuk verifikasi. RAB biaya parsial, belum mencakup mobilisasi, overhead dan kontingensi.'});
    const estimate_id=await insert('estimates',{estimate_number:'RAB-'+code,project_id,labor_cost:labor,consumable_cost:consumable,
      overhead_percent:0,hpp,price:Math.round(dpp),margin_percent:((dpp-hpp)*100/dpp).toFixed(2),...taxes,status:'converted',
      notes:'RAB biaya parsial. Harga memakai deal final, bukan asumsi awal Rp155 juta. Margin indikatif, bukan laba aktual.',
      exclusions:'Mobilisasi, overhead kantor dan kontingensi belum dihitung.',created_at:'2026-09-29T12:00:00+07:00'});
    for(const [i,b] of budget.entries()) await insert('estimate_lines',{estimate_id,...b,sort_order:i+1});
    const quote_id=await insert('quotes',{quote_number:source.ref,project_id,estimate_id,subtotal,
      discount_percent:(100*discount/subtotal).toFixed(2),discount_amount:Math.round(discount),...taxes,
      hpp,status:'accepted',notes:'Rincian deal berdasarkan SPK. '+notes,created_at:'2026-09-29T12:00:00+07:00'});
    let cumulative=0;
    for(const [i,l] of lines.entries()){
      const before=Math.round(cumulative);
      cumulative+=l.total_price;
      await insert('quote_items',{quote_id,...l,total_price:Math.round(cumulative)-before,sort_order:i+1});
    }
    for(const [i,inv] of invoices.entries()){
      await insert('project_termins',{project_id,seq:i+1,invoice_type:['dp','termin_ii','termin_iii'][i],
        label:['DP','Termin II','Termin III'][i],percent:inv.percent,
        trigger_note:'Ref. '+inv.number+' · '+inv.date+' · Rp'+Math.round(inv.amounts[3]).toLocaleString('id-ID')+' neto. Cek dokumen sebelum penerbitan.'});
    }
    await insert('audit_log',{actor_type:'system',actor_id:'import-sbr',action:'import_rab_sbr',entity_type:'project',
      entity_id:project_id,new_values:JSON.stringify({...source,customer,spk,amountOrder:['DPP','PPN','PPh','neto'],figureOrder:['subtotal','diskon','DPP','PPN','bruto','PPh','neto']})});
    const [check]=await rows(`SELECT (SELECT sum(total_price) FROM quote_items WHERE quote_id=$1) subtotal,
      (SELECT sum(total_cost) FROM estimate_lines WHERE estimate_id=$2) hpp,
      (SELECT sum(percent) FROM project_termins WHERE project_id=$3) pct`,[quote_id,estimate_id,project_id]);
    assert.deepEqual([+check.subtotal,+check.hpp,+check.pct],[subtotal,hpp,95]);
    const paid=await settle(project_id);
    await db.query('COMMIT');
    return {code,id:project_id,...paid};
  }catch(e){await db.query('ROLLBACK');throw e;}
}
module.exports=importSbr;
if(require.main===module) (async()=>{
  require('dotenv').config();
  const url=new URL(process.env.DATABASE_URL);
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&url.pathname==='/bengkel_workshop_dev'&&!url.search,'Target harus development lokal.');
  const db=new (require('pg').Client)({connectionString:url.href,connectionTimeoutMillis:5000});
  await db.connect();
  try {
    assert.equal((await db.query('SELECT current_database() AS db')).rows[0].db,'bengkel_workshop_dev');
    const result=await importSbr(db);
    console.log(result,'http://127.0.0.1:3100/projects/'+result.id);
  } finally {await db.end();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
