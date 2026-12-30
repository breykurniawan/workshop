import { describe, it, expect } from 'vitest';
import {
  compactOf,
  pickBest,
  projectStatusLabel,
  scoreItem,
  scoreProject,
  tokensOf,
  type ItemLite,
  type ProjectLite,
} from './wa-resolve';

const items: ItemLite[] = [
  { id: '1', code: 'KAWAT-LAS-LB52', name: 'Kawat Las LB-52 2.6mm', unit: 'kg', min_stock: 5 },
  { id: '2', code: 'KAWAT-LAS-RB26', name: 'Kawat Las RB-26 3.2mm', unit: 'kg', min_stock: 5 },
  { id: '3', code: 'BESI-HOLLOW-40', name: 'Besi Hollow 40x40x1.2mm', unit: 'batang', min_stock: 10 },
  { id: '4', code: 'BESI-HOLLOW-20', name: 'Besi Hollow 20x20x1.2mm', unit: 'batang', min_stock: 10 },
];

const projects: ProjectLite[] = [
  { id: 'p1', project_code: 'PRJ-2026-001', name: 'Kanopi Parkir Cibinong', status: 'active', progress_percent: 60 },
  { id: 'p2', project_code: 'PRJ-2026-002', name: 'Rak Gudang Cibinong', status: 'active', progress_percent: 20 },
  { id: 'p3', project_code: 'PRJ-2026-003', name: 'Kanopi Rumah Bogor', status: 'cancelled', progress_percent: 0 },
];

describe('wa-resolve: utilitas teks', () => {
  it('tokensOf & compactOf menormalkan teks', () => {
    expect(tokensOf('KAWAT-LAS LB52, 2.6mm')).toEqual(['kawat', 'las', 'lb52', '2', '6mm']);
    expect(compactOf('KAWAT-LAS-LB52')).toBe('kawatlaslb52');
  });

  it('projectStatusLabel', () => {
    expect(projectStatusLabel('active')).toBe('Aktif');
    expect(projectStatusLabel('on_hold')).toBe('Ditunda');
    expect(projectStatusLabel('entah')).toBe('entah');
  });
});

describe('wa-resolve: skoring item', () => {
  it('kode lengkap menghasilkan skor tinggi', () => {
    const scored = items.map((item) => ({ row: item, score: scoreItem(item, 'cek stok KAWAT-LAS-LB52') }));
    const best = pickBest(scored);
    expect(best.item?.code).toBe('KAWAT-LAS-LB52');
    expect(best.ambiguous).toBe(false);
  });

  it('nama item lengkap dikenali', () => {
    const scored = items.map((item) => ({ row: item, score: scoreItem(item, 'stok besi hollow 20x20x1.2mm berapa?') }));
    const best = pickBest(scored);
    expect(best.item?.code).toBe('BESI-HOLLOW-20');
  });

  it('hint dari AI membantu memilih di antara kandidat mirip', () => {
    const text = 'kawat las lb 52';
    const scored = items.map((item) => ({ row: item, score: scoreItem(item, text, 'KAWAT-LAS-LB52') }));
    const best = pickBest(scored);
    expect(best.item?.code).toBe('KAWAT-LAS-LB52');
  });

  it('kata umum yang ambigu ditandai ambigu', () => {
    const scored = items.map((item) => ({ row: item, score: scoreItem(item, 'cek stok kawat las') }));
    const best = pickBest(scored);
    expect(best.item).toBeNull();
    expect(best.ambiguous).toBe(true);
    expect(best.candidates.length).toBeGreaterThanOrEqual(2);
  });

  it('tidak menemukan apa pun untuk pesan tak relevan', () => {
    const scored = items.map((item) => ({ row: item, score: scoreItem(item, 'halo apa kabar') }));
    const best = pickBest(scored);
    expect(best.item).toBeNull();
    expect(best.ambiguous).toBe(false);
  });
});

describe('wa-resolve: skoring proyek', () => {
  it('kode proyek lengkap dipilih', () => {
    const scored = projects.map((p) => ({ row: p, score: scoreProject(p, 'status proyek PRJ-2026-001') }));
    const best = pickBest(scored);
    expect(best.item?.project_code).toBe('PRJ-2026-001');
  });

  it('nama proyek dikenali', () => {
    const scored = projects.map((p) => ({ row: p, score: scoreProject(p, 'biaya proyek rak gudang cibinong') }));
    const best = pickBest(scored);
    expect(best.item?.project_code).toBe('PRJ-2026-002');
  });

  it('proyek dibatalkan diberi penalti', () => {
    const aktif = scoreProject(projects[0], 'kanopi cibinong');
    const batal = scoreProject(projects[2], 'kanopi cibinong');
    expect(aktif).toBeGreaterThan(batal);
  });

  it('pickBest menghormati minScore dan strongScore', () => {
    const ranked = [
      { row: 'a', score: 1000 },
      { row: 'b', score: 990 },
    ];
    expect(pickBest(ranked)).toMatchObject({ item: null, ambiguous: true });
    const ranked2 = [
      { row: 'a', score: 1500 },
      { row: 'b', score: 1450 },
    ];
    expect(pickBest(ranked2).item).toBe('a');
    expect(pickBest([{ row: 'x', score: 10 }]).item).toBeNull();
  });
});
