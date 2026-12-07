import { getDb } from '../db';
import { logError } from '../logger';
import { documentCurrencySnapshot } from './currency';
import { getBusinessDayStartHour, getShopTimezone } from './salesHistory';
import { businessDayWhere } from '../../shared/salesHistory';
import { can, getSessionUserId } from './auth';
import { logActivity } from './activity';

export interface ExpenseCategoryRow {
  id: number;
  name: string;
  description: string | null;
  color: string;
  is_active: number;
  created_at: string;
}

export interface ExpenseRow {
  id: number;
  category_id: number;
  category_name?: string;
  category_color?: string;
  user_id: number;
  username?: string;
  shift_id: number | null;
  title: string;
  description: string | null;
  amount: number;
  expense_date: string;
  attachment_path: string | null;
  is_recurring: number;
  recurrence_type: 'daily' | 'weekly' | 'monthly' | null;
  recurrence_end: string | null;
  status: 'active' | 'paused' | 'cancelled';
  created_at: string;
  updated_at: string;
}

export function listCategories(activeOnly = true): ExpenseCategoryRow[] {
  try {
    const sql = activeOnly ? 'WHERE is_active = 1' : '';
    return getDb().prepare(`SELECT * FROM expense_categories ${sql} ORDER BY name`).all() as unknown as ExpenseCategoryRow[];
  } catch (e) { logError('listExpenseCategories', e); return []; }
}

export function createCategory(input: { name: string; description?: string; color?: string }): { ok: boolean; id?: number; message?: string } {
  try {
    const db = getDb();
    const res = db.prepare(`
      INSERT INTO expense_categories (name, description, color) VALUES (?, ?, ?)
    `).run(input.name, input.description || null, input.color || '#6B7280');
    return { ok: true, id: Number(res.lastInsertRowid) };
  } catch (e) { logError('createExpenseCategory', e); return { ok: false, message: String(e) }; }
}

export function updateCategory(id: number, input: Partial<{ name: string; description: string; color: string; is_active: boolean }>): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const fields: string[] = []; const vals: any[] = [];
    if (input.name !== undefined) { fields.push('name = ?'); vals.push(input.name); }
    if (input.description !== undefined) { fields.push('description = ?'); vals.push(input.description); }
    if (input.color !== undefined) { fields.push('color = ?'); vals.push(input.color); }
    if (input.is_active !== undefined) { fields.push('is_active = ?'); vals.push(input.is_active ? 1 : 0); }
    if (fields.length === 0) return { ok: true };
    vals.push(id);
    db.prepare(`UPDATE expense_categories SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
    return { ok: true };
  } catch (e) { logError('updateExpenseCategory', e); return { ok: false, message: String(e) }; }
}

export function deleteCategory(id: number): { ok: boolean; message?: string } {
  try {
    getDb().prepare(`DELETE FROM expense_categories WHERE id = ?`).run(id);
    return { ok: true };
  } catch (e) { logError('deleteExpenseCategory', e); return { ok: false, message: String(e) }; }
}

export interface ExpenseInput {
  category_id: number;
  /** Optional for compatibility; the logged-in user is used when present. */
  user_id?: number;
  /** Set when this expense was paid out of a shift's cash drawer. */
  shift_id?: number | null;
  title: string;
  description?: string;
  amount: number;
  /** Defaults to today in the shop timezone. */
  expense_date?: string;
  attachment_path?: string;
  is_recurring?: boolean;
  recurrence_type?: 'daily' | 'weekly' | 'monthly' | null;
  recurrence_end?: string | null;
}

function shopToday(): string {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: getShopTimezone() });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function sessionUserId(inputUserId?: number): number {
  return getSessionUserId() ?? inputUserId ?? 1;
}

function logExpenseActivity(action: string, id: number, detail: string, uid: number): void {
  try {
    logActivity(action, 'expense', id, detail, uid);
  } catch {
    // An audit-log failure must never hide a successfully saved expense.
  }
}

export function listExpenses(filters: { category_id?: number; user_id?: number; shift_id?: number; from?: string; to?: string; status?: string } = {}): ExpenseRow[] {
  try {
    let sql = `
      SELECT e.*, c.name as category_name, c.color as category_color, u.username
      FROM expenses e
      JOIN expense_categories c ON e.category_id = c.id
      JOIN users u ON e.user_id = u.id
      WHERE 1=1
    `;
    const params: any[] = [];
    if (filters.category_id) { sql += ' AND e.category_id = ?'; params.push(filters.category_id); }
    if (filters.user_id) { sql += ' AND e.user_id = ?'; params.push(filters.user_id); }
    if (filters.shift_id != null) { sql += ' AND e.shift_id = ?'; params.push(filters.shift_id); }
    if (filters.from) { sql += ' AND date(e.expense_date) >= ?'; params.push(filters.from); }
    if (filters.to) { sql += ' AND date(e.expense_date) <= ?'; params.push(filters.to); }
    if (filters.status) { sql += ' AND e.status = ?'; params.push(filters.status); }
    sql += ' ORDER BY e.expense_date DESC, e.id DESC LIMIT 500';
    return getDb().prepare(sql).all(...params) as unknown as ExpenseRow[];
  } catch (e) { logError('listExpenses', e); return []; }
}

export function createExpense(input: ExpenseInput): { ok: boolean; id?: number; message?: string } {
  try {
    const db = getDb();
    const uid = sessionUserId(input.user_id);
    const amount = Number(input.amount);
    const title = String(input.title || '').trim();
    const expenseDate = String(input.expense_date || '').trim() || shopToday();
    const shiftId = input.shift_id == null ? null : Number(input.shift_id);

    if (!input.category_id) return { ok: false, message: 'Please select an expense category' };
    if (!title) return { ok: false, message: 'Expense title is required' };
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, message: 'Expense amount must be greater than zero' };
    }

    if (shiftId != null) {
      const shift = db
        .prepare('SELECT id, user_id, closed_at FROM shifts WHERE id = ?')
        .get(shiftId) as { id: number; user_id: number; closed_at: string | null } | undefined;
      if (!shift) return { ok: false, message: 'Shift not found' };
      if (shift.closed_at) return { ok: false, message: 'This shift is already closed' };
      if (!can('manager') && Number(shift.user_id) !== uid) {
        return { ok: false, message: 'You can only add an expense to your own open shift' };
      }
    }

    // Phase I: explicit currency snapshot (expenses are entered in base money).
    const currencySnapshot = documentCurrencySnapshot(null, expenseDate);
    const res = db.prepare(`
      INSERT INTO expenses (category_id, user_id, title, description, amount, expense_date, attachment_path, is_recurring, recurrence_type, recurrence_end, currency_code, exchange_rate, base_amount, shift_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.category_id, uid, title, input.description || null,
      amount, expenseDate, input.attachment_path || null,
      input.is_recurring ? 1 : 0, input.recurrence_type || null, input.recurrence_end || null,
      currencySnapshot.currency_code, currencySnapshot.exchange_rate, amount, shiftId
    );
    const id = Number(res.lastInsertRowid);
    logExpenseActivity(
      'expense_added',
      id,
      `amount=${amount}${shiftId != null ? ` shift=${shiftId}` : ''}`,
      uid
    );
    return { ok: true, id };
  } catch (e) { logError('createExpense', e); return { ok: false, message: String(e) }; }
}

export function getExpense(id: number): ExpenseRow | null {
  try {
    return getDb().prepare(`
      SELECT e.*, c.name as category_name, c.color as category_color, u.username
      FROM expenses e
      JOIN expense_categories c ON e.category_id = c.id
      JOIN users u ON e.user_id = u.id
      WHERE e.id = ?
    `).get(id) as unknown as ExpenseRow | null;
  } catch (e) { logError('getExpense', e); return null; }
}

export function updateExpense(id: number, input: Partial<{
  category_id: number; title: string; description: string; amount: number;
  expense_date: string; attachment_path: string; is_recurring: boolean;
  recurrence_type: 'daily' | 'weekly' | 'monthly' | null; recurrence_end: string | null;
  status: 'active' | 'paused' | 'cancelled';
}>): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT id, shift_id, amount, status FROM expenses WHERE id = ?').get(id) as
      | { id: number; shift_id: number | null; amount: number; status: string }
      | undefined;
    if (!existing) return { ok: false, message: 'Expense not found' };
    
    // If linked to a shift, validate shift is still open
    if (existing.shift_id != null) {
      const shift = db.prepare('SELECT closed_at FROM shifts WHERE id = ?').get(existing.shift_id) as
        | { closed_at: string | null }
        | undefined;
      if (shift?.closed_at) {
        return { ok: false, message: 'Shift is closed; linked expenses cannot be edited' };
      }
    }
    
    const fields: string[] = []; const vals: any[] = [];
    const map: Record<string, string> = {
      category_id: 'category_id', title: 'title', description: 'description',
      amount: 'amount', expense_date: 'expense_date', attachment_path: 'attachment_path',
      is_recurring: 'is_recurring', recurrence_type: 'recurrence_type',
      recurrence_end: 'recurrence_end', status: 'status'
    };
    for (const [k, col] of Object.entries(map)) {
      if (input[k as keyof typeof input] !== undefined) { fields.push(`${col} = ?`); vals.push(input[k as keyof typeof input]); }
    }
    if (fields.length === 0) return { ok: true };
    fields.push(`updated_at = datetime('now', 'utc') || 'Z'`); vals.push(id);
    db.prepare(`UPDATE expenses SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
    
    // Log activity for audit
    const uid = sessionUserId();
    try {
      logActivity('expense_updated', 'expense', id, `fields=${fields.join(',')} shift=${existing.shift_id ?? 'none'}`, uid);
    } catch {}
    
    return { ok: true };
  } catch (e) { logError('updateExpense', e); return { ok: false, message: String(e) }; }
}

export function deleteExpense(id: number): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT id, shift_id FROM expenses WHERE id = ?').get(id) as
      | { id: number; shift_id: number | null }
      | undefined;
    if (!existing) return { ok: false, message: 'Expense not found' };
    if (existing.shift_id != null) {
      const shift = db.prepare('SELECT closed_at FROM shifts WHERE id = ?').get(existing.shift_id) as
        | { closed_at: string | null }
        | undefined;
      if (shift?.closed_at) {
        return { ok: false, message: 'Shift is closed; linked expenses cannot be deleted' };
      }
    }
    db.prepare(`DELETE FROM expenses WHERE id = ?`).run(id);
    const uid = sessionUserId();
    try {
      logActivity('expense_deleted', 'expense', id, `shift=${existing.shift_id ?? 'none'}`, uid);
    } catch {}
    return { ok: true };
  } catch (e) { logError('deleteExpense', e); return { ok: false, message: String(e) }; }
}

/**
 * Void a cash-drawer expense without deleting its audit trail.
 *
 * The creator can correct their own mistake while the shift is open; a manager
 * or owner can void anyone's. A closed shift is immutable.
 */
export function voidExpense(id: number, reason?: string): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT e.id, e.shift_id, e.user_id, e.status, e.amount, s.closed_at
         FROM expenses e
         LEFT JOIN shifts s ON s.id = e.shift_id
         WHERE e.id = ?`
      )
      .get(id) as
      | { id: number; shift_id: number | null; user_id: number; status: string; amount: number; closed_at: string | null }
      | undefined;
    if (!row) return { ok: false, message: 'Expense not found' };
    if (row.status !== 'active') return { ok: false, message: 'This expense is already voided' };
    if (row.shift_id != null && row.closed_at) {
      return { ok: false, message: 'The shift is closed; its cash expenses can no longer be voided' };
    }

    const uid = sessionUserId();
    if (!can('manager') && Number(row.user_id) !== uid) {
      return { ok: false, message: 'Only the person who added this expense or a manager can void it' };
    }

    db.prepare(`UPDATE expenses SET status = 'cancelled', updated_at = datetime('now', 'utc') || 'Z' WHERE id = ?`).run(id);
    logExpenseActivity(
      'expense_voided',
      id,
      `amount=${Number(row.amount) || 0}${row.shift_id != null ? ` shift=${row.shift_id}` : ''}${reason ? ` reason=${reason}` : ''}`,
      uid
    );
    return { ok: true };
  } catch (e) { logError('voidExpense', e); return { ok: false, message: String(e) }; }
}

export function getExpenseSummary(from?: string, to?: string): { total: number; byCategory: Array<{ category: string; total: number; count: number }>; byStatus: Array<{ status: string; total: number; count: number }> } {
  try {
    const db = getDb();
    let sql = `SELECT e.amount, c.name as category, e.status FROM expenses e JOIN expense_categories c ON e.category_id = c.id WHERE e.status = 'active'`;
    const params: any[] = [];
    let fromUtc = from;
    let toUtc = to;
    let whereClause = '';
    if (from && to) {
      const startHour = getBusinessDayStartHour();
      const timezone = getShopTimezone();
      const { where, fromUtc: fu, toUtc: tu } = businessDayWhere(from, to, startHour, timezone, 'e.expense_date');
      whereClause = where;
      fromUtc = fu;
      toUtc = tu;
    }
    if (whereClause) {
      sql += ' AND ' + whereClause;
    } else {
      if (from) { sql += ' AND date(e.expense_date) >= ?'; }
      if (to) { sql += ' AND date(e.expense_date) <= ?'; }
    }
    if (from) params.push(fromUtc);
    if (to) params.push(toUtc);

    const rows = db.prepare(sql).all(...params) as { amount: number; category: string; status: string }[];

    let total = 0;
    const byCat: Record<string, { total: number; count: number }> = {};
    const byStatus: Record<string, { total: number; count: number }> = {};

    for (const r of rows) {
      total += r.amount;
      byCat[r.category] = byCat[r.category] || { total: 0, count: 0 };
      byCat[r.category].total += r.amount;
      byCat[r.category].count += 1;
      byStatus[r.status] = byStatus[r.status] || { total: 0, count: 0 };
      byStatus[r.status].total += r.amount;
      byStatus[r.status].count += 1;
    }

    return {
      total,
      byCategory: Object.entries(byCat).map(([category, v]) => ({ category, ...v })),
      byStatus: Object.entries(byStatus).map(([status, v]) => ({ status, ...v })),
    };
  } catch (e) { logError('getExpenseSummary', e); return { total: 0, byCategory: [], byStatus: [] }; }
}

export const expensesService = {
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  listExpenses,
  createExpense,
  getExpense,
  updateExpense,
  deleteExpense,
  voidExpense,
  getExpenseSummary,
};