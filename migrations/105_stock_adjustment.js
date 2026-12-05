/**
 * Migration 105 — Stock Adjustment (manual correction + file import).
 *
 * Two new tables, nothing existing is renamed, dropped or rewritten:
 *
 *   stock_adjustments        one row per applied adjustment: WHICH product,
 *                            HOW MUCH it changed, the stock before and after,
 *                            the reason, the optional batch / expiry / mfg
 *                            date, WHERE it came from ('manual' or 'import'),
 *                            WHICH import batch it belongs to and WHO did it.
 *                            This is the audit trail the Stock Adjustment
 *                            screen lists and the export writes.
 *
 *   stock_adjustment_imports one row per imported FILE: the file name, how
 *                            many rows it had, how many were applied, how many
 *                            failed and the errors (as JSON). The adjustment
 *                            rows point back at it through `import_id`.
 *
 * The stock itself is NOT in these tables — it stays in `products.stock_qty`,
 * `product_batches` and `stock_movements`, which are the ONE stock truth the
 * whole app already uses (FIFO, the stock ledger and the reports). This
 * migration only adds the paperwork.
 *
 * Idempotent and non-destructive: every table is guarded by name, every index
 * by IF NOT EXISTS, and a second run changes nothing.
 */
exports.up = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);

  // ── 1. stock_adjustments — the audit trail ───────────────────────────────
  if (!hasTable('stock_adjustments')) {
    db.exec(`
      CREATE TABLE stock_adjustments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        qty_change REAL NOT NULL,
        stock_before REAL NOT NULL DEFAULT 0,
        stock_after REAL NOT NULL DEFAULT 0,
        reason TEXT NOT NULL DEFAULT 'other',
        note TEXT,
        batch_no TEXT,
        expiry_date TEXT,
        mfg_date TEXT,
        source TEXT NOT NULL DEFAULT 'manual',   -- 'manual' | 'import'
        import_id INTEGER,
        user_id INTEGER,
        branch_id INTEGER,
        created_at TEXT NOT NULL,
        FOREIGN KEY (product_id) REFERENCES products(id)
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_stock_adjustments_product ON stock_adjustments(product_id, id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_stock_adjustments_created ON stock_adjustments(created_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_stock_adjustments_import ON stock_adjustments(import_id)');
  }

  // ── 2. stock_adjustment_imports — one row per imported file ─────────────
  if (!hasTable('stock_adjustment_imports')) {
    db.exec(`
      CREATE TABLE stock_adjustment_imports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_name TEXT,
        row_count INTEGER NOT NULL DEFAULT 0,
        applied_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        errors_json TEXT,
        user_id INTEGER,
        created_at TEXT NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_stock_adjustment_imports_created ON stock_adjustment_imports(created_at)');
  }
};

exports.down = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  if (hasTable('stock_adjustments')) db.exec('DROP TABLE IF EXISTS stock_adjustments');
  if (hasTable('stock_adjustment_imports')) db.exec('DROP TABLE IF EXISTS stock_adjustment_imports');
};
