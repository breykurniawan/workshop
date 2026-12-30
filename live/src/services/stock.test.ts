import { describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';

const statements: string[] = [];
vi.mock('../lib/db', () => ({
  query: vi.fn(async (sql: string) => {
    statements.push(sql);
    if (sql.includes('FROM items')) return { rows: [{ id: 'item-1', code: 'B1', name: 'Baja', unit: 'kg' }] };
    if (sql.includes('FROM stock_moves')) return { rows: [{ item_id: 'item-1', warehouse_id: 'wh-1', quantity: '1', unit_cost: '100' }] };
    throw new Error(`Unexpected query: ${sql}`);
  }),
}));

import { insertStockMove } from './stock';

describe('insertStockMove', () => {
  it('locks the item before reading its balance and rejects excess withdrawals', async () => {
    statements.length = 0;
    await expect(insertStockMove({} as PoolClient, {
      itemId: 'item-1', warehouseId: 'wh-1', moveType: 'out', quantity: -2,
    })).rejects.toThrow('tidak mencukupi');
    expect(statements[0]).toContain('FOR UPDATE');
    expect(statements[1]).toContain('FROM stock_moves');
  });
});
