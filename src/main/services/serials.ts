/**
 * Serial numbers / IMEI service (Phase 6, M6.E).
 *
 * Each serial is unique per product. When sold, the serial binds to the
 * sale_item. A return releases it back to 'available'.
 */
import { getDb } from '../db';
import { logActivity } from './activity';
import type { SerialNumberRow } from '../../shared/types';

/** List serials with optional filters. */
export function listSerials(productId?: number, warehouseId?: number, status?: string): SerialNumberRow[] {
  const db = getDb();
  let sql = `
    SELECT s.*,
           p.name AS product_name,
           w.name AS warehouse_name
    FROM serial_numbers s
    LEFT JOIN products p ON p.id = s.product_id
    LEFT JOIN warehouses w ON w.id = s.warehouse_id
    WHERE 1=1
  `;
  const params: (string | number)[] = [];
  if (productId != null) { sql += ' AND s.product_id = ?'; params.push(productId); }
  if (warehouseId != null) { sql += ' AND s.warehouse_id = ?'; params.push(warehouseId); }
  if (status) { sql += ' AND s.status = ?'; params.push(status); }
  sql += ' ORDER BY s.created_at DESC';
  return db.prepare(sql).all(...params) as unknown as SerialNumberRow[];
}

/** Add a single serial. */
export function addSerial(serial: string, productId: number, warehouseId: number): SerialNumberRow {
  const db = getDb();
  const clean = String(serial || '').trim();
  if (!clean) throw new Error('The serial number cannot be empty.');

  const product = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
  if (!product) throw new Error('Product not found.');

  const warehouse = db.prepare('SELECT id FROM warehouses WHERE id = ?').get(warehouseId);
  if (!warehouse) throw new Error('Warehouse not found.');

  const existing = db.prepare('SELECT serial FROM serial_numbers WHERE serial = ? AND product_id = ?').get(clean, productId);
  if (existing) throw new Error(`Serial "${clean}" already exists for this product.`);

  db.prepare('INSERT INTO serial_numbers (serial, product_id, warehouse_id, status) VALUES (?, ?, ?, ?)')
    .run(clean, productId, warehouseId, 'available');

  logActivity('serial_added', 'serial_number', productId, clean);
  return { serial: clean, product_id: productId, warehouse_id: warehouseId, product_name: '', warehouse_name: '', status: 'available', created_at: '' };
}

/** Add multiple serials in one batch. Returns the count added. */
export function addSerialsBatch(serials: string[], productId: number, warehouseId: number): number {
  const db = getDb();
  if (!serials || serials.length === 0) throw new Error('No serials to add.');

  const product = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
  if (!product) throw new Error('Product not found.');

  const warehouse = db.prepare('SELECT id FROM warehouses WHERE id = ?').get(warehouseId);
  if (!warehouse) throw new Error('Warehouse not found.');

  let added = 0;
  const insert = db.prepare('INSERT OR IGNORE INTO serial_numbers (serial, product_id, warehouse_id, status) VALUES (?, ?, ?, ?)');
  for (const serial of serials) {
    const clean = String(serial || '').trim();
    if (!clean) continue;
    const info = insert.run(clean, productId, warehouseId, 'available');
    if (info.changes > 0) added++;
  }

  if (added > 0) logActivity('serials_batch_added', 'serial_number', productId, `${added} serials`);
  return added;
}

/** Remove a serial (only if available). */
export function removeSerial(serial: string, productId: number): boolean {
  const db = getDb();
  const clean = String(serial || '').trim();
  if (!clean) throw new Error('The serial number cannot be empty.');

  const row = db.prepare('SELECT status FROM serial_numbers WHERE serial = ? AND product_id = ?').get(clean, productId) as { status: string } | undefined;
  if (!row) throw new Error('Serial not found.');
  if (row.status !== 'available') throw new Error(`Cannot remove a serial that is ${row.status}.`);

  const info = db.prepare('DELETE FROM serial_numbers WHERE serial = ? AND product_id = ?').run(clean, productId);
  if (info.changes > 0) logActivity('serial_removed', 'serial_number', productId, clean);
  return info.changes > 0;
}

/** Bind serials to a sale item (mark as sold). */
export function assignSerialsToSale(serials: string[], productId: number, saleItemId: number): number {
  const db = getDb();
  if (!serials || serials.length === 0) throw new Error('No serials to assign.');

  let assigned = 0;
  const update = db.prepare('UPDATE serial_numbers SET status = ?, sale_item_id = ? WHERE serial = ? AND product_id = ? AND status = ?');
  for (const serial of serials) {
    const clean = String(serial || '').trim();
    if (!clean) continue;
    const info = update.run('sold', saleItemId, clean, productId, 'available');
    if (info.changes > 0) assigned++;
  }

  if (assigned > 0) logActivity('serials_sold', 'serial_number', productId, `${assigned} serials -> sale_item ${saleItemId}`);
  return assigned;
}

/** Release serials from a sale item (mark as available again). */
export function releaseSerialsFromSale(saleItemId: number): number {
  const db = getDb();
  const update = db.prepare("UPDATE serial_numbers SET status = 'available', sale_item_id = NULL WHERE sale_item_id = ? AND status = 'sold'");
  const info = update.run(saleItemId);
  const changed = Number(info.changes);
  if (changed > 0) logActivity('serials_returned', 'serial_number', 0, `${changed} serials <- sale_item ${saleItemId}`);
  return changed;
}

/** Count available serials for a product (optionally in a warehouse). */
export function countAvailableSerials(productId: number, warehouseId?: number): number {
  const db = getDb();
  let sql = 'SELECT COUNT(*) AS c FROM serial_numbers WHERE product_id = ? AND status = ?';
  const params: (string | number)[] = [productId, 'available'];
  if (warehouseId != null) { sql += ' AND warehouse_id = ?'; params.push(warehouseId); }
  const row = db.prepare(sql).get(...params) as { c: number };
  return Number(row?.c ?? 0);
}