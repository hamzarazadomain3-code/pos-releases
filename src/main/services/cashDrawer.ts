import { getDb } from '../db';
import { getSessionUserId } from './auth';
import { logActivity } from './activity';
import { expectedDrawerCash } from '../../shared/cashDrawer';

export interface CashDrawerSession {
  id: number;
  shift_id: number;
  opening_cash: number;
  opening_time: string;
  opened_by: number;
  closing_cash: number | null;
  closing_time: string | null;
  closed_by: number | null;
  variance: number;
  notes: string | null;
  opened_by_name?: string;
  closed_by_name?: string;
}

export interface CashDrawerBreakdown {
  cash_sales: number;
  card_sales: number;
  cheque_sales: number;
  easypaisa_sales: number;
  jazzcash_sales: number;
  udhaar_sales: number;
  refunds: number;
  /**
   * The cash an amendment moved into/out of this shift (positive = money in).
   * An amended bill never rewrites its original payment rows, so this is the
   * one line that makes the drawer agree with `shiftTotals().expected`.
   */
  amendment_cash: number;
  /**
   * The cash paid to a SUPPLIER from this shift (the money that LEFT the
   * drawer). A purchase order's "paid now" amount in cash is tied to the
   * shift it was paid from, so the drawer agrees with
   * `shiftTotals().expected`.
   */
  supplier_cash_paid: number;
  /**
   * The cash that came INTO the drawer during this shift (Phase 6, M6.C): a
   * bulk collection round from the customers and a refund the shop received
   * back from a supplier.
   */
  cash_collected_in: number;
  /** Cash expenses paid out of this drawer/shift. */
  cash_expenses: number;
  /** Number of active cash expenses linked to this shift. */
  expense_count: number;
  total_bills: number;
  average_bill: number;
}

export function openDrawer(shiftId: number, openingCash: number): CashDrawerSession {
  if (typeof openingCash !== 'number' || openingCash < 0 || !Number.isFinite(openingCash)) {
    throw new Error('Opening cash must be a valid non-negative amount');
  }
  const db = getDb();
  const uid = getSessionUserId() ?? 1;

  const existing = db
    .prepare('SELECT id FROM cash_drawer_sessions WHERE shift_id = ? AND closing_time IS NULL')
    .get(shiftId) as { id: number } | undefined;
  if (existing) {
    throw new Error('Cash drawer is already open for this shift');
  }

  // The shift owns the opening amount. If an older shift was opened before
  // drawers were auto-created, adopt the cash counted here so both records
  // report the same expected balance.
  db.prepare('UPDATE shifts SET start_cash = ? WHERE id = ? AND closed_at IS NULL').run(
    openingCash,
    shiftId
  );

  const info = db
    .prepare('INSERT INTO cash_drawer_sessions (shift_id, opening_cash, opened_by) VALUES (?, ?, ?)')
    .run(shiftId, openingCash, uid);

  logActivity('cash_drawer_opened', 'cash_drawer', Number(info.lastInsertRowid), `shift=${shiftId} opening=${openingCash}`, uid);

  return getSession(Number(info.lastInsertRowid))!;
}

export function closeDrawer(shiftId: number, closingCash: number, notes?: string): CashDrawerSession {
  if (typeof closingCash !== 'number' || closingCash < 0 || !Number.isFinite(closingCash)) {
    throw new Error('Closing cash must be a valid non-negative amount');
  }
  const db = getDb();
  const uid = getSessionUserId() ?? 1;

  const session = db
    .prepare('SELECT * FROM cash_drawer_sessions WHERE shift_id = ? AND closing_time IS NULL')
    .get(shiftId) as CashDrawerSession | undefined;
  if (!session) {
    throw new Error('No open cash drawer session found for this shift');
  }

  const breakdown = getBreakdown(shiftId);
  const expected = expectedDrawerCash(session.opening_cash, breakdown);
  const variance = closingCash - expected;

  const closingTime = new Date().toISOString();
  db.prepare(
    `UPDATE cash_drawer_sessions SET closing_cash = ?, closing_time = ?, closed_by = ?, variance = ?, notes = ?
     WHERE id = ?`
  ).run(closingCash, closingTime, uid, variance, notes?.trim() || null, session.id);

  logActivity('cash_drawer_closed', 'cash_drawer', session.id, `closing=${closingCash} expected=${expected} variance=${variance}`, uid);

  return getSession(session.id)!;
}

export function getCurrentDrawer(shiftId: number): CashDrawerSession | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT cds.*, u1.username AS opened_by_name, u2.username AS closed_by_name
       FROM cash_drawer_sessions cds
       LEFT JOIN users u1 ON u1.id = cds.opened_by
       LEFT JOIN users u2 ON u2.id = cds.closed_by
       WHERE cds.shift_id = ? AND cds.closing_time IS NULL
       ORDER BY cds.id DESC LIMIT 1`
    )
    .get(shiftId) as CashDrawerSession | undefined;
  return row ?? null;
}

export function getSession(id: number): CashDrawerSession | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT cds.*, u1.username AS opened_by_name, u2.username AS closed_by_name
       FROM cash_drawer_sessions cds
       LEFT JOIN users u1 ON u1.id = cds.opened_by
       LEFT JOIN users u2 ON u2.id = cds.closed_by
       WHERE cds.id = ?`
    )
    .get(id) as CashDrawerSession | undefined;
  return row ?? null;
}

export function getBreakdown(shiftId: number): CashDrawerBreakdown {
  const db = getDb();

  const cashSales = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS t FROM payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE s.shift_id = ? AND s.status = 'completed' AND LOWER(p.mode) = 'cash'`
    )
    .get(shiftId) as { t: number };

  const cardSales = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS t FROM payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE s.shift_id = ? AND s.status = 'completed' AND LOWER(p.mode) = 'card'`
    )
    .get(shiftId) as { t: number };

  const chequeSales = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS t FROM payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE s.shift_id = ? AND s.status = 'completed' AND LOWER(p.mode) = 'cheque'`
    )
    .get(shiftId) as { t: number };

  const easypaisaSales = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS t FROM payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE s.shift_id = ? AND s.status = 'completed' AND LOWER(p.mode) = 'easypaisa'`
    )
    .get(shiftId) as { t: number };

  const jazzcashSales = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS t FROM payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE s.shift_id = ? AND s.status = 'completed' AND LOWER(p.mode) = 'jazzcash'`
    )
    .get(shiftId) as { t: number };

  const udhaarSales = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS t FROM payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE s.shift_id = ? AND s.status = 'completed' AND LOWER(p.mode) = 'udhaar'`
    )
    .get(shiftId) as { t: number };

  const refunds = db
    .prepare(
      `SELECT COALESCE(SUM(r.refund_amount), 0) AS t FROM returns r
       JOIN sales s ON s.id = r.sale_id
       WHERE s.shift_id = ? AND r.refund_mode = 'cash'`
    )
    .get(shiftId) as { t: number };

  const plainCashRefunds = db
    .prepare('SELECT COALESCE(SUM(amount), 0) AS t FROM cash_refunds WHERE shift_id = ?')
    .get(shiftId) as { t: number };

  const totalBills = db
    .prepare(
      `SELECT COUNT(*) AS t FROM sales WHERE shift_id = ? AND status = 'completed'`
    )
    .get(shiftId) as { t: number };

  const totalSales = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) AS t FROM sales WHERE shift_id = ? AND status = 'completed'`
    )
    .get(shiftId) as { t: number };

  const totalRefunds = Number(refunds?.t ?? 0) + Number(plainCashRefunds?.t ?? 0);

  const amendmentCash = db
    .prepare('SELECT COALESCE(SUM(cash_effect), 0) AS t FROM sale_amendments WHERE shift_id = ?')
    .get(shiftId) as { t: number };

  // Cash paid to a supplier from this shift (the money that LEFT the drawer).
  // The ledger stores a payment as a negative amount, so the effect is its
  // absolute value.
  const supplierCash = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS t FROM supplier_transactions
       WHERE shift_id = ? AND type LIKE 'payment:cash%'`
    )
    .get(shiftId) as { t: number };

  // The cash that came INTO the shop during this shift (Phase 6, M6.C): a bulk
  // collection round and a supplier's refund. The rows live in the ONE payments
  // table with their `ref_type` and the shift they belong to.
  //
  // A table order's payment (Phase J) counts here too: the guest handed the
  // money over at the table, so it is in the till's drawer. The module is off
  // by default, so a retail shop has no such rows at all.
  const cashCollectedIn = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS t FROM payments
        WHERE shift_id = ? AND LOWER(mode) = 'cash'
          AND ref_type IN ('payment_in', 'purchase_return', 'restaurant_order')`
    )
    .get(shiftId) as { t: number };

  // Cash expenses paid out of this shift. Only expenses explicitly linked to
  // the shift count; the general Expenses page rows stay out of the drawer.
  const cashExpenses = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS t, COUNT(*) AS c
       FROM expenses
       WHERE shift_id = ? AND status = 'active'`
    )
    .get(shiftId) as { t: number; c: number };

  return {
    cash_sales: Number(cashSales?.t ?? 0),
    card_sales: Number(cardSales?.t ?? 0),
    cheque_sales: Number(chequeSales?.t ?? 0),
    easypaisa_sales: Number(easypaisaSales?.t ?? 0),
    jazzcash_sales: Number(jazzcashSales?.t ?? 0),
    udhaar_sales: Number(udhaarSales?.t ?? 0),
    refunds: totalRefunds,
    amendment_cash: Number(amendmentCash?.t ?? 0),
    supplier_cash_paid: Math.abs(Number(supplierCash?.t ?? 0)),
    cash_collected_in: Number(cashCollectedIn?.t ?? 0),
    cash_expenses: Number(cashExpenses?.t ?? 0),
    expense_count: Number(cashExpenses?.c ?? 0),
    total_bills: Number(totalBills?.t ?? 0),
    average_bill: totalBills?.t > 0 ? Number(totalSales?.t ?? 0) / Number(totalBills.t) : 0,
  };
}

export function getDrawerHistory(shiftId?: number): CashDrawerSession[] {
  const db = getDb();
  if (shiftId) {
    return db
      .prepare(
        `SELECT cds.*, u1.username AS opened_by_name, u2.username AS closed_by_name
         FROM cash_drawer_sessions cds
         LEFT JOIN users u1 ON u1.id = cds.opened_by
         LEFT JOIN users u2 ON u2.id = cds.closed_by
         WHERE cds.shift_id = ?
         ORDER BY cds.id DESC`
      )
      .all(shiftId) as unknown as CashDrawerSession[];
  }
  return db
    .prepare(
      `SELECT cds.*, u1.username AS opened_by_name, u2.username AS closed_by_name
       FROM cash_drawer_sessions cds
       LEFT JOIN users u1 ON u1.id = cds.opened_by
       LEFT JOIN users u2 ON u2.id = cds.closed_by
       ORDER BY cds.id DESC LIMIT 50`
    )
    .all() as unknown as CashDrawerSession[];
}
