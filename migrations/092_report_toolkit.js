/**
 * Migration 092 — Report toolkit + Stock Transaction ledger (Phase 6, M6.B)
 *
 * The Billten toolkit (column picker / paper / export on every report tab) is a
 * renderer concern — the report prefs live in `admin_settings` keys that the
 * Renderer writes via the existing settings bridge, so there is nothing to
 * migrate for that part.
 *
 * The Stock Transaction ledger reads `stock_movements`. That table already
 * exists (migration 001) and every movement already carries a `reason`,
 * `ref_type`, `ref_id`, `user_id` and (since Phase 1.8) `branch_id`. The only
 * thing the ledger needs from the schema is a couple of covering indexes so the
 * per-product query + the 8 KPI cards never trigger a full table scan on a
 * large shop.
 *
 * Additive and idempotent: CREATE INDEX IF NOT EXISTS. A guarded no-op on a
 * shop where the table or a column is missing.
 */
exports.up = function (db) {
  const hasTable = (t) =>
    !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const hasColumn = (t, c) =>
    db.prepare(`PRAGMA table_info(${t})`).all().some((r) => r.name === c);

  if (!hasTable('stock_movements')) return;

  // The ledger screen filters a product by (created_at, id) and buckets by
  // ref_type. These two indexes make both the page query and the KPI pass
  // index-only scans instead of walking the whole movement history.
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_stock_movements_product_time ' +
    'ON stock_movements(product_id, created_at, id)'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_stock_movements_ref ' +
    'ON stock_movements(ref_type, ref_id)'
  );

  // Column picker + paper + export defaults for the report toolkit (M6.B part 1).
  // Keys live in admin_settings via the settings bridge; seeded here so the UI
  // can read defaults without a special-case.
  if (hasTable('admin_settings')) {
    const ins = db.prepare('INSERT OR IGNORE INTO admin_settings (key, value) VALUES (?, ?)');
    ins.run('report_toolkit_enabled', 'true');
    ins.run('report_toolkit_paper', 'a4');
    ins.run('report_toolkit_export', 'excel');
  }

  if (hasColumn('stock_movements', 'change_qty')) {
    // no-op marker: the column that the ledger's running balance needs exists.
  }
};

exports.down = function () {
  // Non-destructive: indexes and settings are cheap to keep.
};
