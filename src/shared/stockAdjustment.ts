/**
 * Stock Adjustment — the ONE rule book.
 *
 * The main process (the service), the renderer (the page) and the web build
 * (the Worker that runs the very same service) all read the column names, the
 * reasons and the row rules from HERE. There is no second copy of "what counts
 * as a valid adjustment row", so the screen can never accept a row the service
 * would refuse (or the other way round).
 *
 * Pure module: no node APIs, no electron, no DOM. Safe in the main process,
 * in the renderer and in the web Worker.
 */

import { parseInputDate } from './dateParse';

/* ── The import file's canonical columns ─────────────────────────────────── */

/** The columns a stock-adjustment import file may carry, in order. */
export const STOCK_ADJUSTMENT_HEADERS = [
  'sku',
  'barcode',
  'product_id',
  'qty_change',
  'reason',
  'batch_no',
  'expiry',
  'mfg_date',
] as const;

export type StockAdjustmentColumn = (typeof STOCK_ADJUSTMENT_HEADERS)[number];

/**
 * Header aliases → canonical column.
 *
 * A shop's file is written by hand, so `Qty Change`, `quantity change` and
 * `qty_change` must all land on the same column. The keys are the header
 * lower-cased with spaces/underscores/dashes collapsed to a single space.
 */
export const STOCK_ADJUSTMENT_HEADER_ALIASES: Record<string, StockAdjustmentColumn> = {
  sku: 'sku',
  'product sku': 'sku',
  barcode: 'barcode',
  'bar code': 'barcode',
  product: 'product_id',
  'product id': 'product_id',
  product_id: 'product_id',
  id: 'product_id',
  'qty change': 'qty_change',
  qty_change: 'qty_change',
  'quantity change': 'qty_change',
  'change qty': 'qty_change',
  'change quantity': 'qty_change',
  qty: 'qty_change',
  quantity: 'qty_change',
  'stock change': 'qty_change',
  adjustment: 'qty_change',
  reason: 'reason',
  'adjustment reason': 'reason',
  note: 'reason',
  remarks: 'reason',
  'batch no': 'batch_no',
  batch_no: 'batch_no',
  batch: 'batch_no',
  'batch number': 'batch_no',
  expiry: 'expiry',
  'expiry date': 'expiry',
  expiry_date: 'expiry',
  exp: 'expiry',
  'mfg date': 'mfg_date',
  mfg_date: 'mfg_date',
  'manufacturing date': 'mfg_date',
  mfg: 'mfg_date',
};

/** The header text as it is written in the downloadable template. */
export const STOCK_ADJUSTMENT_TEMPLATE_HEADERS: string[] = [...STOCK_ADJUSTMENT_HEADERS];

/* ── The reasons ─────────────────────────────────────────────────────────── */

/**
 * The reason codes an adjustment can carry.
 *
 * The code is what is stored (stable, never translated); the screen shows the
 * translated label. `other` is always allowed and carries a free-text note.
 */
export const STOCK_ADJUSTMENT_REASONS = [
  'stock_count',
  'damage',
  'expiry',
  'theft',
  'return_to_supplier',
  'opening_stock',
  'other',
] as const;

export type StockAdjustmentReason = (typeof STOCK_ADJUSTMENT_REASONS)[number];

/** Is this a reason code the app knows? (An unknown code is still allowed.) */
export function isKnownAdjustmentReason(reason: string): boolean {
  return (STOCK_ADJUSTMENT_REASONS as readonly string[]).includes(reason);
}

/* ── Numbers and dates ───────────────────────────────────────────────────── */

/**
 * Parse a cell into a number. Never NaN — a cell that is not a number is
 * `null`, so the caller can say "Invalid quantity" instead of writing NaN
 * into the stock.
 */
export function parseAdjustmentNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/[,\s]/g, '').replace(/[^\d.\-+eE]/g, '');
  if (!text || text === '-' || text === '+' || text === '.') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/**
 * Normalise a date cell to `yyyy-mm-dd`.
 *
 * Accepts the ISO form and the shop's own `dd/mm/yyyy` form (the shared
 * `parseInputDate` rules). A spreadsheet cell may arrive as a real `Date`
 * (SheetJS reads `2027-01-31` as midnight UTC) — that is read through its UTC
 * parts, so the day never slips a day because of the machine's timezone. An
 * empty cell is `null` (not an error); an unreadable one is an error — the
 * caller asks for `null` and checks the raw cell itself.
 */
export function normalizeAdjustmentDate(value: unknown): string | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const year = value.getUTCFullYear();
    if (year < 1900 || year > 9999) return null;
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const text = String(value ?? '').trim();
  if (!text) return null;
  return parseInputDate(text, 'DD/MM/YYYY');
}

/** Is this cell empty (so an optional column may be blank)? */
export function isBlankCell(value: unknown): boolean {
  return String(value ?? '').trim() === '';
}

/* ── The header map ──────────────────────────────────────────────────────── */

/** Collapse a header cell to its lookup key. */
function headerKey(header: unknown): string {
  return String(header ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

/**
 * Map a file's header row onto the canonical columns.
 *
 * The first occurrence of a column wins (so a file with two `qty` columns
 * uses the first one). An unknown header is simply ignored.
 */
export function mapAdjustmentHeaders(headers: unknown[]): Map<StockAdjustmentColumn, number> {
  const map = new Map<StockAdjustmentColumn, number>();
  headers.forEach((raw, index) => {
    const key = headerKey(raw);
    if (!key) return;
    const column = STOCK_ADJUSTMENT_HEADER_ALIASES[key];
    if (column && !map.has(column)) map.set(column, index);
  });
  return map;
}

/* ── The row rule ────────────────────────────────────────────────────────── */

/** The raw values of one file row, already keyed by the canonical column. */
export interface AdjustmentRowValues {
  sku?: string | null;
  barcode?: string | null;
  product_id?: string | null;
  qty_change?: unknown;
  reason?: string | null;
  batch_no?: string | null;
  expiry?: unknown;
  mfg_date?: unknown;
}

/** The product a row resolved to (the service looks it up; the rule is pure). */
export interface AdjustmentProductRef {
  id: number;
  name: string;
  sku?: string | null;
  barcode?: string | null;
}

/** The result of checking one row. */
export interface AdjustmentValidation {
  /** True when the row may be applied. */
  ok: boolean;
  /** Every problem with the row (empty when `ok`). */
  errors: string[];
  /** The signed change (+ adds stock, − removes it). `null` when unreadable. */
  qty_change: number | null;
  /** The reason code (lower-cased, trimmed). */
  reason: string;
  /** The batch number, or `null`. */
  batch_no: string | null;
  /** The expiry date (`yyyy-mm-dd`), or `null`. */
  expiry: string | null;
  /** The manufacturing date (`yyyy-mm-dd`), or `null`. */
  mfg_date: string | null;
  /** How the product was identified (for the preview's "matched by" column). */
  matched_by: 'product_id' | 'sku' | 'barcode' | 'none';
}

/**
 * Check one import row.
 *
 * The rules (all of them here, so the screen and the service agree):
 *   - the row must identify a product: `product_id`, `sku` OR `barcode`
 *   - `qty_change` must be a number and must NOT be zero (a zero change is a
 *     no-op, and a file of no-ops is a mistake, not an adjustment)
 *   - `reason` is optional; when blank it becomes `other`
 *   - `batch_no` is optional; a batch number is only meaningful when the
 *     change ADDS stock (a negative change always takes the oldest batch
 *     first — that is the FIFO rule, and it is not negotiable)
 *   - `expiry` / `mfg_date` are optional dates; an unreadable one is an error
 */
export function validateAdjustmentRow(
  values: AdjustmentRowValues,
  product?: AdjustmentProductRef | null
): AdjustmentValidation {
  const errors: string[] = [];

  const productIdText = String(values.product_id ?? '').trim();
  const sku = String(values.sku ?? '').trim();
  const barcode = String(values.barcode ?? '').trim();

  let matched_by: AdjustmentValidation['matched_by'] = 'none';
  if (product) {
    if (productIdText && Number(productIdText) === product.id) matched_by = 'product_id';
    else if (sku && product.sku && sku.toLowerCase() === String(product.sku).toLowerCase()) matched_by = 'sku';
    else if (barcode && product.barcode && barcode === String(product.barcode)) matched_by = 'barcode';
    else matched_by = 'none';
  }

  if (!product) {
    errors.push('No matching product');
  } else if (matched_by === 'none') {
    errors.push('No matching product');
  } else if (!productIdText && !sku && !barcode) {
    errors.push('Give a product id, a SKU or a barcode');
  }

  const qty = parseAdjustmentNumber(values.qty_change);
  if (qty === null) {
    errors.push('Invalid quantity');
  } else if (qty === 0) {
    errors.push('Quantity change cannot be zero');
  }

  const reason = String(values.reason ?? '').trim().toLowerCase() || 'other';
  const batchNo = String(values.batch_no ?? '').trim() || null;
  if (batchNo && qty !== null && qty < 0) {
    errors.push('A batch number cannot be given when the stock is going down (FIFO takes the oldest batch)');
  }

  let expiry: string | null = null;
  if (!isBlankCell(values.expiry)) {
    expiry = normalizeAdjustmentDate(values.expiry);
    if (!expiry) errors.push('Expiry is not a valid date');
  }

  let mfgDate: string | null = null;
  if (!isBlankCell(values.mfg_date)) {
    mfgDate = normalizeAdjustmentDate(values.mfg_date);
    if (!mfgDate) errors.push('Mfg date is not a valid date');
  }

  return {
    ok: errors.length === 0,
    errors,
    qty_change: qty,
    reason,
    batch_no: batchNo,
    expiry,
    mfg_date: mfgDate,
    matched_by: matched_by,
  };
}

/**
 * Read one row out of a grid, using the header map.
 *
 * A cell outside the mapped columns is ignored, so a file with extra notes
 * columns still imports.
 */
export function readAdjustmentRow(
  cells: unknown[],
  columns: Map<StockAdjustmentColumn, number>
): AdjustmentRowValues {
  const pick = (column: StockAdjustmentColumn): unknown => {
    const index = columns.get(column);
    if (index === undefined) return null;
    return cells[index];
  };
  return {
    sku: pick('sku') as string | null,
    barcode: pick('barcode') as string | null,
    product_id: pick('product_id') as string | null,
    qty_change: pick('qty_change'),
    reason: pick('reason') as string | null,
    batch_no: pick('batch_no') as string | null,
    expiry: pick('expiry'),
    mfg_date: pick('mfg_date'),
  };
}
