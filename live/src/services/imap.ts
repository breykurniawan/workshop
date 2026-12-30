import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { query, withTx } from '../lib/db';
import { applyInboundReply } from './crm-inbox';

const batchSchema=z.object({
  validity:z.number().int().positive(),more:z.boolean(),
  messages:z.array(z.object({
    uid:z.number().int().positive(),messageId:z.string().nullable(),parent:z.string().nullable(),
    refs:z.array(z.string()),kind:z.enum(['reply','auto','bounce','sent']),
    address:z.string(),subject:z.string(),text:z.string(),partial:z.boolean(),date:z.string().nullable()
  })).max(20)
});
type Batch=z.infer<typeof batchSchema>;
type Cursor={validity:number,last:number};

export function imapSettings() {
  const {IMAP_HOST:host,IMAP_USER:user,IMAP_PASS:pass,IMAP_SENT_FOLDER:sent}=process.env;
  if (!host || !user || !pass) return null;
  return {mailbox:user+'@'+host.toLowerCase(),folders:['INBOX',...(sent && sent.toUpperCase()!=='INBOX'?[sent]:[])]};
}

async function fetchBatch(folder:string,cursor:Cursor):Promise<Batch>{
  const env:NodeJS.ProcessEnv={PATH:process.env.PATH,PYTHONIOENCODING:'utf-8'};
  for(const key of ['IMAP_HOST','IMAP_PORT','IMAP_USER','IMAP_PASS']) env[key]=process.env[key];
  const {stdout}=await promisify(execFile)(process.env.IMAP_PYTHON || 'python3',
    ['-I',resolve(__dirname,'../../scripts/imap_reader.py'),folder,String(cursor.validity),String(cursor.last),folder==='INBOX'?'in':'sent'],
    {env,timeout:60000,maxBuffer:12_000_000});
  return batchSchema.parse(JSON.parse(stdout));
}

export async function syncFolder(mailbox:string,folder:string,read=fetchBatch) {
  const key=[mailbox,folder];
  await query('INSERT INTO crm_mail_sync(mailbox,folder) VALUES ($1,$2) ON CONFLICT DO NOTHING',key);
  const state=(await query('SELECT * FROM crm_mail_sync WHERE mailbox=$1 AND folder=$2',key)).rows[0];
  const cursor={validity:Number(state.validity),last:Number(state.last_uid)};
  try {
    const batch=await read(folder,cursor);
    return await withTx(async db=>{
      const current=(await db.query('SELECT * FROM crm_mail_sync WHERE mailbox=$1 AND folder=$2 FOR UPDATE',key)).rows[0];
      if (current.validity!==state.validity || current.last_uid!==state.last_uid) return 0;
      let last=batch.validity===cursor.validity?cursor.last:0;
      const firstNewUid=last;
      let added=0;
      for(const m of batch.messages) {
        if (m.uid<=last) throw Error('Urutan UID tidak valid.');
        const ins=await db.query(`INSERT INTO crm_mail(mailbox,folder,validity,uid,message_id,parent_id,refs,
          address,subject,body,partial,kind,received_at)
          VALUES ($1,$2,$3,$4,$5,$6,ARRAY(SELECT jsonb_array_elements_text($7::jsonb)),$8,$9,$10,$11,$12,coalesce($13::timestamptz,now()))
          ON CONFLICT DO NOTHING`,[...key,batch.validity,m.uid,m.messageId,m.parent,
            JSON.stringify(m.refs),m.address,m.subject,m.text,m.partial,m.kind,m.date]
        );
        added+=ins.rowCount || 0;
        last=m.uid;
      }
      // Only explicit references and verified counterpart addresses may determine a project.
      await db.query(`WITH RECURSIVE candidates AS (
        SELECT m.id,p.id AS project FROM crm_mail m JOIN email_log e
          ON (e.message_id=ANY(m.refs) OR e.message_id=m.parent_id OR (m.kind='sent' AND e.message_id=m.message_id))
          AND e.reference_type='quote' AND e.status='sent' AND lower(trim(e.to_email))=m.address
        JOIN quotes q ON q.id=e.reference_id JOIN projects p ON p.id=q.project_id
        JOIN crm_master_addresses a ON a.customer_id=p.customer_id AND a.channel='email'
          AND a.verified_at IS NOT NULL AND a.address=m.address
        WHERE m.mailbox=$1 AND m.kind IN ('reply','sent')
        UNION
        SELECT child.id,parent.project FROM candidates parent
        JOIN crm_mail prev ON prev.id=parent.id
        JOIN crm_mail child ON child.mailbox=prev.mailbox AND child.address=prev.address
          AND (prev.message_id=child.parent_id OR prev.message_id=ANY(child.refs))
        WHERE child.kind IN ('reply','sent')
      ), unambiguous AS (
        SELECT id,(array_agg(project))[1] AS project FROM candidates GROUP BY id HAVING count(*)=1
      ), resolved AS (
        SELECT x.id,u.project FROM crm_mail x LEFT JOIN unambiguous u ON u.id=x.id
        WHERE x.mailbox=$1 AND x.kind IN ('reply','sent')
      ) UPDATE crm_mail m SET project_id=r.project FROM resolved r
        WHERE r.id=m.id AND m.project_id IS DISTINCT FROM r.project`,[mailbox]);
      if (added>0 && last>firstNewUid) {
        const replies=await db.query(`SELECT address,body,received_at,project_id FROM crm_mail
          WHERE mailbox=$1 AND folder=$2 AND validity=$3 AND uid>$4 AND uid<=$5 AND kind='reply'
          ORDER BY uid`,[...key,batch.validity,firstNewUid,last]);
        for (const m of replies.rows) {
          await applyInboundReply({channel:'email',address:m.address,text:m.body,at:m.received_at,projectId:m.project_id,db});
        }
      }
      await db.query(`UPDATE crm_mail_sync SET validity=$3,last_uid=$4,more=$5,last_success=now(),failed_at=NULL
        WHERE mailbox=$1 AND folder=$2`,[...key,batch.validity,last,batch.more]);
      return added;
    });
  } catch {
    await query('UPDATE crm_mail_sync SET failed_at=now() WHERE mailbox=$1 AND folder=$2',key);
    throw Error('Sinkronisasi IMAP gagal. Periksa koneksi, folder, konfigurasi dan migrasi database.');
  }
}

export async function syncMailbox() {
  const config=imapSettings();
  if (!config) throw Error('IMAP belum dikonfigurasi.');
  let added=0;
  for (const folder of config.folders) added+=await syncFolder(config.mailbox,folder);
  return added;
}

export function startImap() {
  const minutes=Number(process.env.IMAP_INTERVAL_MINUTES);
  if (!imapSettings() || !Number.isInteger(minutes) || minutes<1 || minutes>1440) return ()=>{};
  let busy=false;
  const run=async()=>{
    if (busy) return;
    busy=true;
    try { await syncMailbox(); }
    catch { console.warn('Sinkronisasi IMAP gagal. Periksa halaman email CRM.'); }
    finally {busy=false;}
  };
  void run();
  const timer=setInterval(run,minutes*60000);
  return ()=>clearInterval(timer);
}
