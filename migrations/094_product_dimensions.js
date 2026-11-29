/**
 * Migration 094 — the deeper product data model
 * (Phase 6, M6.D).
 *
 * The Billten gap list says Rokar's product is too shallow: a product has a
 * category, a unit, a price and a tax rate — nothing else. The shops that
 * sell FMCG need a few more axes, and two of them change how a bill is
 * written:
 *
 *   - a COMPANY (the brand / manufacturer),
 *   - a SUB-CATEGORY (the shelf inside a category),
 *   - a PRODUCT GROUP (a bundle: one barcode that expands into several
 *     products when it is sold),
 *   - a TAX GROUP (a product that carries SEVERAL tax rates at once — the
 *     VAT line and the service-charge line, for example).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERYTHING HERE IS ADDITIVE
 *
 * No existing table is rebuilt and no existing column is changed. The new
 * columns are NULLABLE, so every product row that already exists keeps
 * working exactly as before (a product with no company is simply in no
 * company). Every statement is guarded, so running this migration twice
 * changes nothing.
 *
 * The bundle leaves a trace on the sale: `sale_items.bundle_group_id` names
 * the group the line came from and `sale_items.bundle_qty` says how many
 * bundles were sold, so a report can still see the BUNDLE HEADER even though
 * the stock came off the component products.
 * ─────────────────────────────────────────────────────────────────────────────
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

  // ── 1. the COMPANY master ─────────────────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // ── 2. the SUB-CATEGORY master (a shelf inside a category) ────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS sub_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER,
      name TEXT NOT NULL COLLATE NOCASE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
    );
  `);
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_categories_cat_name
      ON sub_categories(category_id, name COLLATE NOCASE);
  `);

  // ── 3. the PRODUCT GROUP (a bundle) ───────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS product_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      barcode TEXT UNIQUE,
      sale_price REAL NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS product_group_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      qty REAL NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (group_id) REFERENCES product_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
  `);
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_product_group_items_unique
      ON product_group_items(group_id, product_id);
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_product_group_items_product ON product_group_items(product_id);');

  // ── 4. the TAX GROUP (several rates on one product) ───────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS tax_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      rates_json TEXT NOT NULL DEFAULT '[]',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // ── 5. the new product columns (all NULLABLE — the old rows keep working) ─
  addColumn('products', 'company_id', 'INTEGER');
  addColumn('products', 'sub_category_id', 'INTEGER');
  addColumn('products', 'tax_group_id', 'INTEGER');

  db.exec('CREATE INDEX IF NOT EXISTS idx_products_company ON products(company_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_products_sub_category ON products(sub_category_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_products_tax_group ON products(tax_group_id);');

  // ── 6. the bundle trace on the sale ───────────────────────────────────────
  addColumn('sale_items', 'bundle_group_id', 'INTEGER');
  addColumn('sale_items', 'bundle_qty', 'REAL');

  // The tax on the line was INCLUSIVE (already inside the price) or exclusive
  // (added on top). The old rows are exclusive (0), which is what they always
  // were.
  addColumn('sale_items', 'tax_inclusive', 'INTEGER DEFAULT 0');

  // ── 7. the legacy `taxes` table becomes the SIMPLE tax master ────────────
  // The table has been in the schema since migration 001 with no service
  // behind it. It stays exactly as it is (id, name, rate, inclusive) so
  // nothing that reads it breaks; the tax GROUP is the new, richer thing and
  // it lives in its own table.
  if (hasTable('taxes')) {
    db.exec('CREATE INDEX IF NOT EXISTS idx_taxes_name ON taxes(name COLLATE NOCASE);');
  }
};
