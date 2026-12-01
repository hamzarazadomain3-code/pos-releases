/**
 * Phase B — the ONE reorder formula (pure, dependency-free).
 *
 * The service (`src/main/services/reorder.ts`) feeds it database numbers;
 * the screen only displays the result. Keeping the maths here means the
 * tests exercise the exact function production uses, with no DB or Electron.
 *
 * Definitions (all in BASE stock units — piece / kg / litre):
 *
 *   avg_daily      = units sold over the window / window days (returns excluded)
 *   usable_stock   = stock − stock that expires before new stock can arrive
 *   reorder_point  = avg_daily × (lead_time + safety_days)
 *   target_stock   = avg_daily × (lead_time + cover_days)
 *   suggested_qty  = max(0, target_stock − usable_stock − on_order)
 *                    rounded UP to the purchase pack, when the product has one
 *
 * "No sales history" suggests nothing (0) but still exposes `below_min_stock`
 * so the shop can see a product that is under its manual minimum.
 */

export type ReorderReason = 'below_reorder' | 'no_data' | 'negative' | 'expiring_soon' | 'ok';

export interface ReorderMathInput {
  stock_qty: number;
  on_order_qty: number;
  avg_daily_sales: number;
  lead_time_days: number;
  safety_days: number;
  cover_days: number;
  /** Stock in batches expiring before the lead time ends. */
  expiring_qty?: number;
  /** The product's manual minimum (products.min_stock_level). */
  min_stock_level?: number;
  /** Base units in ONE purchase pack (0/1/null = no pack rounding). */
  pack_size?: number | null;
}

export interface ReorderMathResult {
  usable_stock: number;
  reorder_point: number;
  target_stock: number;
  suggested_qty: number;
  days_left: number | null;
  needs_reorder: boolean;
  below_min_stock: boolean;
  reason: ReorderReason;
  expiring_qty: number;
}

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp0(n: number): number {
  return n > 0 ? n : 0;
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/**
 * Ceil to a whole base unit, then up to the next pack multiple.
 * `pack_size <= 1` means "no pack" (a piece stays a piece).
 */
export function roundUpToPack(qty: number, packSize?: number | null): number {
  const value = clamp0(num(qty));
  if (value <= 0) return 0;
  const pack = num(packSize, 1);
  if (pack <= 1) return Math.ceil(value - 1e-9);
  return Math.ceil((value - 1e-9) / pack) * pack;
}

export function computeReorder(input: ReorderMathInput): ReorderMathResult {
  const stock = num(input.stock_qty);
  const onOrder = clamp0(num(input.on_order_qty));
  const avgDaily = clamp0(num(input.avg_daily_sales));
  const leadDays = clamp0(num(input.lead_time_days));
  const safetyDays = clamp0(num(input.safety_days));
  const coverDays = clamp0(num(input.cover_days));
  const minStock = clamp0(num(input.min_stock_level));

  // Only stock that actually exists can be "removed" by expiry. A negative
  // stock row keeps its negative value out of the usable figure.
  const expiring = Math.min(clamp0(num(input.expiring_qty)), clamp0(stock));
  const usableStock = clamp0(stock - expiring);

  const reorderPoint = avgDaily * (leadDays + safetyDays);
  const targetStock = avgDaily * (leadDays + coverDays);
  const rawQty = targetStock - usableStock - onOrder;

  const suggestedQty = avgDaily > 0 ? roundUpToPack(rawQty, input.pack_size) : 0;
  const daysLeft = avgDaily > 0 ? usableStock / avgDaily : null;

  const belowMinStock = minStock > 0 && stock + onOrder <= minStock;
  const needsReorder = suggestedQty > 0 || belowMinStock;

  let reason: ReorderReason = 'ok';
  if (avgDaily <= 0) reason = 'no_data';
  else if (stock < 0) reason = 'negative';
  else if (suggestedQty > 0 && expiring > 0) reason = 'expiring_soon';
  else if (suggestedQty > 0 || belowMinStock) reason = 'below_reorder';

  return {
    usable_stock: round(usableStock, 3),
    reorder_point: round(reorderPoint, 3),
    target_stock: round(targetStock, 3),
    suggested_qty: round(suggestedQty, 3),
    days_left: daysLeft === null ? null : round(daysLeft, 1),
    needs_reorder: needsReorder,
    below_min_stock: belowMinStock,
    reason,
    expiring_qty: round(expiring, 3),
  };
}
