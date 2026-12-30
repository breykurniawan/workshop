const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');

async function dependencies() {
  const local = createRequire(path.resolve(__dirname, '../../../evolution-api/package.json'));
  const baileys = await import(local.resolve('baileys'));
  return { ...baileys, png: local('qrcode').toBuffer, logger: local('pino')({level:'silent'}) };
}

async function setup(number, inbound, deps, dir) {
  if (!/^628[0-9]{7,12}$/.test(number)) throw Error('Periksa WA_TEST_NUMBER di .env');
  const wa = deps || await dependencies();
  const folder = dir || path.resolve(__dirname, '../.wa-test', number);
  fs.mkdirSync(folder, {recursive:true, mode:0o700});
  let {state, saveCreds} = await wa.useMultiFileAuthState(folder);
  let socket, qr, status = 'OFFLINE', retry, failures = 0;
  const contacts = new Map();
  const matches = () => socket?.user?.id?.split(/[:@]/)[0] === number;
  // Last successful local WhatsApp Web revision (25 Dec 2026).
  let version = [2, 3000, 1060770653], reason = '', checked = 0;
  async function connect() {
    try {
      await openSocket();
    } catch (error) {
      status = 'OFFLINE';
      reason = 'Gagal membuka sesi (' + (error.code || error.name) + ')';
      console.warn('[WA uji]', reason);
    }
  }
  async function openSocket() {
    clearTimeout(retry);
    status = 'CONNECTING';
    reason = '';
    if (Date.now() - checked > 3600000) {
      const latest = await wa.fetchLatestWaWebVersion({signal:AbortSignal.timeout(4500)}).catch(()=>null);
      if (latest?.isLatest && latest.version?.length === 3 && latest.version.every(Number.isSafeInteger)) {
        version = latest.version;
        checked = Date.now();
      }
    }
    const client = socket = wa.makeWASocket({version, auth:state, logger:wa.logger,
      markOnlineOnConnect:false, syncFullHistory:false, shouldSyncHistoryMessage:()=>false});
    client.ev.on('creds.update', saveCreds);
    client.ev.on('connection.update', async update => {
      if (client !== socket) return;
      if (update.qr) { qr = update.qr; status = 'QR'; }
      if (update.connection === 'open') {
        qr = undefined;
        if (!matches()) {
          status = 'REJECTING';
          await client.logout().catch(()=>client.end());
          status = 'WRONG_ACCOUNT';
          return;
        }
        failures = 0;
        status = 'WORKING';
      }
      if (update.connection === 'close') {
        qr = undefined;
        if (['REJECTING','WRONG_ACCOUNT'].includes(status)) return;
        const code = update.lastDisconnect?.error?.output?.statusCode;
        const err = update.lastDisconnect?.error;
        const detail = String(err?.message || '').match(/ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|ECONNREFUSED|CERT_[A-Z_]+/)?.[0];
        reason = 'Koneksi terputus (kode ' + (code || 'tidak tersedia') + (detail ? ', '+detail : '') + ', WA Web ' + version.join('.') + ')';
        if (code === 405) checked = 0;
        if (code !== 515) console.warn('[WA uji]',reason);
        if (code === wa.DisconnectReason.loggedOut) { status = 'LOGGED_OUT'; return; }
        status = 'OFFLINE';
        if (state.creds.me || code === 515)
          retry = setTimeout(connect, Math.min(30000, 1000 * 2 ** failures++));
      }
    });
    client.ev.on('messages.upsert', ({type,messages}) => {
      if (client !== socket || status !== 'WORKING' || !matches() || type !== 'notify') return;
      for (const m of messages) {
        if (!m.message || m.key.fromMe) continue;
        const jid = m.key.remoteJid;
        const phoneJid = jid?.endsWith('@lid') ? m.key.remoteJidAlt : jid;
        if (!/^\d{6,15}@s\.whatsapp\.net$/.test(phoneJid)) continue;
        contacts.set(phoneJid.split('@')[0],jid);
        inbound({event:'MESSAGES_UPSERT',data:{...m,from:phoneJid}});
      }
    });
  }
  if (state.creds.me) connect();
  return {
    status:()=>({configured:true,reachable:true,state:status,detail:'Baileys lokal • +' + number + (reason ? ' • '+reason : '')}),
    async qr() {
      if (status === 'LOGGED_OUT' || status === 'WRONG_ACCOUNT') {
        status = 'RESETTING';
        socket = undefined;
        contacts.clear();
        fs.renameSync(folder, folder + '-inactive-' + Date.now());
        fs.mkdirSync(folder, {mode:0o700});
        ({state, saveCreds} = await wa.useMultiFileAuthState(folder));
        status = 'OFFLINE';
      }
      if (status === 'OFFLINE') connect();
      for (let i=0;i<180 && status==='CONNECTING';i++) await new Promise(r=>setTimeout(r,100));
      if (!qr) return {ok:false,error:'Status '+status+'. '+(reason || 'Muat ulang halaman QR.')};
      return {ok:true,contentType:'image/png',data:await wa.png(qr)};
    },
    async send(to,text) {
      if (status !== 'WORKING' || !matches() || !contacts.has(to))
        return {ok:false,error:'Mode uji hanya dapat membalas pengirim dalam sesi aktif.'};
      try {
        const sent = await socket.sendMessage(contacts.get(to),{text});
        return {ok:true,waMessageId:sent.key.id};
      } catch {return {ok:false,error:'Balasan WhatsApp uji gagal dikirim.'};}
    }
  };
}
module.exports = {setup,dependencies};
