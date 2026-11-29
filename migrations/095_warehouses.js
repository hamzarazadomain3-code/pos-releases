/**
 * Migration 095 — Warehouses + IMEI/serial (Phase 6, M6.E).
 *
 * Additive, guarded — existing rows keep working. The `multi_branch` feature
 * flag gates the UI; single-branch shops see no change.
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

  // ── 1. the WAREHOUSE master ─────────────────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // ── 2. per-warehouse stock (the rollup is the SUM across warehouses) ────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS product_warehouse_stock (
      product_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      qty REAL NOT NULL DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (product_id, warehouse_id),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE CASCADE
    );
  `);

  // ── 3. warehouse transfers ──────────────────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS warehouse_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_warehouse_id INTEGER NOT NULL,
      to_warehouse_id INTEGER NOT NULL,
      note TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      user_id INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      FOREIGN KEY (from_warehouse_id) REFERENCES warehouses(id) ON DELETE CASCADE,
      FOREIGN KEY (to_warehouse_id) REFERENCES warehouses(id) ON DELETE CASCADE
    );
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS warehouse_transfer_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      qty REAL NOT NULL DEFAULT 0,
      FOREIGN KEY (transfer_id) REFERENCES warehouse_transfers(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
  `);

  // ── 4. serial numbers (IMEI per unit) ───────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS serial_numbers (
      serial TEXT NOT NULL COLLATE NOCASE,
      product_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'available',  -- available, sold, returned, damaged
      sale_item_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (serial, product_id),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE CASCADE
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_serials_product ON serial_numbers(product_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_serials_warehouse ON serial_numbers(warehouse_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_serials_status ON serial_numbers(status);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_serials_sale_item ON serial_numbers(sale_item_id);');

  // ── 5. ensure a default warehouse exists for backward compatibility ─────────
  const hasDefault = db.prepare("SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1").get();
  if (!hasDefault) {
    db.prepare("INSERT INTO warehouses (name, is_default) VALUES ('Main', 1)").run();
  }

  // ── 6. rollup the existing stock_qty into the default warehouse ─────────────
  const defaultWarehouse = db.prepare("SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1").get();
  if (defaultWarehouse) {
    const productsWithStock = db.prepare("SELECT id, stock_qty FROM products WHERE stock_qty > 0").all();
    const insert = db.prepare('INSERT OR IGNORE INTO product_warehouse_stock (product_id, warehouse_id, qty) VALUES (?, ?, ?)');
    for (const p of productsWithStock) {
      insert.run(p.id, defaultWarehouse.id, p.stock_qty);
    }
  }
};