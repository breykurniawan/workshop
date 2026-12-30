import { z } from 'zod';
import type { Route, Ctx } from '../ctx';
import { page } from '../ui';
import { sendHtml, sendJson } from '../http';

const base = '/ai/playground';
const perm = 'settings:manage';
const model = z.string().regex(/^[\w.-]{1,100}$/);
const ready = z.object({ status: z.literal('ready'), model_version: model });
const reply = z.object({
  status: z.literal('needs_review'), needs_review: z.literal(true),
  model_version: model, answer: z.string().min(1).max(4000),
  request_id: z.string().regex(/^[a-f0-9]{32}$/),
  completion_tokens: z.number().int().nonnegative().nullable(),
});
const schema = z.strictObject({
  _csrf: z.string(), message: z.string().trim().min(1).max(1200),
  mode: z.enum(['chat','intent','extract']), model,
  temperature: z.coerce.number().min(0).max(1),
  max_tokens: z.coerce.number().int().min(32).max(512),
});
const prompts = {
  chat: '',
  intent: 'Klasifikasikan pesan. Jawab hanya JSON {"intent":"kelas"}. Kelas: stock_check (stok), ar_check (piutang pelanggan), ap_check (utang ke pemasok), quotation (penawaran), other (lainnya). Pesan: ',
  extract: 'Ekstrak spesifikasi dari teks berikut. Jawab hanya JSON dengan kunci produk, panjang_m, lebar_m, bahan. Gunakan null bila tidak disebut. Teks: ',
};

async function gateway(c: Ctx, chat: boolean) {
  const token = process.env.AI_INTERNAL_TOKEN;
  const offline = () => sendJson(c.res, {status:'unavailable'}, 503);
  if (!token) return offline();
  const start = performance.now();
  const parsed = schema.safeParse(Object.fromEntries(c.body));
  if (chat && !parsed.success) return sendJson(c.res, {status:'invalid'}, 422);
  const data = chat ? parsed.data : undefined;
  try {
    const response = await fetch('http://127.0.0.1:8090/' + (chat ? 'v1/chat' : 'health/ready'), {
      method: chat ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(chat ? 65000 : 5000),
      headers: {Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
      body: data ? JSON.stringify({message:prompts[data.mode]+data.message,
        temperature:data.temperature, max_tokens:data.max_tokens}) : undefined,
    });
    if (response.status === 429) return sendJson(c.res, {status:'busy'}, 429);
    if (!response.ok) return offline();
    const json = await response.json();
    if (!data) return sendJson(c.res, ready.parse(json));
    const result = reply.parse(json);
    if (result.model_version !== data.model) return offline();
    sendJson(c.res, {...result, elapsed_ms: Math.max(1, Math.round(performance.now()-start))});
  } catch { offline(); }
}

export const playgroundRoutes: Route[] = [
  { method:'GET', path:base+'/status', perm, handler:c => gateway(c,false) },
  { method:'POST', path:base+'/chat', perm, handler:c => gateway(c,true) },
  { method:'GET', path:base, perm, async handler(c) {
    const body = `
    <form id="lab" method="post" action="/ai/playground/chat" autocomplete="off">
      <section class="card lab-chat">
        <div class="lab-row"><strong>Ruang uji</strong><button class="btn" id="clearLab" type="button">Bersihkan</button></div>
        <div id="labLog" role="log" aria-label="Riwayat uji">
          <div id="welcome"><div class="lab-mark">✦</div><h2>Apa yang ingin diuji?</h2>
          <p>Pilih contoh atau tulis pesan sendiri.</p>
          <div class="examples">
            <button type="button" data-mode="chat">Draf balasan kanopi</button>
            <button type="button" data-mode="intent">Kenali maksud pesan</button>
            <button type="button" data-mode="extract">Ekstrak ukuran pagar</button>
          </div></div>
        </div>
        <label for="question">Pesan uji</label>
        <textarea id="question" name="message" maxlength="1200" required rows="3" placeholder="Gunakan contoh fiktif tanpa identitas pelanggan…"></textarea>
        <div class="lab-row"><span id="labNotice" role="status">Setiap pesan diuji terpisah.</span>
        <button class="btn btn-primary" id="runLab" disabled type="submit">Kirim uji ↗</button></div>
      </section>
      <aside class="card lab-tools">
        <div class="lab-row"><strong id="labState" role="status">Memeriksa…</strong><button class="btn" type="button" id="checkLab">Cek ulang</button></div>
        <label>Model lokal<select name="model" required><option value="">Menunggu model</option></select></label>
        <label>Jenis pengujian<select name="mode"><option value="chat">Chat</option><option value="intent">Klasifikasi intent</option><option value="extract">Ekstraksi teks ke JSON</option></select></label>
        <label>Temperature · <output id="tempValue">0</output><input name="temperature" type="range" min="0" max="1" step="0.1" value="0"></label>
        <label>Batas token jawaban<input name="max_tokens" type="number" min="32" max="512" value="256" required></label>
        <div class="lab-summary"><strong>Evaluasi sesi</strong><p id="score">0 benar · 0 salah</p>
        Riwayat dan penilaian hilang saat halaman dimuat ulang. Tidak digunakan untuk training.</div>
      </aside>
    </form>`;
    sendHtml(c.res, await page(c, {active:'playground', title:'AI Playground',
      subtitle:'Khusus data sintetis. AI tidak membaca transaksi atau mengirim pesan.', body}));
  }},
];
