/**
 * Payroll maths — pure, shared, no database (Phase F).
 *
 * The payroll service and its test suite must agree on every rupee, so the
 * arithmetic lives here (no imports, no side effects) and the service only
 * gathers the inputs. The same helpers also normalise the salary structure's
 * JSON, which is the format that crosses IPC.
 *
 * Rules (see docs/DECISIONS.md D90–D93):
 *   - A month is calendar `YYYY-MM`; days in month comes from the calendar
 *     (leap years included).
 *   - An absent day deducts 1/30th-… no: 1 day of `basic / daysInMonth`;
 *     a half day deducts 0.5 of that. `leave` is PAID leave (no deduction).
 *   - A structure's allowance/deduction entries are either a fixed monthly
 *     amount or a percentage of BASIC (never of the gross).
 *   - Advance recovery is oldest-first and partial; it can never take more
 *     than the money left after deductions, and it never makes a line
 *     negative on its own.
 */

export type PayrollItemType = 'fixed' | 'percent';

export interface PayrollStructureItem {
  label: string;
  amount: number;
  type: PayrollItemType;
}

export interface PayrollStructureLike {
  basic: number;
  allowances: PayrollStructureItem[];
  deductions: PayrollStructureItem[];
}

/** Round to the currency's smallest unit (two decimals). */
export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** `YYYY-MM` with a real month 01–12. */
export function isValidMonth(month: unknown): month is string {
  if (typeof month !== 'string') return false;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return false;
  const year = Number(month.slice(0, 4));
  return year >= 1900 && year <= 2999;
}

/** Days in the calendar month (`2024-02` → 29). */
export function monthDays(month: string): number {
  if (!isValidMonth(month)) return 0;
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  // Day 0 of the NEXT month is the last day of this one.
  return new Date(Date.UTC(year, m, 0)).getUTCDate();
}

/** The first and last calendar day of a month, as `YYYY-MM-DD`. */
export function monthRange(month: string): { from: string; to: string } {
  const days = monthDays(month);
  if (!days) return { from: '', to: '' };
  return { from: `${month}-01`, to: `${month}-${String(days).padStart(2, '0')}` };
}

/** A strict, real `YYYY-MM-DD` date (rejects 2020-13-45 and 2021-02-30). */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Normalise the structure JSON from any historical shape to the ONE array
 * shape the payroll understands:
 *   - a JSON string (as stored in SQLite),
 *   - an array of `{ label, amount, type }`,
 *   - the roadmap sketch's object map `{ tax: 5, eobi: 1000 }` (fixed),
 *   - null / garbage → [].
 * Unknown/invalid entries are dropped, never guessed.
 */
export function normalizeStructureItems(raw: unknown): PayrollStructureItem[] {
  let value = raw;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return [];
    try {
      value = JSON.parse(text);
    } catch {
      return [];
    }
  }

  const out: PayrollStructureItem[] = [];
  const push = (label: unknown, amount: unknown, type: unknown) => {
    const name = String(label ?? '').trim();
    const n = typeof amount === 'number' ? amount : Number(amount);
    if (!name || !Number.isFinite(n) || n < 0) return;
    const kind: PayrollItemType = type === 'percent' ? 'percent' : 'fixed';
    out.push({ label: name.slice(0, 80), amount: kind === 'percent' ? Math.min(100, n) : round2(n), type: kind });
  };

  if (Array.isArray(value)) {
    for (const entry of value.slice(0, 50)) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      push(e.label ?? e.name, e.amount ?? e.value, e.type);
    }
    return out;
  }

  if (value && typeof value === 'object') {
    for (const [label, amount] of Object.entries(value as Record<string, unknown>).slice(0, 50)) {
      push(label, amount, 'fixed');
    }
  }
  return out;
}

/** The money one list of entries contributes, given the basic pay. */
export function structureComponents(items: PayrollStructureItem[], basic: number): number {
  const base = Number.isFinite(basic) && basic > 0 ? basic : 0;
  let total = 0;
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !Number.isFinite(item.amount) || item.amount < 0) continue;
    total += item.type === 'percent' ? (base * Math.min(100, item.amount)) / 100 : item.amount;
  }
  return round2(total);
}

/** Allowances and deductions for a whole structure. */
export function structureTotals(structure: PayrollStructureLike): { allowances: number; deductions: number } {
  const basic = Number.isFinite(structure.basic) && structure.basic > 0 ? structure.basic : 0;
  return {
    allowances: structureComponents(structure.allowances, basic),
    deductions: structureComponents(structure.deductions, basic),
  };
}

/**
 * What one month's absences cost.
 *
 * `absentDays` already carries half days as 0.5 (see `absentDaysFrom`).
 * Paid leave never reaches this function as a day.
 */
export function absenceDeduction(basic: number, daysInMonth: number, absentDays: number): number {
  const base = Number.isFinite(basic) && basic > 0 ? basic : 0;
  const days = Number.isFinite(daysInMonth) && daysInMonth > 0 ? daysInMonth : 0;
  const absent = Number.isFinite(absentDays) && absentDays > 0 ? absentDays : 0;
  if (!base || !days || !absent) return 0;
  return round2((base / days) * absent);
}

/** Attendance rows → the day-count the deduction uses. Leave is paid. */
export function absentDaysFrom(rows: Array<{ status?: string | null }>): number {
  let days = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const status = String(row?.status ?? '').toLowerCase();
    if (status === 'absent') days += 1;
    else if (status === 'half') days += 0.5;
  }
  return round2(days);
}

export interface AdvanceLike {
  id: number;
  /** What is still owed on this advance. */
  outstanding: number;
}

/**
 * Spend `available` on the oldest advances first.
 *
 * Returns the amount taken from each advance, in input order, never more than
 * its outstanding balance and never more than `available` in total.
 */
export function allocateAdvances(
  advances: AdvanceLike[],
  available: number
): Array<{ id: number; amount: number }> {
  const cap = Math.max(0, round2(Number.isFinite(available) ? available : 0));
  let left = cap;
  const out: Array<{ id: number; amount: number }> = [];
  for (const advance of Array.isArray(advances) ? advances : []) {
    if (left <= 0) break;
    if (!advance || !Number.isFinite(advance.id)) continue;
    const owed = Math.max(0, round2(Number(advance.outstanding) || 0));
    if (owed <= 0) continue;
    const take = round2(Math.min(owed, left));
    if (take <= 0) continue;
    out.push({ id: advance.id, amount: take });
    left = round2(left - take);
  }
  return out;
}

export interface PayrollLineInput {
  basic: number;
  allowances: number;
  deductions: number;
  commission: number;
  absenceDeduction: number;
  advanceRecovery: number;
}

/** Basic + allowances + commission − deductions − absence − advances. */
export function computeNet(input: PayrollLineInput): number {
  const n = (v: number) => (Number.isFinite(v) ? v : 0);
  return round2(
    n(input.basic) +
      n(input.allowances) +
      n(input.commission) -
      n(input.deductions) -
      n(input.absenceDeduction) -
      n(input.advanceRecovery)
  );
}

/** The pre-advance money a line can pay an advance from (never below 0). */
export function advanceCapacity(input: {
  basic: number;
  allowances: number;
  commission: number;
  deductions: number;
  absenceDeduction: number;
}): number {
  const n = (v: number) => (Number.isFinite(v) ? v : 0);
  return Math.max(
    0,
    round2(
      n(input.basic) +
        n(input.allowances) +
        n(input.commission) -
        n(input.deductions) -
        n(input.absenceDeduction)
    )
  );
}
