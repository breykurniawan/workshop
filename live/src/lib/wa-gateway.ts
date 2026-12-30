/**
 * Gateway WhatsApp self-hosted.
 *
 * Provider utama: Evolution API (WhatsApp Web/Baileys).
 * WAHA tetap didukung sebagai fallback bila WA_PROVIDER=waha.
 */
import { log } from './logger';
import { normalizePhone } from './wa';

export interface WaSendResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
  waMessageId?: string;
}

export function waProvider(): 'evolution' | 'waha' {
  return (process.env.WA_PROVIDER ?? (process.env.EVOLUTION_API_URL ? 'evolution' : 'waha')).trim().toLowerCase() === 'waha'
    ? 'waha'
    : 'evolution';
}

export function evolutionUrl(): string {
  return (process.env.EVOLUTION_API_URL ?? '').trim().replace(/\/+$/, '');
}

export function evolutionInstance(): string {
  return (process.env.EVOLUTION_INSTANCE ?? 'workshop-sakira').trim() || 'workshop-sakira';
}

export function evolutionApiKey(): string {
  return (process.env.EVOLUTION_API_KEY ?? '').trim();
}

// Backward-compatible names used by the existing WhatsApp UI.
export function wahaUrl(): string {
  return (process.env.WAHA_URL ?? '').trim().replace(/\/+$/, '');
}

export function wahaSession(): string {
  return (process.env.WAHA_SESSION ?? 'default').trim() || 'default';
}

export function wahaApiKey(): string {
  return (process.env.WAHA_API_KEY ?? '').trim();
}

export function gatewayUrl(): string {
  return waProvider() === 'evolution' ? evolutionUrl() : wahaUrl();
}

export function gatewayInstance(): string {
  return waProvider() === 'evolution' ? evolutionInstance() : wahaSession();
}

export function gatewayApiKey(): string {
  return waProvider() === 'evolution' ? evolutionApiKey() : wahaApiKey();
}

interface TestGateway {
  status(): WahaStatus;
  send(to: string, text: string): Promise<WaSendResult>;
  qr(): Promise<{ok: boolean; contentType?: string; data?: Buffer; error?: string}>;
}
let testGateway: TestGateway | undefined;
export function installTestGateway(adapter: TestGateway) {
  if (process.env.NODE_ENV !== 'development') throw Error('Gateway uji hanya untuk development');
  testGateway = adapter;
}
export function waConfigured(): boolean {
  if (testGateway) return true;
  return Boolean(gatewayUrl() && gatewayApiKey());
}

export function waWebhookSecret(): string {
  return (process.env.WA_WEBHOOK_SECRET ?? '').trim();
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { ...extra };
  const key = gatewayApiKey();
  if (key) h.apikey = key;
  // WAHA uses X-Api-Key; sending both is harmless and keeps fallback support.
  if (key) h['X-Api-Key'] = key;
  return h;
}

function responseMessage(raw: string): string {
  try {
    const j = JSON.parse(raw) as { message?: string | string[]; error?: string | string[] };
    const value = j.message ?? j.error;
    return Array.isArray(value) ? value.join(', ') : String(value ?? raw.slice(0, 300));
  } catch {
    return raw.slice(0, 300);
  }
}

/** Kirim pesan teks melalui Evolution API atau WAHA fallback. */
export async function sendWhatsAppText(phone: string, text: string): Promise<WaSendResult> {
  const num = normalizePhone(phone);
  if (!num) return { ok: false, error: 'Nomor WhatsApp tujuan tidak valid.' };
  const body = String(text ?? '').trim();
  if (!body) return { ok: false, error: 'Isi pesan kosong.' };

  if (testGateway) return testGateway.send(num, body);
  if (!waConfigured()) {
    return {
      ok: false,
      skipped: true,
      error: `Gateway WhatsApp (${waProvider()}) belum dikonfigurasi. Isi URL dan API key di .env lalu restart server.`,
    };
  }

  const provider = waProvider();
  const url =
    provider === 'evolution'
      ? `${gatewayUrl()}/message/sendText/${encodeURIComponent(gatewayInstance())}`
      : `${gatewayUrl()}/api/sendText`;
  const payload =
    provider === 'evolution'
      ? { number: num, text: body }
      : { session: gatewayInstance(), chatId: `${num}@c.us`, text: body };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
    const raw = await res.text();
    if (!res.ok) {
      const msg = responseMessage(raw);
      log.warn(`${provider} sendText gagal`, { phone: num, status: res.status, error: msg });
      return { ok: false, error: `${provider} menolak pesan (HTTP ${res.status}): ${msg}` };
    }
    let waMessageId: string | undefined;
    try {
      const j = JSON.parse(raw) as { key?: { id?: string }; id?: string | { _serialized?: string }; message?: { key?: { id?: string } } };
      waMessageId = typeof j.id === 'string' ? j.id : (j.id?._serialized ?? j.key?.id ?? j.message?.key?.id);
    } catch {
      // Respons non-JSON tetap dianggap berhasil bila HTTP 2xx.
    }
    return { ok: true, waMessageId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.warn(`${provider} tidak terjangkau`, { error: msg });
    return { ok: false, error: `Gateway WhatsApp tidak terjangkau: ${msg}` };
  }
}

export interface WahaStatus {
  configured: boolean;
  reachable: boolean;
  state: string;
  detail: string;
}

/** Cek status instance gateway. */
export async function getWahaStatus(): Promise<WahaStatus> {
  if (testGateway) return testGateway.status();
  if (!waConfigured()) {
    return {
      configured: false,
      reachable: false,
      state: 'not_configured',
      detail: `${waProvider()} belum dikonfigurasi: URL dan API key wajib diisi.`,
    };
  }

  const provider = waProvider();
  const url =
    provider === 'evolution'
      ? `${gatewayUrl()}/instance/connectionState/${encodeURIComponent(gatewayInstance())}`
      : `${gatewayUrl()}/api/sessions/${encodeURIComponent(gatewayInstance())}`;

  try {
    const res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(5_000) });
    const raw = await res.text();
    if (res.ok) {
      let state = 'unknown';
      try {
        const j = JSON.parse(raw) as { instance?: { state?: string }; status?: string; state?: string };
        state = String(j.instance?.state ?? j.status ?? j.state ?? 'unknown').toUpperCase();
      } catch {
        // keep unknown
      }
      // Existing UI uses WORKING for a ready gateway.
      if (provider === 'evolution' && state === 'OPEN') state = 'WORKING';
      return {
        configured: true,
        reachable: true,
        state,
        detail: `${provider} instance "${gatewayInstance()}" — status ${state}.`,
      };
    }
    if (res.status === 404) {
      return {
        configured: true,
        reachable: true,
        state: 'no_session',
        detail: `${provider} terjangkau, tetapi instance "${gatewayInstance()}" belum dibuat.`,
      };
    }
    return { configured: true, reachable: true, state: 'error', detail: `${provider} membalas HTTP ${res.status}: ${responseMessage(raw)}` };
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      state: 'unreachable',
      detail: `${provider} tidak terjangkau di ${gatewayUrl()}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** Ambil QR login dari Evolution API atau WAHA. */
export async function fetchWahaQr(): Promise<{ ok: boolean; contentType?: string; data?: Buffer; error?: string }> {
  if (testGateway) return testGateway.qr();
  if (!waConfigured()) return { ok: false, error: `${waProvider()} belum dikonfigurasi.` };
  const provider = waProvider();
  const candidates =
    provider === 'evolution'
      ? [`${gatewayUrl()}/instance/connect/${encodeURIComponent(gatewayInstance())}`]
      : [
          `${gatewayUrl()}/api/${encodeURIComponent(gatewayInstance())}/auth/qr?format=image`,
          `${gatewayUrl()}/api/sessions/${encodeURIComponent(gatewayInstance())}/auth/qr?format=image`,
        ];

  for (const url of candidates) {
    try {
      const res = await fetch(url, { headers: headers({ Accept: 'image/png,image/*,application/json' }), signal: AbortSignal.timeout(5_000) });
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok) continue;
      if (type.startsWith('image/')) return { ok: true, contentType: type, data: Buffer.from(await res.arrayBuffer()) };

      const j = (await res.json()) as { base64?: string; qrcode?: { base64?: string; code?: string }; code?: string };
      const encoded = j.base64 ?? j.qrcode?.base64;
      if (encoded) {
        const match = encoded.match(/^data:([^;]+);base64,(.+)$/);
        return {
          ok: true,
          contentType: match?.[1] ?? 'image/png',
          data: Buffer.from(match?.[2] ?? encoded, 'base64'),
        };
      }
      if (j.code) return { ok: false, error: 'Evolution mengembalikan kode QR teks; gunakan dashboard Evolution untuk scan QR.' };
    } catch {
      // coba kandidat berikutnya
    }
  }
  return { ok: false, error: 'QR belum tersedia. Pastikan instance dibuat dan belum terhubung.' };
}
