/**
 * Restaurant Module — tables, table orders and KOT templates (Phase J).
 *
 * THE WHOLE MODULE IS BEHIND ONE FEATURE TOGGLE (`restaurant`, OFF by default).
 * While it is off:
 *   - every function in this file refuses,
 *   - the menu hides the page,
 *   - the route guard refuses the page.
 * A retail shop therefore sees nothing of it and nothing of it can run.
 *
 * Money is rounded with the shared `roundMoney()` (2 decimals) and the service
 * charge comes from the `service_charge_percent` admin setting.
 */
import { getDb } from '../db';
import { getAdminSetting, isFeatureEnabled } from './admin';
import { logActivity } from './activity';
import { logError } from '../logger';
import { getSessionUserId } from './auth';
import { currentShift } from './shifts';
import { roundMoney } from '../../shared/salesHistory';
import { effectiveTaxFor } from './productDimensions';
import type { TableRow, TableOrderRow, TableOrderItemRow, KotTemplateRow } from '../../shared/types';

function uid(): number {
  return getSessionUserId() ?? 1;
}

function str(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

function num(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function bool(value: unknown): 0 | 1 {
  return value === true || value === 'true' || value === 1 || value === '1' ? 1 : 0;
}

function fail(message: string): { ok: false; message: string } {
  return { ok: false, message };
}

/** Is the restaurant module switched on for this shop? */
export function isRestaurantEnabled(): boolean {
  return isFeatureEnabled('restaurant');
}

/**
 * The gate every exported function calls first.
 *
 * It THROWS (the IPC layer turns that into a friendly error), because a
 * disabled module must not half-run: no table created, no order touched.
 */
function requireRestaurant(): void {
  if (!isRestaurantEnabled()) {
    throw new Error('Restaurant module is disabled. Enable it in Admin → Feature Toggles.');
  }
}

// ── Tables ──────────────────────────────────────────────────────────────────

function mapTable(row: Record<string, any>): TableRow {
  const status = String(row.status ?? 'free') as 'free' | 'occupied' | 'reserved' | 'dirty';
  return {
    id: Number(row.id),
    name: String(row.name ?? ''),
    zone: row.zone ?? null,
    capacity: Number(row.capacity ?? 4),
    status,
    x: Number(row.x ?? 0),
    y: Number(row.y ?? 0),
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

export function listTables(): TableRow[] {
  requireRestaurant();
  const rows = getDb().prepare('SELECT * FROM tables ORDER BY zone, name, id').all() as Record<string, any>[];
  return rows.map(mapTable);
}

export function createTable(input: { name: string; zone?: string; capacity?: number; x?: number; y?: number }): { ok: boolean; id?: number; message?: string } {
  requireRestaurant();
  try {
    const db = getDb();
    const name = str(input?.name, 80);
    if (!name) return fail('Table name is required');
    const zone = input?.zone ? str(input.zone, 40) : null;
    const capacity = num(input?.capacity) ?? 4;
    if (capacity < 1) return fail('Capacity must be at least 1');
    const x = num(input?.x) ?? 0;
    const y = num(input?.y) ?? 0;
    const res = db.prepare(
      'INSERT INTO tables (name, zone, capacity, x, y) VALUES (?, ?, ?, ?, ?)'
    ).run(name, zone, capacity, x, y);
    const id = Number(res.lastInsertRowid);
    logActivity('restaurant_table_created', 'table', id, `name=${name}`, uid());
    return { ok: true, id };
  } catch (e) {
    logError('restaurant.createTable', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function updateTable(id: number, input: { name?: string; zone?: string; capacity?: number; status?: 'free' | 'occupied' | 'reserved' | 'dirty'; x?: number; y?: number }): { ok: boolean; message?: string } {
  requireRestaurant();
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM tables WHERE id = ?').get(id);
    if (!existing) return fail('Table not found');
    const updates: string[] = [];
    const params: any[] = [];
    if (input.name !== undefined) {
      const name = str(input.name, 80);
      if (!name) return fail('Table name is required');
      updates.push('name = ?'); params.push(name);
    }
    if (input.zone !== undefined) { updates.push('zone = ?'); params.push(input.zone ? str(input.zone, 40) : null); }
    if (input.capacity !== undefined) {
      const c = num(input.capacity);
      if (c === null || c < 1) return fail('Capacity must be at least 1');
      updates.push('capacity = ?'); params.push(c);
    }
    if (input.status !== undefined) {
      const valid = ['free', 'occupied', 'reserved', 'dirty'];
      if (!valid.includes(input.status)) return fail('Invalid status');
      updates.push('status = ?'); params.push(input.status);
    }
    if (input.x !== undefined) { updates.push('x = ?'); params.push(num(input.x) ?? 0); }
    if (input.y !== undefined) { updates.push('y = ?'); params.push(num(input.y) ?? 0); }
    if (updates.length === 0) return { ok: true };
    updates.push('updated_at = CURRENT_TIMESTAMP');
    params.push(id);
    db.prepare(`UPDATE tables SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    logActivity('restaurant_table_updated', 'table', id, '', uid());
    return { ok: true };
  } catch (e) {
    logError('restaurant.updateTable', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/**
 * A table can only be deleted while NO order points at it.
 *
 * The orders are the shop's history: deleting a table with a paid order on it
 * would orphan that order (the foreign key RESTRICTs it, and the history
 * would lose the table it belonged to). So the table stays until its orders
 * are gone.
 */
export function deleteTable(id: number): { ok: boolean; message?: string } {
  requireRestaurant();
  try {
    const db = getDb();
    const order = db.prepare('SELECT 1 FROM table_orders WHERE table_id = ? LIMIT 1').get(id);
    if (order) return fail('Table has orders on it — close them first');
    db.prepare('DELETE FROM tables WHERE id = ?').run(id);
    logActivity('restaurant_table_deleted', 'table', id, '', uid());
    return { ok: true };
  } catch (e) {
    logError('restaurant.deleteTable', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

// ── Table Orders ────────────────────────────────────────────────────────────

function mapTableOrder(row: Record<string, any>): TableOrderRow {
  const status = String(row.status ?? 'open') as 'open' | 'held' | 'paid' | 'cancelled';
  return {
    id: Number(row.id),
    table_id: Number(row.table_id),
    table_name: row.table_name ?? null,
    status,
    customer_name: row.customer_name ?? null,
    customer_phone: row.customer_phone ?? null,
    covers: Number(row.covers ?? 1),
    subtotal: Number(row.subtotal ?? 0),
    discount_amount: Number(row.discount_amount ?? 0),
    tax_amount: Number(row.tax_amount ?? 0),
    service_charge_amount: Number(row.service_charge_amount ?? 0),
    tip_amount: Number(row.tip_amount ?? 0),
    total_amount: Number(row.total_amount ?? 0),
    created_by: row.created_by ?? null,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
    paid_at: row.paid_at ?? null,
    paid_by: row.paid_by ?? null,
  };
}

/**
 * The orders of the shop.
 *
 * The join is a LEFT JOIN: an order must stay visible even if its table was
 * renamed or (in a future soft-delete) removed — the order is the history.
 */
export function listTableOrders(status?: string, tableId?: number): TableOrderRow[] {
  requireRestaurant();
  let sql = `
    SELECT o.*, t.name AS table_name
    FROM table_orders o
    LEFT JOIN tables t ON t.id = o.table_id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (status) { sql += ' AND o.status = ?'; params.push(status); }
  if (tableId) { sql += ' AND o.table_id = ?'; params.push(tableId); }
  sql += ' ORDER BY o.created_at DESC, o.id DESC';
  const rows = getDb().prepare(sql).all(...params) as Record<string, any>[];
  return rows.map(mapTableOrder);
}

export function getTableOrder(id: number): TableOrderRow | null {
  requireRestaurant();
  const row = getDb().prepare(`
    SELECT o.*, t.name AS table_name
    FROM table_orders o
    LEFT JOIN tables t ON t.id = o.table_id
    WHERE o.id = ?
  `).get(id) as Record<string, any> | undefined;
  return row ? mapTableOrder(row) : null;
}

export function getTableOrderItems(orderId: number): TableOrderItemRow[] {
  requireRestaurant();
  const rows = getDb().prepare('SELECT * FROM table_order_items WHERE table_order_id = ? ORDER BY sort_order, id').all(orderId) as Record<string, any>[];
  return rows.map(mapTableOrderItem);
}

function mapTableOrderItem(row: Record<string, any>): TableOrderItemRow {
  return {
    id: Number(row.id),
    table_order_id: Number(row.table_order_id),
    product_id: Number(row.product_id),
    product_name: String(row.product_name ?? ''),
    unit: row.unit ?? null,
    qty: Number(row.qty ?? 0),
    price: Number(row.price ?? 0),
    discount_percent: Number(row.discount_percent ?? 0),
    discount_amount: Number(row.discount_amount ?? 0),
    tax_percent: Number(row.tax_percent ?? 0),
    tax_amount: Number(row.tax_amount ?? 0),
    tax_inclusive: Number(row.tax_inclusive ?? 0),
    modifier_notes: row.modifier_notes ?? null,
    sort_order: Number(row.sort_order ?? 0),
  };
}

export function createTableOrder(input: {
  table_id: number;
  customer_name?: string;
  customer_phone?: string;
  covers?: number;
}): { ok: boolean; id?: number; message?: string } {
  requireRestaurant();
  try {
    const db = getDb();
    const tableId = num(input?.table_id);
    if (!tableId) return fail('Table is required');
    const table = db.prepare('SELECT id, status FROM tables WHERE id = ?').get(tableId) as { id: number; status: string } | undefined;
    if (!table) return fail('Table not found');
    if (table.status !== 'free') return fail('Table is not free');
    const covers = num(input?.covers) ?? 1;
    if (covers < 1) return fail('Covers must be at least 1');
    const res = db.prepare(
      `INSERT INTO table_orders (table_id, covers, status, customer_name, customer_phone, created_by)
       VALUES (?, ?, 'open', ?, ?, ?)`
    ).run(tableId, covers, str(input?.customer_name, 80) || null, str(input?.customer_phone, 40) || null, uid());
    const id = Number(res.lastInsertRowid);
    db.prepare(`UPDATE tables SET status = 'occupied', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(tableId);
    logActivity('restaurant_order_created', 'table_order', id, `table=${tableId} covers=${covers}`, uid());
    return { ok: true, id };
  } catch (e) {
    logError('restaurant.createTableOrder', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function addTableOrderItem(orderId: number, input: {
  product_id: number;
  qty: number;
  price: number;
  unit?: string;
  discount_percent?: number;
  tax_percent?: number;
  modifier_notes?: string;
}): { ok: boolean; id?: number; message?: string } {
  requireRestaurant();
  try {
    const db = getDb();
    const order = db.prepare('SELECT id, status FROM table_orders WHERE id = ?').get(orderId) as { id: number; status: string } | undefined;
    if (!order) return fail('Order not found');
    if (order.status !== 'open') return fail('Cannot add items to a non-open order');
    const productId = num(input?.product_id);
    if (!productId) return fail('Product is required');
    const product = db
      .prepare(
        `SELECT p.name AS name, COALESCE(u.symbol, u.name) AS unit,
                p.tax_rate AS tax_rate, p.tax_group_id AS tax_group_id
         FROM products p
         LEFT JOIN units u ON u.id = p.unit_id
         WHERE p.id = ?`
      )
      .get(productId) as
      | { name: string; unit: string | null; tax_rate: number | null; tax_group_id: number | null }
      | undefined;
    if (!product) return fail('Product not found');
    const qty = num(input?.qty);
    if (!qty || qty <= 0) return fail('Quantity must be positive');
    const price = num(input?.price);
    if (price === null || price < 0) return fail('Price must be a non-negative amount');
    const discountPercent = num(input?.discount_percent) ?? 0;
    if (discountPercent < 0 || discountPercent > 100) return fail('Discount percent must be 0–100');
    // The product's EFFECTIVE tax (its own rate, or its tax group's) — the
    // same rule the till uses. The group also says whether the tax is already
    // inside the price.
    const effectiveTax = effectiveTaxFor(product);
    const taxPercent = num(input?.tax_percent) ?? effectiveTax.tax_rate;
    if (taxPercent < 0) return fail('Tax percent must be non-negative');
    const taxInclusive = effectiveTax.tax_inclusive;
    const unit = input?.unit ? str(input.unit, 20) : null;
    const modifierNotes = input?.modifier_notes ? str(input.modifier_notes, 200) : null;
    const discountAmount = roundMoney((price * qty * discountPercent) / 100);
    const taxableAmount = roundMoney(price * qty - discountAmount);
    // The tax rule is the retail one (see `shared/cartMath.ts` lineTotals):
    // an EXCLUSIVE tax is ADDED on top of the price, an INCLUSIVE one is
    // already inside it and is only extracted for the display.
    const taxAmount = taxInclusive
      ? roundMoney((taxableAmount * taxPercent) / (100 + taxPercent))
      : roundMoney((taxableAmount * taxPercent) / 100);
    const maxSort = db.prepare('SELECT MAX(sort_order) AS m FROM table_order_items WHERE table_order_id = ?').get(orderId) as { m: number } | undefined;
    const sortOrder = (maxSort?.m ?? -1) + 1;
    const res = db.prepare(
      `INSERT INTO table_order_items (table_order_id, product_id, product_name, unit, qty, price,
         discount_percent, discount_amount, tax_percent, tax_amount, modifier_notes, tax_inclusive, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      orderId,
      productId,
      product.name,
      unit,
      qty,
      price,
      discountPercent,
      discountAmount,
      taxPercent,
      taxAmount,
      modifierNotes,
      taxInclusive ? 1 : 0,
      sortOrder
    );
    const id = Number(res.lastInsertRowid);
    recalcOrderTotals(db, orderId);
    logActivity('restaurant_item_added', 'table_order_item', id, `order=${orderId} product=${product.name}`, uid());
    return { ok: true, id };
  } catch (e) {
    logError('restaurant.addTableOrderItem', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/**
 * Recompute the money of an order from its lines.
 *
 * The service charge comes from the `service_charge_percent` setting (the
 * shop's own rule, so the till and the order always agree). The TIP is NOT
 * recomputed: a tip belongs to the payment, not to the lines, so the recorded
 * tip is kept.
 *
 * The TAX follows the retail rule (see `shared/cartMath.ts` lineTotals): only
 * an EXCLUSIVE tax is added on top of the price. An INCLUSIVE tax is already
 * inside the price — it is shown, but it never joins the total, or the guest
 * would be charged the tax twice.
 */
function recalcOrderTotals(db: any, orderId: number): void {
  const items = db.prepare('SELECT * FROM table_order_items WHERE table_order_id = ?').all(orderId) as Record<string, any>[];
  let subtotal = 0;
  let discountAmount = 0;
  let taxAmount = 0;
  let exclusiveTax = 0;
  for (const item of items) {
    subtotal += Number(item.price) * Number(item.qty);
    discountAmount += Number(item.discount_amount ?? 0);
    const lineTax = Number(item.tax_amount ?? 0);
    taxAmount += lineTax;
    if (Number(item.tax_inclusive ?? 0) !== 1) exclusiveTax += lineTax;
  }
  subtotal = roundMoney(subtotal);
  discountAmount = roundMoney(discountAmount);
  taxAmount = roundMoney(taxAmount);
  exclusiveTax = roundMoney(exclusiveTax);
  const serviceChargePercent = Math.min(100, Math.max(0, num(getAdminSetting('service_charge_percent')) ?? 0));
  const serviceChargeAmount = roundMoney(((subtotal - discountAmount) * serviceChargePercent) / 100);
  const order = db.prepare('SELECT tip_amount FROM table_orders WHERE id = ?').get(orderId) as { tip_amount: number } | undefined;
  const tipAmount = roundMoney(Number(order?.tip_amount ?? 0));
  const total = roundMoney(subtotal - discountAmount + exclusiveTax + serviceChargeAmount + tipAmount);
  db.prepare(
    `UPDATE table_orders SET subtotal = ?, discount_amount = ?, tax_amount = ?, service_charge_amount = ?, tip_amount = ?, total_amount = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(subtotal, discountAmount, taxAmount, serviceChargeAmount, tipAmount, total, orderId);
}

/** Is the tip allowed in this shop? */
export function isTipEnabled(): boolean {
  return bool(getAdminSetting('tip_enabled')) === 1;
}

export function updateTableOrderStatus(orderId: number, status: 'open' | 'held' | 'paid' | 'cancelled'): { ok: boolean; message?: string } {
  requireRestaurant();
  try {
    const db = getDb();
    const order = db.prepare('SELECT table_id, status FROM table_orders WHERE id = ?').get(orderId) as { table_id: number; status: string } | undefined;
    if (!order) return fail('Order not found');
    if (order.status === 'paid' && status !== 'paid') return fail('Cannot change status of a paid order');
    if (order.status === 'cancelled') return fail('Cannot change status of a cancelled order');
    // An order is closed by PAYING it, never by flipping a flag: the money and
    // the payment row must exist together.
    if (status === 'paid') return fail('Pay the order to close it');
    db.prepare('UPDATE table_orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, orderId);
    if (status === 'cancelled') {
      db.prepare(`UPDATE tables SET status = 'free', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(order.table_id);
    } else if (status === 'held') {
      db.prepare(`UPDATE tables SET status = 'reserved', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(order.table_id);
    } else {
      db.prepare(`UPDATE tables SET status = 'occupied', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(order.table_id);
    }
    logActivity('restaurant_order_status', 'table_order', orderId, `status=${status}`, uid());
    return { ok: true };
  } catch (e) {
    logError('restaurant.updateTableOrderStatus', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/**
 * Pay a table order.
 *
 * The payment rows go into the ONE `payments` table with `ref_type =
 * 'restaurant_order'` (the pattern the rest of the app uses for money that is
 * not a sale), so the cash drawer and the reports can see them without a
 * second ledger.
 */
export function payTableOrder(orderId: number, payments: Array<{ mode: string; amount: number; reference?: string; tip_amount?: number }>): { ok: boolean; message?: string } {
  requireRestaurant();
  try {
    const db = getDb();
    const order = db.prepare('SELECT * FROM table_orders WHERE id = ?').get(orderId) as Record<string, any> | undefined;
    if (!order) return fail('Order not found');
    if (order.status === 'paid') return fail('Order already paid');
    if (order.status === 'cancelled') return fail('Cannot pay a cancelled order');
    if (!Array.isArray(payments) || payments.length === 0) return fail('No payment given');
    const tipTotal = roundMoney(payments.reduce((sum, p) => sum + Number(p.tip_amount ?? 0), 0));
    if (tipTotal < 0) return fail('Tip must not be negative');
    if (tipTotal > 0 && !isTipEnabled()) return fail('Tips are switched off');
    const totalPaid = roundMoney(payments.reduce((sum, p) => sum + Number(p.amount ?? 0), 0));
    const due = roundMoney(Number(order.total_amount) + tipTotal);
    if (Math.abs(totalPaid - due) > 0.01) {
      return fail('Payment total does not match order total + tip');
    }
    const shiftId = currentShift()?.id ?? null;
    db.exec('BEGIN');
    try {
      for (const p of payments) {
        const amount = roundMoney(Number(p.amount ?? 0));
        if (amount <= 0) throw new Error('A payment row must be a positive amount');
        const mode = str(p.mode, 30) || 'cash';
        db.prepare(
          `INSERT INTO payments (sale_id, mode, amount, reference, ref_type, ref_id, shift_id)
           VALUES (NULL, ?, ?, ?, 'restaurant_order', ?, ?)`
        ).run(mode, amount, p.reference ? str(p.reference, 120) : null, orderId, shiftId);
      }
      db.prepare(
        `UPDATE table_orders SET status = 'paid', tip_amount = ?, total_amount = total_amount + ?, paid_at = CURRENT_TIMESTAMP, paid_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      ).run(tipTotal, tipTotal, uid(), orderId);
      db.prepare(`UPDATE tables SET status = 'free', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(order.table_id);
      db.exec('COMMIT');
      logActivity('restaurant_order_paid', 'table_order', orderId, `total=${due} tip=${tipTotal}`, uid());
      return { ok: true };
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  } catch (e) {
    logError('restaurant.payTableOrder', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/**
 * Split an order: move some lines to another table.
 *
 * The whole move is ONE transaction — a half-done split would leave the items
 * on a table that has no order.
 */
export function splitTableOrder(orderId: number, itemsToMove: Array<{ item_id: number; new_table_id: number }>): { ok: boolean; newOrderId?: number; message?: string } {
  requireRestaurant();
  const db = getDb();
  try {
    const order = db.prepare('SELECT * FROM table_orders WHERE id = ?').get(orderId) as Record<string, any> | undefined;
    if (!order) return fail('Order not found');
    if (order.status !== 'open') return fail('Can only split open orders');
    if (!Array.isArray(itemsToMove) || itemsToMove.length === 0) return fail('No items selected');
    const newTableId = itemsToMove[0]?.new_table_id;
    if (!newTableId) return fail('New table is required');
    if (Number(newTableId) === Number(order.table_id)) return fail('Cannot split an order onto its own table');
    // Every moved line must go to the SAME table — one split, one new order.
    if (itemsToMove.some((m) => Number(m.new_table_id) !== Number(newTableId))) {
      return fail('All split items must go to the same table');
    }
    const newTable = db.prepare('SELECT id, status FROM tables WHERE id = ?').get(newTableId) as { id: number; status: string } | undefined;
    if (!newTable) return fail('New table not found');
    if (newTable.status !== 'free') return fail('New table is not free');
    // Every moved line must really belong to this order.
    for (const move of itemsToMove) {
      const line = db.prepare('SELECT table_order_id FROM table_order_items WHERE id = ?').get(move.item_id) as { table_order_id: number } | undefined;
      if (!line) return fail('One of the items does not exist');
      if (Number(line.table_order_id) !== Number(orderId)) return fail('One of the items belongs to another order');
    }
    db.exec('BEGIN');
    try {
      const res = db.prepare(
        `INSERT INTO table_orders (table_id, covers, status, customer_name, customer_phone, created_by)
         VALUES (?, ?, 'open', ?, ?, ?)`
      ).run(newTableId, order.covers ?? 1, order.customer_name ?? null, order.customer_phone ?? null, uid());
      const newOrderId = Number(res.lastInsertRowid);
      for (const move of itemsToMove) {
        db.prepare('UPDATE table_order_items SET table_order_id = ? WHERE id = ?').run(newOrderId, move.item_id);
      }
      db.prepare(`UPDATE tables SET status = 'occupied', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(newTableId);
      recalcOrderTotals(db, orderId);
      recalcOrderTotals(db, newOrderId);
      db.exec('COMMIT');
      logActivity('restaurant_order_split', 'table_order', newOrderId, `from=${orderId}`, uid());
      return { ok: true, newOrderId };
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  } catch (e) {
    logError('restaurant.splitTableOrder', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/**
 * Merge two open orders: the lines of `fromOrderId` move to `toOrderId` and
 * the source order goes away. The source table is freed.
 */
export function mergeTableOrders(fromOrderId: number, toOrderId: number): { ok: boolean; message?: string } {
  requireRestaurant();
  try {
    const db = getDb();
    if (Number(fromOrderId) === Number(toOrderId)) return fail('Cannot merge an order into itself');
    const fromOrder = db.prepare('SELECT table_id, status FROM table_orders WHERE id = ?').get(fromOrderId) as { table_id: number; status: string } | undefined;
    const toOrder = db.prepare('SELECT table_id, status FROM table_orders WHERE id = ?').get(toOrderId) as { table_id: number; status: string } | undefined;
    if (!fromOrder || !toOrder) return fail('One or both orders not found');
    if (fromOrder.status !== 'open' || toOrder.status !== 'open') return fail('Can only merge open orders');
    if (Number(fromOrder.table_id) === Number(toOrder.table_id)) return fail('Both orders are on the same table');
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE table_order_items SET table_order_id = ? WHERE table_order_id = ?').run(toOrderId, fromOrderId);
      db.prepare(`UPDATE tables SET status = 'free', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(fromOrder.table_id);
      db.prepare('DELETE FROM table_orders WHERE id = ?').run(fromOrderId);
      recalcOrderTotals(db, toOrderId);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    logActivity('restaurant_order_merged', 'table_order', toOrderId, `from=${fromOrderId}`, uid());
    return { ok: true };
  } catch (e) {
    logError('restaurant.mergeTableOrders', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

// ── KOT Templates ───────────────────────────────────────────────────────────

function mapKotTemplate(row: Record<string, any>): KotTemplateRow {
  return {
    id: Number(row.id),
    name: String(row.name ?? ''),
    printer_key: row.printer_key ?? null,
    copies: Number(row.copies ?? 1),
    header_text: row.header_text ?? null,
    footer_text: row.footer_text ?? null,
    show_modifiers: Number(row.show_modifiers ?? 1) as 0 | 1,
    show_qty: Number(row.show_qty ?? 1) as 0 | 1,
    show_table: Number(row.show_table ?? 1) as 0 | 1,
    show_time: Number(row.show_time ?? 1) as 0 | 1,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

export function listKotTemplates(): KotTemplateRow[] {
  requireRestaurant();
  const rows = getDb().prepare('SELECT * FROM kot_templates ORDER BY name, id').all() as Record<string, any>[];
  return rows.map(mapKotTemplate);
}

export function getKotTemplate(id: number): KotTemplateRow | null {
  requireRestaurant();
  const row = getDb().prepare('SELECT * FROM kot_templates WHERE id = ?').get(id) as Record<string, any> | undefined;
  return row ? mapKotTemplate(row) : null;
}

/** The template a KOT uses when the caller names none. */
export function defaultKotTemplate(): KotTemplateRow | null {
  requireRestaurant();
  const configured = getAdminSetting('default_kot_template');
  if (configured) {
    const row = getDb().prepare('SELECT * FROM kot_templates WHERE id = ?').get(Number(configured)) as Record<string, any> | undefined;
    if (row) return mapKotTemplate(row);
  }
  const first = getDb().prepare('SELECT * FROM kot_templates ORDER BY id LIMIT 1').get() as Record<string, any> | undefined;
  return first ? mapKotTemplate(first) : null;
}

export function createKotTemplate(input: { name: string; printer_key?: string; copies?: number; header_text?: string; footer_text?: string }): { ok: boolean; id?: number; message?: string } {
  requireRestaurant();
  try {
    const name = str(input?.name, 80);
    if (!name) return fail('Template name is required');
    const db = getDb();
    const copies = num(input?.copies) ?? 1;
    if (copies < 1 || copies > 10) return fail('Copies must be between 1 and 10');
    const res = db.prepare(
      `INSERT INTO kot_templates (name, printer_key, copies, header_text, footer_text)
       VALUES (?, ?, ?, ?, ?)`
    ).run(name, str(input?.printer_key, 40) || 'kitchen', copies, str(input?.header_text, 200) || null, str(input?.footer_text, 200) || null);
    const id = Number(res.lastInsertRowid);
    logActivity('restaurant_kot_created', 'kot_template', id, `name=${name}`, uid());
    return { ok: true, id };
  } catch (e) {
    logError('restaurant.createKotTemplate', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function updateKotTemplate(id: number, input: { name?: string; printer_key?: string; copies?: number; header_text?: string; footer_text?: string; show_modifiers?: 0 | 1; show_qty?: 0 | 1; show_table?: 0 | 1; show_time?: 0 | 1 }): { ok: boolean; message?: string } {
  requireRestaurant();
  try {
    const db = getDb();
    const existing = db.prepare('SELECT id FROM kot_templates WHERE id = ?').get(id);
    if (!existing) return fail('KOT template not found');
    const updates: string[] = [];
    const params: any[] = [];
    if (input.name !== undefined) { updates.push('name = ?'); params.push(str(input.name, 80)); }
    if (input.printer_key !== undefined) { updates.push('printer_key = ?'); params.push(str(input.printer_key, 40)); }
    if (input.copies !== undefined) {
      const copies = num(input.copies);
      if (copies === null || copies < 1 || copies > 10) return fail('Copies must be between 1 and 10');
      updates.push('copies = ?'); params.push(copies);
    }
    if (input.header_text !== undefined) { updates.push('header_text = ?'); params.push(str(input.header_text, 200) || null); }
    if (input.footer_text !== undefined) { updates.push('footer_text = ?'); params.push(str(input.footer_text, 200) || null); }
    if (input.show_modifiers !== undefined) { updates.push('show_modifiers = ?'); params.push(input.show_modifiers); }
    if (input.show_qty !== undefined) { updates.push('show_qty = ?'); params.push(input.show_qty); }
    if (input.show_table !== undefined) { updates.push('show_table = ?'); params.push(input.show_table); }
    if (input.show_time !== undefined) { updates.push('show_time = ?'); params.push(input.show_time); }
    if (updates.length === 0) return { ok: true };
    updates.push('updated_at = CURRENT_TIMESTAMP');
    params.push(id);
    db.prepare(`UPDATE kot_templates SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    logActivity('restaurant_kot_updated', 'kot_template', id, '', uid());
    return { ok: true };
  } catch (e) {
    logError('restaurant.updateKotTemplate', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function deleteKotTemplate(id: number): { ok: boolean; message?: string } {
  requireRestaurant();
  try {
    const db = getDb();
    const defaultId = getAdminSetting('default_kot_template');
    if (defaultId && Number(defaultId) === id) return fail('Cannot delete the default KOT template — change it first');
    db.prepare('DELETE FROM kot_templates WHERE id = ?').run(id);
    logActivity('restaurant_kot_deleted', 'kot_template', id, '', uid());
    return { ok: true };
  } catch (e) {
    logError('restaurant.deleteKotTemplate', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}
