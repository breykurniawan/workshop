import {legacyFixture,legacyCases} from './legacy-cases';
import {restoreCase} from './restore-case';
import { identityCases } from './identity-cases';
import { inboxCases } from './inbox-cases';
// Integration test. Only connect to an explicit local test socket and a fresh database.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { createAppServer } from '../src/server/app';
import { closePool, query } from '../src/lib/db';

async function run() {
  const socket = process.env.CRM_TEST_SOCKET;
  if (!socket || !socket.startsWith('/') || !socket.includes('sakira-dev.')) throw Error('Set CRM_TEST_SOCKET to a dedicated sakira-dev.* directory');
  const db = 'crm_test_' + Date.now();
  const admin = new Client({host:socket,port:54587,user:'postgres',database:'postgres'});
  await admin.connect();
  try {
    await admin.query('CREATE DATABASE ' + db);
  } finally {
    await admin.end();
  }
  process.env.DATABASE_URL = 'postgresql://postgres@localhost:54587/' + db + '?host=' + encodeURIComponent(socket);
  const server = createAppServer();
  try {
    assert.equal((await query('select current_database() as db')).rows[0].db,db);
    const dir = resolve(__dirname,'../schema');
    const files = readdirSync(dir).filter(f=>f.endsWith('.sql')).sort();
    const migrate = async (name:string) => query('BEGIN;\n'+readFileSync(resolve(dir,name),'utf8')+'\nCOMMIT;');
    for (const file of files.filter(f=>f<'007')) await migrate(file);
    for(const name of ['sales','owner','gudang']){
      const u = (await query("INSERT INTO users(username,full_name,email,password_hash) VALUES ($1,$1,$2,'disabled') RETURNING id",[name,name+'@example.invalid'])).rows[0];
      await query('INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE code=$2',[u.id,name]);
      await query("INSERT INTO sessions(id,user_id,csrf_token,expires_at) VALUES ($1,$2,'test-token',now()+interval '1 hour')",[name,u.id]);
    }
    const legacy = process.argv.includes('--legacy');
    if (legacy) {
      await legacyFixture();
      for (let pass=0;pass<2;pass++) {
        for(const file of files.filter(f=>f>='007')) await migrate(file);
      }
      const id=await legacyCases();
      await restoreCase(socket,db);
      if (process.argv.includes('--live-browser')) {
        server.listen(0,'127.0.0.1');
        await once(server,'listening');
        const addr=server.address();
        assert(addr && typeof addr!=='string');
        await require('../../tests/live.cjs')('http://127.0.0.1:'+addr.port,id);
      }
      return;
    }
    const lead = (await query("INSERT INTO leads(lead_number,source,inquiry_text) VALUES ('L-1','whatsapp','Kanopi uji') RETURNING id")).rows[0].id;
    for (const file of files.filter(f=>f>='007')) await migrate(file);
    await migrate('007_crm.sql');
    const count = async (table:string) => Number((await query('SELECT count(*) FROM '+table)).rows[0].count);
    assert.equal(await count('crm_profiles'),1);
    assert.equal(await count('crm_followups'),1);
    assert.equal(await count('customers'),0);
    const due = await query(`SELECT crm_initial_due('2026-12-26 14:55+07') AT TIME ZONE 'Asia/Jakarta' = timestamp '2026-12-28 08:10' AS ok`);
    assert.equal(due.rows[0].ok,true);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const addr=server.address();
    assert(addr && typeof addr!=='string');
    const request=(path:string,user='sales',data?:Record<string,string>)=>fetch('http://127.0.0.1:'+addr.port+path,{
      method:data?'POST':'GET',redirect:'manual',headers:{cookie:'las_sid='+user},
      body:data?new URLSearchParams({_csrf:'test-token',...data}):undefined
    });
    const login = await fetch('http://127.0.0.1:' + addr.port + '/login', {
      method: 'POST', headers: { origin: 'https://other.invalid' }, body: new URLSearchParams()
    });
    assert.equal(login.status, 403);
    assert.equal(login.headers.get('set-cookie'), null);
    assert.equal((await request('/crm','gudang')).status,403);
    assert.equal((await request('/crm/'+lead+'/claim','sales',{revision:'0',_csrf:'wrong'})).status,403);
    assert.match(await (await request('/crm')).text(),/Kanopi uji/);
    const claim='/crm/'+lead+'/claim';
    const results=await Promise.all(['sales','owner'].map(user=>request(claim,user,{revision:'0'})));
    assert.equal(results.filter(r=>r.headers.get('location')?.includes('flash=ok')).length,1);
    const who=(await query('SELECT username FROM users JOIN crm_followups f ON f.assigned_to=users.id')).rows[0].username;
    const schedule='/crm/'+lead+'/schedule';
    const body={revision:'1',due:'2099-12-26T09:30',note:'Jadwal <uji>'};
    await request(schedule,who,body);
    await request(schedule,who,{...body,note:'stale'});
    assert.match(await (await request('/crm?filter=mine',who)).text(),/Jadwal &lt;uji&gt;/);
    assert.equal(await count('audit_log'),2);
    const next = who === 'owner' ? 'sales' : 'owner';
    const staff = (await query('SELECT id FROM users WHERE username=$1',[next])).rows[0].id;
    const assign = '/crm/'+lead+'/assign';
    await request(assign,'sales',{staff,revision:'2'});
    assert.equal(await count('audit_log'),2);
    await request(assign,'owner',{staff,revision:'2'});
    const moved = (await query('SELECT assigned_to,revision,due_at,note FROM crm_followups')).rows[0];
    assert.equal(moved.assigned_to,staff);
    assert.equal(moved.revision,3);
    assert.equal(moved.due_at.toISOString(),'2099-12-26T02:30:00.000Z');
    assert.equal(moved.note,body.note);
    await request(schedule,who,{...body,revision:'3'});
    assert.equal(await count('audit_log'),3);
    const link='/leads/'+lead;
    await request(link+'/qualify','sales',{});
    const convert=()=>request(link+'/convert','sales',{project_name:'Kanopi Cibinong'});
    const conversions=await Promise.all([convert(),convert()]);
    const locations=conversions.map(r=>r.headers.get('location')?.split('?')[0]);
    assert.match(locations[0]||'',/^\/projects\//);
    assert.equal(locations[0],locations[1]);
    assert.equal(await count('projects'),1);
    assert.equal(await count('customers'),1);
    assert.doesNotMatch(await (await request('/crm')).text(),/Kanopi uji/);
    assert.match(await (await request('/crm?filter=history')).text(),/Kanopi uji/);
    const second=(await query("INSERT INTO leads(lead_number,source,inquiry_text,customer_id) SELECT 'L-2','email','Pagar uji',id FROM customers RETURNING id")).rows[0];
    assert.equal(await count('crm_profiles'),1);
    assert.equal(await count('crm_followups'),2);
    await request('/leads/'+second.id+'/lost','sales',{lost_reason:'Ditunda'});
    assert.doesNotMatch(await (await request('/crm')).text(),/Pagar uji/);
    await migrate('008_identity.sql'); const ids=await identityCases();
    await inboxCases();
    if (process.argv.includes('--live-browser')) {
      await query("UPDATE crm_followups SET assigned_to=(SELECT id FROM users WHERE username='sales') WHERE lead_id=$1",[ids.leadA]);
      await require('../../tests/messages.cjs')('http://127.0.0.1:'+addr.port,ids);
    }
    console.log('CRM integration passed · '+db);
  } finally {
    if (server.listening) server.close();
    await closePool();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
