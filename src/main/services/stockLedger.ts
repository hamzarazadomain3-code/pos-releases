import { getDb } from '../db';
import { roundStock } from './inventory';

/**
 * Stock Transaction ledger — per-item stock movement history with a running
 * balance and 8 KPI cards (Phase 6, M6.B).
 *
 * The ledger reads the ONE stock ledger table (`stock_movements`) and classifies
 * every movement into a bucket. Buckets (the same labels the Billten toolkit
 * shows):
 *
 *   opening          — the stock on hand BEFORE the first movement in range
 *   purchase         — stock IN from a purchase/import   (ref_type = 'purchase', qty >= 0)
 *   purchase_return  — stock OUT back to a supplier       (future M6.C writes a
 *                      negative qty with ref_type 'purchase'; nothing writes it
 *                      today, so the bucket is 0 and honest)
 *   sale             — stock OUT for a sale (ref_type = 'sale', qty < 0)
 *   sale_return      — customer return restocking the shelf (ref_type = 'return', qty > 0)
 *   adjustment_plus  — manual / audit / amend stock-IN  (everything else, qty > 0)
 *   adjustment_minus — manual / audit / amend stock-OUT (everything else, qty < 0)
 *   current          — the running balance after the last movement in range
 *
 * The running balance is computed in base units (every writer stores base units
 * in `change_qty`), so `current` equals the product's `stock_qty` whenever the
 * ledger has the product's whole history (`products.stock_qty` seeds the opening
 * otherwise).
 *
 * Cross-screen rule (Phase 0.4): every number here comes from the same
 * `stock_movements` rows the Inventory screen's movements list reads, so the
 * totals can never disagree with the Inventory screen.
 */

export interface StockLedgerRow {
  id: number;
  date: string;
  reason: string | null;
  ref_type: string | null;
  ref_id: number | null;
  change_qty: number;
  balance: number;
  user_id: number | null;
  branch_id: number | null;
  user_name?: string | null;
  branch_name?: string | null;
}

export type LedgerType =
  | 'opening'
  | 'purchase'
  | 'purchase_return'
  | 'sale'
  | 'sale_return'
  | 'adjustment_plus'
  | 'adjustment_minus'
  | 'current';

export interface StockLedgerKpis {
  opening: number;
  purchase: number;
  purchase_return: number;
  sale: number;
  sale_return: number;
  adjustment_plus: number;
  adjustment_minus: number;
  current: number;
}

export const ALL_LEDGER_TYPES: LedgerType[] = [
  'opening',
  'purchase',
  'purchase_return',
  'sale',
  'sale_return',
  'adjustment_plus',
  'adjustment_minus',
  'current',
];

export interface StockLedgerQuery {
  productId: number;
  from?: string | null; // ISO date (YYYY-MM-DD), inclusive
  to?: string | null;   // ISO date, inclusive
  types?: LedgerType[] | null; // empty/null = all
  page?: number;
  pageSize?: number;
}

export interface StockLedgerResult {
  rows: StockLedgerRow[];
  kpis: StockLedgerKpis;
  total: number;
  page: number;
  pageSize: number;
}

const PAGE_SIZE_DEFAULT = 100;
const PAGE_SIZE_MAX = 500;

/** Map a movement's ref_type + sign to a ledger bucket. */
export function bucketFor(refType: string | null, changeQty: number): LedgerType | null {
  const q = Number(changeQty) || 0;
  switch (refType) {
    case 'purchase':
      return q >= 0 ? 'purchase' : 'purchase_return';
    case 'sale':
      return q < 0 ? 'sale' : q > 0 ? 'sale_return' : null;
    case 'return':
      return q > 0 ? 'sale_return' : q < 0 ? 'sale' : null;
    default:
      return q > 0 ? 'adjustment_plus' : q < 0 ? 'adjustment_minus' : null;
  }
}

function clampPage(page: unknown, pageSize: unknown): { page: number; pageSize: number } {
  const p = Number.isInteger(page) && (page as number) > 0 ? (page as number) : 1;
  const ps = Number.isInteger(pageSize) && (pageSize as number) > 0 ? (pageSize as number) : PAGE_SIZE_DEFAULT;
  return { page: p, pageSize: Math.min(ps, PAGE_SIZE_MAX) };
}

function toDateParam(value?: string | null): string | null {
  return value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

/**
 * The stock on hand before the range's first row.
 *
 *   - `from` given AND the ledger has rows before `from` → the ledger's own
 *     running total before `from` (accurate).
 *   - the ledger has NO history before `from` (a product whose early life
 *     predates `stock_movements`) → seed the opening from `products.stock_qty`
 *     minus everything from `from` onward, so `current` lands exactly on the
 *     product's stock and the cross-screen rule holds.
 */
function openingBalance(db: ReturnType<typeof getDb>, productId: number, from?: string | null): number {
  const beforeRows = from
    ? (db
        .prepare(
          `SELECT COUNT(*) AS c, COALESCE(SUM(change_qty), 0) AS s
             FROM stock_movements
            WHERE product_id = ? AND date(created_at) < date(?)`
        )
        .get(productId, from) as { c: number; s: number })
    : { c: 0, s: 0 };

  if (from && beforeRows.c === 0) {
    const product = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(productId) as
      | { stock_qty: number }
      | undefined;
    if (!product) return 0;
    const fromSum = (db
      .prepare(
        `SELECT COALESCE(SUM(change_qty), 0) AS s FROM stock_movements
          WHERE product_id = ? AND date(created_at) >= date(?)`
      )
      .get(productId, from) as { s: number }).s;
    return roundStock((Number(product.stock_qty) || 0) - (Number(fromSum) || 0));
  }
  return roundStream(beforeRows.s);
}

function roundStream(n: number): number {
  return Number.isFinite(n) ? roundStock(n) : 0;
}

function computeKpis(rows: StockLedgerRow[], opening: number): StockLedgerKpis {
  const k: StockLedgerKpis = {
    opening: roundStock(opening),
    purchase: 0,
    purchase_return: 0,
    sale: 0,
    sale_return: 0,
    adjustment_plus: 0,
    adjustment_minus: 0,
    current: roundStock(opening),
  };
  for (const r of rows) {
    const b = bucketFor(r.ref_type, r.change_qty);
    const q = roundStock(r.change_qty);
    if (b) k[b] = roundStock(k[b] + (b === 'opening' || b === 'current' ? 0 : q));
    k.current = roundStock(k.current + q);
  }
  return k;
}

export function getStockLedger(query: StockLedgerQuery): StockLedgerResult {
  const db = getDb();
  const productId = Number(query.productId);
  if (!Number.isFinite(productId) || productId <= 0) {
    throw new Error('A valid product is required for the stock ledger');
  }
  const { page, pageSize } = clampPage(query.page, query.pageSize);
  const from = toDateParam(query.from);
  const to = toDateParam(query.to);
  const types = Array.isArray(query.types) && query.types.length ? (query.types as LedgerType[]) : null;

  const where: string[] = ['m.product_id = ?'];
  const params: Array<string | number> = [productId];
  if (from) {
    where.push('date(m.created_at) >= date(?)');
    params.push(from);
  }
  if (to) {
    where.push('date(m.created_at) <= date(?)');
    params.push(to);
  }

  const base = `FROM stock_movements m
    LEFT JOIN users u ON u.id = m.user_id
    LEFT JOIN branches b ON b.id = m.branch_id
    WHERE ${where.join(' AND ')}`;

  const orderRows = db
    .prepare(
      `SELECT m.id, m.created_at AS date, m.reason, m.ref_type, m.ref_id,
              m.change_qty, m.user_id, m.branch_id,
              u.username AS user_name, b.name AS branch_name
       ${base} ORDER BY date(m.created_at) ASC, m.id ASC`
    )
    .all(...params) as unknown as StockLedgerRow[];

  // Running balance over the FULL range (unfiltered) so a type-chip filter never
  // corrupts the balances of the rows it hides.
  const opening = openingBalance(db, productId, from);
  let running = opening;
  const balanced: StockLedgerRow[] = orderRows.map((r) => {
    running = roundStock(running + (Number(r.change_qty) || 0));
    return {
      ...r,
      change_qty: roundStock(r.change_qty),
      balance: running,
      date: r.date || '',
    };
  });

  const kpis = computeKpis(balanced, opening);

  let rows = balanced;
  if (types) {
    const want = new Set(types);
    rows = balanced.filter((r) => {
      const b = bucketFor(r.ref_type, r.change_qty);
      return b !== null && want.has(b);
    });
  }

  const totalRows = rows.length;
  const start = (page - 1) * pageSize;
  const paged = rows.slice(start, start + pageSize);

  return { rows: paged, kpis, total: totalRows, page, pageSize };
}

export const stockLedgerService = {
  get: getStockLedger,
  bucketFor,
};
