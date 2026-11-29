/**
 * Warehouses service — multi-stock + transfers (Phase 6, M6.E).
 *
 * The `stock_qty` column on products remains the ROLLUP (SUM across all
 * warehouses). This service keeps the rollup in sync whenever a warehouse
 * stock changes. The UI is gated by the `multi_branch` feature flag —
 * single-branch shops see the original behaviour.
 */
import { getDb } from '../db';
import { logActivity } from './activity';
import type { WarehouseRow, WarehouseStockRow, WarehouseTransferRow, WarehouseTransferItemRow } from '../../shared/types';

/** List all warehouses. */
export function listWarehouses(): WarehouseRow[] {
  const db = getDb();
  return db.prepare('SELECT * FROM warehouses ORDER BY is_default DESC, name COLLATE NOCASE').all() as unknown as WarehouseRow[];
}

/** Create a warehouse. */
export function createWarehouse(name: string): WarehouseRow {
  const db = getDb();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('The warehouse needs a name.');
  const clash = db.prepare('SELECT id FROM warehouses WHERE name = ? COLLATE NOCASE').get(clean);
  if (clash) throw new Error(`"${clean}" is already a warehouse.`);
  const info = db.prepare('INSERT INTO warehouses (name) VALUES (?)').run(clean);
  const id = Number(info.lastInsertRowid);
  logActivity('warehouse_created', 'warehouse', id, clean);
  return { id, name: clean, is_default: 0 };
}

/** Rename a warehouse. */
export function updateWarehouse(id: number, name: string): WarehouseRow {
  const db = getDb();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('The warehouse needs a name.');
  const row = db.prepare('SELECT id FROM warehouses WHERE id = ?').get(id);
  if (!row) throw new Error('Warehouse not found.');
  const clash = db.prepare('SELECT id FROM warehouses WHERE name = ? COLLATE NOCASE AND id <> ?').get(clean, id);
  if (clash) throw new Error(`"${clean}" is already a warehouse.`);
  db.prepare('UPDATE warehouses SET name = ? WHERE id = ?').run(clean, id);
  logActivity('warehouse_updated', 'warehouse', id, clean);
  return { id, name: clean, is_default: 0 };
}

/** Delete a warehouse (only if empty). */
export function deleteWarehouse(id: number): boolean {
  const db = getDb();
  const row = db.prepare('SELECT id FROM warehouses WHERE id = ?').get(id);
  if (!row) throw new Error('Warehouse not found.');
  const stockCount = db.prepare('SELECT COUNT(*) AS c FROM product_warehouse_stock WHERE warehouse_id = ? AND qty != 0').get(id) as { c: number };
  if (Number(stockCount.c) > 0) throw new Error('Cannot delete a warehouse that still holds stock.');
  const transfersOut = db.prepare("SELECT COUNT(*) AS c FROM warehouse_transfers WHERE from_warehouse_id = ? AND status != 'cancelled'").get(id) as { c: number };
  const transfersIn = db.prepare("SELECT COUNT(*) AS c FROM warehouse_transfers WHERE to_warehouse_id = ? AND status != 'cancelled'").get(id) as { c: number };
  if (Number(transfersOut.c) > 0 || Number(transfersIn.c) > 0) throw new Error('Cannot delete a warehouse with active transfers.');
  const info = db.prepare('DELETE FROM warehouses WHERE id = ?').run(id);
  if (info.changes > 0) logActivity('warehouse_deleted', 'warehouse', id);
  return info.changes > 0;
}

/** Set a warehouse as the default (exactly one). */
export function setDefaultWarehouse(id: number): boolean {
  const db = getDb();
  const row = db.prepare('SELECT id FROM warehouses WHERE id = ?').get(id);
  if (!row) throw new Error('Warehouse not found.');
  db.exec('UPDATE warehouses SET is_default = 0');
  db.prepare('UPDATE warehouses SET is_default = 1 WHERE id = ?').run(id);
  logActivity('warehouse_default', 'warehouse', id);
  return true;
}

/** Get per-warehouse stock for a product. */
export function getProductWarehouseStock(productId: number): WarehouseStockRow[] {
  const db = getDb();
  return db.prepare(
    `SELECT pws.product_id, pws.warehouse_id, pws.qty, w.name AS warehouse_name
     FROM product_warehouse_stock pws
     JOIN warehouses w ON w.id = pws.warehouse_id
     WHERE pws.product_id = ?
     ORDER BY w.is_default DESC, w.name COLLATE NOCASE`
  ).all(productId) as unknown as WarehouseStockRow[];
}

/** Adjust stock in a specific warehouse and update the product rollup. */
export function adjustWarehouseStock(
  productId: number,
  warehouseId: number,
  changeQty: number,
  reason: string
): WarehouseStockRow {
  const db = getDb();
  const change = Number(changeQty);
  if (!Number.isFinite(change) || change === 0) throw new Error('The adjustment must be a non-zero number.');

  const wh = db.prepare('SELECT id FROM warehouses WHERE id = ?').get(warehouseId);
  if (!wh) throw new Error('Warehouse not found.');

  const product = db.prepare('SELECT id, stock_qty FROM products WHERE id = ?').get(productId);
  if (!product) throw new Error('Product not found.');

  // Update warehouse stock
  const existing = db.prepare('SELECT qty FROM product_warehouse_stock WHERE product_id = ? AND warehouse_id = ?').get(productId, warehouseId) as { qty: number } | undefined;
  const newQty = (existing?.qty ?? 0) + change;
  if (newQty < 0) throw new Error('Insufficient stock in this warehouse.');
  if (existing) {
    db.prepare('UPDATE product_warehouse_stock SET qty = ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND warehouse_id = ?').run(newQty, productId, warehouseId);
  } else {
    db.prepare('INSERT INTO product_warehouse_stock (product_id, warehouse_id, qty) VALUES (?, ?, ?)').run(productId, warehouseId, newQty);
  }

  // Recompute the rollup
  const rollup = db.prepare('SELECT SUM(qty) AS s FROM product_warehouse_stock WHERE product_id = ?').get(productId) as { s: number | null };
  const newRollup = Math.max(0, Number(rollup?.s ?? 0));
  db.prepare('UPDATE products SET stock_qty = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(newRollup, productId);

  logActivity('warehouse_stock_adjusted', 'product_warehouse_stock', productId, `${reason}: ${change > 0 ? '+' : ''}${change}`);
  return { product_id: productId, warehouse_id: warehouseId, qty: newQty, warehouse_name: '' };
}

/** List warehouse transfers. */
export function listTransfers(fromWarehouseId?: number, toWarehouseId?: number, status?: string): WarehouseTransferRow[] {
  const db = getDb();
  let sql = `
    SELECT wt.*,
           wf.name AS from_warehouse_name,
           wt2.name AS to_warehouse_name,
           (SELECT COUNT(*) FROM warehouse_transfer_items wti WHERE wti.transfer_id = wt.id) AS item_count
    FROM warehouse_transfers wt
    JOIN warehouses wf ON wf.id = wt.from_warehouse_id
    JOIN warehouses wt2 ON wt2.id = wt.to_warehouse_id
    WHERE 1=1
  `;
  const params: (string | number)[] = [];
  if (fromWarehouseId != null) { sql += ' AND wt.from_warehouse_id = ?'; params.push(fromWarehouseId); }
  if (toWarehouseId != null) { sql += ' AND wt.to_warehouse_id = ?'; params.push(toWarehouseId); }
  if (status) { sql += ' AND wt.status = ?'; params.push(status); }
  sql += ' ORDER BY wt.created_at DESC';
  return db.prepare(sql).all(...params) as unknown as WarehouseTransferRow[];
}

/** Create a warehouse transfer. */
export function createTransfer(input: {
  from_warehouse_id: number;
  to_warehouse_id: number;
  note?: string | null;
  items: { product_id: number; qty: number }[];
}): WarehouseTransferRow {
  const db = getDb();
  if (input.from_warehouse_id === input.to_warehouse_id) throw new Error('The source and destination warehouses must be different.');
  if (!input.items || input.items.length === 0) throw new Error('A transfer needs at least one item.');

  const from = db.prepare('SELECT id FROM warehouses WHERE id = ?').get(input.from_warehouse_id);
  const to = db.prepare('SELECT id FROM warehouses WHERE id = ?').get(input.to_warehouse_id);
  if (!from) throw new Error('Source warehouse not found.');
  if (!to) throw new Error('Destination warehouse not found.');

  // Validate stock availability
  for (const item of input.items) {
    const available = db.prepare('SELECT COALESCE(qty, 0) AS q FROM product_warehouse_stock WHERE product_id = ? AND warehouse_id = ?').get(item.product_id, input.from_warehouse_id) as { q: number } | undefined;
    if ((available?.q ?? 0) < item.qty) {
      const product = db.prepare('SELECT name FROM products WHERE id = ?').get(item.product_id) as { name: string } | undefined;
      throw new Error(`Insufficient stock for "${product?.name ?? item.product_id}" in the source warehouse.`);
    }
  }

  const info = db.prepare(
    'INSERT INTO warehouse_transfers (from_warehouse_id, to_warehouse_id, note, user_id) VALUES (?, ?, ?, ?)'
  ).run(input.from_warehouse_id, input.to_warehouse_id, input.note ?? null, 1);
  const transferId = Number(info.lastInsertRowid);

  const insertItem = db.prepare('INSERT INTO warehouse_transfer_items (transfer_id, product_id, qty) VALUES (?, ?, ?)');
  for (const item of input.items) {
    insertItem.run(transferId, item.product_id, item.qty);
  }

  logActivity('transfer_created', 'warehouse_transfer', transferId, `from ${input.from_warehouse_id} to ${input.to_warehouse_id}`);
  return {
    id: transferId,
    from_warehouse_id: input.from_warehouse_id,
    to_warehouse_id: input.to_warehouse_id,
    note: input.note ?? null,
    from_warehouse_name: '',
    to_warehouse_name: '',
    created_at: '',
    user_id: 1,
    status: 'pending',
    item_count: input.items.length,
  };
}

/** Receive (complete) a warehouse transfer. */
export function receiveTransfer(id: number): WarehouseTransferRow {
  const db = getDb();
  const transfer = db.prepare('SELECT * FROM warehouse_transfers WHERE id = ?').get(id) as WarehouseTransferRow | undefined;
  if (!transfer) throw new Error('Transfer not found.');
  if (transfer.status === 'received') throw new Error('This transfer was already received.');
  if (transfer.status === 'cancelled') throw new Error('Cannot receive a cancelled transfer.');

  const items = db.prepare('SELECT * FROM warehouse_transfer_items WHERE transfer_id = ?').all(id) as unknown as WarehouseTransferItemRow[];

  // Move stock from source to destination
  for (const item of items) {
    // Decrease source
    const srcStock = db.prepare('SELECT qty FROM product_warehouse_stock WHERE product_id = ? AND warehouse_id = ?').get(item.product_id, transfer.from_warehouse_id) as { qty: number } | undefined;
    const newSrc = (srcStock?.qty ?? 0) - item.qty;
    if (newSrc < 0) throw new Error('Source stock went negative during receive — data corruption?');
    if (srcStock) {
      db.prepare('UPDATE product_warehouse_stock SET qty = ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND warehouse_id = ?').run(newSrc, item.product_id, transfer.from_warehouse_id);
    } else {
      throw new Error('Source stock row missing during receive.');
    }

    // Increase destination
    const dstStock = db.prepare('SELECT qty FROM product_warehouse_stock WHERE product_id = ? AND warehouse_id = ?').get(item.product_id, transfer.to_warehouse_id) as { qty: number } | undefined;
    const newDst = (dstStock?.qty ?? 0) + item.qty;
    if (dstStock) {
      db.prepare('UPDATE product_warehouse_stock SET qty = ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND warehouse_id = ?').run(newDst, item.product_id, transfer.to_warehouse_id);
    } else {
      db.prepare('INSERT INTO product_warehouse_stock (product_id, warehouse_id, qty) VALUES (?, ?, ?)').run(item.product_id, transfer.to_warehouse_id, newDst);
    }

    // Recompute rollup for this product
    const rollup = db.prepare('SELECT SUM(qty) AS s FROM product_warehouse_stock WHERE product_id = ?').get(item.product_id) as { s: number | null };
    const newRollup = Math.max(0, Number(rollup?.s ?? 0));
    db.prepare('UPDATE products SET stock_qty = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(newRollup, item.product_id);
  }

  db.prepare("UPDATE warehouse_transfers SET status = 'received' WHERE id = ?").run(id);
  logActivity('transfer_received', 'warehouse_transfer', id);
  return { ...transfer, status: 'received' };
}

/** Cancel a warehouse transfer. */
export function cancelTransfer(id: number): boolean {
  const db = getDb();
  const transfer = db.prepare('SELECT * FROM warehouse_transfers WHERE id = ?').get(id) as WarehouseTransferRow | undefined;
  if (!transfer) throw new Error('Transfer not found.');
  if (transfer.status === 'received') throw new Error('Cannot cancel a received transfer.');
  if (transfer.status === 'cancelled') throw new Error('Transfer already cancelled.');

  db.prepare("UPDATE warehouse_transfers SET status = 'cancelled' WHERE id = ?").run(id);
  logActivity('transfer_cancelled', 'warehouse_transfer', id);
  return true;
}