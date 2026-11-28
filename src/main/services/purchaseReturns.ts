import { getDb } from '../db';
import { logActivity } from './activity';
import { roundStock, deductStockFIFO, recordMovement } from './inventory';
import { baseQty, unitsInBase } from '../../shared/units';
import {
  RECEIVED_QTY_SQL,
  requirePurchasePermission,
  currentBranchId,
} from './purchases';
import { currentShift } from './shifts';
import { getSessionUserId } from './auth';

/**
 * Purchase Return — giving goods back to a supplier (Phase 6, M6.C).
 *
 * The rules this service holds:
 *
 *   1. you can only return what was actually RECEIVED. The returned quantity
 *      per purchase line can never exceed the received quantity (the over-return
 *      is refused, and the stock is NOT touched);
 *   2. the stock comes off the shelf over the SAME FIFO engine every other
 *      deduction uses (the deduction is all-or-nothing: a shortage leaves the
 *      batches untouched);
 *   3. the goods go back at their COST (the cost price the purchase carried),
 *      never at the sale price;
 *   4. the supplier's payable DROPS by the returned amount (the ledger row is
 *      the same `supplier_transactions` table every other supplier movement
 *      uses);
 *   5. the refund (if any) is a payment row with `ref_type = 'purchase_return'`
 *      — the SAME payments table the sale uses, with the reference columns
 *      migration 093 added.
 *
 * Everything happens in ONE transaction: a failure rolls the whole return back,
 * so the stock, the ledger and the payment can never disagree.
 */

export interface PurchaseReturnLineInput {
  /** the purchase line the goods came from (the item id) */
  purchase_item_id?: number;
  product_id?: number;
  /** the quantity in the LINE's unit (the purchase unit) */
  qty: number;
}

export interface CreatePurchaseReturnInput {
  purchase_order_id?: number | null;
  supplier_id: number;
  lines: PurchaseReturnLineInput[];
  reason?: string;
  /** 'Cash' | 'Bank' | ... — the mode the refund was paid in */
  refund_mode?: string | null;
  /** how much was refunded (0 = no refund, the payable just drops) */
  refund_amount?: number;
  invoice_no?: string | null;
}

export interface PurchaseReturnRow {
  id: number;
  purchase_order_id: number | null;
  supplier_id: number;
  invoice_no: string | null;
  total: number;
  reason: string | null;
  refund_mode: string | null;
  refund_amount: number;
  returned_at: string;
  user_id: number | null;
  branch_id: number | null;
  created_at: string;
}

export interface PurchaseReturnItemRow {
  id: number;
  purchase_return_id: number;
  purchase_item_id: number | null;
  product_id: number;
  qty: number;
  unit_price: number;
  cost_price: number;
  line_total: number;
}

export interface PurchaseReturnDetail extends PurchaseReturnRow {
  items: PurchaseReturnItemRow[];
  supplier_name?: string | null;
  product_name?: string | null;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * The quantity of a purchase line that was received and NOT yet returned.
 *
 * The received counter is read through `RECEIVED_QTY_SQL` — the ONE expression
 * the whole app uses. A plain `COALESCE(received_qty, quantity_received)` would
 * read 0 for every row written before migration 064 and would tell the owner
 * that nothing can be returned while the goods are on the shelf.
 */
export function returnableQty(purchaseItemId: number): number {
  const db = getDb();
  const item = db
    .prepare(`SELECT ${RECEIVED_QTY_SQL} AS received FROM purchase_items WHERE id = ?`)
    .get(purchaseItemId) as { received: number } | undefined;
  if (!item) return 0;
  const already = Number(
    (
      db
        .prepare(
          `SELECT COALESCE(SUM(qty), 0) AS s FROM purchase_return_items WHERE purchase_item_id = ?`
        )
        .get(purchaseItemId) as { s: number }
    ).s
  );
  return round2((Number(item.received) || 0) - already);
}

export function listPurchaseReturns(supplierId?: number): PurchaseReturnDetail[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT pr.*, s.name AS supplier_name
         FROM purchase_returns pr
         LEFT JOIN suppliers s ON s.id = pr.supplier_id
        ${supplierId ? 'WHERE pr.supplier_id = ?' : ''}
        ORDER BY pr.returned_at DESC, pr.id DESC`
    )
    .all(...(supplierId ? [supplierId] : [])) as unknown as PurchaseReturnDetail[];
  return rows.map((r) => ({ ...r, items: listReturnItems(r.id) }));
}

export function listReturnItems(purchaseReturnId: number): PurchaseReturnItemRow[] {
  const db = getDb();
  return db
    .prepare('SELECT * FROM purchase_return_items WHERE purchase_return_id = ? ORDER BY id')
    .all(purchaseReturnId) as unknown as PurchaseReturnItemRow[];
}

export function getPurchaseReturn(id: number): PurchaseReturnDetail | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT pr.*, s.name AS supplier_name
         FROM purchase_returns pr
         LEFT JOIN suppliers s ON s.id = pr.supplier_id
        WHERE pr.id = ?`
    )
    .get(id) as unknown as PurchaseReturnDetail | undefined;
  if (!row) return null;
  const items = listReturnItems(id).map((it) => {
    const product = db
      .prepare('SELECT name FROM products WHERE id = ?')
      .get(it.product_id) as { name?: string } | undefined;
    return { ...it, product_name: product?.name ?? null };
  });
  return { ...row, items };
}

/**
 * The purchase lines that can still be returned for a supplier.
 *
 * The Purchases screen shows this list, so the owner can only ever pick a line
 * that still has stock behind it.
 */
export function returnableLines(purchaseOrderId?: number | null, supplierId?: number | null) {
  const db = getDb();
  const where: string[] = [];
  const params: number[] = [];
  if (purchaseOrderId) {
    where.push('pi.purchase_order_id = ?');
    params.push(purchaseOrderId);
  }
  if (supplierId) {
    where.push('po.supplier_id = ?');
    params.push(supplierId);
  }
  const rows = db
    .prepare(
      `SELECT pi.id AS purchase_item_id, pi.product_id, pi.qty AS ordered_qty,
              pi.unit_cost, pi.unit_multiplier, pi.unit_name,
              ${RECEIVED_QTY_SQL} AS received_qty,
              p.name AS product_name, p.stock_qty,
              po.id AS purchase_order_id, po.reference_no AS po_reference_no,
              po.supplier_id, s.name AS supplier_name
         FROM purchase_items pi
         JOIN purchase_orders po ON po.id = pi.purchase_order_id
         JOIN suppliers s ON s.id = po.supplier_id
         LEFT JOIN products p ON p.id = pi.product_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY pi.id DESC`
    )
    .all(...params) as unknown as {
    purchase_item_id: number;
    product_id: number;
    ordered_qty: number;
    unit_cost: number;
    unit_multiplier: number | null;
    unit_name: string | null;
    received_qty: number;
    product_name: string | null;
    stock_qty: number;
    purchase_order_id: number;
    po_reference_no: string | null;
    supplier_id: number;
    supplier_name: string;
  }[];

  return rows
    .map((r) => {
      const returned = Number(
        (
          db
            .prepare(
              'SELECT COALESCE(SUM(qty), 0) AS s FROM purchase_return_items WHERE purchase_item_id = ?'
            )
            .get(r.purchase_item_id) as { s: number }
        ).s
      );
      return {
        ...r,
        returned_qty: round2(returned),
        returnable_qty: round2((Number(r.received_qty) || 0) - returned),
      };
    })
    .filter((r) => r.returnable_qty > 0);
}

export function createPurchaseReturn(input: CreatePurchaseReturnInput): PurchaseReturnDetail {
  // The same rank the Purchases screen uses (manager+).
  requirePurchasePermission('return goods to a supplier');
  const db = getDb();
  const supplierId = Number(input.supplier_id);
  if (!Number.isFinite(supplierId) || supplierId <= 0) throw new Error('A supplier is required');
  const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId) as
    | { id: number; name: string }
    | undefined;
  if (!supplier) throw new Error('Supplier not found');
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new Error('A purchase return needs at least one line');
  }

  // ── the plan: every line is checked BEFORE anything is written ────────────
  interface Plan {
    purchaseItemId: number;
    productId: number;
    qty: number;          // the line unit
    baseQty: number;      // base units (what leaves the shelf)
    unitPrice: number;
    costPrice: number;    // per BASE unit
    lineTotal: number;
  }
  const plan: Plan[] = [];

  for (const line of input.lines) {
    const qty = round2(line.qty);
    if (!(qty > 0)) throw new Error('Every return line needs a positive quantity');

    let purchaseItemId = Number(line.purchase_item_id) || 0;
    let item: any = null;
    if (purchaseItemId > 0) {
      item = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(purchaseItemId);
    } else {
      const productId = Number(line.product_id) || 0;
      if (!productId) throw new Error('Every return line needs a purchase line or a product');
      // Without a purchase line, the line is matched against the order's
      // lines (the order is optional, so the product's own last purchase is
      // used when there is no order).
      item = db
        .prepare(
          `SELECT pi.* FROM purchase_items pi
             JOIN purchase_orders po ON po.id = pi.purchase_order_id
            WHERE pi.product_id = ? ${input.purchase_order_id ? 'AND pi.purchase_order_id = ?' : ''}
            ORDER BY pi.id DESC LIMIT 1`
        )
        .get(...(input.purchase_order_id ? [productId, input.purchase_order_id] : [productId]));
    }
    if (!item) throw new Error('The purchase line to return was not found');

    if (input.purchase_order_id && Number(item.purchase_order_id) !== Number(input.purchase_order_id)) {
      throw new Error('The return line belongs to a different purchase order');
    }
    // The line's own supplier has to be the return's supplier.
    const lineSupplier = db
      .prepare('SELECT supplier_id FROM purchase_orders WHERE id = ?')
      .get(item.purchase_order_id) as { supplier_id: number } | undefined;
    if (lineSupplier && Number(lineSupplier.supplier_id) !== supplierId) {
      throw new Error('The return line belongs to a different supplier');
    }

    // RULE 1 — you cannot return more than what was received.
    const canReturn = returnableQty(Number(item.id));
    if (qty > canReturn + 1e-9) {
      throw new Error(
        `Cannot return ${qty} — only ${canReturn} of this line is still returnable`
      );
    }

    const multiplier = unitsInBase(item.unit_multiplier);
    const base = baseQty(qty, multiplier);
    const costPerBase = Number(item.cost_per_base) || 0;
    const unitPrice = Number(item.unit_cost) || 0;

    plan.push({
      purchaseItemId: Number(item.id),
      productId: Number(item.product_id),
      qty,
      baseQty: base,
      unitPrice,
      costPrice: costPerBase,
      lineTotal: round2(unitPrice * qty),
    });
  }

  const total = round2(plan.reduce((s, p) => s + p.lineTotal, 0));
  const refund = Math.max(0, round2(Number(input.refund_amount) || 0));
  if (refund > total + 0.01) {
    throw new Error('The refund cannot be more than the returned amount');
  }

  const nowIso = new Date().toISOString();
  const userId = getSessionUserId();
  const branchId = currentBranchId();
  db.exec('BEGIN');
  try {
    // ── the return row ─────────────────────────────────────────────────────
    const info = db
      .prepare(
        `INSERT INTO purchase_returns
           (purchase_order_id, supplier_id, invoice_no, total, reason, refund_mode, refund_amount, returned_at, user_id, branch_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.purchase_order_id ?? null,
        supplierId,
        input.invoice_no ?? null,
        total,
        input.reason ?? null,
        input.refund_mode ?? null,
        refund,
        nowIso,
        userId,
        branchId
      );
    const returnId = Number(info.lastInsertRowid);
    // The invoice number is derived from the row id, so it can never collide.
    const invoiceNo =
      input.invoice_no || `PRET-${nowIso.slice(0, 10)}-${String(returnId).padStart(4, '0')}`;
    db.prepare('UPDATE purchase_returns SET invoice_no = ? WHERE id = ?').run(invoiceNo, returnId);

    const insItem = db.prepare(
      `INSERT INTO purchase_return_items
         (purchase_return_id, purchase_item_id, product_id, qty, unit_price, cost_price, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    for (const p of plan) {
      // RULE 2 — the stock comes off the shelf over the ONE FIFO engine. The
      // deduction is all-or-nothing: if the batches cannot cover it, nothing
      // moves and the whole return is rolled back.
      deductStockFIFO(p.productId, p.baseQty);
      // The movement itself (a NEGATIVE movement on the purchase ref, so the
      // ledger's "purchase return" bucket picks it up). The batch was already
      // reduced by the FIFO engine, so no batchId is passed here.
      recordMovement(
        p.productId,
        -p.baseQty,
        'Purchase return',
        'purchase',
        returnId,
        null,
        userId,
        branchId
      );
      insItem.run(returnId, p.purchaseItemId, p.productId, p.qty, p.unitPrice, p.costPrice, p.lineTotal);
    }

    // RULE 4 — the supplier's payable drops by the returned amount.
    db.prepare(
      `INSERT INTO supplier_transactions (supplier_id, purchase_order_id, amount, type)
       VALUES (?, ?, ?, ?)`
    ).run(supplierId, input.purchase_order_id ?? null, -total, 'purchase_return');
    db.prepare('UPDATE suppliers SET balance = balance - ? WHERE id = ?').run(total, supplierId);

    // RULE 5 — the refund is a payment row with the return's reference. The
    // money comes INTO the shop, so a cash refund joins the drawer's expected
    // cash (the shift id is carried on the payment row).
    if (refund > 0) {
      const mode = input.refund_mode || 'Cash';
      const isCash = String(mode).toLowerCase() === 'cash';
      const shiftId = isCash ? currentShift()?.id ?? null : null;
      db.prepare(
        `INSERT INTO payments (sale_id, mode, amount, reference, ref_type, ref_id, shift_id)
         VALUES (NULL, ?, ?, ?, 'purchase_return', ?, ?)`
      ).run(mode, refund, invoiceNo, returnId, shiftId);
    }

    db.exec('COMMIT');
    logActivity(
      'purchase_return',
      'purchase_return',
      returnId,
      `supplier=${supplierId} | total=${total} | refund=${refund} | lines=${plan.length} | at=${nowIso}`
    );
    const created = getPurchaseReturn(returnId);
    if (!created) throw new Error('Failed to reload the purchase return');
    return created;
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw e;
  }
}

export const purchaseReturnsService = {
  create: createPurchaseReturn,
  list: listPurchaseReturns,
  get: getPurchaseReturn,
  returnableQty,
  returnableLines,
};

/** The singleton the IPC layer talks to. */
export const purchaseReturns = purchaseReturnsService;
