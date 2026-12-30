import { describe, it, expect } from 'vitest';
import { isStopRequest, parseTemplateVars, renderTemplate } from './crm-inbox';

describe('crm-inbox: templat pesan (K05)', () => {
  it('membersihkan daftar kolom wajib', () => {
    expect(parseTemplateVars('nama, proyek; {{x}} 2bad _ok')).toEqual(['nama', 'proyek', '_ok']);
    expect(parseTemplateVars(undefined)).toEqual([]);
  });

  it('mengisi placeholder dan menolak kolom wajib yang kosong', () => {
    const tpl = {
      subject: 'Penawaran {{dokumen}} — {{proyek}}',
      body: 'Halo {{ nama }},\nPenawaran {{dokumen}} untuk {{proyek}}.\nHormat, {{petugas}}',
      required_vars: ['nama', 'dokumen', 'proyek', 'petugas'],
    };
    expect(() => renderTemplate(tpl, { nama: 'Rina', dokumen: 'QUO-1', proyek: 'Kanopi' })).toThrow(
      /Kolom wajib templat belum diisi: petugas/
    );
    expect(() => renderTemplate(tpl, { nama: '  ', dokumen: 'QUO-1', proyek: 'Kanopi', petugas: 'Sari' })).toThrow(/nama/);
    const out = renderTemplate(tpl, { nama: 'Rina', dokumen: 'QUO-1', proyek: 'Kanopi', petugas: 'Sari' });
    expect(out.subject).toBe('Penawaran QUO-1 — Kanopi');
    expect(out.body).toContain('Halo Rina,');
    expect(out.body).toContain('Penawaran QUO-1 untuk Kanopi.');
    expect(out.body).toContain('Hormat, Sari');
    expect(out.body).not.toMatch(/\{\{/);
  });

  it('mengosongkan placeholder yang tidak diisi bila bukan kolom wajib', () => {
    const out = renderTemplate({ subject: 'Halo {{nama}}', body: 'Isi {{kosong}} selesai', required_vars: ['nama'] }, { nama: 'Rina' });
    expect(out.subject).toBe('Halo Rina');
    expect(out.body).toBe('Isi  selesai');
  });
});

describe('crm-inbox: permintaan berhenti dihubungi (K17)', () => {
  it.each([
    'Stop',
    'STOP.',
    'berhenti',
    'Berhenti dihubungi',
    'berhenti menghubungi saya',
    'jangan hubungi saya',
    'Jangan kirim lagi',
    'jangan kontak',
    'unsubscribe',
    'remove me',
    'tidak ingin dihubungi',
  ])('mengenali permintaan berhenti: %s', (text) => {
    expect(isStopRequest(text)).toBe(true);
  });

  it.each([
    'tolong berhenti sebentar, saya cek dulu',
    'jangan lupa kirim penawarannya',
    'saya tidak bisa dihubungi besok pagi',
    'apakah harga bisa nego?',
    '',
  ])('bukan permintaan berhenti: %s', (text) => {
    expect(isStopRequest(text)).toBe(false);
  });
});
