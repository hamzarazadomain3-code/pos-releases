import { getDb } from '../db';
import { can, getSessionUserId } from './auth';
import { logActivity } from './activity';
import { markShiftClose, markShiftOpen } from './hr';
import { getBreakdown, type CashDrawerBreakdown } from './cashDrawer';
import { listExpenses } from './expenses';
import { expectedDrawerCash } from '../../shared/cashDrawer';
import type { ShiftDetail, ShiftRow } from '../../shared/types';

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
  expected: number
): void {
  const db = getDb();
  const drawer = db
    .prepare(
      'SELECT id FROM cash_drawer_sessions WHERE shift_id = ? AND closing_time IS NULL ORDER BY id DESC LIMIT 1'
    )
    .get(shiftId) as { id: number } | undefined;
  if (!drawer) return;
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

export function shiftTotals(shiftId: number): {
  cash_sales: number;
  cash_refunds: number;
  cash_expenses: number;
  expected: number;
  breakdown: CashDrawerBreakdown;
} {
  const db = getDb();
  const shift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(shiftId) as
    | { start_cash: number }
    | undefined;
  if (!shift) throw new Error('Shift not found');

  // ONE source for every cash line: the same breakdown the drawer shows, the
  // dashboard reads and the printed summary prints. It already contains the
  // amendment, supplier-payment and cash-collection lines plus the new cash
  // expenses.
  const breakdown = getBreakdown(shiftId);
  const expected = expectedDrawerCash(shift.start_cash, breakdown);
  return {
    cash_sales: breakdown.cash_sales,
    cash_refunds: breakdown.refunds,
    cash_expenses: breakdown.cash_expenses,
    expected,
    breakdown,
  };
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
  const { expected } = shiftTotals(id);
  const variance = countedCash - expected;
  db.prepare(
    `UPDATE shifts SET closed_at = ?, end_cash = ?, expected_cash = ?, variance = ?, forced = 0, notes = ?
     WHERE id = ?`
  ).run(closedAt, countedCash, expected, variance, notes?.trim() || null, id);
  closeOpenDrawerForShift(id, countedCash, uid, notes?.trim() || null, expected);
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
  const { expected } = shiftTotals(id);
  const counted = countedCash ?? expected;
  const variance = counted - expected;
  db.prepare(
    `UPDATE shifts SET closed_at = ?, end_cash = ?, expected_cash = ?, variance = ?, forced = 1, notes = ?
     WHERE id = ?`
  ).run(closedAt, counted, expected, variance, reason, id);
  closeOpenDrawerForShift(id, counted, uid, reason, expected);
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

export function getShift(id: number): ShiftDetail {
  if (!can('manager')) throw new Error('Only the owner or manager can view shift details');
  const db = getDb();
  const shift = db
    .prepare(`SELECT s.*, u.username FROM shifts s JOIN users u ON u.id = s.user_id WHERE s.id = ?`)
    .get(id) as unknown as Record<string, any> | undefined;
  if (!shift) throw new Error('Shift not found');
  const totals = shiftTotals(id);
  const sales = db
    .prepare(
      `SELECT id, invoice_no, total_amount, status, created_at FROM sales WHERE shift_id = ? ORDER BY id`
    )
    .all(id) as unknown as any[];
  return {
    ...mapShift(shift),
    sales,
    cash_sales: totals.cash_sales,
    cash_refunds: totals.cash_refunds,
    cash_expenses: totals.cash_expenses,
    expenses: listExpenses({ shift_id: id }),
    expected_preview: totals.expected,
    breakdown: totals.breakdown,
  };
}
