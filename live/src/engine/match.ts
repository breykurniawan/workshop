/**
 * Engine three-way match: Purchase Order (PO) vs Goods Receipt (GR) vs
 * Supplier Invoice (SI). Menandai selisih kuantitas & harga.
 * Keputusan membayar tetap red line manusia (Finance/Owner).
 */

export interface PoLineInput {
  poItemId: string;
  description: string;
  orderedQty: number;
  unitPrice: number;
  receivedQty?: number; // total diterima (dari GR posted)
}

export interface ReceiptLineInput {
  poItemId: string;
  quantity: number;
}

export interface InvoiceLineInput {
  poItemId: string;
  quantity: number;
  unitPrice: number;
}

export interface ThreeWayLine {
  poItemId: string;
  description: string;
  orderedQty: number;
  receivedQty: number;
  invoicedQty: number;
  poUnitPrice: number;
  invoiceUnitPrice: number | null;
  qtyVariance: number; // invoiced - received
  priceVariance: number; // invoice - po
  status: 'matched' | 'qty_variance' | 'price_variance' | 'not_received' | 'not_invoiced';
  notes: string[];
}

export interface ThreeWayResult {
  lines: ThreeWayLine[];
  status: 'matched' | 'variance';
  notes: string[];
}

const EPS = 1e-6;

export function threeWayMatch(input: {
  po: PoLineInput[];
  receipts: ReceiptLineInput[];
  invoices: InvoiceLineInput[];
}): ThreeWayResult {
  const receivedByPo = new Map<string, number>();
  for (const r of input.receipts) {
    receivedByPo.set(r.poItemId, (receivedByPo.get(r.poItemId) ?? 0) + Number(r.quantity));
  }
  const invoiceByPo = new Map<string, { qty: number; amount: number; unitPrice: number | null }>();
  for (const i of input.invoices) {
    const cur = invoiceByPo.get(i.poItemId) ?? { qty: 0, amount: 0, unitPrice: null };
    cur.qty += Number(i.quantity);
    cur.amount += Number(i.quantity) * Number(i.unitPrice);
    cur.unitPrice = Number(i.unitPrice);
    invoiceByPo.set(i.poItemId, cur);
  }

  const lines: ThreeWayLine[] = [];
  const notes: string[] = [];

  for (const po of input.po) {
    const orderedQty = Number(po.orderedQty);
    const receivedQty = receivedByPo.get(po.poItemId) ?? 0;
    const inv = invoiceByPo.get(po.poItemId);
    const invoicedQty = inv?.qty ?? 0;
    const poUnitPrice = Number(po.unitPrice);
    const invoiceUnitPrice = inv?.unitPrice ?? null;
    const qtyVariance = Math.round((invoicedQty - receivedQty) * 1000) / 1000;
    const priceVariance = invoiceUnitPrice === null ? 0 : Math.round((invoiceUnitPrice - poUnitPrice) * 100) / 100;
    const lineNotes: string[] = [];
    let status: ThreeWayLine['status'] = 'matched';

    if (invoiceUnitPrice !== null && Math.abs(priceVariance) > EPS) {
      status = 'price_variance';
      lineNotes.push(`Harga invoice ${invoiceUnitPrice.toLocaleString('id-ID')} ≠ harga PO ${poUnitPrice.toLocaleString('id-ID')}`);
    }
    if (Math.abs(qtyVariance) > EPS) {
      if (status === 'matched') status = 'qty_variance';
      lineNotes.push(`Kuantitas ditagihkan ${invoicedQty} ≠ diterima ${receivedQty}`);
    }
    if (receivedQty <= 0 && invoicedQty > 0) {
      status = 'not_received';
      lineNotes.push('Belum ada penerimaan barang (GR) untuk baris ini');
    }
    if (inv && invoicedQty > receivedQty + EPS) {
      status = 'qty_variance';
    }
    if (invoicedQty <= EPS) {
      status = 'not_invoiced';
      lineNotes.push('Belum ditagihkan oleh supplier');
    }

    if (invoicedQty > orderedQty + EPS) {
      lineNotes.push(`Kuantitas invoice (${invoicedQty}) melebihi pesanan PO (${orderedQty})`);
      if (status === 'matched') status = 'qty_variance';
    }
    if (receivedQty > orderedQty + EPS) {
      lineNotes.push(`Penerimaan (${receivedQty}) melebihi pesanan PO (${orderedQty})`);
    }

    lines.push({
      poItemId: po.poItemId,
      description: po.description,
      orderedQty,
      receivedQty,
      invoicedQty,
      poUnitPrice,
      invoiceUnitPrice,
      qtyVariance,
      priceVariance,
      status,
      notes: lineNotes,
    });
    if (lineNotes.length) notes.push(`${po.description}: ${lineNotes.join('; ')}`);
  }

  // Baris invoice yang tidak ada di PO
  const poIds = new Set(input.po.map((p) => p.poItemId));
  for (const [poItemId, inv] of invoiceByPo) {
    if (!poIds.has(poItemId)) {
      notes.push(`Baris invoice ${poItemId} tidak ditemukan di PO (${inv.qty} unit)`);
    }
  }

  const hasVariance = lines.some((l) => l.status !== 'matched' && l.status !== 'not_invoiced');
  return { lines, status: hasVariance || notes.length > 0 ? 'variance' : 'matched', notes };
}
