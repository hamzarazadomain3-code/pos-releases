/**
 * Stock Adjustment — the service.
 *
 * ONE place that may change the stock because a human said so:
 *   - a MANUAL correction (the screen): a product, a signed change, a reason
 *     and an optional batch / expiry / mfg date;
 *   - an IMPORT (a CSV or XLSX file): the same rows, applied in one batch and
 *     written to the import log.
 *
 * The rules (which columns a file has, what a valid row is, why a batch
 * number cannot go with a negative change) live in
 * `src/shared/stockAdjustment.ts` — the service and the screen read the SAME
 * module, so they can never disagree.
 *
 * The stock itself is written through the EXISTING inventory primitives
 * (`addToBatch` / `createBatch` / `deductStockFIFO`), so the FIFO batches,
 * `products.stock_qty` and the `stock_movements` ledger stay the one truth
 * the reports already read. This service only adds the paperwork:
 * `stock_adjustments` (the audit trail) and `stock_adjustment_imports` (the
 * file log).
 *
 * Permission: OWNER or MANAGER. A cashier cannot adjust the stock — the check
 * lives IN the service, so a direct IPC call cannot get around it.
 */

import type { BrowserWindow } from 'electron';
import * as XLSX from 'xlsx';
import { getDb } from '../db';
import { can, getSessionUserId } from './auth';
import { logActivity } from './activity';
import {
  addToBatch,
  createBatch,
  currentBranchId,
  deductStockFIFO,
  getProduct,
  roundStock,
} from './inventory';
import { saveCsv, saveXlsx } from './export';
import { normalizeBinaryPayload } from '../../shared/binaryTransfer';
import {
  mapAdjustmentHeaders,
  readAdjustmentRow,
  validateAdjustmentRow,
  type AdjustmentRowValues,
} from '../../shared/stockAdjustment';
import type {
  StockAdjustmentImportBatchRow,
  StockAdjustmentImportResult,
  StockAdjustmentInput,
  StockAdjustmentPreview,
  StockAdjustmentPreviewRow,
  StockAdjustmentRow,
} from '../../shared/types';

const MAX_PREVIEW_ROWS = 5000;

/**
 * The permission gate.
 *
 * The message names the role so the shop knows who to ask for. The check is
 * in the SERVICE (not only in the screen), so a direct IPC call is refused
 * too — the same rule the purchase import follows.
 */
function requireAdjustmentPermission(): void {
  if (!can('manager')) {
    throw new Error('Stock adjustments need an owner or a manager.');
  }
}

/* ── Reading the audit trail ─────────────────────────────────────────────── */

/** The adjustments, newest first. */
export function listStockAdjustments(opts?: {
  productId?: number;
  limit?: number;
}): StockAdjustmentRow[] {
  const db = getDb();
  const limit = Math.min(Math.max(Number(opts?.limit ?? 200) || 200, 1), 1000);
  const params: (number | string)[] = [];
  let where = '';
  if (opts?.productId) {
    where = 'WHERE a.product_id = ?';
    params.push(opts.productId);
  }
  params.push(limit);
  return db
    .prepare(
      `SELECT a.*, p.name AS product_name, p.sku AS sku, p.barcode AS barcode, u.username AS username
       FROM stock_adjustments a
       LEFT JOIN products p ON p.id = a.product_id
       LEFT JOIN users u ON u.id = a.user_id
       ${where}
       ORDER BY a.id DESC
       LIMIT ?`
    )
    .all(...params) as unknown as StockAdjustmentRow[];
}

/** The imported files, newest first. */
export function listStockAdjustmentImports(limit = 20): StockAdjustmentImportBatchRow[] {
  return getDb()
    .prepare(
      `SELECT i.*, u.username AS username
       FROM stock_adjustment_imports i
       LEFT JOIN users u ON u.id = i.user_id
       ORDER BY i.id DESC LIMIT ?`
    )
    .all(Math.min(Math.max(Number(limit) || 20, 1), 200)) as unknown as StockAdjustmentImportBatchRow[];
}

/* ── Applying an adjustment ──────────────────────────────────────────────── */

/**
 * Apply ONE adjustment to the stock.
 *
 * The whole thing is atomic: the stock, the batches, the ledger and the audit
 * row either all happen or none does. A refused adjustment (for example a
 * write-off bigger than the batches hold) leaves the shop exactly as it was.
 *
 * `source` is 'manual' for the screen and 'import' for a file; `importId`
 * links an imported row back to its file.
 */
export function applyStockAdjustment(
  input: StockAdjustmentInput,
  opts?: { source?: 'manual' | 'import'; importId?: number | null; note?: string | null }
): StockAdjustmentRow {
  requireAdjustmentPermission();
  const db = getDb();

  const productId = Number(input.product_id);
  if (!Number.isFinite(productId) || productId <= 0) throw new Error('Choose a product');
  const product = getProduct(productId);
  if (!product) throw new Error('Product not found');

  const change = roundStock(Number(input.qty_change));
  if (!Number.isFinite(change) || change === 0) throw new Error('The quantity change cannot be zero');

  const reason = String(input.reason ?? '').trim().toLowerCase() || 'other';
  const batchNo = String(input.batch_no ?? '').trim() || null;
  const expiry = String(input.expiry_date ?? '').trim() || null;
  const mfgDate = String(input.mfg_date ?? '').trim() || null;
  const note = String(opts?.note ?? input.note ?? '').trim() || null;
  const source = opts?.source === 'import' ? 'import' : 'manual';
  const importId = opts?.importId ?? null;

  if (batchNo && change < 0) {
    throw new Error('A batch number cannot be given when the stock is going down (FIFO takes the oldest batch).');
  }

  const userId = getSessionUserId();
  const branchId = currentBranchId();
  const stockBefore = roundStock(Number(product.stock_qty) || 0);

  db.exec('SAVEPOINT rokar_stock_adjustment');
  let adjustmentId = 0;
  try {
    // ── 1. the audit row (it needs the ids the stock writes produce) ──────
    const info = db
      .prepare(
        `INSERT INTO stock_adjustments
           (product_id, qty_change, stock_before, stock_after, reason, note, batch_no,
            expiry_date, mfg_date, source, import_id, user_id, branch_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        productId,
        change,
        stockBefore,
        stockBefore + change,
        reason,
        note,
        batchNo,
        expiry,
        mfgDate,
        source,
        importId,
        userId,
        branchId,
        new Date().toISOString()
      );
    adjustmentId = Number(info.lastInsertRowid);

    // ── 2. the stock itself ──────────────────────────────────────────────
    if (change > 0) {
      // Stock COMING ON. A named batch goes into that batch (a batch number IS
      // a batch — `addToBatch` adds to the existing row, never twins it).
      // Without a batch number the stock lands in its own `ADJ-…` batch, so
      // the FIFO report still shows where the goods came from.
      const batchId = batchNo
        ? addToBatch(productId, batchNo, change, Number(product.cost_price) || 0, expiry)
        : createBatch(productId, `ADJ-${Date.now()}`, change, Number(product.cost_price) || 0, expiry);
      db.prepare(
        'UPDATE products SET stock_qty = stock_qty + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      ).run(change, productId);
      db.prepare(
        `INSERT INTO stock_movements (product_id, change_qty, reason, ref_type, ref_id, batch_id, user_id, branch_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(productId, change, `Stock adjustment (${reason})`, 'stock_adjustment', adjustmentId, batchId, userId, branchId);
    } else {
      // Stock GOING DOWN. The FIFO engine takes the oldest batch first, and it
      // is all-or-nothing: if the batches cannot cover the write-off, nothing
      // is changed at all.
      const allocations = deductStockFIFO(productId, roundStock(-change));
      db.prepare(
        'UPDATE products SET stock_qty = stock_qty - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      ).run(roundStock(-change), productId);
      const ins = db.prepare(
        `INSERT INTO stock_movements (product_id, change_qty, reason, ref_type, ref_id, batch_id, user_id, branch_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const a of allocations) {
        ins.run(productId, -a.qty, `Stock adjustment (${reason})`, 'stock_adjustment', adjustmentId, a.batchId, userId, branchId);
      }
    }

    db.exec('RELEASE SAVEPOINT rokar_stock_adjustment');
  } catch (e) {
    try {
      db.exec('ROLLBACK TO SAVEPOINT rokar_stock_adjustment');
      db.exec('RELEASE SAVEPOINT rokar_stock_adjustment');
    } catch {
      /* ignore */
    }
    throw e;
  }

  logActivity(
    'stock_adjusted',
    'product',
    productId,
    `change=${change} | reason=${reason} | source=${source}${batchNo ? ` | batch=${batchNo}` : ''}`
  );

  const row = db
    .prepare(
      `SELECT a.*, p.name AS product_name, p.sku AS sku, p.barcode AS barcode, u.username AS username
       FROM stock_adjustments a
       LEFT JOIN products p ON p.id = a.product_id
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.id = ?`
    )
    .get(adjustmentId) as unknown as StockAdjustmentRow;
  return row;
}

/* ── Reading the import file ─────────────────────────────────────────────── */

/**
 * Parse an import file whose CONTENT is already in memory.
 *
 * The renderer picks the file with an `<input type="file">` and sends the
 * bytes as base64 (the web transport is JSON, where a Uint8Array would arrive
 * as a plain object). The desktop and the web therefore run the SAME path.
 */
export function parseStockAdjustmentData(fileName: string, payload: unknown): StockAdjustmentPreview {
  requireAdjustmentPermission();
  const bytes = normalizeBinaryPayload(payload);
  if (!bytes) throw new Error('The file could not be read.');
  const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error('The file has no sheets');
  const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], {
    header: 1,
    raw: true,
    defval: '',
  });
  if (!grid.length) throw new Error('The file has no rows');

  // The header row is the first row with at least two non-empty cells (the
  // title rows vendors put above the real header are skipped).
  let headerIndex = -1;
  for (let i = 0; i < Math.min(grid.length, 30); i++) {
    const nonEmpty = (grid[i] || []).filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmpty >= 2) {
      headerIndex = i;
      break;
    }
  }
  if (headerIndex < 0) throw new Error('Could not find a header row');

  const headers = (grid[headerIndex] || []).map((h) => String(h ?? '').trim());
  const columns = mapAdjustmentHeaders(headers);
  if (!columns.has('qty_change')) {
    throw new Error('The file has no "qty_change" column.');
  }
  if (!columns.has('product_id') && !columns.has('sku') && !columns.has('barcode')) {
    throw new Error('The file needs a "product_id", "sku" or "barcode" column.');
  }

  const rawRows = grid
    .slice(headerIndex + 1)
    .filter((r) => (r || []).some((c) => String(c ?? '').trim() !== ''))
    .slice(0, MAX_PREVIEW_ROWS);

  const rows: StockAdjustmentPreviewRow[] = rawRows.map((cells, idx) => {
    const values = readAdjustmentRow(cells || [], columns);
    return buildPreviewRow(headerIndex + idx + 2, values);
  });

  const valid = rows.filter((r) => r.ok).length;
  return {
    file_name: fileName,
    total: rows.length,
    valid,
    invalid: rows.length - valid,
    rows,
  };
}

/** Resolve the product of a row and check it with the shared rule. */
function buildPreviewRow(row: number, values: AdjustmentRowValues): StockAdjustmentPreviewRow {
  const product = resolveProduct(values);
  const check = validateAdjustmentRow(values, product);
  return {
    row,
    product_id: product?.id ?? null,
    product_name: product?.name ?? null,
    sku: product?.sku ?? null,
    barcode: product?.barcode ?? null,
    qty_change: check.qty_change,
    reason: check.reason,
    batch_no: check.batch_no,
    expiry_date: check.expiry,
    mfg_date: check.mfg_date,
    matched_by: check.matched_by,
    ok: check.ok,
    errors: check.errors,
    values: {
      sku: values.sku ?? null,
      barcode: values.barcode ?? null,
      product_id: values.product_id ?? null,
      qty_change: values.qty_change ?? null,
      reason: values.reason ?? null,
      batch_no: values.batch_no ?? null,
      expiry: values.expiry ?? null,
      mfg_date: values.mfg_date ?? null,
    },
  };
}

/**
 * Find the product a row names.
 *
 * `product_id` first, then the SKU, then the barcode. An INACTIVE product is
 * still found — a stock correction on a discontinued item is a normal thing
 * to do.
 */
export function resolveProduct(values: AdjustmentRowValues): {
  id: number;
  name: string;
  sku?: string | null;
  barcode?: string | null;
} | null {
  const db = getDb();
  const id = Number(String(values.product_id ?? '').trim());
  if (Number.isFinite(id) && id > 0) {
    const row = db.prepare('SELECT id, name, sku, barcode FROM products WHERE id = ?').get(id) as
      | { id: number; name: string; sku?: string | null; barcode?: string | null }
      | undefined;
    if (row) return row;
  }
  const sku = String(values.sku ?? '').trim();
  if (sku) {
    const row = db
      .prepare('SELECT id, name, sku, barcode FROM products WHERE sku = ? COLLATE NOCASE LIMIT 1')
      .get(sku) as { id: number; name: string; sku?: string | null; barcode?: string | null } | undefined;
    if (row) return row;
  }
  const barcode = String(values.barcode ?? '').trim();
  if (barcode) {
    const row = db
      .prepare('SELECT id, name, sku, barcode FROM products WHERE barcode = ? LIMIT 1')
      .get(barcode) as { id: number; name: string; sku?: string | null; barcode?: string | null } | undefined;
    if (row) return row;
  }
  return null;
}

/* ── Applying the import ─────────────────────────────────────────────────── */

/**
 * Apply the rows of an import.
 *
 * The rows are RE-CHECKED here (the product is resolved again and the shared
 * rule runs again), so a caller cannot sneak an unchecked row past the
 * service. The bad rows are skipped and reported; the good ones are applied.
 *
 * The whole import is one transaction: if anything throws, no row of the file
 * is applied.
 */
export function importStockAdjustments(payload: {
  file_name?: string | null;
  rows?: { row?: number; values?: AdjustmentRowValues }[];
}): StockAdjustmentImportResult {
  requireAdjustmentPermission();
  const db = getDb();
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  if (!rows.length) throw new Error('Nothing to import');

  const errors: { row: number; message: string }[] = [];
  let applied = 0;

  db.exec('BEGIN');
  let importId: number | null = null;
  try {
    const info = db
      .prepare(
        `INSERT INTO stock_adjustment_imports (file_name, row_count, applied_count, failed_count, errors_json, user_id, created_at)
         VALUES (?, ?, 0, 0, NULL, ?, ?)`
      )
      .run(payload.file_name ?? null, rows.length, getSessionUserId(), new Date().toISOString());
    importId = Number(info.lastInsertRowid);

    for (const r of rows) {
      const rowNo = Number(r?.row) || 0;
      const values = (r?.values ?? {}) as AdjustmentRowValues;
      try {
        const product = resolveProduct(values);
        const check = validateAdjustmentRow(values, product);
        if (!check.ok || !product) {
          errors.push({ row: rowNo, message: check.errors.join('; ') || 'Invalid row' });
          continue;
        }
        applyStockAdjustment(
          {
            product_id: product.id,
            qty_change: check.qty_change as number,
            reason: check.reason,
            batch_no: check.batch_no,
            expiry_date: check.expiry,
            mfg_date: check.mfg_date,
          },
          { source: 'import', importId }
        );
        applied++;
      } catch (e) {
        errors.push({ row: rowNo, message: e instanceof Error ? e.message : String(e) });
      }
    }

    db.prepare(
      'UPDATE stock_adjustment_imports SET applied_count = ?, failed_count = ?, errors_json = ? WHERE id = ?'
    ).run(applied, errors.length, JSON.stringify(errors), importId);

    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  logActivity(
    'stock_adjustment_imported',
    'stock_adjustment_import',
    importId,
    `file=${payload.file_name ?? ''} | rows=${rows.length} | applied=${applied} | failed=${errors.length}`
  );

  return {
    import_id: importId,
    applied,
    failed: errors.length,
    skipped: rows.length - applied - errors.length,
    errors,
  };
}

/* ── The template ────────────────────────────────────────────────────────── */

/**
 * The downloadable sample template.
 *
 * It carries the canonical columns and TWO example rows (one adding stock, one
 * taking it away) plus a second sheet that explains every column.
 */
export async function saveStockAdjustmentTemplate(win: BrowserWindow | null): Promise<boolean | string> {
  return saveXlsx(win, 'stock-adjustment-template.xlsx', [
    {
      name: 'Stock Adjustment',
      headers: ['sku', 'barcode', 'product_id', 'qty_change', 'reason', 'batch_no', 'expiry', 'mfg_date'],
      rows: [
        ['SKU-001', '896000000001', '', 5, 'stock_count', '', '', ''],
        ['SKU-002', '896000000002', '', -2, 'damage', '', '', ''],
      ],
    },
    {
      name: 'Instructions',
      headers: ['Column', 'Required', 'Notes'],
      rows: [
        ['sku', 'One of the three', "The product's SKU (the stock code)"],
        ['barcode', 'One of the three', "The product's barcode"],
        ['product_id', 'One of the three', "The product's id in this app"],
        ['qty_change', 'Yes', 'A number: positive adds stock, negative removes it. It cannot be zero.'],
        ['reason', 'No', 'stock_count | damage | expiry | theft | return_to_supplier | opening_stock | other'],
        ['batch_no', 'No', 'The batch the added stock belongs to. It cannot be used when the stock goes down.'],
        ['expiry', 'No', 'Expiry date of the added batch (YYYY-MM-DD)'],
        ['mfg_date', 'No', 'Manufacturing date of the added batch (YYYY-MM-DD)'],
      ],
    },
  ]);
}

/**
 * Export the adjustments as CSV (the screen's "Export CSV" button).
 *
 * The rows are written through the SAME `saveCsv` the other exports use, so
 * the desktop writes a file and the web hands the bytes to the browser.
 */
export async function exportStockAdjustmentsCsv(
  win: BrowserWindow | null,
  opts?: { productId?: number; limit?: number }
): Promise<boolean | string> {
  const rows = listStockAdjustments(opts);
  const headers = [
    'date',
    'product',
    'sku',
    'barcode',
    'qty_change',
    'stock_before',
    'stock_after',
    'reason',
    'batch_no',
    'expiry',
    'mfg_date',
    'source',
    'user',
  ];
  const body = rows.map((r) => [
    r.created_at ?? '',
    r.product_name ?? '',
    r.sku ?? '',
    r.barcode ?? '',
    r.qty_change ?? 0,
    r.stock_before ?? 0,
    r.stock_after ?? 0,
    r.reason ?? '',
    r.batch_no ?? '',
    r.expiry_date ?? '',
    r.mfg_date ?? '',
    r.source ?? '',
    r.username ?? '',
  ]);
  return saveCsv(win, 'stock-adjustments.csv', headers, body);
}
