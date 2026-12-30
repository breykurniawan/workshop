/**
 * Pencocokan item & proyek dari teks pesan WhatsApp secara deterministik
 * (tanpa AI). Skor berbasis kode, nama, dan petunjuk (hint) dari AI.
 */
import { query } from '../lib/db';

export interface ItemLite {
  id: string;
  code: string;
  name: string;
  unit: string;
  min_stock?: string | number | null;
}

export interface ProjectLite {
  id: string;
  project_code: string;
  name: string;
  status: string;
  progress_percent?: number | string | null;
  customer_id?: string | null;
}

export interface Ranked<T> {
  row: T;
  score: number;
}

export interface ResolveOutcome<T> {
  item: T | null;
  ambiguous: boolean;
  candidates: T[];
}

const STOP_ITEM = new Set([
  'dan',
  'untuk',
  'dengan',
  'yang',
  'atau',
  'per',
  'ukuran',
  'warna',
  'tipe',
  'type',
  'standard',
  'standar',
  'mm',
  'cm',
  'kg',
  'buah',
  'batang',
  'pcs',
  'roll',
  'lembar',
  'unit',
  'dus',
  'box',
  'isi',
  'dari',
  'ke',
  'di',
]);

const STOP_PROJECT = new Set([
  'dan',
  'untuk',
  'dengan',
  'yang',
  'atau',
  'dari',
  'ke',
  'di',
  'proyek',
  'project',
  'pekerjaan',
  'pembangunan',
  'pemasangan',
  'pembuatan',
  'konstruksi',
  'progres',
  'progress',
  'status',
  'cek',
  'berapa',
  'bagaimana',
  'gimana',
  'kondisi',
  'update',
]);

export function tokensOf(s: string): string[] {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

export function compactOf(s: string): string {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function scoreItem<T extends ItemLite>(item: T, text: string, hint?: string | null): number {
  const msgT = new Set(tokensOf(text));
  const msgC = compactOf(text);
  const codeC = compactOf(item.code);
  const codeT = tokensOf(item.code).filter((t) => t.length >= 2 && !STOP_ITEM.has(t));
  const nameC = compactOf(item.name);
  const nameT = tokensOf(item.name).filter((t) => t.length >= 3 && !/^\d+$/.test(t) && !STOP_ITEM.has(t));
  let score = 0;

  if (codeC.length >= 3 && msgC.includes(codeC)) {
    score += 1500 + codeC.length * 4;
  } else if (codeT.length) {
    const matched = codeT.filter((t) => msgT.has(t) || msgC.includes(t));
    const ratio = matched.length / codeT.length;
    if (ratio === 1) score += 300;
    else if (ratio >= 0.5) score += Math.round(120 * ratio);
    for (const t of matched) {
      if (/\d/.test(t)) score += 180;
    }
  }

  if (nameC.length >= 4 && msgC.includes(nameC)) score += 900;
  else if (nameT.length) {
    const matched = nameT.filter((t) => msgT.has(t) || msgC.includes(t));
    const ratio = matched.length / nameT.length;
    if (ratio >= 0.5) score += Math.round(160 * ratio) + matched.length * 8;
    else if (matched.length >= 1) score += matched.length * 12;
  }

  if (hint) {
    const hC = compactOf(hint);
    const hT = tokensOf(hint).filter((t) => t.length >= 3 && !STOP_ITEM.has(t));
    if (hC.length >= 2) {
      if (hC === codeC) score += 4000;
      else if (codeC.length >= 3 && codeC.includes(hC)) score += 1000;
      else if (hC.includes(codeC) && codeC.length >= 4) score += 1400;
      if (nameC.includes(hC) && hC.length >= 3) score += 500;
      for (const t of hT) {
        if (codeT.includes(t) || codeC.includes(t)) score += 100;
        if (nameC.includes(t)) score += 40;
      }
    }
  }
  return score;
}

export function scoreProject<T extends ProjectLite>(project: T, text: string, hint?: string | null): number {
  const msgT = new Set(tokensOf(text));
  const msgC = compactOf(text);
  const codeC = compactOf(project.project_code);
  const codeT = tokensOf(project.project_code).filter((t) => t.length >= 2);
  const nameC = compactOf(project.name);
  const nameT = tokensOf(project.name).filter((t) => t.length >= 3 && !/^\d+$/.test(t) && !STOP_PROJECT.has(t));
  let score = 0;

  if (codeC.length >= 5 && msgC.includes(codeC)) score += 1500 + codeC.length * 4;
  else if (codeT.length) {
    const matched = codeT.filter((t) => msgT.has(t) || msgC.includes(t));
    const ratio = matched.length / codeT.length;
    if (ratio === 1) score += 320;
    else if (ratio >= 0.5) score += Math.round(120 * ratio);
  }

  if (nameC.length >= 5 && msgC.includes(nameC)) score += 900;
  else if (nameT.length) {
    const matched = nameT.filter((t) => msgT.has(t) || msgC.includes(t));
    const ratio = matched.length / nameT.length;
    if (ratio >= 0.5) score += Math.round(180 * ratio) + matched.length * 8;
    else if (matched.length >= 1) score += matched.length * 10;
  }

  if (hint) {
    const hC = compactOf(hint);
    const hT = tokensOf(hint).filter((t) => t.length >= 3 && !STOP_PROJECT.has(t));
    if (hC.length >= 3) {
      if (hC === codeC) score += 4000;
      else if (codeC.length >= 5 && codeC.includes(hC)) score += 1000;
      else if (hC.includes(codeC) && codeC.length >= 5) score += 1400;
      if (nameC.includes(hC)) score += 500;
      for (const t of hT) {
        if (codeT.includes(t) || codeC.includes(t)) score += 100;
        if (nameC.includes(t)) score += 40;
      }
    }
  }

  switch (project.status) {
    case 'active':
      score += 40;
      break;
    case 'on_hold':
      score += 15;
      break;
    case 'draft':
      score -= 10;
      break;
    case 'cancelled':
      score -= 200;
      break;
    default:
      break;
  }
  return score;
}

/** Pilih kandidat terbaik; tandai ambigu bila skor teratas berdekatan dengan kandidat lain. */
export function pickBest<T>(
  ranked: Array<Ranked<T>>,
  opts: { minScore?: number; minGap?: number; strongScore?: number } = {}
): ResolveOutcome<T> {
  const minScore = opts.minScore ?? 60;
  const minGap = opts.minGap ?? 25;
  const strongScore = opts.strongScore ?? 1200;
  const sorted = ranked.filter((r) => r.score >= minScore).sort((a, b) => b.score - a.score);
  if (!sorted.length) return { item: null, ambiguous: false, candidates: [] };
  const top = sorted[0];
  const second = sorted[1]?.score ?? 0;
  if (top.score < strongScore && top.score - second < minGap) {
    const candidates = sorted
      .filter((r) => r.score >= Math.max(minScore, top.score - 30))
      .slice(0, 5)
      .map((r) => r.row);
    return { item: null, ambiguous: true, candidates };
  }
  return { item: top.row, ambiguous: false, candidates: [top.row] };
}

export async function resolveItemFromText(text: string, hint?: string | null): Promise<ResolveOutcome<ItemLite>> {
  const res = await query<ItemLite>(`SELECT id, code, name, unit, min_stock FROM items WHERE is_active = true`);
  const ranked = res.rows.map((row) => ({ row, score: scoreItem(row, text, hint) }));
  return pickBest(ranked, { minScore: 60, minGap: 25 });
}

export async function resolveProjectFromText(text: string, hint?: string | null): Promise<ResolveOutcome<ProjectLite>> {
  const res = await query<ProjectLite>(
    `SELECT id, project_code, name, status, progress_percent, customer_id FROM projects ORDER BY created_at DESC`
  );
  const ranked = res.rows.map((row) => ({ row, score: scoreProject(row, text, hint) }));
  return pickBest(ranked, { minScore: 60, minGap: 25 });
}

export function projectStatusLabel(status: string): string {
  const map: Record<string, string> = {
    draft: 'Draft',
    active: 'Aktif',
    on_hold: 'Ditunda',
    completed: 'Selesai',
    cancelled: 'Dibatalkan',
  };
  return map[status] ?? status;
}
