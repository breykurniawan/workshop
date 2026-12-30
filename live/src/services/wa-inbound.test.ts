import { describe, it, expect } from 'vitest';
import { parseWahaWebhook } from './wa-inbound';

describe('wa-inbound: parseWahaWebhook', () => {
  it('menerima event message dengan payload bersarang', () => {
    const raw = {
      event: 'message',
      session: 'default',
      payload: {
        id: 'true_628123456789@c.us_ABC123',
        from: '628123456789@c.us',
        fromMe: false,
        body: 'cek stok KAWAT-LAS-LB52',
        type: 'chat',
        timestamp: 1766390000,
        _data: { notifyName: 'Budi' },
      },
    };
    const msg = parseWahaWebhook(raw);
    expect(msg).not.toBeNull();
    expect(msg!.phone).toBe('628123456789');
    expect(msg!.body).toBe('cek stok KAWAT-LAS-LB52');
    expect(msg!.msgType).toBe('chat');
    expect(msg!.pushName).toBe('Budi');
    expect(msg!.timestamp.toISOString()).toBe(new Date(1766390000 * 1000).toISOString());
    expect(msg!.waMessageId).toBe('true_628123456789@c.us_ABC123');
  });

  it('menerima payload mentah tanpa pembungkus event', () => {
    const msg = parseWahaWebhook({
      id: { _serialized: 'false_628111111111@c.us_XYZ', id: 'XYZ' },
      from: '628111111111@c.us',
      body: 'halo',
      type: 'chat',
      timestamp: 1766390000000,
      pushName: 'Sari',
    });
    expect(msg?.phone).toBe('628111111111');
    expect(msg?.waMessageId).toBe('false_628111111111@c.us_XYZ');
    expect(msg?.pushName).toBe('Sari');
  });

  it('mengabaikan fromMe, grup, status, broadcast, dan event non-pesan', () => {
    const base = { from: '628123456789@c.us', body: 'hai', type: 'chat' };
    expect(parseWahaWebhook({ event: 'message', payload: { ...base, fromMe: true } })).toBeNull();
    expect(parseWahaWebhook({ event: 'message', payload: { ...base, from: '12345@g.us' } })).toBeNull();
    expect(parseWahaWebhook({ event: 'message', payload: { ...base, from: 'status@broadcast' } })).toBeNull();
    expect(parseWahaWebhook({ event: 'message', payload: { ...base, from: '123@broadcast' } })).toBeNull();
    expect(parseWahaWebhook({ event: 'message.ack', payload: base })).toBeNull();
    expect(parseWahaWebhook({ event: 'session.status', payload: base })).toBeNull();
    expect(parseWahaWebhook(null)).toBeNull();
    expect(parseWahaWebhook({ event: 'message', payload: { ...base, from: '' } })).toBeNull();
  });

  it('menyelesaikan JID @lid melalui remoteJidAlt', () => {
    const msg = parseWahaWebhook({
      event: 'message',
      payload: {
        from: '1234567890@lid',
        body: 'tes',
        type: 'chat',
        _data: { key: { remoteJidAlt: '628555555555@c.us' } },
      },
    });
    expect(msg?.phone).toBe('628555555555');
    expect(msg?.fromJid).toBe('628555555555@c.us');
  });

  it('mengabaikan @lid tanpa nomor alternatif', () => {
    expect(parseWahaWebhook({ event: 'message', payload: { from: '12345@lid', body: 'x', type: 'chat' } })).toBeNull();
  });

  it('menerima media tanpa body dan menghasilkan id cadangan bila tidak ada id', () => {
    const msg = parseWahaWebhook({
      event: 'message',
      payload: { from: '628123456789@c.us', type: 'image', caption: 'foto lokasi' },
    });
    expect(msg?.msgType).toBe('image');
    expect(msg?.body).toBe('foto lokasi');
    expect(msg?.waMessageId).toMatch(/^waha-/);
  });

  it('menerima event message.any / message.received', () => {
    const payload = { from: '628123456789@c.us', body: 'tes', type: 'chat' };
    expect(parseWahaWebhook({ event: 'message.any', payload })?.phone).toBe('628123456789');
    expect(parseWahaWebhook({ event: 'message.received', payload })?.phone).toBe('628123456789');
  });
});

it.each(['messages.upsert', 'MESSAGES_UPSERT'])('Evolution %s membaca nomor alternatif dan teks', event => {
  const data = {
    key: { remoteJid: '123456@lid', remoteJidAlt: '628123456789@s.whatsapp.net', id: 'ABC' },
    message: { conversation: 'Halo' },
  };
  expect(parseWahaWebhook({event, data})).toMatchObject({phone:'628123456789', body:'Halo', waMessageId:'ABC'});
  expect(parseWahaWebhook({event:'connection.update', data})).toBeNull();
});
