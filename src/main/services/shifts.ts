import { getDb } from '../db';
import { can, getSessionUserId } from './auth';
import { logActivity } from './activity';
import { markShiftClose, markShiftOpen } from './hr';
import type { ShiftRow } from '../../shared/types';

function mapShift(r: any): ShiftRow {
  return {
    id: r.id,
    user_id: r.user_id,
    username: r.username,
    start_cash: r.start_cash,
    end_cash: r.end_cash,
    expected_cash: r.expected_cash,
    variance: r.variance,
    forced: r.forced,
    opened_at: r.opened_at,
    closed_at: r.closed_at,
    notes: r.notes,
  };
}

export function openShift(openingCash: number): ShiftRow {
  if (typeof openingCash !== 'number' || openingCash < 0 || !Number.isFinite(openingCash)) {
    throw new Error('Opening cash must be a valid non-negative amount');
  }
  const db = getDb();
  const uid = getSessionUserId() ?? 1;
  const open = db
    .prepare('SELECT id, opened_at FROM shifts WHERE user_id = ? AND closed_at IS NULL')
    .get(uid) as { id: number; opened_at: string } | undefined;
  if (open) {
    const raw = String(open.opened_at ?? '').trim();
    // Normalise: space→T, add Z if missing (DB may store '2026-11-25 06:52:47' or '...Z')
    const normalized = raw.includes('Z') || raw.includes('+')
      ? raw.replace(' ', 'T')
      : raw.replace(' ', 'T') + 'Z';
    const parsed = Date.parse(normalized);
    const hoursOpen = Number.isFinite(parsed) ? (Date.now() - parsed) / 3_600_000 : 0;
    if (hoursOpen >= 24) {
      logActivity('shift_long_open', 'shift', open.id, `hours=${hoursOpen.toFixed(1)} user=${uid} refused_reopen`, uid);
      throw new Error('Your current shift is over 24 hours. Please close it before opening a new one.');
    }
    if (hoursOpen >= 20) {
      logActivity('shift_long_open', 'shift', open.id, `hours=${hoursOpen.toFixed(1)} user=${uid}`, uid);
    }
    throw new Error('You already have an open shift — close it before opening a new one');
  }
  const info = db
    .prepare('INSERT INTO shifts (user_id, start_cash) VALUES (?, ?)')
    .run(uid, openingCash);
  const shiftId = Number(info.lastInsertRowid);
  // One shift = one drawer session. Opening a shift used to leave the drawer in
  // a separate, optional state with its own "opening cash" box (defaulting to
  // 5000), so the shift's expected cash and the drawer's expected cash could
  // disagree. Create the session here with the same amount.
  db.prepare(
    'INSERT INTO cash_drawer_sessions (shift_id, opening_cash, opened_by) VALUES (?, ?, ?)'
  ).run(shiftId, openingCash, uid);
  const shift = db
    .prepare(
      `SELECT s.*, u.username FROM shifts s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
    )
    .get(shiftId) as unknown as Record<string, any>;
  logActivity('shift_opened', 'shift', shiftId, `opening=${openingCash}`, uid);
  // Phase F: a shift open is also attendance. The hook never throws (D96).
  markShiftOpen(uid, shiftId);
  return mapShift(shift);
}

/** Close the drawer session that belongs to a shift (if still open). */
function closeOpenDrawerForShift(
  shiftId: number,
  closingCash: number,
  uid: number,
  notes: string | null,
  cashSales: number,
  cashRefunds: number
): void {
  const db = getDb();
  const drawer = db
    .prepare(
      'SELECT id, opening_cash FROM cash_drawer_sessions WHERE shift_id = ? AND closing_time IS NULL ORDER BY id DESC LIMIT 1'
    )
    .get(shiftId) as { id: number; opening_cash: number } | undefined;
  if (!drawer) return;
  const expected = Number(drawer.opening_cash || 0) + cashSales - cashRefunds;
  const variance = closingCash - expected;
  db.prepare(
    `UPDATE cash_drawer_sessions
        SET closing_cash = ?, closing_time = ?, closed_by = ?, variance = ?, notes = ?
      WHERE id = ?`
  ).run(closingCash, new Date().toISOString(), uid, variance, notes, drawer.id);
  logActivity(
    'cash_drawer_closed',
    'cash_drawer',
    drawer.id,
    `closing=${closingCash} expected=${expected} variance=${variance}`,
    uid
  );
}

export function currentShift(): ShiftRow | null {
  const db = getDb();
  const uid = getSessionUserId() ?? 1;
  const shift = db
    .prepare(
      `SELECT s.*, u.username FROM shifts s JOIN users u ON u.id = s.user_id
       WHERE s.user_id = ? AND s.closed_at IS NULL`
    )
    .get(uid) as unknown as Record<string, any> | undefined;
  return shift ? mapShift(shift) : null;
}

/**
 * The cash an amendment moved INTO this shift.
 *
 * An amendment never rewrites the original payment rows of a bill that belongs
 * to a closed shift — the money it moved is carried here instead, so the
 * drawer's expected cash, the shift summary and the reports all agree.
 */
function shiftAmendmentCash(shiftId: number): number {
  const db = getDb();
  try {
    const row = db
      .prepare('SELECT COALESCE(SUM(cash_effect), 0) AS t FROM sale_amendments WHERE shift_id = ?')
      .get(shiftId) as { t: number };
    const total = Number(row?.t ?? 0);
    return Number.isFinite(total) ? total : 0;
  } catch {
    return 0;
  }
}

/**
 * The cash paid to a SUPPLIER from this shift.
 *
 * A purchase order's "paid now" amount in CASH leaves the drawer, so the
 * expected cash must come down by it. The ledger row carries the shift it was
 * paid from (`supplier_transactions.shift_id`) and the amount is stored
 * NEGATIVE (a payment), so the effect is its absolute value.
 */
function shiftSupplierCash(shiftId: number): number {
  const db = getDb();
  try {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS t FROM supplier_transactions
         WHERE shift_id = ? AND type LIKE 'payment:cash%'`
      )
      .get(shiftId) as { t: number };
    return Math.abs(Number(row?.t ?? 0));
  } catch {
    return 0;
  }
}

export function shiftTotals(shiftId: number): { cash_sales: number; cash_refunds: number; expected: number } {
  const db = getDb();
  const shift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(shiftId) as
    | { start_cash: number }
    | undefined;
  if (!shift) throw new Error('Shift not found');
  const cashSales = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS t FROM payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE s.shift_id = ? AND s.status = 'completed' AND LOWER(p.mode) = 'cash'`
    )
    .get(shiftId) as { t: number };
  const cashRefunds = db
    .prepare(
      `SELECT COALESCE(SUM(r.refund_amount), 0) AS t FROM returns r
       JOIN sales s ON s.id = r.sale_id
       WHERE s.shift_id = ? AND r.refund_mode = 'cash'`
    )
    .get(shiftId) as { t: number };
  const plainCashRefunds = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS t FROM cash_refunds WHERE shift_id = ?`
    )
    .get(shiftId) as { t: number };
  const cashSalesN = Number(cashSales?.t ?? 0);
  const cashRefundsN = Number(cashRefunds?.t ?? 0) + Number(plainCashRefunds?.t ?? 0);
  const amendmentCash = shiftAmendmentCash(shiftId);
  const supplierCash = shiftSupplierCash(shiftId);
  // The money that came IN to the shop during this shift:
  //   - a bulk collection from the customers (`ref_type = 'payment_in'`),
  //   - a refund the shop received back from a supplier
  //     (`ref_type = 'purchase_return'`).
  // The money that went OUT (a cash payment to a supplier) is already counted
  // by `shiftSupplierCash` above, so it is NOT added again here.
  const cashCollectedIn = shiftCashCollectedIn(shiftId);
  return {
    cash_sales: cashSalesN,
    cash_refunds: cashRefundsN,
    expected: shift.start_cash + cashSalesN - cashRefundsN + amendmentCash - supplierCash + cashCollectedIn,
  };
}

/**
 * The CASH that came INTO the shop during this shift.
 *
 * Phase 6, M6.C — a bulk collection round (the collector brings the money
 * back) and a supplier's refund both join the drawer. The rows live in the ONE
 * payments table with their `ref_type` and the shift they belong to.
 *
 * A table order's payment (Phase J) joins too: the guest paid at the table,
 * so the money is in the till's drawer.
 */
function shiftCashCollectedIn(shiftId: number): number {
  const db = getDb();
  try {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS t FROM payments
          WHERE shift_id = ? AND LOWER(mode) = 'cash'
            AND ref_type IN ('payment_in', 'purchase_return', 'restaurant_order')`
      )
      .get(shiftId) as { t: number };
    const total = Number(row?.t ?? 0);
    return Number.isFinite(total) ? total : 0;
  } catch {
    return 0;
  }
}

export function closeShift(id: number, countedCash: number, notes?: string): ShiftRow {
  if (typeof countedCash !== 'number' || countedCash < 0 || !Number.isFinite(countedCash)) {
    throw new Error('Counted cash must be a valid non-negative amount');
  }
  const db = getDb();
  const uid = getSessionUserId() ?? 1;
  const shift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(id) as
    | { user_id: number; closed_at: string | null }
    | undefined;
  if (!shift) throw new Error('Shift not found');
  if (shift.closed_at) throw new Error('This shift is already closed');
  if (shift.user_id !== uid && !can('manager')) {
    throw new Error('You can only close your own shift');
  }
  const closedAt = new Date().toISOString();
  const { expected, cash_sales, cash_refunds } = shiftTotals(id);
  const variance = countedCash - expected;
  db.prepare(
    `UPDATE shifts SET closed_at = ?, end_cash = ?, expected_cash = ?, variance = ?, forced = 0, notes = ?
     WHERE id = ?`
  ).run(closedAt, countedCash, expected, variance, notes?.trim() || null, id);
  closeOpenDrawerForShift(id, countedCash, uid, notes?.trim() || null, cash_sales, cash_refunds);
  logActivity('shift_closed', 'shift', id, `counted=${countedCash} expected=${expected} variance=${variance}`, uid);
  // The shift belongs to `shift.user_id`; a manager may be the one closing it.
  markShiftClose(shift.user_id, id);
  const updated = db
    .prepare(`SELECT s.*, u.username FROM shifts s JOIN users u ON u.id = s.user_id WHERE s.id = ?`)
    .get(id) as unknown as Record<string, any>;
  return mapShift(updated);
}

export function forceCloseShift(id: number, countedCash?: number, notes?: string): ShiftRow {
  if (!can('manager')) throw new Error('Only the owner or manager can force-close a shift');
  const reason = (notes ?? '').trim();
  if (!reason) throw new Error('A reason is required to force-close a shift');
  const db = getDb();
  const uid = getSessionUserId() ?? 1;
  const shift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(id) as
    | { user_id: number; closed_at: string | null }
    | undefined;
  if (!shift) throw new Error('Shift not found');
  if (shift.closed_at) throw new Error('This shift is already closed');
  const closedAt = new Date().toISOString();
  const { expected, cash_sales, cash_refunds } = shiftTotals(id);
  const counted = countedCash ?? expected;
  const variance = counted - expected;
  db.prepare(
    `UPDATE shifts SET closed_at = ?, end_cash = ?, expected_cash = ?, variance = ?, forced = 1, notes = ?
     WHERE id = ?`
  ).run(closedAt, counted, expected, variance, reason, id);
  closeOpenDrawerForShift(id, counted, uid, reason, cash_sales, cash_refunds);
  logActivity(
    'shift_force_closed',
    'shift',
    id,
    `user=${shift.user_id} counted=${counted} expected=${expected} variance=${variance} reason=${reason}`,
    uid
  );
  markShiftClose(shift.user_id, id);
  const updated = db
    .prepare(`SELECT s.*, u.username FROM shifts s JOIN users u ON u.id = s.user_id WHERE s.id = ?`)
    .get(id) as unknown as Record<string, any>;
  return mapShift(updated);
}

export function listShifts(): ShiftRow[] {
  if (!can('manager')) throw new Error('Only the owner or manager can view shift history');
  const db = getDb();
  return (
    db
      .prepare(
        `SELECT s.*, u.username FROM shifts s JOIN users u ON u.id = s.user_id
         ORDER BY s.id DESC`
      )
      .all() as unknown as Record<string, any>[]
  ).map(mapShift);
}

export function getShift(
  id: number
): ShiftRow & { sales: any[]; cash_sales: number; cash_refunds: number; expected_preview: number } {
  if (!can('manager')) throw new Error('Only the owner or manager can view shift details');
  const db = getDb();
  const shift = db
    .prepare(`SELECT s.*, u.username FROM shifts s JOIN users u ON u.id = s.user_id WHERE s.id = ?`)
    .get(id) as unknown as Record<string, any> | undefined;
  if (!shift) throw new Error('Shift not found');
  const { cash_sales, cash_refunds, expected } = shiftTotals(id);
  const sales = db
    .prepare(
      `SELECT id, invoice_no, total_amount, status, created_at FROM sales WHERE shift_id = ? ORDER BY id`
    )
    .all(id) as unknown as any[];
  return { ...mapShift(shift), sales, cash_sales, cash_refunds, expected_preview: expected };
}
