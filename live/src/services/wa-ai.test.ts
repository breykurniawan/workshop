import { describe, it, expect } from 'vitest';
import {
  extractAmountFromText,
  extractQuantityFromText,
  extractUnitCostFromText,
  mergeWithAi,
  normalizeCategory,
  normalizePaidFrom,
  normalizeStructureType,
  parseMoneyId,
  parseNumberId,
  ruleClassify,
  type ParsedMessage,
} from './wa-ai';

describe('wa-ai: parse nominal & angka Indonesia', () => {
  it('parseMoneyId memahami format rupiah, juta, ribu', () => {
    expect(parseMoneyId('Rp 1.500.000')).toBe(1_500_000);
    expect(parseMoneyId('Rp150.000')).toBe(150_000);
    expect(parseMoneyId('1,5 juta')).toBe(1_500_000);
    expect(parseMoneyId('2 jt')).toBe(2_000_000);
    expect(parseMoneyId('250rb')).toBe(250_000);
    expect(parseMoneyId('25 ribu')).toBe(25_000);
    expect(parseMoneyId('25000')).toBe(25_000);
    expect(parseMoneyId(75000)).toBe(75_000);
    expect(parseMoneyId('')).toBeNull();
    expect(parseMoneyId('gratis')).toBeNull();
    expect(parseMoneyId(0)).toBeNull();
  });

  it('parseNumberId membaca desimal koma/titik', () => {
    expect(parseNumberId('6,5')).toBe(6.5);
    expect(parseNumberId(' 12 ')).toBe(12);
    expect(parseNumberId(4)).toBe(4);
    expect(parseNumberId('')).toBeNull();
    expect(parseNumberId(Number.NaN)).toBeNull();
  });

  it('extractAmountFromText mengutamakan nominal berlabel', () => {
    expect(extractAmountFromText('biaya transport Rp 150.000 proyek PRJ-2026-001')).toBe(150_000);
    expect(extractAmountFromText('beli kawat 2 juta untuk proyek')).toBe(2_000_000);
    expect(extractAmountFromText('ongkos 250rb')).toBe(250_000);
    expect(extractAmountFromText('progres 60% PRJ-2026-001')).toBeNull();
    expect(extractAmountFromText('4 pekerja hari ini')).toBeNull();
  });

  it('extractUnitCostFromText membaca @, harga, dan Rp', () => {
    expect(extractUnitCostFromText('stok masuk KAWAT-LAS-LB52 10 @ 25000')).toBe(25_000);
    expect(extractUnitCostFromText('terima 5 batang @ Rp 12.500')).toBe(12_500);
    expect(extractUnitCostFromText('harga 25.000 per batang')).toBe(25_000);
    expect(extractUnitCostFromText('harga satuan: 1,2 juta')).toBe(1_200_000);
    expect(extractUnitCostFromText('stok keluar kawat 2')).toBeNull();
  });

  it('extractQuantityFromText mengambil kuantitas, bukan nominal/kode/tanggal', () => {
    expect(extractQuantityFromText('stok masuk KAWAT-LAS-LB52 10 @ 25000')).toBe(10);
    expect(extractQuantityFromText('stok keluar KAWAT-LAS-LB52 2 untuk PRJ-2026-001')).toBe(2);
    expect(extractQuantityFromText('terima 5 batang besi hollow @ 120000')).toBe(5);
    expect(extractQuantityFromText('pakai 12,5 kg kawat las')).toBe(12.5);
    expect(extractQuantityFromText('biaya Rp 150.000 untuk proyek PRJ-2026-001')).toBeNull();
    expect(extractQuantityFromText('progres 60% tanggal 2026-12-22')).toBeNull();
  });
});

describe('wa-ai: normalisasi kategori', () => {
  it('normalizeCategory', () => {
    expect(normalizeCategory(undefined, 'bayar tukang subkon')).toBe('subkon');
    expect(normalizeCategory(undefined, 'transport ke lokasi')).toBe('transport');
    expect(normalizeCategory(undefined, 'sewa crane 4 jam')).toBe('sewa_alat');
    expect(normalizeCategory(undefined, 'beli elektroda')).toBe('consumable');
    expect(normalizeCategory(undefined, 'pengeluaran lain')).toBe('lainnya');
    expect(normalizeCategory('transport', 'lainnya')).toBe('transport');
  });

  it('normalizePaidFrom', () => {
    expect(normalizePaidFrom(undefined, 'bayar tunai')).toBe('cash');
    expect(normalizePaidFrom('kas', '')).toBe('cash');
    expect(normalizePaidFrom(undefined, 'masuk utang supplier dulu')).toBe('utang');
    expect(normalizePaidFrom(undefined, 'transfer bank')).toBe('bank');
    expect(normalizePaidFrom(undefined, 'tanpa kata kunci')).toBe('bank');
  });

  it('normalizeStructureType', () => {
    expect(normalizeStructureType(undefined, 'survei kanopi 6x8')).toBe('kanopi');
    expect(normalizeStructureType('rak', '')).toBe('rak');
    expect(normalizeStructureType(undefined, 'baja ringan 5x10')).toBe('baja_ringan');
    expect(normalizeStructureType(undefined, 'gudang baja berat')).toBe('baja_berat');
    expect(normalizeStructureType(undefined, 'pagar besi')).toBe('lainnya');
  });
});

describe('wa-ai: ruleClassify', () => {
  const intentOf = (text: string) => ruleClassify(text).intent;

  it('mengenali sapaan, bantuan, dan obrolan singkat', () => {
    expect(intentOf('halo')).toBe('help');
    expect(intentOf('pagi')).toBe('help');
    expect(intentOf('menu')).toBe('help');
    expect(intentOf('terima kasih')).toBe('smalltalk');
    expect(intentOf('ok siap')).toBe('smalltalk');
  });

  it('mengenali pertanyaan data', () => {
    expect(intentOf('cek stok KAWAT-LAS-LB52')).toBe('stock_check');
    expect(intentOf('berapa sisa semen?')).toBe('stock_check');
    expect(intentOf('cek piutang')).toBe('ar_check');
    expect(intentOf('tagihan belum dibayar berapa?')).toBe('ar_check');
    expect(intentOf('cek utang supplier')).toBe('ap_check');
    expect(intentOf('ringkasan utang usaha')).toBe('ap_check');
    expect(intentOf('status proyek PRJ-2026-001')).toBe('project_status');
    expect(intentOf('PRJ-2026-001 progresnya gimana')).toBe('project_status');
    expect(intentOf('biaya aktual proyek PRJ-2026-001')).toBe('cost_report');
    expect(intentOf('laporan hari ini')).toBe('report_request');
    expect(intentOf('ringkasan keuangan')).toBe('report_request');
  });

  it('mengenali laporan stok masuk/keluar + field terstruktur', () => {
    const masuk = ruleClassify('stok masuk KAWAT-LAS-LB52 10 @ 25000');
    expect(masuk.intent).toBe('stock_adjustment');
    expect(masuk.data.direction).toBe('in');
    expect(masuk.data.quantity).toBe(10);
    expect(masuk.data.unit_cost).toBe(25_000);

    const keluar = ruleClassify('stok keluar KAWAT-LAS-LB52 2 untuk PRJ-2026-001');
    expect(keluar.intent).toBe('stock_adjustment');
    expect(keluar.data.direction).toBe('out');
    expect(keluar.data.quantity).toBe(2);
    expect(keluar.data.project_code).toBe('PRJ-2026-001');
    expect(keluar.data.unit_cost).toBeUndefined();

    expect(intentOf('terima 5 batang besi hollow @ 120000')).toBe('stock_adjustment');
    expect(intentOf('pakai 3 kg elektroda')).toBe('stock_adjustment');
  });

  it('mengenali biaya langsung, laporan lapangan, survei, lead', () => {
    const biaya = ruleClassify('biaya transport Rp 150.000 proyek PRJ-2026-001');
    expect(biaya.intent).toBe('direct_cost');
    expect(biaya.data.amount).toBe(150_000);
    expect(biaya.data.category).toBe('transport');
    expect(biaya.data.project_code).toBe('PRJ-2026-001');
    expect(biaya.data.paid_from).toBe('bank');

    const biayaUtang = ruleClassify('biaya subkon 2 juta proyek PRJ-2026-001 bayar utang dulu');
    expect(biayaUtang.intent).toBe('direct_cost');
    expect(biayaUtang.data.category).toBe('subkon');
    expect(biayaUtang.data.paid_from).toBe('utang');

    const lapangan = ruleClassify(
      'laporan lapangan PRJ-2026-001 progres 60%, pekerjaan: pemasangan rangka, 4 pekerja, cuaca cerah, kendala hujan'
    );
    expect(lapangan.intent).toBe('site_report');
    expect(lapangan.data.project_code).toBe('PRJ-2026-001');
    expect(lapangan.data.progress_percent).toBe(60);
    expect(lapangan.data.workers_count).toBe(4);
    expect(lapangan.data.weather).toBe('cerah');

    const survei = ruleClassify('survei lokasi Cibinong, kanopi 6x8x3 m');
    expect(survei.intent).toBe('survey');
    expect(survei.data.location).toBe('Cibinong');
    expect(survei.data.structure_type).toBe('kanopi');
    expect(survei.data.width_m).toBe(6);
    expect(survei.data.length_m).toBe(8);
    expect(survei.data.height_m).toBe(3);

    const lead = ruleClassify('halo saya butuh bikin kanopi baja ringan di Bogor');
    expect(lead.intent).toBe('lead');
  });

  it('mengembalikan other untuk pesan tak dikenal atau kosong', () => {
    expect(intentOf('tolong cek jadwal pengiriman minggu depan ya')).toBe('other');
    expect(ruleClassify('')).toMatchObject({ intent: 'other', confidence: 0, source: 'rule' });
  });
});

describe('wa-ai: mergeWithAi', () => {
  const rule = (intent: ParsedMessage['intent'], data: Record<string, unknown> = {}): ParsedMessage => ({
    intent,
    confidence: 0.8,
    data,
    source: 'rule',
  });
  const ai = (intent: ParsedMessage['intent'], data: Record<string, unknown> = {}, confidence = 0.9): ParsedMessage => ({
    intent,
    confidence,
    data,
    source: 'ai',
  });

  it('memakai intent AI bila aturan tidak mengenali', () => {
    const out = mergeWithAi(rule('other'), ai('direct_cost', { amount: 100000 }));
    expect(out).toMatchObject({ intent: 'direct_cost', data: { amount: 100000 }, source: 'ai' });
  });

  it('mempertahankan aturan untuk pertanyaan data', () => {
    const r = rule('stock_check');
    expect(mergeWithAi(r, ai('other'))).toBe(r);
  });

  it('mengisi field kosong dari AI tanpa menimpa field aturan', () => {
    const r = rule('direct_cost', { amount: 150000, category: 'transport' }, );
    const out = mergeWithAi(
      r,
      ai('direct_cost', { amount: 999, category: 'lainnya', project_code: 'PRJ-2026-001', paid_from: 'cash' })
    );
    expect(out.intent).toBe('direct_cost');
    expect(out.source).toBe('rule+ai');
    expect(out.data.amount).toBe(150_000);
    expect(out.data.category).toBe('transport');
    expect(out.data.project_code).toBe('PRJ-2026-001');
    expect(out.data.paid_from).toBe('cash');
    expect(out.confidence).toBe(0.9);
  });
});
