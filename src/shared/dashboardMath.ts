/**
 * Pure dashboard arithmetic.
 *
 * These three numbers were previously computed inline from the wrong sources
 * (`Total Payable` and `Total Receivable` both summed customer balances, and
 * `Sale Return` summed every sale instead of only returns). Keeping the maths
 * here makes the correction testable without booting Electron.
 */
export interface BalanceRow {
  balance?: unknown;
}

export interface SaleRow {
  status?: unknown;
  total_amount?: unknown;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Amount the shop owes suppliers (only positive balances are outstanding). */
export function sumPayables(rows: BalanceRow[]): number {
  return (Array.isArray(rows) ? rows : []).reduce(
    (sum, row) => sum + Math.max(0, num(row?.balance)),
    0
  );
}

/** Amount customers owe the shop. */
export function sumReceivables(rows: BalanceRow[]): number {
  return (Array.isArray(rows) ? rows : []).reduce(
    (sum, row) => sum + Math.max(0, num(row?.balance)),
    0
  );
}

/**
 * Refunds are stored as their own negative sale (`status = 'returned'`) and are
 * excluded from `sales.list()` by default. When they are included, sum their
 * absolute value — never the absolute value of ordinary revenue.
 */
export function sumSaleReturns(rows: SaleRow[]): number {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row?.status === 'returned' || num(row?.total_amount) < 0)
    .reduce((sum, row) => sum + Math.abs(num(row?.total_amount)), 0);
}

/** Cash collected today from completed sales (payments recorded as cash). */
export function sumCashCollected(rows: SaleRow[]): number {
  return (Array.isArray(rows) ? rows : []).reduce(
    (sum, row) => sum + num(row?.total_amount),
    0
  );
}

/* ──────────────────────────────────────────────────────────────
   Phase E — the dashboard date range + the % change maths.
   Pure, so the suite can pin them without booting Electron.
   ────────────────────────────────────────────────────────────── */

export type DashboardRangeKey = 'today' | '7d' | '30d' | 'custom';

export interface DashboardRange {
  key: DashboardRangeKey;
  /** Inclusive first day (YYYY-MM-DD). */
  from: string;
  /** Inclusive last day (YYYY-MM-DD). */
  to: string;
  /** The equally long period immediately BEFORE this one. */
  prevFrom: string;
  prevTo: string;
  /** How many days this range covers (at least 1). */
  days: number;
}

/** A calendar day as YYYY-MM-DD, using UTC maths on a plain date string. */
function shiftDay(day: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() + delta);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** Whole days between two YYYY-MM-DD strings (b − a). */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 1;
  return Math.max(1, Math.floor((b - a) / 86400000) + 1);
}

/**
 * Resolve a dashboard range (and its previous period) from the selected key.
 *
 * `today` is the business day, `7d`/`30d` end today and start N-1 days earlier,
 * and `custom` uses the owner's own dates. The previous period is always the
 * same number of days immediately before the range, so the % change compares
 * like with like.
 */
export function resolveDashboardRange(
  key: DashboardRangeKey,
  today: string,
  customFrom?: string,
  customTo?: string
): DashboardRange {
  const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

  let from = today;
  let to = today;
  if (key === '7d') from = shiftDay(today, -6);
  else if (key === '30d') from = shiftDay(today, -29);
  else if (key === 'custom') {
    if (isDay(customFrom) && isDay(customTo)) {
      from = customFrom <= customTo ? customFrom : customTo;
      to = customFrom <= customTo ? customTo : customFrom;
    }
  }

  const days = daysBetween(from, to);
  return {
    key,
    from,
    to,
    prevFrom: shiftDay(from, -days),
    prevTo: shiftDay(from, -1),
    days,
  };
}

/**
 * The % change between two periods.
 *
 * `null` means "no comparison is possible" — the previous period was zero, so
 * the percentage would be infinite (or a division by zero). The UI shows "N/A"
 * for that, never `Infinity%` and never a fake 100%.
 */
export function percentChange(current: number, previous: number): number | null {
  const c = num(current);
  const p = num(previous);
  if (p === 0) return null;
  const change = ((c - p) / Math.abs(p)) * 100;
  if (!Number.isFinite(change)) return null;
  return Math.round(change * 10) / 10;
}
