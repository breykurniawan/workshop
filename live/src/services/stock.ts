/** Layanan persediaan: saldo rata-rata bergerak, mutasi masuk/keluar, penyesuaian. */
import type { PoolClient } from 'pg';
import { query, type Queryable } from '../lib/db';
import { nextDoc } from '../lib/docnum';
import { computeStockBalances, isLowStock } from '../engine/stock';
import { postJournal } from '../lib/ledger';
import { journalForStockMove } from './posting';
import { todayIso } from '../server/http';

export interface BalanceRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  unit: string;
  category: string;
  minStock: number;
  warehouseId: string;
  warehouseName: string;
  quantity: number;
  avgCost: number;
  value: number;
  low: boolean;
}

export async function getStockBalances(opts: { warehouseId?: string; itemId?: string } = {}, db?: Queryable): Promise<BalanceRow[]> {
  const items = await query<{ id: string; code: string; name: string; unit: string; category: string; min_stock: string }>(
    `SELECT id, code, name, unit, category, min_stock FROM items WHERE is_active = true ORDER BY code`,
    [],
    db
  );
  const whs = await query<{ id: string; name: string }>(`SELECT id, name FROM warehouses ORDER BY code`, [], db);
  const moves = await query<{ item_id: string; warehouse_id: string; quantity: string; unit_cost: string }>(
    `SELECT item_id, warehouse_id, quantity, unit_cost FROM stock_moves ORDER BY created_at, id`,
    [],
    db
  );
  const balances = computeStockBalances(
    moves.rows.map((m) => ({
      itemId: m.item_id,
      warehouseId: m.warehouse_id,
      quantity: Number(m.quantity),
      unitCost: Number(m.unit_cost),
    }))
  );
  const balMap = new Map(balances.map((b) => [`${b.itemId}::${b.warehouseId}`, b]));
  const whMap = new Map(whs.rows.map((w) => [w.id, w]));
  const out: BalanceRow[] = [];

  for (const item of items.rows) {
    if (opts.itemId && item.id !== opts.itemId) continue;
    for (const wh of whs.rows) {
      if (opts.warehouseId && wh.id !== opts.warehouseId) continue;
      const b = balMap.get(`${item.id}::${wh.id}`);
      if (!b && (opts.itemId || opts.warehouseId)) continue;
      if (!b) {
        // Tampilkan hanya item yang pernah bergerak atau punya stok minimum.
        if (Number(item.min_stock) <= 0) continue;
      }
      const quantity = b?.quantity ?? 0;
      const avgCost = b?.avgCost ?? 0;
      out.push({
        itemId: item.id,
        itemCode: item.code,
        itemName: item.name,
        unit: item.unit,
        category: item.category,
        minStock: Number(item.min_stock),
        warehouseId: wh.id,
        warehouseName: whMap.get(wh.id)?.name ?? '',
        quantity,
        avgCost,
        value: b?.value ?? 0,
        low: isLowStock(quantity, Number(item.min_stock)),
      });
    }
  }
  return out;
}

export async function currentBalance(
  db: Queryable,
  itemId: string,
  warehouseId: string
): Promise<{ quantity: number; avgCost: number; value: number }> {
  const moves = await query<{ item_id: string; warehouse_id: string; quantity: string; unit_cost: string }>(
    `SELECT item_id, warehouse_id, quantity, unit_cost FROM stock_moves WHERE item_id = $1 AND warehouse_id = $2 ORDER BY created_at, id`,
    [itemId, warehouseId],
    db
  );
  const bal = computeStockBalances(
    moves.rows.map((m) => ({ itemId: m.item_id, warehouseId: m.warehouse_id, quantity: Number(m.quantity), unitCost: Number(m.unit_cost) }))
  )[0];
  return { quantity: bal?.quantity ?? 0, avgCost: bal?.avgCost ?? 0, value: bal?.value ?? 0 };
}

export async function defaultWarehouseId(db?: Queryable): Promise<string> {
  const r = await query<{ id: string }>(`SELECT id FROM warehouses WHERE is_active = true AND is_site = false ORDER BY code LIMIT 1`, [], db);
  if (!r.rows[0]) throw new Error('Belum ada gudang aktif. Tambahkan gudang di menu Master Data → Gudang.');
  return r.rows[0].id;
}

export interface ProjectSiteRef {
  id: string;
  project_code: string;
  name?: string | null;
  location?: string | null;
}

/**
 * Pastikan proyek punya "gudang virtual" lokasi proyek (kode SITE-<project_code>).
 * Dipakai untuk penerimaan barang langsung di lokasi proyek: stok masuk ke gudang ini,
 * bukan ke gudang pusat, sehingga saldo per lokasi proyek terlihat terpisah.
 */
export async function ensureProjectSiteWarehouse(
  client: PoolClient,
  project: ProjectSiteRef
): Promise<{ id: string; code: string; name: string }> {
  const existing = await query<{ id: string; code: string; name: string }>(
    `SELECT id, code, name FROM warehouses WHERE project_id = $1 AND is_site = true LIMIT 1`,
    [project.id],
    client
  );
  if (existing.rows[0]) return existing.rows[0];
  const code = `SITE-${project.project_code}`;
  const name = `Lokasi Proyek ${project.project_code}${project.name ? ` — ${project.name}` : ''}`;
  const ins = await query<{ id: string; code: string; name: string }>(
    `INSERT INTO warehouses (code, name, location, is_active, is_site, project_id)
     VALUES ($1, $2, $3, true, true, $4)
     ON CONFLICT (code) DO UPDATE
       SET is_site = true,
           project_id = COALESCE(warehouses.project_id, EXCLUDED.project_id),
           is_active = true
     RETURNING id, code, name`,
    [code, name, project.location ?? null, project.id],
    client
  );
  return ins.rows[0];
}

export interface MoveInput {
  itemId: string;
  warehouseId?: string | null;
  projectId?: string | null;
  woId?: string | null;
  moveType: 'in' | 'out' | 'adjust' | 'return';
  /** Kuantitas bertanda: positif masuk, negatif keluar. */
  quantity: number;
  /** Wajib untuk mutasi masuk; untuk keluar diabaikan (pakai rata-rata). */
  unitCost?: number;
  referenceType?: string | null;
  referenceId?: string | null;
  moveDate?: string;
  notes?: string | null;
  userId?: string | null;
}

export interface MoveResult {
  id: string;
  moveNumber: string;
  quantity: number; // bertanda
  unitCost: number;
  totalCost: number; // positif
  journalAmount: number;
}

/**
 * Catat mutasi stok + jurnal (bila relevan) dalam transaksi pemanggil.
 * Keluar tanpa proyek → beban lain-lain; keluar untuk proyek → beban material proyek.
 * Masuk/penyesuaian positif → persediaan bertambah, lawan pendapatan lain-lain (koreksi).
 */
export async function insertStockMove(client: PoolClient, input: MoveInput): Promise<MoveResult> {
  const qty = Math.round(input.quantity * 1000) / 1000;
  if (!Number.isFinite(qty) || qty === 0) throw new Error('Kuantitas mutasi tidak boleh nol.');
  const warehouseId = input.warehouseId || (await defaultWarehouseId(client));
  const itemRes = await query<{ id: string; code: string; name: string; unit: string }>(
    // Serialize balance calculation and insert for the same item across transactions.
    // Without this lock two concurrent withdrawals can both see the same balance.
    `SELECT id, code, name, unit FROM items WHERE id = $1 FOR UPDATE`,
    [input.itemId],
    client
  );
  const item = itemRes.rows[0];
  if (!item) throw new Error('Item tidak ditemukan.');

  const bal = await currentBalance(client, item.id, warehouseId);
  let unitCost: number;
  if (qty < 0) {
    unitCost = bal.avgCost;
    if (bal.quantity + qty < -0.0005) {
      throw new Error(`Stok ${item.code} tidak mencukupi: tersedia ${bal.quantity}, diminta ${Math.abs(qty)}.`);
    }
    if (unitCost <= 0) {
      throw new Error(`Harga pokok rata-rata ${item.code} belum tersedia (stok awal belum diberi nilai).`);
    }
  } else {
    unitCost = Math.round(Number(input.unitCost ?? 0));
    if (unitCost <= 0) throw new Error(`Harga satuan masuk untuk ${item.code} wajib diisi (> 0).`);
  }
  const totalCost = Math.round(Math.abs(qty) * unitCost);
  const moveDate = input.moveDate ?? todayIso();
  const moveNumber = await nextDoc('SM', Number(moveDate.slice(0, 4)), client);

  const ins = await query<{ id: string }>(
    `INSERT INTO stock_moves (move_number, item_id, warehouse_id, project_id, move_type, quantity, unit_cost, total_cost,
                              reference_type, reference_id, move_date, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [
      moveNumber,
      item.id,
      warehouseId,
      input.projectId ?? null,
      input.moveType,
      qty,
      unitCost,
      totalCost,
      input.referenceType ?? null,
      input.referenceId ?? null,
      moveDate,
      input.notes ?? (input.woId ? `WO ${input.woId}` : null),
      input.userId ?? null,
    ],
    client
  );
  const moveId = ins.rows[0].id;

  // Jurnal otomatis. Penerimaan barang (GR) dijurnal terpisah saat posting GR
  // (Dr Persediaan / Cr GR-IR) agar tidak terjadi pencatatan ganda.
  const lines =
    input.referenceType === 'goods_receipt'
      ? []
      : journalForStockMove({ qty, unitCost, totalCost, moveNumber, projectId: input.projectId ?? null, referenceType: input.referenceType ?? null });
  let journalAmount = 0;
  if (lines.length) {
    const posted = await postJournal(client, {
      entryDate: moveDate,
      description: `Mutasi persediaan ${moveNumber} — ${item.code} ${item.name}`,
      lines,
      referenceType: 'stock_move',
      referenceId: moveId,
      projectId: input.projectId ?? null,
      userId: input.userId ?? null,
    });
    journalAmount = posted.skipped ? 0 : totalCost;
  }
  return { id: moveId, moveNumber, quantity: qty, unitCost, totalCost, journalAmount };
}
