/**
 * Phase B — Smart Reorder (purchase suggestions).
 *
 * Answers one question: "what should I order now, and from whom?"
 *
 * It does NOT invent a second purchase system. The aggregated numbers come
 * from the existing tables and a confirmed suggestion is created by the
 * existing `createPurchaseOrder()` service (so validation, permissions,
 * supplier balance handling and the activity log stay in one place).
 *
 * Formula: `src/shared/reorderMath.ts` (pure, tested without a DB).
 */

import { getDb } from '../db';
import { getAdminSetting, setAdminSetting } from './admin';
import { requirePurchasePermission } from './purchasePermission';
import {
  createPurchaseOrder,
  currentBranchId,
  RECEIVED_QTY_SQL,
  type PurchaseLineInput,
} from './purchases';
import { computeReorder } from '../../shared/reorderMath';
import type {
  ReorderCreateResult,
  ReorderListOptions,
  ReorderSettings,
  ReorderSuggestion,
} from '../../shared/types';

const SETTING_KEYS: Record<keyof ReorderSettings, string> = {
  window_days: 'reorder_window_days',
  safety_days: 'reorder_safety_days',
  cover_days: 'reorder_cover_days',
  default_lead_days: 'reorder_default_lead_days',
  scope_branch: 'reorder_scope_branch',
  scope_warehouse: 'reorder_scope_warehouse',
};

const SETTING_RANGE: Record<keyof ReorderSettings, [number, number]> = {
  window_days: [1, 365],
  safety_days: [0, 365],
  cover_days: [0, 365],
  default_lead_days: [0, 365],
  scope_branch: [0, 1],
  scope_warehouse: [0, 1],
};

function readIntSetting(key: keyof ReorderSettings, fallback: number): number {
  const raw = getAdminSetting(SETTING_KEYS[key]);
  if (raw === null || String(raw).trim() === '') return fallback;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  const [min, max] = SETTING_RANGE[key];
  return Math.min(max, Math.max(min, n));
}

export function getReorderSettings(): ReorderSettings {
  return {
    window_days: readIntSetting('window_days', 30),
    safety_days: readIntSetting('safety_days', 7),
    cover_days: readIntSetting('cover_days', 14),
    default_lead_days: readIntSetting('default_lead_days', 7),
    // OFF by default: the suggestions stay shop-wide, exactly like the
    // purchase-order list. A multi-branch shop can turn it on.
    scope_branch: readIntSetting('scope_branch', 0) === 1,
    // OFF by default: the stock is the shop-wide rollup (`products.stock_qty`).
    scope_warehouse: readIntSetting('scope_warehouse', 0) === 1,
  };
}

/** Owner-only (setAdminSetting enforces the role). */
export function setReorderSettings(patch: Partial<ReorderSettings>): ReorderSettings {
  for (const key of Object.keys(patch) as (keyof ReorderSettings)[]) {
    if (patch[key] === undefined) continue;
    const range = SETTING_RANGE[key];
    if (!range) continue; // ignore an unknown key from an IPC caller
    const value = Number(patch[key]);
    const [min, max] = range;
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(`${key} must be a whole number between ${min} and ${max}`);
    }
    setAdminSetting(SETTING_KEYS[key], String(value));
  }
  return getReorderSettings();
}

/**
 * The branch the suggestions are scoped to, or null for the whole shop.
 *
 * The scope only happens when the owner turned the setting ON **and** a
 * branch is selected. A shop with one branch (or a shop that never picked a
 * branch) therefore keeps the shop-wide numbers it has today.
 */
export function reorderScopeBranchId(settings = getReorderSettings()): number | null {
  if (!settings.scope_branch) return null;
  return currentBranchId();
}

function startOfTodayMs(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Batches that expire before the lead time ends cannot cover the demand the
 * new order is meant to cover, so they are subtracted from usable stock.
 * An unreadable expiry date is treated as "never expires" — the same rule the
 * rest of the app uses (`src/shared/expiry.ts`).
 */
function expiringBeforeArrival(
  batches: { product_id: number; quantity: number; expiry_date: string }[],
  leadDaysByProduct: Map<number, number>
): Map<number, number> {
  const out = new Map<number, number>();
  const today = startOfTodayMs();
  for (const batch of batches) {
    const lead = leadDaysByProduct.get(Number(batch.product_id));
    if (lead === undefined) continue;
    const raw = String(batch.expiry_date ?? '').slice(0, 10);
    const at = Date.parse(`${raw}T00:00:00`);
    if (!Number.isFinite(at)) continue;
    const daysLeft = Math.floor((at - today) / 86_400_000);
    if (daysLeft > lead) continue;
    const qty = Number(batch.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    out.set(Number(batch.product_id), (out.get(Number(batch.product_id)) ?? 0) + qty);
  }
  return out;
}

interface ProductRow {
  product_id: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  category_id: number | null;
  category_name: string | null;
  stock_qty: number;
  min_stock_level: number;
  reorder_qty: number | null;
  cost_price: number;
  sale_price: number;
  supplier_id: number | null;
  supplier_name: string | null;
  product_lead_time_days: number | null;
  supplier_lead_time_days: number | null;
  last_cost: number | null;
}

export function listReorderSuggestions(opts: ReorderListOptions = {}): ReorderSuggestion[] {
  requirePurchasePermission('view reorder suggestions');

  const db = getDb();
  const settings = getReorderSettings();
  const windowDays = Math.min(
    365,
    Math.max(1, Math.round(Number(opts.windowDays ?? settings.window_days)) || settings.window_days)
  );
  // The branch scope (opt-in): null = the whole shop.
  const scopeBranchId = reorderScopeBranchId(settings);
  // The warehouse scope (opt-in): null = the shop-wide stock rollup.
  const scopeWarehouseId =
    settings.scope_warehouse && Number(opts.warehouseId ?? 0) > 0 ? Number(opts.warehouseId) : null;

  /**
   * The stock figure the formula runs on.
   *
   * Without a warehouse scope this is `products.stock_qty` — the rollup the
   * whole app uses. With a warehouse scope it is THAT warehouse's own stock.
   *
   * A product that is not warehouse-managed at all (it has no
   * `product_warehouse_stock` row for ANY warehouse) keeps its normal stock:
   * reading 0 for it would tell the owner to order a product that is plainly
   * on the shelf. A product that IS warehouse-managed but sits in another
   * warehouse really has 0 here.
   */
  const stockSql = scopeWarehouseId
    ? `COALESCE(
         (SELECT pws.qty FROM product_warehouse_stock pws
           WHERE pws.product_id = p.id AND pws.warehouse_id = ?),
         CASE WHEN EXISTS (SELECT 1 FROM product_warehouse_stock x WHERE x.product_id = p.id)
              THEN 0 ELSE COALESCE(p.stock_qty, 0) END)`
    : 'COALESCE(p.stock_qty, 0)';

  const products = db
    .prepare(
      `SELECT p.id AS product_id, p.name, p.sku, p.barcode,
              p.category_id, c.name AS category_name,
              ${stockSql} AS stock_qty,
              COALESCE(p.min_stock_level, 0) AS min_stock_level,
              p.reorder_qty,
              COALESCE(p.cost_price, 0) AS cost_price,
              COALESCE(p.sale_price, 0) AS sale_price,
              p.last_supplier_id AS supplier_id,
              s.name AS supplier_name,
              p.lead_time_days AS product_lead_time_days,
              s.lead_time_days AS supplier_lead_time_days,
              (SELECT h.unit_cost FROM purchase_price_history h
                WHERE h.product_id = p.id ORDER BY h.id DESC LIMIT 1) AS last_cost
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN suppliers s ON s.id = p.last_supplier_id
       WHERE COALESCE(p.active, 1) = 1 AND COALESCE(p.is_test, 0) = 0
       ORDER BY p.name COLLATE NOCASE`
    )
    .all(...(scopeWarehouseId ? [scopeWarehouseId] : [])) as unknown as ProductRow[];

  const soldRows = db
    .prepare(
      `SELECT si.product_id, SUM(si.qty) AS qty
       FROM sale_items si
       JOIN sales sa ON sa.id = si.sale_id
       WHERE sa.status = 'completed' AND sa.created_at >= datetime('now', ?)
         AND (? IS NULL OR sa.branch_id = ?)
       GROUP BY si.product_id`
    )
    .all(`-${windowDays} days`, scopeBranchId, scopeBranchId) as unknown as {
    product_id: number;
    qty: number;
  }[];
  const sold = new Map<number, number>(
    soldRows.map((r) => [Number(r.product_id), Number(r.qty) || 0])
  );

  // A draft PO is already "on order" — it must not be suggested twice.
  const onOrderRows = db
    .prepare(
      `SELECT i.product_id, SUM(MAX(0, i.qty - (${RECEIVED_QTY_SQL}))) AS qty
       FROM purchase_items i
       JOIN purchase_orders o ON o.id = i.purchase_order_id
       WHERE o.status IN ('pending', 'ordered', 'draft', 'partial')
         AND (? IS NULL OR o.branch_id = ?)
       GROUP BY i.product_id`
    )
    .all(scopeBranchId, scopeBranchId) as unknown as { product_id: number; qty: number }[];
  const onOrder = new Map<number, number>(
    onOrderRows.map((r) => [Number(r.product_id), Math.max(0, Number(r.qty) || 0)])
  );

  // The largest non-base purchase unit is the pack ("box of 12" → 12).
  const packRows = db
    .prepare(
      `SELECT product_id, MAX(quantity_in_base_units) AS pack_size
       FROM product_units
       WHERE COALESCE(is_base, 0) = 0 AND quantity_in_base_units > 1
       GROUP BY product_id`
    )
    .all() as unknown as { product_id: number; pack_size: number }[];
  const packs = new Map<number, number>(
    packRows.map((r) => [Number(r.product_id), Number(r.pack_size) || 1])
  );

  const leadByProduct = new Map<number, number>();
  for (const p of products) {
    const own = Number(p.product_lead_time_days);
    const supplier = Number(p.supplier_lead_time_days);
    const lead =
      p.product_lead_time_days !== null && Number.isFinite(own) && own >= 0
        ? own
        : p.supplier_lead_time_days !== null && Number.isFinite(supplier) && supplier >= 0
          ? supplier
          : settings.default_lead_days;
    leadByProduct.set(Number(p.product_id), Math.max(0, Math.round(lead)));
  }

  const batches = db
    .prepare(
      `SELECT product_id, quantity, expiry_date
       FROM product_batches
       WHERE COALESCE(quantity, 0) > 0 AND expiry_date IS NOT NULL AND expiry_date <> ''`
    )
    .all() as unknown as { product_id: number; quantity: number; expiry_date: string }[];
  const expiring = expiringBeforeArrival(batches, leadByProduct);

  const search = String(opts.search ?? '').trim().toLowerCase();
  const supplierFilter = Number(opts.supplierId);
  const limit = Math.min(2000, Math.max(1, Math.round(Number(opts.limit ?? 500)) || 500));

  const out: ReorderSuggestion[] = [];
  for (const p of products) {
    const productId = Number(p.product_id);
    if (Number.isFinite(supplierFilter) && supplierFilter > 0 && Number(p.supplier_id) !== supplierFilter) {
      continue;
    }
    if (search) {
      const haystack = `${p.name ?? ''} ${p.sku ?? ''} ${p.barcode ?? ''}`.toLowerCase();
      if (!haystack.includes(search)) continue;
    }

    const stock = Number(p.stock_qty) || 0;
    const avgDaily = (sold.get(productId) ?? 0) / windowDays;
    const leadDays = leadByProduct.get(productId) ?? settings.default_lead_days;

    const math = computeReorder({
      stock_qty: stock,
      on_order_qty: onOrder.get(productId) ?? 0,
      avg_daily_sales: avgDaily,
      lead_time_days: leadDays,
      safety_days: settings.safety_days,
      cover_days: settings.cover_days,
      expiring_qty: expiring.get(productId) ?? 0,
      min_stock_level: Number(p.min_stock_level) || 0,
      pack_size: packs.get(productId) ?? 1,
    });

    if (opts.onlyBelow && !math.needs_reorder) continue;

    out.push({
      product_id: productId,
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
      category_id: p.category_id === null ? null : Number(p.category_id),
      category_name: p.category_name,
      supplier_id: p.supplier_id === null ? null : Number(p.supplier_id),
      supplier_name: p.supplier_name,
      stock_qty: stock,
      on_order_qty: Math.round((onOrder.get(productId) ?? 0) * 1000) / 1000,
      avg_daily_sales: Math.round(avgDaily * 1000) / 1000,
      days_left: math.days_left,
      reorder_point: math.reorder_point,
      target_stock: math.target_stock,
      suggested_qty: math.suggested_qty,
      min_stock_level: Number(p.min_stock_level) || 0,
      reorder_qty: p.reorder_qty === null ? null : Number(p.reorder_qty),
      last_cost: Number(p.last_cost ?? p.cost_price ?? 0) || 0,
      sale_price: Number(p.sale_price) || 0,
      lead_time_days: leadDays,
      expiring_qty: math.expiring_qty,
      reason: math.reason,
      needs_reorder: math.needs_reorder,
      below_min_stock: math.below_min_stock,
    });
  }

  out.sort((a, b) => {
    if (a.needs_reorder !== b.needs_reorder) return a.needs_reorder ? -1 : 1;
    if (b.suggested_qty !== a.suggested_qty) return b.suggested_qty - a.suggested_qty;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return out.slice(0, limit);
}

/** The dashboard widget's number: products whose formula suggests a purchase. */
export function countReorderSuggestions(): number {
  return listReorderSuggestions({ onlyBelow: true, limit: 2000 }).filter(
    (r) => r.suggested_qty > 0
  ).length;
}

interface CreateInput {
  product_id: number;
  qty: number;
}

interface CreateOptions {
  /** Draft by default — the owner reviews the PO before sending it. */
  status?: 'draft' | 'ordered';
}

/**
 * Group the selected suggestions by supplier and create one purchase order
 * per supplier, through the EXISTING `createPurchaseOrder()` service.
 */
export function createReorderPurchaseOrders(
  items: CreateInput[],
  opts: CreateOptions = {}
): ReorderCreateResult {
  requirePurchasePermission('create reorder purchase orders');

  const db = getDb();
  const result: ReorderCreateResult = { created: [], skipped: [], failed: [] };
  const wanted = new Map<number, number>();
  for (const item of Array.isArray(items) ? items : []) {
    const id = Number(item?.product_id);
    const qty = Number(item?.qty);
    if (!Number.isFinite(id) || id <= 0) continue;
    if (!Number.isFinite(qty) || qty <= 0) {
      const row = db.prepare('SELECT name FROM products WHERE id = ?').get(id) as
        | { name: string }
        | undefined;
      result.skipped.push({ product_id: id, name: row?.name ?? `#${id}`, reason: 'invalid_qty' });
      continue;
    }
    wanted.set(id, (wanted.get(id) ?? 0) + qty);
  }

  if (wanted.size === 0) return result;

  interface Group {
    supplier_id: number;
    supplier_name: string;
    lines: PurchaseLineInput[];
  }
  const groups = new Map<number, Group>();

  for (const [productId, qty] of wanted) {
    const row = db
      .prepare(
        `SELECT p.id, p.name, COALESCE(p.active, 1) AS active,
                COALESCE(p.cost_price, 0) AS cost_price,
                p.last_supplier_id AS supplier_id,
                s.name AS supplier_name,
                (SELECT h.unit_cost FROM purchase_price_history h
                  WHERE h.product_id = p.id ORDER BY h.id DESC LIMIT 1) AS last_cost
         FROM products p LEFT JOIN suppliers s ON s.id = p.last_supplier_id
         WHERE p.id = ?`
      )
      .get(productId) as
      | {
          id: number;
          name: string;
          active: number;
          cost_price: number;
          supplier_id: number | null;
          supplier_name: string | null;
          last_cost: number | null;
        }
      | undefined;

    if (!row) {
      result.skipped.push({ product_id: productId, name: `#${productId}`, reason: 'not_found' });
      continue;
    }
    if (Number(row.active) === 0) {
      result.skipped.push({ product_id: productId, name: row.name, reason: 'inactive' });
      continue;
    }
    if (row.supplier_id === null || !row.supplier_name) {
      result.skipped.push({ product_id: productId, name: row.name, reason: 'no_supplier' });
      continue;
    }

    const supplierId = Number(row.supplier_id);
    let group = groups.get(supplierId);
    if (!group) {
      group = { supplier_id: supplierId, supplier_name: row.supplier_name, lines: [] };
      groups.set(supplierId, group);
    }
    group.lines.push({
      product_id: productId,
      qty: Math.round(qty * 1000) / 1000,
      unit_cost: Number(row.last_cost ?? row.cost_price) || 0,
    });
  }

  for (const group of groups.values()) {
    try {
      const po = createPurchaseOrder(group.supplier_id, group.lines, {
        status: opts.status === 'ordered' ? 'ordered' : 'draft',
        notes: 'Auto-generated from Reorder suggestions',
      });
      result.created.push({
        supplier_id: group.supplier_id,
        supplier_name: group.supplier_name,
        po_id: Number(po.id),
        total: Number(po.total_amount) || 0,
        item_count: group.lines.length,
      });
    } catch (error) {
      result.failed.push({
        supplier_id: group.supplier_id,
        supplier_name: group.supplier_name,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return result;
}
