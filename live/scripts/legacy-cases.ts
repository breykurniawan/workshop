import assert from 'node:assert/strict';
import {query} from '../src/lib/db';
import {decide,identity} from '../src/server/modules/identity';
import type {Ctx} from '../src/server/ctx';

export async function legacyFixture() {
  await query(`INSERT INTO customers(company_name,phone,email) VALUES
    ('Lama A','081234567890','Kontak@example.invalid'),('Lama B','+62 812 3456 7890',NULL)`);
  await query(`INSERT INTO leads(lead_number,source,phone,inquiry_text,customer_id)
    SELECT 'LEGACY-'||n,'whatsapp','6281234567890','Uji migrasi',CASE WHEN n<3 THEN c.id END
    FROM customers c CROSS JOIN generate_series(1,3) n WHERE c.company_name='Lama A'`);
}

export async function legacyCases() {
  const rows = (await query(`SELECT l.id,l.customer_id,f.profile_id,f.reviewed FROM leads l
    JOIN crm_followups f ON l.id=f.lead_id ORDER BY l.lead_number`)).rows;
  assert.equal(rows.length,3);
  const [a,b,c]=rows;
  assert.equal(a.profile_id,b.profile_id);
  assert.notEqual(c.profile_id,a.profile_id);
  assert.equal(c.customer_id,null);
  assert.ok(rows.every(r=>!r.reviewed));
  assert.equal((await query('SELECT * FROM crm_candidates($1)',[c.id])).rows.length,2);
  const user = (await query("SELECT id FROM users WHERE username='owner'")).rows[0];
  const act=(decision:string, revision:number, extra={})=>decide({
    user:{...user,roles:['owner']},params:{id:b.id},
    body:new URLSearchParams({decision,revision:String(revision),consent:'unknown',proof:'Bukti uji',...extra}),
    res:{setHeader(){},writeHead(){},end(){}}
  } as unknown as Ctx);
  await act('confirm_link',0);
  await act('verify_email',1,{address_email:'kontak@example.invalid'});
  const addresses=async()=> (await query('SELECT * FROM crm_verified_addresses')).rows;
  assert.equal((await addresses()).length,1);
  await query("UPDATE customers SET email='baru@example.invalid' WHERE id=$1",[a.customer_id]);
  assert.equal((await addresses()).length,0);
  await assert.rejects(act('verify_email',2,{address_email:'kontak@example.invalid'}),/Alamat atau status berubah/);
  await act('verify_email',2,{address_email:'baru@example.invalid'});
  await act('detach',3);
  assert.equal((await query('SELECT customer_id FROM leads WHERE id=$1',[b.id])).rows[0].customer_id,null);
  assert.equal((await query('SELECT customer_id FROM leads WHERE id=$1',[a.id])).rows[0].customer_id,a.customer_id);
  await act('stop',4);
  assert.equal((await query('SELECT crm_stopped($1) AS blocked',[b.id])).rows[0].blocked,true);
  let html='';
  await identity({user:{...user,roles:['owner'],fullName:'Owner',username:'owner'},params:{id:a.id},
    csrf:'test',res:{setHeader(){},writeHead(){},end(value:string){html=value;}}
  } as unknown as Ctx);
  assert.match(html,/value="verify_wa"/);
  assert.match(html,/value="revoke_email"/);
  assert.match(html,/value="detach"/);
  console.log('Migrasi dan koreksi pelanggan lama lulus');
  return a.id;
}

export const snapshot = `SELECT l.id,l.customer_id,f.profile_id,f.revision,f.reviewed,p.consent,
  crm_stopped(l.id) AS stopped,
  (SELECT count(*)::int FROM audit_log WHERE action='crm_identity') AS audit_count,
  (SELECT count(*)::int FROM crm_verified_addresses) AS verified_count,
  (SELECT jsonb_agg(to_jsonb(v) ORDER BY customer_id,channel) FROM crm_verified_addresses v) AS addresses,
  (SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM audit_log h WHERE action='crm_identity') AS history
  FROM leads l JOIN crm_followups f ON f.lead_id=l.id JOIN crm_profiles p ON p.id=f.profile_id ORDER BY l.id`;
