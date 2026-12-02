/**
 * Migration 103 — Phase J: Restaurant Module (behind a feature toggle, OFF by default).
 *
 * Adds:
 *   - feature_toggles row `restaurant` (is_enabled = 0) — THE single switch.
 *     The menu hides the page, the route guard refuses it and every service
 *     call refuses while it is off, so a retail shop sees NOTHING of it.
 *   - tables: the table layout (zone, capacity, status, x/y for the grid)
 *   - table_orders: the orders of a table (open, held, paid, cancelled)
 *   - table_order_items: the lines of a table order (with modifiers)
 *   - kot_templates: Kitchen Order Ticket templates for the kitchen printer
 *   - admin_settings: service_charge_percent, tip_enabled, default_kot_template,
 *     kitchen_printer (the kitchen printer slot)
 *
 * The `sales` table is NOT touched: a table order is not a sale (its money
 * lives in `payments` with ref_type='restaurant_order'), and widening every
 * sale row with four speculative columns slowed the dashboard's cold read on
 * 100k sales from 472 ms to 1157 ms. A future sale link gets its own
 * numbered migration.
 *
 * Idempotent and non-destructive. No existing row is modified or removed.
 */
exports.up = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const hasColumn = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((r) => r.name === c);

  // 1. The feature toggle — the ONE switch for the whole module.
  if (hasTable('feature_toggles')) {
    db.prepare(
      `INSERT OR IGNORE INTO feature_toggles (feature_name, is_enabled, description)
       VALUES ('restaurant', 0, 'Restaurant module: tables, table orders and kitchen order tickets')`
    ).run();
  }

  // 2. tables
  if (!hasTable('tables')) {
    db.exec(`
      CREATE TABLE tables (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        zone TEXT,
        capacity INTEGER NOT NULL DEFAULT 4,
        status TEXT NOT NULL DEFAULT 'free',  -- free, occupied, reserved, dirty
        x INTEGER NOT NULL DEFAULT 0,         -- for the visual layout
        y INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_tables_zone ON tables(zone, name)');
  }

  // 3. table_orders
  if (!hasTable('table_orders')) {
    db.exec(`
      CREATE TABLE table_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',  -- open, held, paid, cancelled
        customer_name TEXT,
        customer_phone TEXT,
        covers INTEGER NOT NULL DEFAULT 1,
        subtotal REAL NOT NULL DEFAULT 0,
        discount_amount REAL NOT NULL DEFAULT 0,
        tax_amount REAL NOT NULL DEFAULT 0,
        service_charge_amount REAL NOT NULL DEFAULT 0,
        tip_amount REAL NOT NULL DEFAULT 0,
        total_amount REAL NOT NULL DEFAULT 0,
        created_by INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        paid_at DATETIME,
        paid_by INTEGER,
        FOREIGN KEY (table_id) REFERENCES tables(id) ON DELETE RESTRICT
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_table_orders_table_status ON table_orders(table_id, status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_table_orders_created ON table_orders(created_at)');
  }

  // 4. table_order_items
  if (!hasTable('table_order_items')) {
    db.exec(`
      CREATE TABLE table_order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_order_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        product_name TEXT NOT NULL,
        unit TEXT,
        qty REAL NOT NULL,
        price REAL NOT NULL,
        discount_percent REAL NOT NULL DEFAULT 0,
        discount_amount REAL NOT NULL DEFAULT 0,
        tax_percent REAL NOT NULL DEFAULT 0,
        tax_amount REAL NOT NULL DEFAULT 0,
        modifier_notes TEXT,  -- e.g. "extra cheese, no onion"
        tax_inclusive INTEGER NOT NULL DEFAULT 0,  -- the tax is already inside the price
        sort_order INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (table_order_id) REFERENCES table_orders(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_table_order_items_order ON table_order_items(table_order_id)');
  }

  // 5. kot_templates
  if (!hasTable('kot_templates')) {
    db.exec(`
      CREATE TABLE kot_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        printer_key TEXT,  -- the kitchen printer slot
        copies INTEGER NOT NULL DEFAULT 1,
        header_text TEXT,
        footer_text TEXT,
        show_modifiers INTEGER NOT NULL DEFAULT 1,
        show_qty INTEGER NOT NULL DEFAULT 1,
        show_table INTEGER NOT NULL DEFAULT 1,
        show_time INTEGER NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    // Seed a default KOT template (only when the table was just created).
    const row = db.prepare("SELECT 1 FROM kot_templates WHERE name = 'Default Kitchen'").get();
    if (!row) {
      db.prepare(`
        INSERT INTO kot_templates (name, printer_key, copies, header_text, footer_text)
        VALUES ('Default Kitchen', 'kitchen', 1, 'KITCHEN ORDER', '---')
      `).run();
    }
  }

  // 6. admin_settings (the module's own settings — the switch itself is the feature toggle)
  if (hasTable('admin_settings')) {
    const settings = [
      { key: 'service_charge_percent', value: '0' },
      { key: 'tip_enabled', value: 'true' },
      { key: 'default_kot_template', value: '1' },
      { key: 'kitchen_printer', value: 'auto' },
    ];
    for (const s of settings) {
      const row = db.prepare("SELECT 1 FROM admin_settings WHERE key = ?").get(s.key);
      if (!row) {
        db.prepare("INSERT INTO admin_settings (key, value) VALUES (?, ?)").run(s.key, s.value);
      }
    }
  }

  // 7. The `sales` table is NOT touched.
  //
  // A table order is NOT a sale (the money lands in the one `payments` table
  // with ref_type='restaurant_order'), so the sales table never carries a
  // restaurant column. Adding four nullable columns anyway would widen EVERY
  // existing sale row: on the dashboard's 100k-sales performance suite that
  // alone pushed the cold read from 472 ms to 1157 ms. If a later phase really
  // links a table order to a sale row, it gets its own numbered migration.
};

exports.down = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);

  if (hasTable('table_order_items')) db.exec('DROP TABLE IF EXISTS table_order_items');
  if (hasTable('table_orders')) db.exec('DROP TABLE IF EXISTS table_orders');
  if (hasTable('tables')) db.exec('DROP TABLE IF EXISTS tables');
  if (hasTable('kot_templates')) db.exec('DROP TABLE IF EXISTS kot_templates');

  if (hasTable('feature_toggles')) {
    db.prepare("DELETE FROM feature_toggles WHERE feature_name = 'restaurant'").run();
  }
  if (hasTable('admin_settings')) {
    db.prepare(
      "DELETE FROM admin_settings WHERE key IN ('service_charge_percent', 'tip_enabled', 'default_kot_template', 'kitchen_printer')"
    ).run();
  }
  // The `sales` table is never touched by this migration, so there is nothing
  // to undo there.
};
