/**
 * Migration 099 — Phase E: the dashboard's query indexes.
 *
 * The dashboard asks for the same period twice (the selected range + the
 * previous one) and joins `sale_items` for the profit/top-products cards.
 * Without an index on the *expression* the reports use, SQLite has to scan
 * every sale row:
 *
 *   WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)
 *
 * `idx_sales_created` (a plain index on the raw text) does NOT help there,
 * because the query compares `datetime(created_at)`, not `created_at`. An
 * expression index does — and it keeps the query semantics EXACTLY as they
 * were (the stored timestamps come in two formats, `YYYY-MM-DD HH:MM:SSZ` and
 * `YYYY-MM-DDTHH:MM:SS.sssZ`, so a raw string comparison would be wrong).
 *
 * The two COVERING indexes matter just as much: they answer the dashboard's
 * aggregates straight from the index, with no table lookup per row:
 *
 *   idx_sales_cover       (status, datetime(created_at), total_amount, returned_amount)
 *   idx_sales_branch_cover(branch_id, status, datetime(created_at), total_amount, returned_amount)
 *   idx_sale_items_cover  (sale_id, product_id, qty, unit_price, line_total)
 *   idx_sales_shift       (shift_id)
 *
 * On a 100k-sale database that is the difference between a dashboard that
 * loads in ~240 ms and one that takes over a second (see
 * `scripts/test_dashboardMetrics.cjs`, section 7).
 *
 * It also attributes the sales rows that were written before the sale path
 * recorded a branch to the default branch. Before multi-branch existed there
 * was only ONE branch, so that is the truth for those rows — and it is what
 * makes the dashboard's branch filter show the shop's history instead of an
 * empty set.
 *
 * Idempotent and non-destructive: no row is deleted, no column is dropped and
 * a second run changes nothing. Every index is guarded by the table AND the
 * column it needs, so an unusual schema can never break the upgrade.
 */
exports.up = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const hasColumn = (t, c) =>
    !!db.prepare(`PRAGMA table_info(${t})`).all().some((r) => r.name === c);

  if (hasTable('sales') && hasColumn('sales', 'created_at')) {
    db.exec('CREATE INDEX IF NOT EXISTS idx_sales_created_dt ON sales(datetime(created_at))');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(date(created_at))');
    const hasCoverCols =
      hasColumn('sales', 'status') &&
      hasColumn('sales', 'total_amount') &&
      hasColumn('sales', 'returned_amount');
    if (hasCoverCols) {
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_sales_cover ON sales(status, datetime(created_at), total_amount, returned_amount)'
      );
      if (hasColumn('sales', 'branch_id')) {
        db.exec(
          'CREATE INDEX IF NOT EXISTS idx_sales_branch_cover ON sales(branch_id, status, datetime(created_at), total_amount, returned_amount)'
        );
      }
    }
    if (hasColumn('sales', 'branch_id')) {
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_sales_branch_dt ON sales(branch_id, datetime(created_at))'
      );
    }
    // The cash-drawer breakdown asks "what did THIS shift take?" — without an
    // index on shift_id that is a full scan of every sale, six times over.
    if (hasColumn('sales', 'shift_id')) {
      db.exec('CREATE INDEX IF NOT EXISTS idx_sales_shift ON sales(shift_id)');
    }
  }

  if (hasTable('sale_items')) {
    db.exec('CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id)');
    if (hasColumn('sale_items', 'product_id') && hasColumn('sale_items', 'qty') && hasColumn('sale_items', 'line_total')) {
      // `unit_price` is part of the index because the profit query reads it —
      // without it the query still fetches every sale line from the table.
      if (hasColumn('sale_items', 'unit_price')) {
        db.exec(
          'CREATE INDEX IF NOT EXISTS idx_sale_items_cover ON sale_items(sale_id, product_id, qty, unit_price, line_total)'
        );
      } else {
        db.exec(
          'CREATE INDEX IF NOT EXISTS idx_sale_items_cover ON sale_items(sale_id, product_id, qty, line_total)'
        );
      }
    }
  }

  if (hasTable('payments') && hasColumn('payments', 'sale_id')) {
    db.exec('CREATE INDEX IF NOT EXISTS idx_payments_sale ON payments(sale_id)');
    // The dashboard's "cash collected in the period" is a sum over the cash
    // payment rows — it needs the mode and the payment's own date.
    if (hasColumn('payments', 'mode') && hasColumn('payments', 'created_at')) {
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_payments_mode_dt ON payments(mode, datetime(created_at))'
      );
    }
  }

  if (hasTable('customer_transactions') && hasColumn('customer_transactions', 'created_at')) {
    // The udhaar card sums the ledger over the SHOP's business day, which is
    // an instant range — so the index has to be on the same expression the
    // query compares (`datetime(created_at)`, not the raw text and not
    // `date(...)`, which would bucket the evening's entries by UTC instead of
    // by the shop's own clock).
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_cust_tx_created ON customer_transactions(datetime(created_at))'
    );
  }

  // Attribute the rows written before the sale path recorded a branch.
  if (hasTable('sales') && hasColumn('sales', 'branch_id') && hasTable('branches')) {
    const def = db.prepare('SELECT id FROM branches WHERE is_default = 1 LIMIT 1').get();
    if (def && def.id) {
      const info = db
        .prepare('UPDATE sales SET branch_id = ? WHERE branch_id IS NULL')
        .run(def.id);
      if (info.changes > 0) {
        console.log(`[migration 099] Attributed ${info.changes} sale(s) to the default branch`);
      }
    }
  }

  console.log('[migration 099] Added the dashboard query indexes');
};

exports.down = function () {
  // Non-destructive: the backfilled branch ids stay; the indexes can be
  // dropped by hand if an owner ever wants them gone.
};
