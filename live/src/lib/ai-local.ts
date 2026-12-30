/**
 * Klien AI lokal — mendukung llama.cpp (`llama-server`, endpoint OpenAI-compatible)
 * dan Ollama. Dipakai untuk memahami pesan WhatsApp dan menyusun saran balasan.
 * Semua keputusan uang/data tetap dijalankan engine deterministik dan draft dari
 * AI wajib disetujui manusia.
 *
 * Konfigurasi .env:
 *   OLLAMA_URL=http://127.0.0.1:8081
 *   OLLAMA_MODEL=qwen3.5-4b
 *   OLLAMA_TIMEOUT_MS=45000
 */
import { log } from './logger';

export function ollamaUrl(): string {
  return (process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
}

export function ollamaModel(): string {
  return (process.env.OLLAMA_MODEL ?? '').trim();
}

export function aiLocalConfigured(): boolean {
  return Boolean(ollamaModel());
}

function timeoutMs(): number {
  const n = Number(process.env.OLLAMA_TIMEOUT_MS ?? 45_000);
  return Number.isFinite(n) && n >= 2000 ? n : 45_000;
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Bersihkan keluaran model: buang blok <think>, pagar kode, spasi berlebih. */
function cleanContent(raw: string): string {
  return String(raw ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json|text)?/gi, '')
    .trim();
}

// Bila AI mati/timeout, jangan menunggu berulang-ulang di setiap pesan: lewati 60 detik.
let downUntil = 0;

export function resetOllamaBackoff(): void {
  downUntil = 0;
}

type ChatResult = { ok: boolean; text: string };

async function callOpenAICompatible(messages: ChatMessage[], maxTokens: number): Promise<ChatResult | null> {
  const url = ollamaUrl();
  const model = ollamaModel();
  const endpoint = `${url}/v1/chat/completions`;
  const attempt = async (withThinkingFlag: boolean): Promise<{ ok: boolean; text: string; status: number }> => {
    const body: Record<string, unknown> = {
      model,
      stream: false,
      messages,
      temperature: 0.1,
      max_tokens: maxTokens,
    };
    if (withThinkingFlag) {
      body['chat_template_kwargs'] = { enable_thinking: false };
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs()),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, text, status: res.status };
    try {
      const data = JSON.parse(text) as { choices?: Array<{ message?: { content?: string; reasoning_content?: string } }> };
      const content = data.choices?.[0]?.message?.content ?? '';
      return { ok: true, text: cleanContent(content), status: res.status };
    } catch {
      return { ok: false, text: 'respons AI bukan JSON', status: res.status };
    }
  };

  const first = await attempt(true);
  if (!first.ok && /chat_template|invalid/i.test(first.text)) {
    return await attempt(false);
  }
  if (!first.ok && first.status === 404) return null;
  return { ok: first.ok, text: first.text };
}

async function callOllamaLegacy(messages: ChatMessage[], maxTokens: number): Promise<string | null> {
  const endpoint = `${ollamaUrl()}/api/chat`;
  const baseBody: Record<string, unknown> = {
    model: ollamaModel(),
    stream: false,
    messages,
    options: { temperature: 0.1, num_predict: maxTokens },
  };

  const attempt = async (withNoThink: boolean): Promise<{ ok: boolean; text: string }> => {
    const body = withNoThink ? { ...baseBody, think: false } : baseBody;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs()),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, text };
    try {
      const data = JSON.parse(text) as { message?: { content?: string }; error?: string };
      if (data.error) return { ok: false, text: data.error };
      return { ok: true, text: cleanContent(data.message?.content ?? '') };
    } catch {
      return { ok: false, text: 'respons Ollama bukan JSON' };
    }
  };

  try {
    let out = await attempt(true);
    if (!out.ok && /think/i.test(out.text)) out = await attempt(false);
    return out.ok ? out.text : null;
  } catch {
    return null;
  }
}

async function callAI(messages: ChatMessage[], maxTokens: number): Promise<string | null> {
  const out = await callOpenAICompatible(messages, maxTokens);
  if (out) return out.ok ? out.text : null;
  return await callOllamaLegacy(messages, maxTokens);
}

export async function aiChatText(system: string, user: string, maxTokens = 350): Promise<string | null> {
  const model = ollamaModel();
  if (!model) return null;
  if (Date.now() < downUntil) return null;

  try {
    const out = await callAI(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      maxTokens
    );
    return out && out.length ? out : null;
  } catch (err) {
    downUntil = Date.now() + 60_000;
    log.warn('ai tidak terjangkau', { error: err instanceof Error ? err.message : String(err), model, url: ollamaUrl() });
    return null;
  }
}

export async function aiChatJson<T>(system: string, user: string, maxTokens = 500): Promise<T | null> {
  const model = ollamaModel();
  if (!model) return null;
  if (Date.now() < downUntil) return null;

  try {
    const out = await callAI(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      maxTokens
    );
    if (!out) return null;
    const start = out.indexOf('{');
    const end = out.lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    try {
      return JSON.parse(out.slice(start, end + 1)) as T;
    } catch {
      log.warn('ai JSON tidak valid', { preview: out.slice(0, 200) });
      return null;
    }
  } catch (err) {
    downUntil = Date.now() + 60_000;
    log.warn('ai tidak terjangkau', { error: err instanceof Error ? err.message : String(err), model, url: ollamaUrl() });
    return null;
  }
}
