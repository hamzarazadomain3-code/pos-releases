import { getDailyStats, listExpenses, listExpiringSoon } from './reports';
import { getProfitabilityService } from './profitability';
import { currentShift } from './shifts';
import { getBreakdown, getCurrentDrawer } from './cashDrawer';
import { getUdhaarAging, getUdhaarPeriodTotals } from './udhaar';
import { listLowStock } from './inventory';
import { getBackupStatus } from './backup';
import { getPeriodCashAndReturns } from './sales';
import { daysBetween } from '../../shared/dashboardMath';
import { expectedDrawerCash } from '../../shared/cashDrawer';
import type { TopProductRow } from '../../shared/types';

/**
 * Phase E — the dashboard's business overview.
 *
 * Every number here comes from an EXISTING service (reports, profitability,
 * cashDrawer, udhaar, inventory, backup). This file only orchestrates them,
 * so the dashboard can never disagree with the report it links to.
 *
 * The renderer asks for ONE payload instead of a dozen IPC round-trips, which
 * is what keeps the dashboard fast on a large shop database.
 */

export interface DashboardMetric {
  /** The value for the selected period. */
  value: number;
  /** The same metric for the previous period (null when it is not comparable). */
  previous: number | null;
  /**
   * The % change against the previous period. `null` means "no comparison"
   * (the previous period was zero) — the UI shows "N/A", never Infinity.
   */
  change: number | null;
}

export interface DashboardCashDrawer {
  /** The shift the drawer belongs to (null when no shift is open). */
  shiftId: number | null;
  /** The cash counted into the drawer when it was opened. */
  opening: number;
  /** Cash sales in the open shift. */
  cashSales: number;
  /** Cash refunds paid out of the drawer in the open shift. */
  refunds: number;
  /** Cash expenses paid out of the drawer in the open shift. */
  cashExpenses: number;
  /** The ONE shared expected-cash formula (opening + all cash in - all cash out). */
  expected: number;
  /** The drawer's own variance (counted - expected); null while it is open. */
  variance: number | null;
  isOpen: boolean;
}

export interface DashboardBackupHealth {
  enabled: boolean;
  lastBackup: string | null;
  nextRun: string | null;
  passphraseSet: boolean;
}

export interface DashboardMetrics {
  range: {
    from: string;
    to: string;
    prevFrom: string;
    prevTo: string;
    days: number;
  };
  branchId: number | null;
  sales: DashboardMetric;
  bills: DashboardMetric;
  avgBill: DashboardMetric;
  grossProfit: DashboardMetric;
  expenses: DashboardMetric;
  udhaarGiven: DashboardMetric;
  udhaarReceived: DashboardMetric;
  /** The total of the returned bills in the period (a negative number). */
  saleReturns: number;
  /** The cash collected in the period (the cash payment rows). */
  cashCollected: number;
  /** Top 5 products of the selected period (qty + revenue). */
  topProducts: TopProductRow[];
  /** Cash in the open drawer. */
  drawer: DashboardCashDrawer;
  /** Total the customers owe the shop (all time). */
  udhaarDue: number;
  /** The part of `udhaarDue` that is past its due date. */
  udhaarOverdue: number;
  lowStock: number;
  expiring30: number;
  expiring60: number;
  backup: DashboardBackupHealth;
  /** How long the payload took to build (ms) — the performance self-check. */
  tookMs: number;
}

export interface DashboardMetricsOptions {
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  /** `null` = the whole shop. */
  branchId?: number | null;
}

function metric(value: number, previous: number | null): DashboardMetric {
  const v = Number.isFinite(value) ? value : 0;
  if (previous == null) return { value: v, previous: null, change: null };
  const p = Number.isFinite(previous) ? previous : 0;
  const change = p === 0 ? null : Math.round(((v - p) / Math.abs(p)) * 1000) / 10;
  return { value: v, previous: p, change };
}

function sumExpenses(from: string, to: string): number {
  const rows = listExpenses(from, to);
  return rows.reduce((sum, row) => sum + (Number(row?.amount) || 0), 0);
}

/**
 * The profit aggregate for a period.
 *
 * ONE query answers BOTH the "Gross profit" card and the "Top 5 products"
 * card: the profitability service groups the sale lines by product (the very
 * same grouping `reports.getTopProducts` runs), so the dashboard reads the
 * total gross profit and the five best sellers out of that one result
 * instead of paying for a second join over the same rows.
 */
function profitRowsFor(
  from: string,
  to: string,
  branchId: number | null
): { grossProfit: number; topProducts: TopProductRow[] } {
  const rows = getProfitabilityService().getRangeProfitability(from, to, branchId);
  const grossProfit = rows.reduce((sum, row) => sum + (Number(row?.gross_profit) || 0), 0);
  const topProducts = [...rows]
    .sort((a, b) => (Number(b?.units_sold) || 0) - (Number(a?.units_sold) || 0))
    .slice(0, 5)
    .map((row) => ({
      id: Number(row?.product_id) || 0,
      name: String(row?.product_name ?? ''),
      qty_sold: Number(row?.units_sold) || 0,
      revenue: Number(row?.revenue) || 0,
    }));
  return { grossProfit, topProducts };
}

function drawerState(): DashboardCashDrawer {
  const shift = currentShift();
  if (!shift) {
    return { shiftId: null, opening: 0, cashSales: 0, refunds: 0, cashExpenses: 0, expected: 0, variance: null, isOpen: false };
  }
  const session = getCurrentDrawer(shift.id);
  if (!session) {
    return { shiftId: shift.id, opening: 0, cashSales: 0, refunds: 0, cashExpenses: 0, expected: 0, variance: null, isOpen: false };
  }
  const breakdown = getBreakdown(shift.id);
  const expected = expectedDrawerCash(Number(session.opening_cash) || 0, breakdown);
  return {
    shiftId: shift.id,
    opening: Number(session.opening_cash) || 0,
    cashSales: Number(breakdown.cash_sales) || 0,
    refunds: Number(breakdown.refunds) || 0,
    cashExpenses: Number(breakdown.cash_expenses) || 0,
    expected,
    variance: session.closing_cash == null ? null : Number(session.variance) || 0,
    isOpen: true,
  };
}

/**
 * Build the whole dashboard payload.
 *
 * The previous period is only computed for the metrics where a comparison
 * makes sense (sales, bills, average bill, gross profit, expenses, udhaar
 * given/received). The stock/drawer cards are a "right now" reading, so they
 * carry no comparison.
 */
export function getDashboardMetrics(options: DashboardMetricsOptions): DashboardMetrics {
  const started = Date.now();
  const branchId = options.branchId ?? null;
  const rangeOptions = { branchId };

  const stats = getDailyStats(options.from, options.to, rangeOptions);
  const prevStats = getDailyStats(options.prevFrom, options.prevTo, rangeOptions);

  const profit = profitRowsFor(options.from, options.to, branchId);
  const prevProfit = profitRowsFor(options.prevFrom, options.prevTo, branchId);

  const expenses = sumExpenses(options.from, options.to);
  const prevExpenses = sumExpenses(options.prevFrom, options.prevTo);

  const udhaar = getUdhaarPeriodTotals(options.from, options.to);
  const prevUdhaar = getUdhaarPeriodTotals(options.prevFrom, options.prevTo);

  const periodCash = getPeriodCashAndReturns(options.from, options.to);

  const aging = getUdhaarAging();
  const buckets = aging?.totals;  const overdue =
    (Number(buckets?.d1_30) || 0) +
    (Number(buckets?.d31_60) || 0) +
    (Number(buckets?.d61_90) || 0) +
    (Number(buckets?.d90_plus) || 0);

  const backup = getBackupStatus();

  return {
    range: {
      from: options.from,
      to: options.to,
      prevFrom: options.prevFrom,
      prevTo: options.prevTo,
      days: daysBetween(options.from, options.to),
    },
    branchId,
    sales: metric(stats.total_sales, prevStats.total_sales),
    bills: metric(stats.bill_count, prevStats.bill_count),
    avgBill: metric(stats.avg_bill, prevStats.avg_bill),
    grossProfit: metric(profit.grossProfit, prevProfit.grossProfit),
    expenses: metric(expenses, prevExpenses),
    udhaarGiven: metric(udhaar.given, prevUdhaar.given),
    udhaarReceived: metric(udhaar.received, prevUdhaar.received),
    saleReturns: periodCash.returned,
    cashCollected: periodCash.cash,
    topProducts: profit.topProducts,
    drawer: drawerState(),
    udhaarDue: Number(buckets?.total) || 0,
    udhaarOverdue: overdue,
    lowStock: listLowStock().length,
    expiring30: listExpiringSoon(30).length,
    expiring60: listExpiringSoon(60).length,
    backup: {
      enabled: backup.enabled,
      lastBackup: backup.lastBackup,
      nextRun: backup.nextRun,
      passphraseSet: backup.passphraseSet,
    },
    tookMs: Date.now() - started,
  };
}
