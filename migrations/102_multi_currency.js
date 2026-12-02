/**
 * Migration 102 — Phase I: Multi-Currency (behind setting, OFF by default).
 *
 * Adds:
 *   - currencies table: PKR (base), USD, AED, SAR, etc.
 *   - exchange_rates table: 1 from_code = X to_code on a given date
 *   - enable_multi_currency setting (default OFF)
 *   - base_currency setting (default PKR)
 *
 * Idempotent and non-destructive. No existing data is modified.
 * Existing documents keep their original currency (PKR implicitly).
 */
exports.up = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const hasColumn = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((r) => r.name === c);

  // 1. currencies table
  if (!hasTable('currencies')) {
    db.exec(`
      CREATE TABLE currencies (
        code TEXT PRIMARY KEY,      -- ISO 4217: PKR, USD, AED, SAR, etc.
        name TEXT NOT NULL,         -- "Pakistani Rupee", "US Dollar", etc.
        symbol TEXT NOT NULL,       -- "Rs", "$", "د.إ", "﷼"
        decimals INTEGER NOT NULL DEFAULT 2,
        is_base INTEGER NOT NULL DEFAULT 0,  -- only ONE row has is_base = 1
        display_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1
      )
    `);
    // Seed base currency (PKR)
    db.prepare(`
      INSERT INTO currencies (code, name, symbol, decimals, is_base, display_order, is_active)
      VALUES ('PKR', 'Pakistani Rupee', 'Rs', 2, 1, 0, 1)
    `).run();
    // Seed common currencies (inactive by default)
    db.prepare(`
      INSERT INTO currencies (code, name, symbol, decimals, is_base, display_order, is_active)
      VALUES
        ('USD', 'US Dollar', '$', 2, 0, 10, 0),
        ('AED', 'UAE Dirham', 'د.إ', 2, 0, 20, 0),
        ('SAR', 'Saudi Riyal', '﷼', 2, 0, 30, 0),
        ('EUR', 'Euro', '€', 2, 0, 40, 0),
        ('GBP', 'British Pound', '£', 2, 0, 50, 0)
    `).run();
  }

  // 2. exchange_rates table
  if (!hasTable('exchange_rates')) {
    db.exec(`
      CREATE TABLE exchange_rates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        from_code TEXT NOT NULL,
        to_code TEXT NOT NULL,
        rate REAL NOT NULL,              -- 1 from_code = rate to_code
        date TEXT NOT NULL,              -- ISO date (YYYY-MM-DD)
        source TEXT NOT NULL DEFAULT 'manual',  -- manual, sbi, nbp, etc.
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(from_code, to_code, date)
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_exchange_rates_date ON exchange_rates(date)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_exchange_rates_codes ON exchange_rates(from_code, to_code)');
  }

  // 3. Add currency_id to sales, purchases, invoices, etc. (nullable, default base)
  // These are additive columns — existing rows get NULL and are treated as base currency.
  const addCurrencyColumns = [
    { table: 'sales', col: 'currency_code', def: "TEXT DEFAULT 'PKR'" },
    { table: 'sales', col: 'exchange_rate', def: 'REAL DEFAULT 1' },
    { table: 'sales', col: 'base_total_amount', def: 'REAL' },
    { table: 'purchase_orders', col: 'currency_code', def: "TEXT DEFAULT 'PKR'" },
    { table: 'purchase_orders', col: 'exchange_rate', def: 'REAL DEFAULT 1' },
    { table: 'purchase_orders', col: 'base_total_amount', def: 'REAL' },
    { table: 'invoices', col: 'currency_code', def: "TEXT DEFAULT 'PKR'" },
    { table: 'invoices', col: 'exchange_rate', def: 'REAL DEFAULT 1' },
    { table: 'invoices', col: 'base_total_amount', def: 'REAL' },
    { table: 'customer_transactions', col: 'currency_code', def: "TEXT DEFAULT 'PKR'" },
    { table: 'customer_transactions', col: 'exchange_rate', def: 'REAL DEFAULT 1' },
    { table: 'customer_transactions', col: 'base_amount', def: 'REAL' },
    { table: 'supplier_transactions', col: 'currency_code', def: "TEXT DEFAULT 'PKR'" },
    { table: 'supplier_transactions', col: 'exchange_rate', def: 'REAL DEFAULT 1' },
    { table: 'supplier_transactions', col: 'base_amount', def: 'REAL' },
    { table: 'expenses', col: 'currency_code', def: "TEXT DEFAULT 'PKR'" },
    { table: 'expenses', col: 'exchange_rate', def: 'REAL DEFAULT 1' },
    { table: 'expenses', col: 'base_amount', def: 'REAL' },
  ];
  for (const { table, col, def } of addCurrencyColumns) {
    if (hasTable(table) && !hasColumn(table, col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
  }

  // 4. Settings (admin_settings table)
  if (hasTable('admin_settings')) {
    const settings = [
      { key: 'enable_multi_currency', value: 'false' },
      { key: 'base_currency', value: 'PKR' },
      { key: 'currency_decimals', value: '2' },  // display decimals for non-base
    ];
    for (const s of settings) {
      const row = db.prepare("SELECT 1 FROM admin_settings WHERE key = ?").get(s.key);
      if (!row) {
        db.prepare("INSERT INTO admin_settings (key, value) VALUES (?, ?)").run(s.key, s.value);
      }
    }
  }
};

exports.down = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const hasColumn = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((r) => r.name === c);

  // Remove added columns (in reverse order)
  const tablesWithCurrency = [
    'sales', 'purchase_orders', 'invoices',
    'customer_transactions', 'supplier_transactions', 'expenses'
  ];
  for (const table of tablesWithCurrency) {
    if (hasTable(table)) {
      for (const col of ['currency_code', 'exchange_rate', 'base_total_amount', 'base_amount']) {
        if (hasColumn(table, col)) {
          // SQLite doesn't support DROP COLUMN before 3.35; we leave them.
          // In a real down migration we'd recreate the table.
        }
      }
    }
  }
  if (hasTable('exchange_rates')) db.exec('DROP TABLE IF EXISTS exchange_rates');
  if (hasTable('currencies')) db.exec('DROP TABLE IF EXISTS currencies');
  if (hasTable('admin_settings')) {
    db.prepare("DELETE FROM admin_settings WHERE key IN ('enable_multi_currency', 'base_currency', 'currency_decimals')").run();
  }
};