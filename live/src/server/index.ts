import 'dotenv/config';
import { startImap } from '../services/imap';
import os from 'node:os';
import { createAppServer } from './app';
import { closePool, query } from '../lib/db';
import { getSettings } from '../lib/config';
import { smtpConfigured } from '../lib/mailer';
import { log } from '../lib/logger';
import { gatewayInstance, gatewayUrl, waConfigured, waProvider, waWebhookSecret } from '../lib/wa-gateway';
import { aiLocalConfigured, ollamaModel, ollamaUrl } from '../lib/ai-local';
import { startRecovery } from '../services/wa-recovery';
import { startWaScheduler } from '../services/wa-scheduler';
import { startCrmReminders } from '../services/crm-reminders';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';

let stopScheduler: () => void = () => undefined;
export const server = createAppServer();

server.listen(port, host, () => {
  console.log(`SIM Bengkel Las (LIVE) berjalan di http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  if (host === '0.0.0.0') {
    const nets = os.networkInterfaces();
    for (const list of Object.values(nets)) {
      for (const n of list ?? []) {
        if (n.family === 'IPv4' && !n.internal) console.log(`  · akses jaringan (LAN): http://${n.address}:${port}`);
      }
    }
  }
  console.log(`  · SMTP email: ${smtpConfigured() ? 'TERKONFIGURASI' : 'belum dikonfigurasi (email dicatat sebagai skipped di log email)'}`);
  console.log(
    `  · WhatsApp (${waProvider()}): ${waConfigured() ? `TERKONFIGURASI (${gatewayUrl()}, instance ${gatewayInstance()})` : 'belum dikonfigurasi (isi URL dan API key di .env)'}` +
      ` · webhook: ${waWebhookSecret() ? 'aktif' : 'nonaktif (WA_WEBHOOK_SECRET kosong)'}`
  );
  console.log(
    `  · AI lokal (llama.cpp/Ollama): ${aiLocalConfigured() ? `AKTIF (${ollamaModel()} @ ${ollamaUrl()})` : 'nonaktif (OLLAMA_MODEL kosong — hanya aturan deterministik)'}`
  );
  startRecovery();
  const stopWa=startWaScheduler();
  const stopMail=startImap();
  const stopCrm=startCrmReminders();
  stopScheduler=()=>{stopWa();stopMail();stopCrm();};
  // Cek koneksi DB & tampilkan identitas perusahaan (tanpa menghentikan server bila DB belum siap).
  void query<{ ok: number }>('SELECT 1')
    .then(() => getSettings())
    .then((s) => console.log(`  · Perusahaan: ${s.companyName} · ${s.email} · WA ${s.phone}`))
    .catch((err) => console.error(`  · PERINGATAN: database belum siap — ${err instanceof Error ? err.message : String(err)}`));
});

server.on('error', (err) => {
  log.error('server error', { error: err.message });
  console.error(`Gagal menjalankan server: ${err.message}`);
  process.exit(1);
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} diterima, menutup server...`);
  stopScheduler();
  server.close(async () => {
    await closePool().catch(() => undefined);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => {
  log.error('unhandledRejection', { error: err instanceof Error ? err.message : String(err) });
});
