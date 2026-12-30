import {syncFolder} from '../src/services/imap';
import {messages,linkMessage} from '../src/server/modules/project-messages';
import assert from 'node:assert/strict';
import {query} from '../src/lib/db';
import {decide} from '../src/server/modules/identity';
import {crmRoutes} from '../src/server/modules/crm';
import {salesRoutes} from '../src/server/modules/sales';
import type {Ctx} from '../src/server/ctx';

// Hanya dipanggil dalam database sementara test-crm.
export async function identityCases() {
  const one = async (sql:string,args:unknown[]=[]) => (await query(sql,args)).rows[0];
  const owner = await one("SELECT id FROM users WHERE username='owner'");
  const customer = await one(`INSERT INTO customers(company_name,phone,email)
    VALUES ('Uji A','0812-3456-7890','UJI@example.invalid') RETURNING id`);
  await query("INSERT INTO customers(company_name,phone) VALUES ('Uji B','6281234567890')");
  const lead=async (num:string,phone:string)=> (await one(`INSERT INTO leads(lead_number,source,phone,inquiry_text,status)
    VALUES ($1,'whatsapp',$2,'Pagar','qualified') RETURNING id`,[num,phone])).id;
  const a=await lead('TEST-A','+62 812 3456 7890');
  const b=await lead('TEST-B','081111112222');
  const ctx=(id:string,data:Record<string,string>)=>({
    csrf:'test',query:new URLSearchParams(),user:{...owner,roles:['owner'],fullName:'Owner',username:'owner'},params:{id},body:new URLSearchParams(data),
    res:{setHeader(){},writeHead(){},end(){}}
  } as unknown as Ctx);
  const render=async(path:string,filter:string,id=a,extra:Record<string,string>={})=>{
    const c=ctx(id,{});
    c.query.set('filter',filter);
    for(const [key,value] of Object.entries(extra)) c.query.set(key,value);
    let html='';
    Object.assign(c.res,{end:(value:string)=>{html=value;}});
    await crmRoutes.find(r=>r.method==='GET' && r.path===path)!.handler(c);
    return html;
  };
  assert.match(await render('/crm','review'),/TEST-A/);
  assert.match(await render('/crm/:id/identity',''),/Uji B/);
  const act=(id:string,decision:string,revision:number,consent='unknown')=>decide(ctx(id,{
    revision:String(revision),decision,proof:'Konfirmasi uji',consent,email:'Uji@example.invalid'
  }));
  const convert = salesRoutes.find(r=>r.path==='/leads/:id/convert')!.handler;
  const project=async(id:string)=>convert(ctx(id,{project_name:'Pagar uji'}));
  assert.equal((await one('SELECT count(*)::int n FROM crm_candidates($1)',[a])).n,2);
  await assert.rejects(project(a),/kontak serupa/);
  await act(a,customer.id,0);
  await act(a,'undo',1);
  assert.equal((await one('SELECT customer_id FROM leads WHERE id=$1',[a])).customer_id,null);
  await act(a,customer.id,2);
  await act(b,'email',0);
  await act(b,customer.id,1);
  await act(a,'stop',3);
  assert.equal((await one('SELECT crm_stopped($1) AS blocked',[b])).blocked,true);
  assert.doesNotMatch(await render('/crm','all'),/TEST-B/);
  assert.match(await render('/crm','stopped'),/TEST-B/);
  const repeat=await lead('TEST-C','081111112222');
  assert.equal((await one('SELECT crm_stopped($1) AS blocked',[repeat])).blocked,true);
  await assert.rejects(project(repeat),/diblokir/);
  const sales=ctx(repeat,{decision:'new',revision:'0',proof:'uji',consent:'unknown'});
  sales.user.roles=['sales'];
  await assert.rejects(decide(sales),/Akses ditolak/);
  const claim=crmRoutes.find(r=>r.path.endsWith('/claim'))!.handler;
  await assert.rejects(async()=>claim(ctx(b,{revision:'2'})),/berhenti/);
  await assert.rejects(act(b,'allow',2),/Muat ulang/);
  await act(b,'allow',2,'stopped');
  await act(a,'wa_only',4,'allowed');
  const channels=await one("SELECT crm_blocked($1,'wa') AS wa,crm_blocked($1,'email') AS email",[b]);
  assert.deepEqual(channels,{wa:false,email:true});
  await project(a);
  await project(b);
  assert.equal((await one('SELECT count(*)::int n FROM projects WHERE customer_id=$1',[customer.id])).n,2);
  assert.equal((await one("SELECT count(*)::int n FROM audit_log WHERE action='crm_identity'")).n,8);

  const first=await one('SELECT id FROM projects WHERE lead_id=$1',[a]);
  const second=await one('SELECT id FROM projects WHERE lead_id=$1',[b]);
  const msg=await one(`WITH w AS (
    INSERT INTO wa_contacts(phone,contact_type,customer_id) VALUES ('6281234567890','customer',$1) RETURNING *
  ), conv AS (
    INSERT INTO wa_conversations(contact_id,phone) SELECT id,phone FROM w RETURNING *
  ) INSERT INTO wa_messages(conversation_id,direction,from_phone,body)
    SELECT id,'in',phone,'Pagar <uji>' FROM conv RETURNING id`,[customer.id]);
  await query(`WITH q AS (INSERT INTO quotes(quote_number,project_id) VALUES ('Q-TEST',$1) RETURNING id)
    INSERT INTO email_log(to_email,subject,body_preview,status,reference_type,reference_id)
    SELECT 'uji@example.invalid','Email uji','Harga uji','failed','quote',id FROM q`,[first.id]);
  const path='/crm/:id/messages';
  const link={action:'link',message:msg.id,project:first.id};
  assert.doesNotMatch(await render(path,''),/Harga uji|Pagar &lt;uji/);
  await assert.rejects(linkMessage(ctx(a,link)),/tidak tersedia/);
  await query(`INSERT INTO crm_verified_addresses(customer_id,channel,address,verified_by)
    SELECT customer_id,channel,address,$2 FROM crm_master_addresses WHERE customer_id=$1`,[customer.id,owner.id]);
  const restricted=ctx(a,link);
  restricted.user.roles=['sales'];
  await assert.rejects(messages(restricted),/tidak tersedia/);
  await assert.rejects(linkMessage(restricted),/Hanya owner/);
  await linkMessage(ctx(a,link));
  await assert.rejects(linkMessage(ctx(b,{...link,project:second.id})),/tidak tersedia/);
  const timeline=await render(path,'');
  assert.match(timeline,/Pagar &lt;uji&gt;/);
  assert.match(timeline,/Cuplikan: Harga uji/);
  assert.match(timeline,/Gagal/);
  assert.doesNotMatch(await render(path,'',b),/Harga uji|Pagar &lt;uji/);
  await linkMessage(ctx(a,{...link,action:'unlink'}));
  assert.match(await render(path,'',b),/Tautkan ke/);
  assert.equal((await one("SELECT count(*)::int n FROM audit_log WHERE action IN ('link_wa','unlink_wa')")).n,2);

  await query(`INSERT INTO email_log(to_email,subject,status,reference_type,reference_id,message_id)
    SELECT 'uji@example.invalid','Asal','sent','quote',id,'<asal@test>' FROM quotes WHERE quote_number='Q-TEST'`);
  const reply={uid:1,kind:'reply' as const,address:'uji@example.invalid',messageId:'<reply@test>',parent:'<asal@test>',
    refs:[],text:'Isi <pesan>',subject:'Subjek berubah',date:null,partial:false};
  const batch={validity:4,more:false,messages:[reply,
    {...reply,uid:2,kind:'auto' as const,messageId:'<auto@test>',text:'Otomatis uji'},
    {...reply,uid:3,kind:'bounce' as const,messageId:'<bounce@test>',text:'Pantulan uji'},
    {...reply,uid:4,messageId:'<foreign@test>',address:'asing@example.invalid',text:'Alamat asing'},
    {...reply,uid:5,parent:'<reply@test>',messageId:'<chain@test>',text:'Satu batch'}]};
  const box='fixture@example.invalid';
  assert.equal(await syncFolder(box,'INBOX',async()=>batch),5);
  assert.match(await render(path,''),/Satu batch/);
  assert.equal(await syncFolder(box,'INBOX',async()=>({...batch,validity:5})),0);
  await assert.rejects(syncFolder(box,'INBOX',async()=>{throw Error('simulated');}),/IMAP gagal/);
  const cursor=await one('SELECT * FROM crm_mail_sync WHERE mailbox=$1',[box]);
  assert.equal(Number(cursor.last_uid),5);
  assert.ok(cursor.failed_at);
  await syncFolder(box,'INBOX',async()=>({validity:5,more:false,messages:[
    {...reply,uid:6,parent:'<reply@test>',messageId:'<nested@test>',text:'Utas kedua'}]}));
  const updated=await render(path,'');
  assert.match(updated,/Subjek berubah/);
  assert.match(updated,/Isi &lt;pesan&gt;/);
  assert.match(updated,/Utas kedua/);
  assert.doesNotMatch(updated,/Otomatis uji|Pantulan uji|Alamat asing/);
  assert.doesNotMatch(await render(path,'',b),/Subjek berubah/);

  // Tidak pernah menghubungi SMTP, termasuk ketika shell memiliki konfigurasi asli.
  const originalHost=process.env.SMTP_HOST;
  delete process.env.SMTP_HOST;
  try {
    const quote=await one("UPDATE quotes SET status='approved' WHERE quote_number='Q-TEST' RETURNING id");
    const send=async()=>salesRoutes.find(r=>r.path==='/quotes/:id/send')!.handler(ctx(quote.id,{}));
    await assert.rejects(send(),/diblokir/);
    await query("UPDATE crm_profiles SET consent='allowed' WHERE customer_id=$1",[customer.id]);
    await query('UPDATE quotes SET email_started_at=now() WHERE id=$1',[quote.id]);
    await assert.rejects(send(),/masih berjalan/);
    await query('UPDATE quotes SET email_started_at=NULL WHERE id=$1',[quote.id]);
    await send();
    const after=await one('SELECT status,sent_at,email_started_at FROM quotes WHERE id=$1',[quote.id]);
    assert.deepEqual(after,{status:'approved',sent_at:null,email_started_at:null});
    assert.equal((await one("SELECT count(*)::int n FROM email_log WHERE reference_id=$1 AND status='skipped'",[quote.id])).n,1);
  } finally {
    if (originalHost!==undefined) process.env.SMTP_HOST=originalHost;
  }

  // Halaman pesan: navigasi riwayat per 100 baris dan kandidat WA per 50 baris.
  await query(`INSERT INTO email_log(to_email,subject,body_preview,status,reference_type,reference_id)
    SELECT 'uji@example.invalid','Riwayat email '||n,'Cuplikan '||n,'failed','quote',q.id
    FROM quotes q CROSS JOIN generate_series(1,100) n WHERE q.quote_number='Q-TEST'`);
  const conv=await one(`SELECT c.id FROM wa_conversations c JOIN wa_contacts w ON w.id=c.contact_id
    WHERE w.customer_id=$1 AND w.phone='6281234567890'`,[customer.id]);
  await query(`INSERT INTO wa_messages(conversation_id,direction,from_phone,body,created_at)
    SELECT $1,'in','6281234567890','Kandidat uji '||n,now()+(n||' seconds')::interval
    FROM generate_series(1,55) n`,[conv.id]);
  const page1=await render(path,'',a);
  assert.match(page1,new RegExp('href="/crm/'+a+'/messages\\?start=100"'));
  assert.match(page1,new RegExp('href="/crm/'+a+'/messages\\?pstart=50"'));
  assert.doesNotMatch(page1,/Satu batch|Pagar &lt;uji/);
  assert.doesNotMatch(page1,/Sebelumnya/);
  const page2=await render(path,'',a,{start:'100',pstart:'50'});
  assert.match(page2,new RegExp('href="/crm/'+a+'/messages\\?pstart=50"'));
  assert.match(page2,new RegExp('href="/crm/'+a+'/messages\\?start=100"'));
  assert.match(page2,/Satu batch/);
  assert.match(page2,/Cuplikan: Harga uji/);
  assert.match(page2,/>Pagar &lt;uji&/);
  assert.match(page2,/>Kandidat uji 5</);
  assert.doesNotMatch(page2,/start=200|pstart=100/);
  const pageIgnored=await render(path,'',a,{start:'-5',pstart:'abc'});
  assert.doesNotMatch(pageIgnored,/Sebelumnya/);

  return {leadA:a,leadB:b,projectId:first.id};
}
