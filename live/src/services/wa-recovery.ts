import { query } from '../lib/db';
import { log } from '../lib/logger';
import { gatewayUrl, gatewayApiKey, gatewayInstance, waProvider } from '../lib/wa-gateway';
import { parseWahaWebhook } from './wa-inbound';
import { getOrCreateContact, getOrCreateConversation } from './wa-store';

export function recoveryMessage(record: any) {
  if (record?.key?.fromMe !== false || !record.key.id || !record.messageTimestamp) return null;
  // Evolution's top-level id is a database row, not the WhatsApp message ID.
  const msg = parseWahaWebhook({event:'messages.upsert', data:{...record,id:record.key.id}});
  return msg?.body && Number.isFinite(msg.timestamp.getTime()) ? msg : null;
}

export function resolveHistory(records: any[]) {
  const pairs = new Map<string,string|null>();
  for (const {key} of records) {
    const a = key?.remoteJid, b = key?.remoteJidAlt;
    const [lid,pn] = String(a).endsWith('@lid') ? [a,b] : [b,a];
    if (!/^\d+@lid$/.test(lid) || !/^\d{6,16}@s\.whatsapp\.net$/.test(pn)) continue;
    pairs.set(lid, pairs.has(lid) && pairs.get(lid) !== pn ? null : pn);
  }
  return records.map(record => {
    const key = record.key;
    const pn = pairs.get(key?.remoteJid);
    return pn && !key.remoteJidAlt && !key.senderPn && !record.senderPn
      ? {...record,key:{...key,remoteJidAlt:pn}} : record;
  });
}

export async function recoverReplies(now = Date.now(), hours = 1) {
  const end = now - 30000;
  const start = now - hours * 3600000;
  const records:any[] = [];
  const stats = {incoming:0, unresolved:0, noText:0, existing:0};
  let saved = 0;
  for (let page=1; page<=10; page++) {
    const response = await fetch(gatewayUrl()+'/chat/findMessages/'+encodeURIComponent(gatewayInstance()), {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{apikey:gatewayApiKey(),'Content-Type':'application/json'},
      body:JSON.stringify({page,offset:100,where:{messageTimestamp:{
        gte:new Date(start).toISOString(),lte:new Date(end).toISOString()
      }}})
    });
    if (!response.ok) throw Error('HTTP '+response.status);
    const {messages} = await response.json() as {messages:{records:unknown[],pages:number}};
    if (!Array.isArray(messages?.records)) throw Error('Format riwayat tidak dikenal');
    records.push(...messages.records.filter(Boolean));
    if (page >= messages.pages || !messages.records.length) break;
  }
  for (const record of resolveHistory(records)) {
      if (record.key?.fromMe !== false || !/^\d+(:\d+)?@(lid|s\.whatsapp\.net|c\.us)$/.test(record.key.remoteJid)) continue;
      stats.incoming++;
      const msg = recoveryMessage(record);
      if (!msg) {
        if (record.key.remoteJid.endsWith('@lid') && !record.key.remoteJidAlt) stats.unresolved++;
        else stats.noText++;
        continue;
      }
      if (+msg.timestamp < start || +msg.timestamp > end) continue;
      const known = await query('SELECT 1 FROM wa_messages WHERE wa_message_id=$1',[msg.waMessageId]);
      if (known.rowCount) { stats.existing++; continue; }
      const contact = await getOrCreateContact(msg.phone, msg.pushName);
      if (!contact.is_active) continue;
      const conversation = await getOrCreateConversation(contact);
      const result = await query(`WITH added AS (
        INSERT INTO wa_messages (conversation_id,direction,wa_message_id,from_phone,body,msg_type,status,created_at,ai_meta)
        VALUES ($6,'in',$2,$1,$3,$4,'needs_human',$5::timestamptz,'{"source":"evolution_history"}'::jsonb)
        ON CONFLICT (wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING RETURNING conversation_id
      )
      UPDATE wa_conversations SET last_message_at=$5::timestamptz,last_direction='in',status='pending_human'
      WHERE id IN (SELECT conversation_id FROM added) AND NOT EXISTS (SELECT 1 FROM wa_messages newer WHERE newer.conversation_id=$6 AND newer.created_at > $5::timestamptz)`,
      [contact.phone,msg.waMessageId,msg.body,msg.msgType,msg.timestamp,conversation.id]);
      saved += result.rowCount ?? 0;
  }
  log.info('Riwayat WhatsApp diperiksa',{hours,records:records.length,...stats,updated:saved});
  return saved;
}

export function startRecovery() {
  if (waProvider() !== 'evolution' || gatewayUrl() !== 'http://127.0.0.1:8080') return;
  let hours = 24;
  async function run() {
    try {
      await recoverReplies(Date.now(),hours);
      hours = 1;
    } catch (e) {
      log.warn('Pemeriksaan riwayat WA gagal',{reason:e instanceof Error ? e.message : 'error'});
    }
    setTimeout(run,60000).unref();
  }
  void run();
}
