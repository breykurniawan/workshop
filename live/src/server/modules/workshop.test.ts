import { expect, it, vi } from 'vitest';
import type { Ctx } from '../ctx';
import { workshopRoutes } from './workshop';
import { can, type SessionUser } from '../auth';
import { query } from '../../lib/db';

vi.mock('../../lib/db', () => ({ query: vi.fn(async () => ({rows:[]})) }));
vi.mock('../../lib/config', () => ({getSettings: async () => ({companyName:'Workshop'})}));

it.each(['hr','assets','tax','pbb','sites','coa'])('halaman /%s memakai navigasi live dan formulir aman',async key => {
  const path = '/' + key;
  const get = workshopRoutes.find(r=>r.method==='GET' && r.path===path)!;
  const post = workshopRoutes.find(r=>r.method==='POST' && r.path===path);
  const end = vi.fn();
  const url = new URL('http://localhost'+path+'?new=1&q=%3Cscript%3E');
  await get.handler({user:{roles:['owner'],fullName:'Owner'},url,query:url.searchParams,csrf:'uji',
    res:{setHeader:vi.fn(),writeHead:vi.fn(),end}} as unknown as Ctx);
  const html = end.mock.calls[0][0];
  expect(html).toContain('class="module-link active" href="'+path+'"');
  expect(html).not.toContain('value="<script>"');
  if (post) {
    expect(html).toContain('<form method="post" action="'+path+'"><input type="hidden" name="_csrf" value="uji">');
    expect(can({roles:['sales']} as SessionUser,post.perm as Parameters<typeof can>[1])).toBe(false);
    await expect(post.handler({body:new URLSearchParams()} as Ctx)).rejects.toThrow('Periksa');
  }
  expect(query).toHaveBeenCalled();
});
