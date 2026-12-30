// Riwayat fiktif tertutup. Tidak menjalankan pengiriman, webhook, atau pembayaran eksternal.
import assert from 'node:assert/strict';
import type { PoolClient } from 'pg';
import { closePool, withTx } from '../src/lib/db';
import { postJournal } from '../src/lib/ledger';
import * as J from '../src/engine/journal';
import { todayIso } from '../src/server/http';
import { computeProjectSummary } from '../src/services/projects';

const cases = [
  { code:'DEMO-01', name:'Rak arsip modular', buyer:'Arsip Awan', site:'Cibinong', type:'rak', mode:'bengkel',
    size:[2,4,2], price:12000000, labor:2000000, extra:0, rework:0, age:33, terms:[50,50],
    materials:[['Siku rak','batang',20,200000],['Ambalan baja','lembar',12,250000]],
    story:'Produksi di bengkel, QC pertama lulus dan diambil pelanggan.' },
  { code:'DEMO-02', name:'Kanopi area parkir', buyer:'Kedai Embun', site:'Bogor', type:'kanopi', mode:'bengkel_lapangan',
    size:[6,10,3], price:32000000, labor:6000000, extra:1000000, rework:2000000, age:38, terms:[40,60],
    materials:[['Hollow kanopi','batang',20,400000],['Atap spandek','lembar',16,500000]],
    story:'Material tiba dua kali. Lapisan cat tidak rata, NCR ditutup sesudah pengecatan ulang dan inspeksi ulang lulus.' },
  { code:'DEMO-03', name:'Struktur gudang distribusi', buyer:'Logistik Langit', site:'Sentul', type:'baja_berat', mode:'lapangan',
    size:[12,20,6], price:180000000, labor:24000000, extra:8000000, rework:0, age:67, terms:[30,40,25,5],
    materials:[['Profil WF gudang','batang',24,4000000],['Pelat sambungan','lembar',20,600000]],
    story:'Pengiriman langsung ke lokasi. Termin kedua dicicil dan terlambat, daftar perbaikan diselesaikan sebelum BAST. Retensi 5% dilunasi setelah 30 hari.' },
] as const;

async function create(db: PoolClient, c: typeof cases[number]) {
  const {code,price,labor,extra,rework,materials}=c;
  const site=c.mode==='lapangan', split=c.mode==='bengkel_lapangan';
  const today=Date.parse(todayIso());
  const date=(day:number)=>new Date(today+(day-c.age)*86400000).toISOString().slice(0,10);
  const at=(day:number,hour=9)=>date(day)+'T'+String(hour).padStart(2,'0')+':00:00+07:00';
  const end=site?58:31;
  const name='[DEMO] '+c.name;
  // Nama tabel dan kolom berasal dari konstanta internal saja.
  async function add(table:string,fields:Record<string,unknown>):Promise<string> {
    const keys=Object.keys(fields);
    const sql='INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+keys.map((_,i)=>'$'+(i+1)).join(',')+') RETURNING id';
    return (await db.query(sql,Object.values(fields))).rows[0].id;
  }
  const material=materials.reduce((sum,[,,qty,cost])=>sum+qty*cost,0);
  const hpp=material+labor+extra;
  const margin_percent=Number(((price-hpp)*100/price).toFixed(2));
  const tax={ppn_rate:0,pph_rate:0};
  const contact_person='Tim '+c.buyer+' [DEMO]';
  const customer_id=await add('customers',{company_name:'[DEMO] '+c.buyer,contact_person,address:c.site,created_at:at(0)});
  const lead_id=await add('leads',{lead_number:code+'-L',source:site?'email':split?'whatsapp':'walk_in',customer_id,
    contact_person,inquiry_text:name+' di '+c.site,estimated_value:price,status:'qualified',created_at:at(0)});
  const [width_m,length_m,height_m]=c.size;
  const survey_id=await add('surveys',{survey_number:code+'-SRV',lead_id,survey_date:date(1),location:c.site,
    structure_type:c.type,width_m,length_m,height_m,area_m2:width_m*length_m,status:'approved',created_at:at(1),approved_at:at(2)});
  const project_id=await add('projects',{project_code:code,name,lead_id,customer_id,survey_id,location:c.site,description:c.story,
    work_mode:c.mode,contract_number:code+'-SPK',contract_date:date(6),contract_value_dpp:price,contract_value_total:price,
    contract_value_ppn:0,contract_value_pph:0,...tax,retention_percent:site?5:0,hpp_planned:hpp,margin_planned_percent:margin_percent,
    contract_notes:'Simulasi tanpa pajak dan tanpa kontak eksternal.',progress_percent:100,status:'completed',created_at:at(2,11),
    started_at:date(6),completed_at:at(end,16)});
  await db.query("UPDATE leads SET status='converted' WHERE id=$1",[lead_id]);
  const journal=(day:number,referenceType:string,referenceId:string,description:string,lines:J.JournalLine[])=>
    postJournal(db,{entryDate:date(day),projectId:project_id,referenceType,referenceId,description:code+' · '+description,lines});
  const audit=(day:number,action:string)=>add('audit_log',{actor_type:'system',actor_id:'demo-projects',action,
    entity_type:'project',entity_id:project_id,new_values:{demo:true,code},created_at:at(day,16)});
  await audit(2,'demo_survey_approved');
  const totals={project_id,...tax,ppn:0,pph:0,hpp,margin_percent,total:price,discount_percent:0};
  const estimate_id=await add('estimates',{...totals,estimate_number:code+'-EST',price,material_cost:material,labor_cost:labor,
    overhead_percent:0,overhead_cost:0,consumable_cost:extra,status:'converted',created_at:at(4)});
  const quote_id=await add('quotes',{...totals,quote_number:code+'-Q',estimate_id,subtotal:price,status:'accepted',
    valid_until:date(19),created_at:at(5),approved_at:at(5,11),sent_at:at(5,13),accepted_at:at(6)});
  await add('quote_items',{quote_id,description:name,quantity:1,unit:'paket',unit_price:price,total_price:price,created_at:at(5)});
  await audit(6,'demo_contract_activated');

  const supplier_id=await add('suppliers',{company_name:'[DEMO] Pemasok '+c.site,created_at:at(7)});
  const warehouse_id=await add('warehouses',{code:'ZZ-'+code+'-WH',is_active:false,name:'[DEMO] Gudang '+c.site,location:c.site,is_site:site,project_id:site?project_id:null});
  const pr_id=await add('purchase_requests',{project_id,pr_number:code+'-PR',needed_date:date(11),status:'closed',created_at:at(7),approved_at:at(8)});
  const po_id=await add('purchase_orders',{project_id,pr_id,supplier_id,po_number:code+'-PO',order_date:date(9),expected_date:date(11),
    subtotal:material,total:material,ppn_rate:0,ppn:0,status:'received',created_at:at(9),approved_at:at(9,10),sent_at:at(9,12)});
  const receipts:string[]=[];
  for(const day of split?[10,11]:[11]) {
    const gr=await add('goods_receipts',{project_id,supplier_id,warehouse_id,po_id,gr_number:code+'-GR-'+day,
      receipt_date:date(day),status:'posted',created_at:at(day)});
    receipts.push(gr);
    await journal(day,'goods_receipt',gr,'Penerimaan material',J.goodsReceiptJournal({subtotal:material/(split?2:1)}));
  }
  const si_id=await add('supplier_invoices',{project_id,po_id,supplier_id,internal_number:code+'-SI',si_number:code+'-SUP',
    invoice_date:date(12),due_date:date(27),subtotal:material,...tax,ppn:0,pph:0,total:material,paid_amount:material,
    status:'paid',created_at:at(12),approved_at:at(12,11),match_note:'PO, penerimaan dan faktur sesuai.'});
  await journal(12,'supplier_invoice',si_id,'Faktur pemasok',J.supplierInvoiceJournal({subtotal:material,total:material,ppn:0,pph:0}));
  const sp=await add('supplier_payments',{project_id,si_id,supplier_id,payment_number:code+'-SP',payment_date:date(26),
    amount:material,method:'transfer',reference:code+'-SIM-SP',created_at:at(26)});
  await journal(26,'supplier_payment',sp,'Pelunasan pemasok',J.supplierPaymentJournal({amount:material}));
  const wo_id=await add('work_orders',{project_id,wo_number:code+'-WO',title:name,planned_start:date(13),planned_end:date(26),
    status:'completed',progress_percent:100,created_at:at(12),released_at:at(13),completed_at:at(26,16)});
  let seq=0;
  for(const [label,unit,quantity,unit_price] of materials) {
    const item_code=code+'-MAT-'+(++seq), description='[DEMO] '+label,total_price=quantity*unit_price;
    const item_id=await add('items',{code:item_code,is_active:false,name:description,unit,cost_price:unit_price,created_at:at(2)});
    const line={item_id,description,quantity,unit}, costs={unit_price,total_price};
    await add('bom_items',{project_id,...line,item_code,...costs,status:'approved',created_at:at(3)});
    await add('estimate_lines',{estimate_id,...line,line_type:'material',unit_cost:unit_price,total_cost:total_price,sort_order:seq});
    await add('purchase_request_items',{pr_id,...line,item_code,est_unit_price:unit_price,est_total:total_price,sort_order:seq});
    const po_item_id=await add('purchase_order_items',{po_id,...line,item_code,...costs,received_qty:quantity,sort_order:seq});
    const stock={project_id,item_id,warehouse_id,unit_cost:unit_price};
    for(const [i,gr_id] of receipts.entries()){
      const day=12-receipts.length+i,qty=quantity/receipts.length;
      await add('goods_receipt_items',{gr_id,po_item_id,item_id,item_code,description,unit,unit_price,quantity_ordered:quantity,quantity_received:qty});
      await add('stock_moves',{...stock,move_number:item_code+'-IN-'+i,move_type:'in',quantity:qty,total_cost:qty*unit_price,
        reference_type:'goods_receipt',reference_id:gr_id,move_date:date(day),created_at:at(day,11)});
    }
    await add('supplier_invoice_items',{si_id,po_item_id,item_id,description,quantity,...costs});
    await add('work_order_materials',{wo_id,item_id,item_code,description,unit,quantity_planned:quantity,quantity_issued:quantity,unit_cost:unit_price});
    const move=await add('stock_moves',{...stock,move_number:item_code+'-OUT',move_type:'out',quantity:-quantity,total_cost:total_price,
      reference_type:'work_order',reference_id:wo_id,move_date:date(13),created_at:at(13,11)});
    await journal(13,'stock_move',move,description,J.materialIssueJournal({totalCost:total_price}));
  }
  for(const [i,step] of ['Persiapan dan pengukuran','Perakitan rangka',site?'Pemasangan di lokasi':'Finishing dan pemeriksaan'].entries()){
    const day=16+i*5,progress_percent=[30,70,100][i];
    const step_id=await add('work_order_steps',{wo_id,seq:i+1,name:step,status:'done',planned_hours:24,actual_hours:24,
      started_at:at(day-3),completed_at:at(day,15)});
    await add('production_reports',{wo_id,step_id,report_date:date(day),progress_percent,hours:24,notes:step,created_at:at(day,15)});
  }
  const role_name='Tim fabrikasi',days=labor/250000;
  await add('estimate_lines',{estimate_id,line_type:'upah',description:role_name,quantity:days,unit:'OH',unit_cost:250000,total_cost:labor,sort_order:3});
  const laborId=await add('labor_logs',{project_id,wo_id,role_name,work_date:date(26),days,rate:250000,cost:labor,notes:'Akumulasi orang-hari tim demo',created_at:at(26)});
  await journal(26,'labor_log',laborId,'Upah tim',J.laborJournal({cost:labor,role_name}));
  await journal(29,'manual',laborId,'Pembayaran upah simulasi',[
    {accountCode:J.ACC.wages,debit:labor,credit:0},{accountCode:J.ACC.bank,debit:0,credit:labor}]);
  if(extra){
    const description=site?'Bahan habis pakai instalasi':'Bahan habis pakai pemasangan';
    await add('estimate_lines',{estimate_id,line_type:'consumable',description,quantity:1,unit:'paket',unit_cost:extra,total_cost:extra,sort_order:4});
    const cost={category:'consumable',amount:extra,description,paid_from:'bank'};
    const dc=await add('direct_costs',{project_id,...cost,cost_date:date(21),created_at:at(21)});
    await journal(21,'direct_cost',dc,description,J.directCostJournal(cost));
    await add('site_reports',{project_id,report_number:code+'-SITE',report_date:date(26),weather:'Cerah',workers_count:site?8:3,
      work_done:'Pemasangan selesai. Pemeriksaan akhir dijadwalkan.',progress_percent:100,created_at:at(26,16)});
  }
  const inspect=(day:number,ok:boolean)=>add('inspections',{project_id,wo_id,inspection_number:code+'-QC-'+day,
    inspection_date:date(day),stage:ok?'final':'in_process',status:ok?'passed':'failed',
    checklist:JSON.stringify([{key:'finishing',label:'Kerataan lapisan akhir',ok}]),
    result_notes:ok?'Pemeriksaan akhir diterima.':'Cat tidak rata pada rangka.',created_at:at(day,15)});
  if(rework){
    const inspection_id=await inspect(22,false);
    const ncr=await add('ncrs',{project_id,inspection_id,ncr_number:code+'-NCR',description:'Cat tidak rata pada rangka',
      disposition:'rework',status:'closed',cost:rework,corrective_action:'Amplas, cat ulang dan periksa kerataan.',created_at:at(22,16),closed_at:at(25,16)});
    await journal(25,'ncr',ncr,'Perbaikan cat',J.directCostJournal({amount:rework,category:'rework',description:'Cat ulang'}));
    await audit(25,'demo_ncr_closed');
  }
  if(site) await add('punch_items',{project_id,description:'Lengkapi label identifikasi kolom',status:'closed',due_date:date(27),created_at:at(26),closed_at:at(27)});
  await inspect(27,true);
  await add('basts',{project_id,bast_number:code+'-BAST',bast_date:date(28),handover_type:'final',work_description:name,
    progress_percent:100,status:'signed',client_signer_name:contact_person,company_signer_name:'Tim Sakira [DEMO]',
    created_at:at(28),signed_at:at(28,11),notes:'Dokumen simulasi, tidak berlaku sebagai bukti serah terima.'});
  await audit(28,'demo_bast_signed');
  for(const [i,percent] of c.terms.entries()){
    const type=['dp','termin_ii','termin_iii','retensi'][i];
    const label=site?['Uang muka','Progres 70%','Serah terima','Retensi 30 hari'][i]:['Uang muka','Pelunasan'][i];
    const day=site?[6,21,28,58][i]:[6,28][i],late=site&&i===1;
    const due_days=late?3:site&&i===3?0:3, paid=late?30:day+Math.min(1,due_days);
    const termin_id=await add('project_termins',{project_id,seq:i+1,label,percent,invoice_type:type,created_at:at(6)});
    const total=price*percent/100, invoice_number=code+'-INV-'+(i+1);
    const amounts={subtotal:total,total,discount:0,ppn:0,pph:0,invoice_number};
    const invoice_id=await add('invoices',{project_id,quote_id,termin_id,type,percent,...amounts,...tax,due_days,due_date:date(day+due_days),
      status:'paid',paid_amount:total,created_at:at(day,12),sent_at:at(day,13),paid_at:at(paid,15),notes:'[DEMO] '+label});
    await journal(day,'invoice',invoice_id,label,J.invoiceJournal(amounts));
    if(late) await add('collection_actions',{invoice_id,channel:'telepon',action_date:date(25),follow_up_date:date(30),
      note:'[DEMO] Sisa Rp36 juta dijanjikan setelah serah terima.',created_at:at(25)});
    for(const [k,payDay] of (late?[23,paid]:[paid]).entries()){
      const payment_number=invoice_number+'-PAY-'+(k+1), amount=late?total/2:total;
      const payment=await add('payments',{project_id,invoice_id,payment_number,payment_date:date(payDay),amount,method:'transfer',
        reference:'SIM-'+payment_number,created_at:at(payDay,15)});
      await journal(payDay,'payment',payment,label,J.paymentJournal({amount,payment_number}));
    }
  }
  await audit(end,'demo_project_completed');
}

export async function loadDemo(db:PoolClient) {
  await db.query("SELECT pg_advisory_xact_lock(hashtext('sakira-demo-projects-v1'))");
  const rows=async(sql:string,args:unknown[]=[]) => (await db.query(sql,args)).rows;
  const result=[];
  for(const c of cases) {
    const find=async()=> (await rows('SELECT id,name,status FROM projects WHERE project_code=$1',[c.code]))[0];
    const old=await find();
    if(!old) await create(db,c);
    const project=old || await find();
    assert.equal(project.name,'[DEMO] '+c.name,'Kode proyek sudah digunakan data lain.');
    assert.equal(project.status,'completed');
    const pnl=await computeProjectSummary(project.id,db);
    assert.ok(pnl);
    assert.equal(pnl.billedDpp,c.price);
    assert.equal(pnl.collected,c.price);
    assert.equal(pnl.actualCost,c.labor+c.extra+c.rework+c.materials.reduce((s,[,,qty,cost])=>s+qty*cost,0));
    const errors=await rows(`SELECT 'stok' FROM stock_moves WHERE project_id=$1 GROUP BY warehouse_id,item_id HAVING sum(quantity)<>0
      UNION ALL SELECT 'jurnal' FROM journal_entries e LEFT JOIN journal_lines l ON l.entry_id=e.id
        WHERE e.project_id=$1 GROUP BY e.id HAVING count(l.id)<2 OR sum(l.debit)<>sum(l.credit)
      UNION ALL SELECT 'tagihan' FROM invoices WHERE project_id=$1 AND (status<>'paid' OR paid_amount<>total)
      UNION ALL SELECT 'pemasok' FROM supplier_invoices WHERE project_id=$1 AND (status<>'paid' OR paid_amount<>total)
      UNION ALL SELECT 'BAST' WHERE NOT EXISTS(SELECT FROM basts WHERE project_id=$1 AND status='signed')`,[project.id]);
    assert.deepEqual(errors,[]);
    result.push({kode:c.code,proyek:c.name,kontrak:c.price,biaya:pnl.actualCost,laba:pnl.forecastProfit,hasil:old?'sudah ada':'dibuat'});
  }
  return result;
}

if (process.argv[2]==='demo') {
  withTx(async db=>{
    const target=(await db.query('SELECT current_database() AS name')).rows[0].name;
    if(target!=='bengkel_workshop_dev') throw Error('Hanya untuk bengkel_workshop_dev.');
    return loadDemo(db);
  }).then(rows=>console.table(rows)).catch(e=>{console.error('Demo dibatalkan:',e.message);process.exitCode=1;}).finally(closePool);
}
