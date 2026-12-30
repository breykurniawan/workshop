/** Engine persediaan: saldo & harga pokok rata-rata tertimbang (moving average). */

export interface StockMove {
  itemId: string;
  warehouseId: string;
  quantity: number; // + masuk, - keluar
  unitCost: number;
}

export interface StockBalance {
  itemId: string;
  warehouseId: string;
  quantity: number;
  avgCost: number;
  value: number;
}

/**
 * Hitung saldo per (item, gudang) dengan metode rata-rata bergerak.
 * Keluar memakai avgCost saat itu; avgCost baru dihitung saat ada masuk.
 */
export function computeStockBalances(moves: StockMove[]): StockBalance[] {
  const map = new Map<string, { itemId: string; warehouseId: string; quantity: number; value: number; avgCost: number }>();
  for (const m of moves) {
    const key = `${m.itemId}::${m.warehouseId}`;
    let st = map.get(key);
    if (!st) {
      st = { itemId: m.itemId, warehouseId: m.warehouseId, quantity: 0, value: 0, avgCost: 0 };
      map.set(key, st);
    }
    const qty = Number(m.quantity);
    if (qty >= 0) {
      const inValue = qty * Number(m.unitCost);
      st.quantity += qty;
      st.value += inValue;
      st.avgCost = st.quantity > 0 ? st.value / st.quantity : 0;
    } else {
      const outQty = Math.abs(qty);
      const cost = st.avgCost;
      st.quantity -= outQty;
      st.value -= outQty * cost;
      if (st.quantity < 0) {
        // stok minus: pertahankan avg cost, nilai absolut mengikuti
        st.value = st.quantity * st.avgCost;
      }
      if (Math.abs(st.quantity) < 1e-9) {
        st.quantity = 0;
        st.value = 0;
        // avgCost dipertahankan untuk referensi biaya keluar berikutnya
      }
    }
  }
  return Array.from(map.values()).map((s) => ({
    itemId: s.itemId,
    warehouseId: s.warehouseId,
    quantity: Math.round(s.quantity * 1000) / 1000,
    avgCost: Math.round(s.avgCost),
    value: Math.round(s.value),
  }));
}

/** Nilai persediaan keluar pada avg cost. */
export function issueCost(quantity: number, avgCost: number): number {
  return Math.round(quantity * avgCost);
}

export function isLowStock(quantity: number, minStock: number): boolean {
  return Number(minStock) > 0 && quantity <= Number(minStock);
}

/** Jumlah bersih dari daftar mutasi. */
export function netQuantity(moves: Array<{ quantity: number }>): number {
  return Math.round(moves.reduce((s, m) => s + Number(m.quantity), 0) * 1000) / 1000;
}
