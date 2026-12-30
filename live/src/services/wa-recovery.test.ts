vi.mock('../lib/logger',()=>({log:{info:vi.fn(),warn:vi.fn()}}));
import {expect,it,vi} from 'vitest';
import {query} from '../lib/db';
import {recoverReplies,recoveryMessage,resolveHistory} from './wa-recovery';
vi.mock('../lib/db',()=>({query:vi.fn(async()=>({rowCount:1}))}));
vi.mock('./wa-store',()=>({
  getOrCreateContact:vi.fn(async()=>({phone:'62812345678',is_active:true})),
  getOrCreateConversation:vi.fn(async()=>({id:'new-thread'}))
}));
const record={key:{fromMe:false,id:'wa1',remoteJid:'62812345678@s.whatsapp.net'},id:'db1',messageTimestamp:1766600000,message:{conversation:'tes'}};
it('menggunakan ID WA dan melewati grup serta pesan keluar',()=>{
  expect(recoveryMessage(record)?.waMessageId).toBe('wa1');
  expect(recoveryMessage({...record,key:{...record.key,fromMe:true}})).toBeNull();
  expect(recoveryMessage({...record,key:{...record.key,remoteJid:'123456@g.us'}})).toBeNull();
});
it('memeriksa halaman berikut dan memberi waktu webhook',async()=>{
  const fetchMock=vi.fn().mockResolvedValueOnce(Response.json({messages:{pages:2,records:[{...record,messageTimestamp:1766600055}]}}))
    .mockResolvedValueOnce(Response.json({messages:{pages:2,records:[record]}}));
  vi.stubGlobal('fetch',fetchMock);
  try {
    vi.mocked(query).mockResolvedValueOnce({rowCount:0} as any);
    expect(await recoverReplies(1766600060000)).toBe(1);
    expect(query).toHaveBeenCalledTimes(2);
    expect(vi.mocked(query).mock.calls[1][1]?.[5]).toBe('new-thread');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {vi.unstubAllGlobals();}
});

it('memakai senderPn bila alternatif pertama masih LID',()=>{
  expect(recoveryMessage({...record,key:{...record.key,remoteJid:'123456@lid',
    remoteJidAlt:'123456@lid',senderPn:'62812345678@s.whatsapp.net'}})?.phone).toBe('62812345678');
});
it('memulihkan teks sementara dari pasangan LID terverifikasi dalam riwayat',()=>{
  const inbound={...record,key:{...record.key,remoteJid:'123456@lid'},message:{ephemeralMessage:{message:record.message}}};
  const outbound={key:{...record.key,fromMe:true,remoteJidAlt:'123456@lid'}};
  const msg=recoveryMessage(resolveHistory([inbound,outbound])[0]);
  expect(msg?.phone).toBe('62812345678');
  expect(msg?.body).toBe('tes');
  expect(resolveHistory([inbound,outbound,{key:{...outbound.key,remoteJid:'62812345679@s.whatsapp.net'}}])[0].key.remoteJidAlt).toBeUndefined();
});
