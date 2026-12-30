import { describe, expect, it, vi } from 'vitest';

vi.mock('./config', () => ({
  getSettings: async () => ({
    companyName: '<script>alert(1)</script>',
    tagline: '"<b>bad</b>',
    address: '<img src=x>',
    phone: '1&2',
    email: 'a"@example.test',
  }),
  appUrl: () => 'https://example.test/?x="bad"',
}));

import { emailHtml } from './mailer';

describe('emailHtml', () => {
  it('escapes template settings, title, body and URL attributes', async () => {
    const html = await emailHtml('<b>Judul</b>', '<script>body</script>');
    expect(html).toContain('&lt;b&gt;Judul&lt;/b&gt;');
    expect(html).toContain('&lt;script&gt;body&lt;/script&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('href="https://example.test/?x=&quot;bad&quot;"');
    expect(html).not.toContain('<img src=x>');
  });
});
