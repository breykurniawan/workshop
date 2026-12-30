import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {Client} from 'pg';
import {query} from '../src/lib/db';
import {snapshot} from './legacy-cases';

export async function restoreCase(socket:string, db:string) {
  assert.match(db,/^crm_test_\d+$/);
  assert.match(socket,/^\/(private\/)?tmp\/sakira-dev\.[a-zA-Z0-9]+$/);
  const before = (await query(snapshot)).rows;
  assert.ok(before.some(r=>r.stopped && r.audit_count>0 && r.verified_count>0));
  const args=['-h',socket,'-p','54587','-U','postgres','-w'];
  const file=join(socket,'legacy.dump');
  const restored=db+'_restored';
  execFileSync('pg_dump',[...args,'-Fc','-f',file,db],{stdio:'inherit'});
  execFileSync('createdb',[...args,restored],{stdio:'inherit'});
  execFileSync('pg_restore',[...args,'--exit-on-error','-d',restored,file],{stdio:'inherit'});
  const client=new Client({host:socket,port:54587,user:'postgres',database:restored});
  await client.connect();
  try {
    assert.deepEqual((await client.query(snapshot)).rows,before);
    console.log('Pemulihan CRM ke database kedua lulus');
  } finally { await client.end(); }
}
