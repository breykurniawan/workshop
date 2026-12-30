import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ownerQuestion } from './wa-owner';
import { ingestWahaMessage, parseWahaWebhook } from './wa-inbound';

const {db, send, cash, contact, conv} = vi.hoisted(() => ({
  db: vi.fn(), send: vi.fn(), cash: vi.fn(),
  contact: {id:'c',phone:'628123456789',user_id:'u',contact_type:'internal',is_active:true},
  conv: {id:'v',contact_id:'c',phone:'628123456789',ai_enabled:true},
}));
vi.mock('../lib/db',()=>({query:db}));
vi.mock('./reports',()=>({getCashAndBankBalance:cash}));
vi.mock('./wa-store',()=>({
  getOrCreateContact:async()=>contact, getOrCreateConversation:async()=>conv,
  normalizeWaPhone:(s:string)=>s, sendAndLog:send,
}));

function incoming() {
  return parseWahaWebhook({event:'messages.upsert',data:{
    key:{id:'abc',fromMe:false,remoteJid:'111111111@lid',remoteJidAlt:contact.phone+'@s.whatsapp.net'},
    messageTimestamp:Math.floor(Date.now()/1000),messageType:'conversation',message:{conversation:'Berapa isi kas?'}
  }})!;
}
beforeEach(()=>{
  vi.stubEnv('WA_OWNER_PHONE',contact.phone);
  vi.stubEnv('WA_OWNER_ONLY','true');
  vi.stubEnv('WA_RECEIVE_ONLY','false');
  db.mockImplementation(async (sql:string)=>({rows:sql.includes('INSERT INTO wa_messages')?[{id:'m'}]:
    sql.includes("r.code='owner'")?[{ok:1}]:[]}));
  cash.mockResolvedValue({kas:1200,bank:300,total:1500});
  send.mockResolvedValue({ok:true});
});
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();conv.ai_enabled=true;contact.contact_type='internal'});

it.each([
  ['Project apa saja sekarang?', 'projects'],['berapa isi kas?', 'cash'],
  ['Saldo bank','cash'],['piutang pelanggan','ar_check'],['berapa hutang?', 'ap_check'],
  ['stok besi hollow','stock_check'],['stok menipis','inventory'],['laba rugi bulan ini','profit'],
  ['laba bulan lalu',null],['tambah kas 50000',null],['hapus semua proyek',null],
])('%s', (text,expected)=>expect(ownerQuestion(text!)).toBe(expected));

it('membalas nomor Owner dengan saldo terposting lewat gateway tiruan',async()=>{
  expect((await ingestWahaMessage(incoming())).status).toBe('handled');
  expect(send).toHaveBeenCalledExactlyOnceWith(conv,expect.stringContaining('Total Rp 1.500'),{purpose:'owner_report'});
});
it.each(['disabled','wrong-phone','no-role','stale','customer','mismatch','ai-off','duplicate','revoked'])('mencegah pengiriman %s',async mode=>{
  const m=incoming();
  if(mode==='disabled') vi.stubEnv('WA_RECEIVE_ONLY','true');
  if(mode==='wrong-phone') vi.stubEnv('WA_OWNER_PHONE','628000000000');
  if(mode==='customer') contact.contact_type='customer';
  if(mode==='ai-off') conv.ai_enabled=false;
  if(mode==='stale') m.timestamp=new Date(0);
  if(mode==='mismatch') m.fromJid='628111111111@s.whatsapp.net';
  if(mode==='duplicate') db.mockResolvedValueOnce({rows:[{id:'known'}]});
  if(mode==='no-role'||mode==='revoked') {
    let checks=0;
    db.mockImplementation(async(sql:string)=>({rows:sql.includes('INSERT INTO wa_messages')?[{id:'m'}]:
      sql.includes("r.code='owner'") && mode==='revoked' && ++checks===1?[{}]:[]}));
  }
  await ingestWahaMessage(m);
  expect(send).not.toHaveBeenCalled();
  if(mode!=='revoked') expect(cash).not.toHaveBeenCalled();
});
