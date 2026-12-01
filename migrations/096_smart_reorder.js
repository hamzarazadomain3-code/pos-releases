/**
 * Migration 096 — Smart Reorder (Phase B).
 *
 * Additive only:
 *   - `products.lead_time_days`   — how long this product takes to arrive
 *   - `suppliers.lead_time_days`  — the supplier's default lead time
 *   - admin settings for the reorder window / safety / cover / fallback lead
 *   - supporting indexes for the demand + on-order aggregate queries
 *
 * `products.min_stock_level`, `products.reorder_qty` and
 * `products.last_supplier_id` already exist (migrations 024 / earlier), so
 * they are reused — no duplicate columns.
 *
 * The migration is idempotent: every step is guarded with IF NOT EXISTS /
 * PRAGMA table_info, and the settings are INSERT OR IGNORE.
 */

exports.up = function (db) {
  const hasTable = (t) =>
    !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const tableInfo = (t) => db.prepare(`PRAGMA table_info(${t})`).all();
  const hasColumn = (t, c) => tableInfo(t).some((r) => r.name === c);

  const addColumn = (table, column, definition) => {
    if (!hasTable(table)) return;
    if (hasColumn(table, column)) return;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  };

  addColumn('products', 'lead_time_days', 'INTEGER DEFAULT NULL');
  addColumn('suppliers', 'lead_time_days', 'INTEGER DEFAULT NULL');

  // The reorder list groups sales by product and reads open purchase items.
  db.exec('CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items(product_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_purchase_items_product ON purchase_items(product_id);');

  const seed = db.prepare('INSERT OR IGNORE INTO admin_settings (key, value) VALUES (?, ?)');
  seed.run('reorder_window_days', '30');
  seed.run('reorder_safety_days', '7');
  seed.run('reorder_cover_days', '14');
  seed.run('reorder_default_lead_days', '7');
};
