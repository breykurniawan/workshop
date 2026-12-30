import { expect, it, vi } from 'vitest';
import { runDueReminders } from './crm-reminders';

const query = vi.hoisted(() => vi.fn());
vi.mock('../lib/db', () => ({
  query,
  withTx: (work: (db: { query: typeof query }) => Promise<void>) => work({ query }),
}));

it.each(['email', 'wa'])('memeriksa izin kanal %s sebelum membuat draf penawaran', async channel => {
  const reminder = { id: 'r1', quote_id: 'q1', channel, kind: 'quote_followup', stage: 0,
    recipient: 'customer', since_at: '2026-12-01' };
  const quote = { quote_number: 'Q-01', status: 'sent', valid_until: '2026-12-02',
    customer_id: 'c1', project_name: 'Kanopi', newer: 0 };
  query.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  for (const rows of [[], [], [reminder], [quote], [{}]]) {
    query.mockResolvedValueOnce({ rows, rowCount: rows.length });
  }
  const result = await runDueReminders(new Date('2026-12-02T17:00:00Z'));
  expect(query).toHaveBeenCalledWith(expect.stringContaining('crm_blocked(p.lead_id,$2)'), ['q1', channel]);
  expect(result.drafted).toBe(1);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("status='draft'"),
    ['r1', expect.stringContaining('Q-01'), expect.stringContaining('sudah berakhir')]);
});
