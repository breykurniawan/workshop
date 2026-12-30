import { expect, it, vi } from 'vitest';
import { allRoutes } from './routes/index';
import { layout } from './ui';
import { can, type SessionUser } from './auth';

vi.mock('../lib/config', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/config')>(),
  getSettings: async () => ({ companyName: 'Sakira' }),
}));

it.each(['owner','sales','gudang','finance'])('navigasi Studio terhubung ke rute live untuk %s', async role => {
  const user: SessionUser = { id:'demo', fullName:'Tim Demo', username:'demo', email:'demo@example.invalid',
    roles:[role], mustChangePassword:false };
  const html = await layout(user,{active:'projects',title:'Proyek',body:''});
  const links = [...html.matchAll(/class="nav-link(?: active)?" href="([^"]+)"/g)].map(m=>m[1]);
  expect(new Set(links).size).toEqual(links.length);
  expect(links).toContain('/projects');
  expect(html).toContain('href="/projects" aria-current="page"');
  expect(links.includes('/crm/mail')).toBe(can(user,'lead:manage'));
  expect(links.includes('/admin/users')).toBe(can(user,'user:manage'));
  for (const path of links) {
    const route = allRoutes.find(r => r.method === 'GET' && r.path === path);
    expect(route,path).toBeDefined();
    const perm = route?.perm;
    if (perm) expect((Array.isArray(perm) ? perm : [perm]).some(p => can(user,p)),path).toBe(true);
  }
});

it('menampilkan 18 modul sesuai urutan index dan tab aktif tanpa menggandakan menu', async () => {
  const user: SessionUser = { id:'test', fullName:'Owner', username:'test', email:'test@example.invalid',
    roles:['owner'],mustChangePassword:false };
  const html = await layout(user,{active:'po',title:'Purchase Order',body:''});
  const modules = [...html.matchAll(/class="module-link(?: active)?" href="([^"]+)"[^>]*>.*?<\/svg>([^<]+)<\/a>/g)];
  expect(modules.map(m => m[2].replaceAll('&amp;', '&'))).toEqual([
    'Beranda','Kotak masuk','CRM & Follow-up','Proyek & RAB','Proyek onsite','Pembelian',
    'Inventori','Produksi & QC','Lapangan','SDM & HR','Keuangan','Bagan akun','Pajak & SPT',
    'SPPT PBB','Aset & Upah','Laporan','Master & AI','Jejak audit'
  ]);
  expect(html).toContain('class="tab-link active" href="/procurement/po"');
  expect(html).toContain('class="module-link active" href="/procurement/pr"');
  for (const m of modules) expect(allRoutes.some(r => r.method === 'GET' && r.path === m[1])).toBe(true);
});
