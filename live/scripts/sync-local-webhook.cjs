process.chdir(require('node:path').resolve(__dirname,'..'));
require('dotenv/config');
require('tsx/cjs');
const g = require('../src/lib/wa-gateway');
async function sync() {
  const secret = g.waWebhookSecret();
  if (!secret || !g.waConfigured() || g.gatewayUrl() !== 'http://127.0.0.1:8080' ||
      g.gatewayInstance() !== 'workshop-sakira') throw Error('Konfigurasi lokal tidak sesuai');
  const url = 'http://127.0.0.1:3100/webhooks/evolution/' + encodeURIComponent(secret);
  async function request(webhook) {
    const res = await fetch(g.gatewayUrl()+'/webhook/'+(webhook?'set':'find')+'/'+g.gatewayInstance(), {
      method: webhook?'POST':'GET', redirect:'error', signal:AbortSignal.timeout(8000),
      headers:{apikey:g.gatewayApiKey(),'Content-Type':'application/json'},
      body:webhook?JSON.stringify({webhook}):undefined
    });
    if (!res.ok) throw Error('HTTP '+res.status);
    return res.json();
  }
  const old = await request();
  const ready = w => w?.enabled && w.url===url && !w.webhookByEvents && w.events?.includes('MESSAGES_UPSERT');
  if (!ready(old)) {
    if (!old?.enabled || !/^http:\/\/127\.0\.0\.1:(3000|3100)\/webhooks\/evolution\//.test(old.url)
        || !Array.isArray(old.events)) throw Error('Periksa konfigurasi webhook lama');
    await request({enabled:true,url,byEvents:false,base64:!!old.webhookBase64,
      events:[...new Set([...old.events,'MESSAGES_UPSERT'])]});
    if (!ready(await request())) throw Error('Verifikasi gagal');
  }
  console.log('Webhook Evolution ke ERP port 3100 terverifikasi. MESSAGES_UPSERT aktif.');
}
async function run() {
  for (let attempt = 1; ; attempt++) {
    try { return await sync(); }
    catch (err) {
      if (attempt >= 5 || !['ECONNREFUSED','ECONNRESET'].includes(err.cause?.code)) throw err;
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }
}
run().catch(e => {
  console.error('Webhook gagal (Evolution 127.0.0.1:8080):', e.cause?.code || e.message);
  process.exitCode = 1;
});
