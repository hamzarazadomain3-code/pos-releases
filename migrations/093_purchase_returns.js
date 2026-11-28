/**
 * Migration 093 — Purchase Return + Payment Out + bulk Payment In
 * (Phase 6, M6.C).
 *
 * The Billten gap list says these three do not exist in Rokar:
 *   - a PURCHASE RETURN (giving goods back to a supplier),
 *   - a PAYMENT OUT (paying a supplier what the shop owes),
 *   - a BULK PAYMENT IN (collecting from a whole AREA of customers in one go).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY `payments` IS REBUILT (and not patched)
 *
 * The ONE payments table carried `sale_id INTEGER NOT NULL` with a foreign key
 * to `sales`. A payment-out, a supplier refund and a bulk collection have NO
 * sale, so a row for them needs a NULL `sale_id` — and SQLite cannot ALTER a
 * NOT NULL column into a nullable one.
 *
 * So the table is rebuilt the standard SQLite way: a new table is created, every
 * existing row is copied into it, the old table is dropped and the new one is
 * renamed. NOTHING is lost:
 *   - every row keeps its id, sale, mode, amount, reference and created_at;
 *   - `ref_type` is filled with 'sale' and `ref_id` with the sale id, so the
 *     existing rows read exactly as they did before (a NULL ref_type is also
 *     treated as 'sale' by every read path);
 *   - `shift_id` is back-filled from the sale, so the cash drawer can ask the
 *     payments table the same question it asks the sales table;
 *   - the `payments_set_created_at` trigger (migration 031) is recreated.
 *
 * The rebuild runs with the foreign keys deferred for the length of its own
 * transaction and is a no-op the second time (the guard below sees the new
 * shape and skips it), so running this migration twice changes nothing.
 * ─────────────────────────────────────────────────────────────────────────────
 */
exports.up = function (db) {
  const hasTable = (t) =>
    !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const tableInfo = (t) => db.prepare(`PRAGMA table_info(${t})`).all();
  const hasColumn = (t, c) => tableInfo(t).some((r) => r.name === c);

  // ── 1. the payments table: one table for every kind of money ──────────────
  if (hasTable('payments')) {
    const info = tableInfo('payments');
    const saleId = info.find((r) => r.name === 'sale_id');
    const saleIdIsNotNull = !!saleId && Number(saleId.notnull) === 1;
    const needsShape =
      saleIdIsNotNull || !hasColumn('payments', 'ref_type') || !hasColumn('payments', 'shift_id');

    if (needsShape) {
      const fkWereOn = db.prepare('PRAGMA foreign_keys').get();
      try {
        // The foreign keys cannot be turned off INSIDE a transaction, so the
        // pragma goes first and the transaction follows.
        db.exec('PRAGMA foreign_keys = OFF;');
        db.exec('BEGIN;');
        try {
          db.exec(`
            CREATE TABLE payments_m6c (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              sale_id INTEGER,
              mode TEXT NOT NULL,
              amount REAL NOT NULL,
              reference TEXT,
              ref_type TEXT DEFAULT 'sale',
              ref_id INTEGER,
              shift_id INTEGER,
              created_at TEXT DEFAULT (datetime('now', 'utc') || 'Z'),
              FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
            );
          `);
          db.exec(`
            INSERT INTO payments_m6c
              (id, sale_id, mode, amount, reference, ref_type, ref_id, shift_id, created_at)
            SELECT p.id, p.sale_id, p.mode, p.amount, p.reference,
                   'sale', p.sale_id, s.shift_id, p.created_at
              FROM payments p
              LEFT JOIN sales s ON s.id = p.sale_id;
          `);
          db.exec('DROP TABLE payments;');
          db.exec('ALTER TABLE payments_m6c RENAME TO payments;');
          // The trigger from migration 031 died with the old table.
          db.exec(`
            CREATE TRIGGER IF NOT EXISTS payments_set_created_at
            AFTER INSERT ON payments
            WHEN NEW.created_at IS NULL OR NEW.created_at = ''
            BEGIN
              UPDATE payments SET created_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = NEW.id;
            END;
          `);
          db.exec('COMMIT;');
        } catch (e) {
          try {
            db.exec('ROLLBACK;');
          } catch {
            /* the transaction was already gone */
          }
          throw e;
        }
      } finally {
        db.exec('PRAGMA foreign_keys = ON;');
      }
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_payments_ref ON payments(ref_type, ref_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_payments_shift ON payments(shift_id)');

  // ── 2. the purchase returns ───────────────────────────────────────────────
  if (!hasTable('purchase_returns')) {
    db.exec(`
      CREATE TABLE purchase_returns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_order_id INTEGER,
        supplier_id INTEGER NOT NULL,
        invoice_no TEXT UNIQUE,
        total REAL DEFAULT 0,
        reason TEXT,
        refund_mode TEXT,
        refund_amount REAL DEFAULT 0,
        returned_at TEXT DEFAULT (datetime('now', 'utc') || 'Z'),
        user_id INTEGER,
        branch_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
        FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id)
      )
    `);
  }
  if (!hasTable('purchase_return_items')) {
    db.exec(`
      CREATE TABLE purchase_return_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_return_id INTEGER NOT NULL,
        purchase_item_id INTEGER,
        product_id INTEGER NOT NULL,
        qty REAL NOT NULL,
        unit_price REAL NOT NULL DEFAULT 0,
        cost_price REAL NOT NULL DEFAULT 0,
        line_total REAL NOT NULL DEFAULT 0,
        FOREIGN KEY (purchase_return_id) REFERENCES purchase_returns(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id)
      )
    `);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_purchase_returns_supplier ON purchase_returns(supplier_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_purchase_returns_po ON purchase_returns(purchase_order_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_purchase_return_items_pr ON purchase_return_items(purchase_return_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_purchase_return_items_item ON purchase_return_items(purchase_item_id)');

  // ── 3. the areas master + the customer link ───────────────────────────────
  // The master a bulk collection groups by ("Model Town", "Gulberg", ...).
  if (!hasTable('areas')) {
    db.exec(`
      CREATE TABLE areas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }
  if (hasTable('customers') && !hasColumn('customers', 'area_id')) {
    db.exec('ALTER TABLE customers ADD COLUMN area_id INTEGER');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_customers_area ON customers(area_id)');

  // The shop's OWN free-text `customers.area` names become the master areas,
  // so the owner does not have to type them again to use a bulk collection.
  // (Only `area_id` is written — the owner's own `area` text is never touched.)
  if (hasTable('customers') && hasColumn('customers', 'area')) {
    db.exec(`
      INSERT OR IGNORE INTO areas (name)
      SELECT DISTINCT TRIM(area) FROM customers
       WHERE area IS NOT NULL AND TRIM(area) <> '';
    `);
    db.exec(`
      UPDATE customers
         SET area_id = (SELECT a.id FROM areas a WHERE a.name = TRIM(customers.area) COLLATE NOCASE)
       WHERE area_id IS NULL
         AND area IS NOT NULL
         AND TRIM(area) <> '';
    `);
  }

  // ── 4. the bulk payment batches ───────────────────────────────────────────
  // One named batch for one collection round, so the owner can find "the
  // Tuesday round" again instead of seeing 40 anonymous payments.
  if (!hasTable('payment_batches')) {
    db.exec(`
      CREATE TABLE payment_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        kind TEXT NOT NULL DEFAULT 'payment_in',
        mode TEXT,
        area_id INTEGER,
        total_amount REAL DEFAULT 0,
        customer_count INTEGER DEFAULT 0,
        user_id INTEGER,
        shift_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }
  if (!hasTable('payment_batch_items')) {
    db.exec(`
      CREATE TABLE payment_batch_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        batch_id INTEGER NOT NULL,
        customer_id INTEGER NOT NULL,
        amount REAL NOT NULL,
        mode TEXT,
        note TEXT,
        customer_transaction_id INTEGER,
        payment_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (batch_id) REFERENCES payment_batches(id) ON DELETE CASCADE,
        FOREIGN KEY (customer_id) REFERENCES customers(id)
      )
    `);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_batches_kind ON payment_batches(kind)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_payment_batch_items_batch ON payment_batch_items(batch_id)');
};

exports.down = function () {
  // Non-destructive: the shop's own records are never dropped.
};
