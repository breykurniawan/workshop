const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const fs = require('node:fs');
const {setup,dependencies} = require('./wa-test.cjs');
const {parseWahaWebhook} = require('../src/services/wa-inbound');
test('QR, identitas, pesan pribadi, batas balasan dan logout', async t=>{
  const dir = fs.mkdtempSync('/tmp/workshop-wa-');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const wa = await dependencies();
  const ev = new EventEmitter();
  const results = [];
  let rejected = false;
  const client = {ev,user:{id:'628000000001:2@s.whatsapp.net'},
    logout:async()=>{rejected=true;},sendMessage:async()=>({key:{id:'sent'}})};
  wa.fetchLatestWaWebVersion = async()=>({isLatest:true,version:[2,3000,1234567890]});
  wa.makeWASocket = ({version})=>{assert.equal(version[2],1234567890);setImmediate(()=>ev.emit('connection.update',{qr:'dummy'}));return client;};
  const adapter = await setup('628000000001',m=>results.push(parseWahaWebhook(m)),wa,dir);
  assert.equal((await adapter.qr()).data[1],80);
  ev.emit('connection.update',{connection:'open'});
  assert.equal(adapter.status().state,'WORKING');
  assert.equal((await adapter.send('628000000002','test')).ok,false);
  for (const remoteJid of ['123@g.us','123@lid']) ev.emit('messages.upsert',{type:'notify',messages:[
    {key:{remoteJid,remoteJidAlt:'628000000002@s.whatsapp.net',id:'a'},message:{conversation:'tes'}}]});
  assert.equal(results.length,1);
  assert.equal(results[0].body,'tes');
  assert.equal((await adapter.send(results[0].phone,'test')).waMessageId,'sent');
  client.user.id='628000000003@s.whatsapp.net';
  ev.emit('connection.update',{connection:'open'});
  await new Promise(r=>setImmediate(r));
  assert.equal(rejected,true);
  assert.equal(adapter.status().state,'WRONG_ACCOUNT');
  assert.equal((await adapter.send(results[0].phone,'test')).ok,false);
});
test('fallback versi dan kode putus sebelum QR',async t=>{
  const dir = fs.mkdtempSync('/tmp/workshop-wa-');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const wa = await dependencies();
  wa.fetchLatestWaWebVersion = async()=>({isLatest:false});
  wa.makeWASocket = ({version})=>{
    assert.equal(version[2],1060770653);
    const ev=new EventEmitter();
    setImmediate(()=>ev.emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:405}}}}));
    return {ev};
  };
  const adapter=await setup('628000000001',()=>{},wa,dir);
  assert.match((await adapter.qr()).error,/kode 405/);
  assert.match(adapter.status().detail,/kode 405/);
});
